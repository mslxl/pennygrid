//! Encrypted widget snapshots. The app materializes the numbers a read-only
//! widget shows, seals them with AES-256-GCM under a key that stays on this
//! install, and stores the envelope in `Storage`. A widget renderer only ever
//! opens the envelope: it does not read Loro, call the ledger or reach the
//! network. The associated data names the format and version, so an envelope
//! from another format cannot be opened as this one.

use aes_gcm::{
    Aes256Gcm, Nonce,
    aead::{Aead, KeyInit, Payload},
};

const VERSION: &str = "w1";
const AAD: &[u8] = b"wealth-widget-v1";

fn key_bytes(key: &str) -> Result<[u8; 32], String> {
    let bytes = crate::ledger::base64_decode(key).ok_or("the widget key is not base64")?;
    bytes
        .try_into()
        .map_err(|_| "the widget key is not 32 bytes".into())
}

fn cipher(key: &[u8; 32]) -> Result<Aes256Gcm, String> {
    Aes256Gcm::new_from_slice(key).map_err(|_| "the widget key is malformed".into())
}

/// A fresh 32-byte key, base64 for `Storage`. It is not part of the recovery
/// code and never enters the ledger.
pub(crate) fn new_key() -> Result<String, String> {
    Ok(crate::ledger::base64_encode(
        &crate::crypto::random_bytes::<32>()?,
    ))
}

/// Seals one snapshot as `w1.<nonce>.<ciphertext>`, both base64.
pub(crate) fn seal(key: &str, plaintext: &str) -> Result<String, String> {
    let key = key_bytes(key)?;
    let nonce = crate::crypto::random_bytes::<12>()?;
    let ciphertext = cipher(&key)?
        .encrypt(
            &Nonce::from(nonce),
            Payload {
                msg: plaintext.as_bytes(),
                aad: AAD,
            },
        )
        .map_err(|_| "the widget snapshot could not be sealed")?;
    Ok(format!(
        "{VERSION}.{}.{}",
        crate::ledger::base64_encode(&nonce),
        crate::ledger::base64_encode(&ciphertext)
    ))
}

/// Opens an envelope `seal` wrote. A wrong key, a tampered byte or another
/// format all fail here; the caller shows a placeholder instead of guessing.
pub(crate) fn open(key: &str, sealed: &str) -> Result<String, String> {
    let key = key_bytes(key)?;
    let mut parts = sealed.split('.');
    let version = parts.next().unwrap_or("");
    let nonce_text = parts.next().ok_or("the widget snapshot has no nonce")?;
    let ciphertext_text = parts
        .next()
        .ok_or("the widget snapshot has no ciphertext")?;
    if version != VERSION || parts.next().is_some() {
        return Err("the widget snapshot has an unknown format".into());
    }
    let nonce = crate::ledger::base64_decode(nonce_text)
        .ok_or("the widget snapshot nonce is not base64")?;
    let nonce: [u8; 12] = nonce
        .try_into()
        .map_err(|_| "the widget snapshot nonce is malformed")?;
    let ciphertext = crate::ledger::base64_decode(ciphertext_text)
        .ok_or("the widget snapshot ciphertext is not base64")?;
    let plaintext = cipher(&key)?
        .decrypt(
            &Nonce::from(nonce),
            Payload {
                msg: &ciphertext,
                aad: AAD,
            },
        )
        .map_err(|_| "the widget snapshot could not be opened")?;
    String::from_utf8(plaintext).map_err(|_| "the widget snapshot is not UTF-8".into())
}

/// Hands the system's widgets the stored values and asks for a redraw. Only
/// WidgetKit needs this: Android's widgets watch the app's storage themselves.
#[cfg(widgetkit)]
pub(crate) fn publish(values: &str) -> Result<(), String> {
    unsafe extern "C" {
        fn wealth_widgets_publish(bytes: *const u8, count: isize) -> bool;
    }
    // SAFETY: the Swift side only reads `count` bytes before it returns.
    if unsafe { wealth_widgets_publish(values.as_ptr(), values.len() as isize) } {
        Ok(())
    } else {
        Err("the widget snapshot could not be shared with the widgets".into())
    }
}

#[cfg(not(widgetkit))]
pub(crate) fn publish(_values: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seals_and_opens_a_snapshot_without_plaintext() {
        let key = new_key().unwrap();
        let snapshot = r#"{"bookName":"日常","netWorth":{"total":123456}}"#;
        let sealed = seal(&key, snapshot).unwrap();
        assert!(sealed.starts_with("w1."));
        assert!(!sealed.contains("日常"));
        assert!(!sealed.contains("123456"));
        assert_eq!(open(&key, &sealed).unwrap(), snapshot);
    }

    #[test]
    fn refuses_another_key_or_a_tampered_envelope() {
        let key = new_key().unwrap();
        let other = new_key().unwrap();
        let sealed = seal(&key, "{}").unwrap();
        assert!(open(&other, &sealed).is_err());

        let mut bytes = sealed.into_bytes();
        let last = bytes.len() - 2;
        bytes[last] = if bytes[last] == b'A' { b'B' } else { b'A' };
        let tampered = String::from_utf8(bytes).unwrap();
        assert!(open(&key, &tampered).is_err());
    }

    #[test]
    fn refuses_a_malformed_key_or_format() {
        let key = new_key().unwrap();
        assert!(seal("not-base64", "{}").is_err());
        assert!(seal(&crate::ledger::base64_encode(&[0u8; 16]), "{}").is_err());
        assert!(open(&key, "w2.abc.def").is_err());
        assert!(open(&key, "w1.only-a-nonce").is_err());
    }
}
