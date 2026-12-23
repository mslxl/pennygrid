//! Book encryption. Every book has one epoch key at a time; the key is random,
//! wrapped with a key derived from the user's recovery root, and stored in the
//! signed ACL. The Book document itself is AES-256-GCM ciphertext whose
//! associated data is the public header, so whoever holds it can see the book id,
//! epoch and key id but cannot change them without breaking decryption.

use aes_gcm::{
    Aes256Gcm, Nonce,
    aead::{Aead, KeyInit, Payload},
};
use p256::ecdsa::signature::{Signer, Verifier};
use p256::ecdsa::{Signature, SigningKey, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const KEK_LABEL: &[u8] = b"wealth-book-kek-v1";
const COMMIT_LABEL: &[u8] = b"wealth-epoch-commit-v1";
const BOOK_AAD_LABEL: &str = "wealth-book-v1";

/// The only plaintext part of an encrypted Book: enough to tell the
/// book and pick the epoch key, and nothing about its contents.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct EncryptedBook {
    pub v: i64,
    pub alg: String,
    pub book_id: String,
    pub epoch: i64,
    pub key_id: String,
    pub nonce: String,
    pub ciphertext: String,
}

pub(crate) fn random_bytes<const N: usize>() -> Result<[u8; N], String> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|error| format!("no secure randomness: {error}"))?;
    Ok(bytes)
}

/// Signs with a P-256 key; the signature is base64.
pub(crate) fn sign_bytes(secret: &[u8], message: &[u8]) -> Result<String, String> {
    let key = SigningKey::from_slice(secret).map_err(|_| "the signing key is malformed")?;
    let signature: Signature = key.sign(message);
    Ok(crate::ledger::base64_encode(&signature.to_bytes()))
}

pub(crate) fn verify_bytes(
    public_key: &str,
    message: &[u8],
    signature: &str,
) -> Result<(), String> {
    let public = crate::ledger::base64_decode(public_key).ok_or("the public key is not base64")?;
    let key = VerifyingKey::from_sec1_bytes(&public).map_err(|_| "the public key is malformed")?;
    let signature = crate::ledger::base64_decode(signature).ok_or("the signature is not base64")?;
    let signature = Signature::from_slice(&signature).map_err(|_| "the signature is malformed")?;
    key.verify(message, &signature)
        .map_err(|_| "the signature is invalid".into())
}

pub(crate) fn new_epoch_key() -> Result<([u8; 32], String), String> {
    let key = random_bytes::<32>()?;
    let key_id = format!("epoch-key-{}", crate::ledger::hex(&random_bytes::<12>()?));
    Ok((key, key_id))
}

pub(crate) fn key_commitment(key: &[u8; 32]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(COMMIT_LABEL);
    hasher.update(key);
    crate::ledger::base64_encode(&hasher.finalize())
}

fn cipher(key: &[u8; 32]) -> Result<Aes256Gcm, String> {
    Aes256Gcm::new_from_slice(key).map_err(|_| "the epoch key is malformed".into())
}

fn wrap_aad(book_id: &str, epoch: i64, key_id: &str) -> String {
    format!("wealth-epoch-wrap-v1|{book_id}|{epoch}|{key_id}")
}

fn book_aad(envelope: &EncryptedBook) -> String {
    format!(
        "{BOOK_AAD_LABEL}|{}|{}|{}|{}",
        envelope.book_id, envelope.epoch, envelope.key_id, envelope.nonce
    )
}

pub(crate) fn wrap_epoch_key(
    key: &[u8; 32],
    root_secret: &[u8],
    book_id: &str,
    epoch: i64,
    key_id: &str,
) -> Result<String, String> {
    let mut hasher = Sha256::new();
    hasher.update(KEK_LABEL);
    hasher.update(root_secret);
    let kek: [u8; 32] = hasher.finalize().into();
    let nonce = random_bytes::<12>()?;
    let ciphertext = cipher(&kek)?
        .encrypt(
            &Nonce::from(nonce),
            Payload {
                msg: key,
                aad: wrap_aad(book_id, epoch, key_id).as_bytes(),
            },
        )
        .map_err(|_| "the epoch key could not be wrapped")?;
    let mut wrapped = Vec::with_capacity(12 + ciphertext.len());
    wrapped.extend_from_slice(&nonce);
    wrapped.extend_from_slice(&ciphertext);
    Ok(crate::ledger::base64_encode(&wrapped))
}

pub(crate) fn unwrap_epoch_key(
    wrapped: &str,
    root_secret: &[u8],
    book_id: &str,
    epoch: i64,
    key_id: &str,
) -> Result<[u8; 32], String> {
    let bytes =
        crate::ledger::base64_decode(wrapped).ok_or("the wrapped epoch key is not base64")?;
    if bytes.len() <= 12 {
        return Err("the wrapped epoch key is too short".into());
    }
    let mut hasher = Sha256::new();
    hasher.update(KEK_LABEL);
    hasher.update(root_secret);
    let kek: [u8; 32] = hasher.finalize().into();
    let nonce: [u8; 12] = bytes[..12]
        .try_into()
        .map_err(|_| "the wrapped epoch key is malformed")?;
    let plaintext = cipher(&kek)?
        .decrypt(
            &Nonce::from(nonce),
            Payload {
                msg: &bytes[12..],
                aad: wrap_aad(book_id, epoch, key_id).as_bytes(),
            },
        )
        .map_err(|_| "the epoch key could not be unwrapped")?;
    plaintext
        .as_slice()
        .try_into()
        .map_err(|_| "the unwrapped epoch key is malformed".into())
}

/// Seals one sync frame: a random nonce and the ciphertext, both base64.
pub(crate) fn seal(key: &[u8; 32], aad: &[u8], plaintext: &[u8]) -> Result<String, String> {
    let nonce = random_bytes::<12>()?;
    let ciphertext = cipher(key)?
        .encrypt(
            &Nonce::from(nonce),
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| "the sync frame could not be encrypted")?;
    let mut sealed = Vec::with_capacity(12 + ciphertext.len());
    sealed.extend_from_slice(&nonce);
    sealed.extend_from_slice(&ciphertext);
    Ok(crate::ledger::base64_encode(&sealed))
}

pub(crate) fn open(key: &[u8; 32], aad: &[u8], sealed: &str) -> Result<Vec<u8>, String> {
    let bytes =
        crate::ledger::base64_decode(sealed).ok_or("the sealed sync frame is not base64")?;
    if bytes.len() <= 12 {
        return Err("the sealed sync frame is too short".into());
    }
    let nonce: [u8; 12] = bytes[..12]
        .try_into()
        .map_err(|_| "the sync frame nonce is malformed")?;
    cipher(key)?
        .decrypt(
            &Nonce::from(nonce),
            Payload {
                msg: &bytes[12..],
                aad,
            },
        )
        .map_err(|_| "the sync frame could not be decrypted".into())
}

pub(crate) fn encrypt_book(
    plaintext: &[u8],
    key: &[u8; 32],
    book_id: &str,
    epoch: i64,
    key_id: &str,
) -> Result<EncryptedBook, String> {
    let (mut envelope, ciphertext) = seal_book(plaintext, key, book_id, epoch, key_id)?;
    envelope.ciphertext = crate::ledger::base64_encode(&ciphertext);
    Ok(envelope)
}

/// `encrypt_book` with the ciphertext as raw bytes next to the envelope, whose
/// own `ciphertext` stays empty.
pub(crate) fn seal_book(
    plaintext: &[u8],
    key: &[u8; 32],
    book_id: &str,
    epoch: i64,
    key_id: &str,
) -> Result<(EncryptedBook, Vec<u8>), String> {
    let nonce = random_bytes::<12>()?;
    let envelope = EncryptedBook {
        v: 1,
        alg: "AES-256-GCM".into(),
        book_id: book_id.to_string(),
        epoch,
        key_id: key_id.to_string(),
        nonce: crate::ledger::base64_encode(&nonce),
        ciphertext: String::new(),
    };
    let aad = book_aad(&envelope);
    let ciphertext = cipher(key)?
        .encrypt(
            &Nonce::from(nonce),
            Payload {
                msg: plaintext,
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| "the book could not be encrypted")?;
    Ok((envelope, ciphertext))
}

pub(crate) fn decrypt_book(
    envelope: &EncryptedBook,
    key: &[u8; 32],
    book_id: &str,
    epoch: i64,
    key_id: &str,
) -> Result<Vec<u8>, String> {
    let ciphertext = crate::ledger::base64_decode(&envelope.ciphertext)
        .ok_or("the book ciphertext is not base64")?;
    open_book(envelope, &ciphertext, key, book_id, epoch, key_id)
}

/// Opens what `seal_book` made.
pub(crate) fn open_book(
    envelope: &EncryptedBook,
    ciphertext: &[u8],
    key: &[u8; 32],
    book_id: &str,
    epoch: i64,
    key_id: &str,
) -> Result<Vec<u8>, String> {
    if envelope.v != 1 || envelope.alg != "AES-256-GCM" {
        return Err("the encrypted book uses an unknown format".into());
    }
    if envelope.book_id != book_id || envelope.epoch != epoch || envelope.key_id != key_id {
        return Err("the encrypted book header does not match its key".into());
    }
    let nonce =
        crate::ledger::base64_decode(&envelope.nonce).ok_or("the book nonce is not base64")?;
    let nonce: [u8; 12] = nonce
        .try_into()
        .map_err(|_| "the book nonce is malformed")?;
    let aad = book_aad(envelope);
    cipher(key)?
        .decrypt(
            &Nonce::from(nonce),
            Payload {
                msg: ciphertext,
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| "the book could not be decrypted".into())
}
