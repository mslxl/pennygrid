//! App lock and at-rest encryption for this install. The 6-digit PIN never
//! leaves the device and is never stored: Argon2id derives a key-encryption
//! key, which seals a fixed verification token and wraps the random 32-byte
//! local data key. A correct PIN is one that opens the token and the wrapped
//! key; a wrong one fails authentication rather than a stored hash comparison.
//!
//! At-rest encryption is separate from E2EE. E2EE protects the Book on its way
//! to a relay and is always on; this module only protects the local Storage
//! copy once the user opts in. The local data key is not in the recovery code,
//! so losing the PIN loses only this install's local copy.

use aes_gcm::{
    Aes256Gcm, Nonce,
    aead::{Aead, KeyInit, Payload},
};
use argon2::Argon2;

const SALT_LEN: usize = 16;
const VERIFY_AAD: &[u8] = b"wealth-pin-verify-v1";
const WRAP_AAD: &[u8] = b"wealth-pin-wrap-v1";
const LOCAL_AAD: &[u8] = b"wealth-local-v1";
const EXPORT_AAD: &[u8] = b"wealth-export-passphrase-v1";
const VERIFY_TOKEN: &[u8] = b"wealth-pin-ok";
const SEALED_MAGIC: &[u8; 8] = b"WEALTHS1";
const MIN_PASSPHRASE: usize = 8;

fn key_bytes(key: &str) -> Result<[u8; 32], String> {
    let bytes = crate::ledger::base64_decode(key).ok_or("the local key is not base64")?;
    bytes
        .try_into()
        .map_err(|_| "the local key is not 32 bytes".into())
}

fn cipher(key: &[u8; 32]) -> Result<Aes256Gcm, String> {
    Aes256Gcm::new_from_slice(key).map_err(|_| "the local key is malformed".into())
}

/// Argon2id over the PIN with the install's salt. The PIN is exactly six
/// digits; anything else is rejected before the expensive derivation.
fn derive(pin: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    if pin.len() != 6 || !pin.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("PIN 必须是 6 位数字".into());
    }
    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(pin.as_bytes(), salt, &mut key)
        .map_err(|_| "PIN 派生失败".to_string())?;
    Ok(key)
}

fn seal_tagged(tag: &str, key: &[u8; 32], aad: &[u8], plaintext: &[u8]) -> Result<String, String> {
    let nonce = crate::crypto::random_bytes::<12>()?;
    let ciphertext = cipher(key)?
        .encrypt(
            &Nonce::from(nonce),
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| "本地数据加密失败")?;
    Ok(format!(
        "{tag}.{}.{}",
        crate::ledger::base64_encode(&nonce),
        crate::ledger::base64_encode(&ciphertext)
    ))
}

fn open_tagged(tag: &str, key: &[u8; 32], aad: &[u8], sealed: &str) -> Result<Vec<u8>, String> {
    let mut parts = sealed.split('.');
    let version = parts.next().unwrap_or("");
    let nonce_text = parts.next().ok_or("本地数据没有 nonce")?;
    let ciphertext_text = parts.next().ok_or("本地数据没有密文")?;
    if version != tag || parts.next().is_some() {
        return Err("本地数据格式未知".into());
    }
    let nonce = crate::ledger::base64_decode(nonce_text).ok_or("本地数据 nonce 不是 base64")?;
    let nonce: [u8; 12] = nonce.try_into().map_err(|_| "本地数据 nonce 格式错误")?;
    let ciphertext =
        crate::ledger::base64_decode(ciphertext_text).ok_or("本地数据密文不是 base64")?;
    cipher(key)?
        .decrypt(
            &Nonce::from(nonce),
            Payload {
                msg: &ciphertext,
                aad,
            },
        )
        .map_err(|_| "本地数据解密失败".into())
}

/// A fresh local data key, base64. It stays on this install and is never part
/// of the recovery code.
pub(crate) fn new_key() -> Result<String, String> {
    Ok(crate::ledger::base64_encode(
        &crate::crypto::random_bytes::<32>()?,
    ))
}

/// Sets up a PIN: a fresh salt, a verifier, and the install's data key wrapped
/// under the PIN-derived key. The caller keeps the three strings and must not
/// keep the PIN.
pub(crate) fn setup(pin: &str) -> Result<(String, String, String), String> {
    let salt = crate::crypto::random_bytes::<SALT_LEN>()?;
    let kek = derive(pin, &salt)?;
    let verifier = seal_tagged("p1", &kek, VERIFY_AAD, VERIFY_TOKEN)?;
    let data_key = new_key()?;
    let wrapped = seal_tagged("k1", &kek, WRAP_AAD, data_key.as_bytes())?;
    Ok((crate::ledger::base64_encode(&salt), verifier, wrapped))
}

/// Whether `pin` is the one `setup` stored. It opens the verifier instead of
/// comparing a hash, so every wrong PIN costs one full Argon2 derivation.
pub(crate) fn verify(pin: &str, salt: &str, verifier: &str) -> bool {
    let Some(salt) = crate::ledger::base64_decode(salt) else {
        return false;
    };
    let Ok(kek) = derive(pin, &salt) else {
        return false;
    };
    open_tagged("p1", &kek, VERIFY_AAD, verifier)
        .map(|token| token == VERIFY_TOKEN)
        .unwrap_or(false)
}

/// Opens the wrapped local data key. This is also the unlock check when the
/// user has local encryption on: a wrong PIN cannot open the envelope.
pub(crate) fn unwrap_key(pin: &str, salt: &str, wrapped: &str) -> Result<String, String> {
    let salt = crate::ledger::base64_decode(salt).ok_or("PIN 盐不是 base64")?;
    let kek = derive(pin, &salt)?;
    let plaintext = open_tagged("k1", &kek, WRAP_AAD, wrapped).map_err(|_| "PIN 不正确")?;
    String::from_utf8(plaintext).map_err(|_| "本地密钥格式错误".into())
}

/// Post-unlock PIN change: re-wraps an already-unwrapped data key under a new
/// PIN, so the encrypted data does not need to be rewritten.
pub(crate) fn wrap_key(key: &str, pin: &str, salt: &str) -> Result<String, String> {
    key_bytes(key)?;
    let salt_bytes = crate::ledger::base64_decode(salt).ok_or("PIN 盐不是 base64")?;
    let kek = derive(pin, &salt_bytes)?;
    seal_tagged("k1", &kek, WRAP_AAD, key.as_bytes())
}

/// Seals one local Storage value as `l1.<nonce>.<ciphertext>`.
pub(crate) fn seal(key: &str, plaintext: &str) -> Result<String, String> {
    let key = key_bytes(key)?;
    seal_tagged("l1", &key, LOCAL_AAD, plaintext.as_bytes())
}

/// Opens an `l1` envelope. A wrong key, a tampered value or a plaintext value
/// from before encryption was enabled all fail; the caller treats that as an
/// error rather than showing guessed data.
pub(crate) fn open(key: &str, sealed: &str) -> Result<String, String> {
    let key = key_bytes(key)?;
    let plaintext = open_tagged("l1", &key, LOCAL_AAD, sealed)?;
    String::from_utf8(plaintext).map_err(|_| "本地数据不是 UTF-8".into())
}

/// Seals the ledger file: `WEALTHS1`, the nonce, the ciphertext.
pub(crate) fn seal_bytes(key: &str, plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let nonce = crate::crypto::random_bytes::<12>()?;
    let ciphertext = cipher(&key_bytes(key)?)?
        .encrypt(
            &Nonce::from(nonce),
            Payload {
                msg: plaintext,
                aad: LOCAL_AAD,
            },
        )
        .map_err(|_| "本地数据加密失败")?;
    Ok([SEALED_MAGIC.as_slice(), &nonce, &ciphertext].concat())
}

/// Whether `seal_bytes` made these bytes.
pub(crate) fn is_sealed(bytes: &[u8]) -> bool {
    bytes.starts_with(SEALED_MAGIC)
}

/// Opens what `seal_bytes` made.
pub(crate) fn open_bytes(key: &str, sealed: &[u8]) -> Result<Vec<u8>, String> {
    let (nonce, ciphertext) = sealed
        .strip_prefix(SEALED_MAGIC)
        .and_then(|rest| rest.split_first_chunk::<12>())
        .ok_or("本地数据格式未知")?;
    cipher(&key_bytes(key)?)?
        .decrypt(
            &Nonce::from(*nonce),
            Payload {
                msg: ciphertext,
                aad: LOCAL_AAD,
            },
        )
        .map_err(|_| "本地数据解密失败".into())
}

/// Derives a backup passphrase key. Unlike the PIN path this accepts any
/// passphrase, so the export can be opened without the recovery code.
fn derive_passphrase(passphrase: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let passphrase = passphrase.trim();
    if passphrase.chars().count() < MIN_PASSPHRASE {
        return Err("备份口令至少 8 个字符".into());
    }
    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(passphrase.as_bytes(), salt, &mut key)
        .map_err(|_| "备份口令派生失败".to_string())?;
    Ok(key)
}

/// Wraps the random key of one `.pennygrid` file under a passphrase:
/// `x1.<salt>.<nonce>.<ciphertext>`. The salt is per file, so the same
/// passphrase never derives the same key twice.
pub(crate) fn wrap_passphrase(key: &[u8; 32], passphrase: &str) -> Result<String, String> {
    let salt = crate::crypto::random_bytes::<SALT_LEN>()?;
    let kek = derive_passphrase(passphrase, &salt)?;
    let nonce = crate::crypto::random_bytes::<12>()?;
    let ciphertext = cipher(&kek)?
        .encrypt(
            &Nonce::from(nonce),
            Payload {
                msg: key,
                aad: EXPORT_AAD,
            },
        )
        .map_err(|_| "备份口令加密失败")?;
    Ok(format!(
        "x1.{}.{}.{}",
        crate::ledger::base64_encode(&salt),
        crate::ledger::base64_encode(&nonce),
        crate::ledger::base64_encode(&ciphertext)
    ))
}

/// Opens a passphrase-wrapped `.pennygrid` key.
pub(crate) fn unwrap_passphrase(passphrase: &str, wrapped: &str) -> Result<[u8; 32], String> {
    let mut parts = wrapped.split('.');
    if parts.next() != Some("x1") {
        return Err("备份口令格式未知".into());
    }
    let salt = parts.next().ok_or("备份口令没有盐")?;
    let nonce = parts.next().ok_or("备份口令没有 nonce")?;
    let ciphertext = parts.next().ok_or("备份口令没有密文")?;
    if parts.next().is_some() {
        return Err("备份口令格式未知".into());
    }
    let salt = crate::ledger::base64_decode(salt).ok_or("备份口令的盐不是 base64")?;
    let nonce: [u8; 12] = crate::ledger::base64_decode(nonce)
        .ok_or("备份口令的 nonce 不是 base64")?
        .try_into()
        .map_err(|_| "备份口令的 nonce 格式错误")?;
    let ciphertext =
        crate::ledger::base64_decode(ciphertext).ok_or("备份口令的密文不是 base64")?;
    let kek = derive_passphrase(passphrase, &salt).map_err(|_| "备份口令不正确".to_string())?;
    let plaintext = cipher(&kek)?
        .decrypt(
            &Nonce::from(nonce),
            Payload {
                msg: &ciphertext,
                aad: EXPORT_AAD,
            },
        )
        .map_err(|_| "备份口令不正确".to_string())?;
    plaintext
        .as_slice()
        .try_into()
        .map_err(|_| "备份密钥格式错误".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sets_up_and_unlocks_with_the_right_pin_only() {
        let (salt, verifier, wrapped) = setup("123456").unwrap();
        assert!(verify("123456", &salt, &verifier));
        assert!(!verify("123457", &salt, &verifier));
        assert!(!verify("12345", &salt, &verifier));
        assert!(!verify("abcdef", &salt, &verifier));

        let key = unwrap_key("123456", &salt, &wrapped).unwrap();
        assert_eq!(crate::ledger::base64_decode(&key).unwrap().len(), 32);
        assert!(unwrap_key("123457", &salt, &wrapped).is_err());
    }

    #[test]
    fn a_second_pin_wraps_the_same_key_again() {
        let (salt, _verifier, wrapped) = setup("123456").unwrap();
        let key = unwrap_key("123456", &salt, &wrapped).unwrap();
        let other = wrap_key(&key, "654321", &salt).unwrap();
        assert_eq!(unwrap_key("654321", &salt, &other).unwrap(), key);
        assert!(unwrap_key("123456", &salt, &other).is_err());
    }

    #[test]
    fn seals_local_values_without_plaintext() {
        let key = new_key().unwrap();
        let value = r#"{"amount":12345,"name":"期初余额"}"#;
        let sealed = seal(&key, value).unwrap();
        assert!(sealed.starts_with("l1."));
        assert!(!sealed.contains("12345"));
        assert!(!sealed.contains("期初余额"));
        assert_eq!(open(&key, &sealed).unwrap(), value);
    }

    #[test]
    fn seals_the_ledger_file_and_rejects_tampering() {
        let key = new_key().unwrap();
        let mut sealed = seal_bytes(&key, b"WEALTHL1 secret").unwrap();
        assert!(is_sealed(&sealed));
        assert!(!sealed.windows(6).any(|part| part == b"secret"));
        assert_eq!(open_bytes(&key, &sealed).unwrap(), b"WEALTHL1 secret");
        assert!(open_bytes(&new_key().unwrap(), &sealed).is_err());
        *sealed.last_mut().unwrap() ^= 1;
        assert!(open_bytes(&key, &sealed).is_err());
    }

    #[test]
    fn wraps_an_export_key_under_a_passphrase_only() {
        let key = new_key().unwrap();
        let wrapped = wrap_passphrase(&key_bytes(&key).unwrap(), "correct horse").unwrap();
        assert!(wrapped.starts_with("x1."));
        assert!(!wrapped.contains("correct horse"));
        let opened = unwrap_passphrase("correct horse", &wrapped).unwrap();
        assert_eq!(crate::ledger::base64_encode(&opened), key);
        assert!(unwrap_passphrase("wrong horse", &wrapped).is_err());
        assert!(unwrap_passphrase("short", &wrapped).is_err());
        assert!(wrap_passphrase(&key_bytes(&key).unwrap(), "short").is_err());
    }

    #[test]
    fn refuses_a_wrong_key_a_tampered_value_or_a_plaintext_value() {
        let key = new_key().unwrap();
        let other = new_key().unwrap();
        let sealed = seal(&key, "{}").unwrap();
        assert!(open(&other, &sealed).is_err());

        let mut bytes = sealed.into_bytes();
        let last = bytes.len() - 2;
        bytes[last] = if bytes[last] == b'A' { b'B' } else { b'A' };
        assert!(open(&key, &String::from_utf8(bytes).unwrap()).is_err());

        assert!(open(&key, "{}").is_err());
        assert!(seal("not-base64", "{}").is_err());
        assert!(open(&key, "l2.abc.def").is_err());
    }
}
