//! The relay wire format and its cryptographic checks. A relay routes opaque
//! ciphertext: a shared book carries an Owner-signed capability that only
//! names a device, role, epoch and ACL revision; a personal book is addressed
//! by an opaque mailbox id. Amounts only ever appear inside AES-GCM envelopes.

use std::collections::BTreeMap;
use std::time::{SystemTime, UNIX_EPOCH};

use p256::ecdsa::{
    Signature, SigningKey, VerifyingKey,
    signature::{Signer, Verifier},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::crypto;
use crate::ledger::{AclExchange, base64_decode, base64_encode, hex, user_id_for};

pub(crate) const RELAY_PROTOCOL: &str = "wealth-relay-v3";
pub(crate) const FREE_BYTES: u64 = 1024 * 1024 * 1024;
pub(crate) const FREE_RETENTION_DAYS: u64 = 30;
pub(crate) const FREE_DEVICES: u64 = 10;
pub(crate) const MAX_REQUEST_BYTES: u64 = 32 * 1024 * 1024;

const CAPABILITY_LABEL: &str = "wealth-relay-capability-v1|";
const OWNER_LABEL: &str = "wealth-relay-owner-v1|";
const DEVICE_LABEL: &str = "wealth-relay-device-v1|";
const PACKAGE_LABEL: &str = "wealth-relay-package-v1|";
const KEY_PACKAGE_LABEL: &str = "wealth-relay-key-v1|";
const FILE_LABEL: &str = "wealth-relay-file-v1|";
const SYNC_HASH_LABEL: &str = "wealth-relay-sync-v1|";
const SHARED_MAILBOX_LABEL: &str = "wealth-relay-shared-v1|";

/// What a publisher may do. The relay enforces this before storing anything.
pub(crate) const ROLE_OWNER: &str = "owner";
pub(crate) const ROLE_VIEWER: &str = "viewer";

/// The signed part of a shared-book grant. Empty subject device fields make
/// the grant user-scoped; a member's own devices share it over the encrypted
/// pairing session. A non-empty device binds the grant to that exact key.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct RelayCapabilityBody {
    pub book_id: String,
    pub subject_user_id: String,
    #[serde(default)]
    pub subject_device_id: String,
    #[serde(default)]
    pub subject_public_key: String,
    pub role: String,
    pub epoch: i64,
    pub acl_rev: i64,
    pub not_before: u64,
    pub not_after: u64,
    pub nonce: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct RelayCapability {
    pub body: RelayCapabilityBody,
    pub signer_device_id: String,
    pub signature: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct RelayOwnerProof {
    pub book_id: String,
    pub public_key: String,
    pub challenge: String,
    pub signature: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct RelayDeviceProof {
    pub book_id: String,
    pub device_id: String,
    pub public_key: String,
    pub challenge: String,
    pub signature: String,
}

/// What one device wrote or learned since its package `base`, encrypted with
/// the epoch key; everything it knows when `base` is empty. Only this header
/// is visible to the relay.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub(crate) struct RelayPackage {
    pub v: i64,
    pub id: String,
    pub base: String,
    pub book_id: String,
    pub device_id: String,
    pub epoch: i64,
    pub key_id: String,
    pub sealed: String,
    pub sent_at: u64,
}

/// A new epoch key sealed to one member user's relay secret. It also carries
/// the matching fresh capability and ACL revision so an offline member can
/// catch up without another pairing.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub(crate) struct RelayKeyPackage {
    pub v: i64,
    pub id: String,
    pub book_id: String,
    pub target_user_id: String,
    pub epoch: i64,
    pub key_id: String,
    pub sealed: String,
    pub sent_at: u64,
}

/// An attachment, sealed with the epoch key. The relay sees neither its name
/// nor its type, only an id made from the key and the name.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct RelayFile {
    pub id: String,
    pub sealed: String,
}

/// What a request does with attachments.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct RelayFileRequest {
    /// Which of these does the relay have? It keeps them longer for that.
    pub ask: Vec<String>,
    pub get: String,
    pub put: Option<RelayFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct RelayPayload {
    #[serde(default)]
    pub acl: Option<AclExchange>,
    /// A Loro update of the Book and the signatures under it, both base64.
    pub update: String,
    pub signatures: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct RelayKeyPayload {
    pub key: String,
    #[serde(default)]
    pub acl: Option<AclExchange>,
    #[serde(default)]
    pub capability: Option<RelayCapability>,
}

/// `POST /v1/challenge`: the first half of an exchange.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct RelayHello {
    pub token: String,
    #[serde(default)]
    pub invite: String,
}

/// `POST /v1/sync`. The token and the challenge travel in headers, so the relay
/// refuses a stranger before it reads this.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct RelaySyncRequest {
    pub book_id: String,
    pub mode: String,
    pub after: u64,
    #[serde(default)]
    pub owner_public_key: String,
    #[serde(default)]
    pub owner_proof: String,
    #[serde(default)]
    pub capability: Option<RelayCapability>,
    #[serde(default)]
    pub proof: Option<RelayDeviceProof>,
    #[serde(default)]
    pub package: Option<RelayPackage>,
    #[serde(default)]
    pub key_packages: Vec<RelayKeyPackage>,
    #[serde(default)]
    pub files: RelayFileRequest,
}

pub(crate) const CHALLENGE_PATH: &str = "/v1/challenge";
pub(crate) const SYNC_PATH: &str = "/v1/sync";
pub(crate) const TOKEN_HEADER: &str = "x-relay-token";
pub(crate) const CHALLENGE_HEADER: &str = "x-relay-challenge";

/// Shared by hello and sync replies; fields not relevant to a reply stay at
/// their empty defaults.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct RelayReply {
    pub ok: bool,
    #[serde(default)]
    pub code: String,
    #[serde(default)]
    pub error: String,
    #[serde(default)]
    pub challenge: String,
    #[serde(default)]
    pub provider: String,
    #[serde(default)]
    pub quota_bytes: u64,
    #[serde(default)]
    pub retention_days: u64,
    #[serde(default)]
    pub max_devices: u64,
    #[serde(default)]
    pub usage_bytes: u64,
    #[serde(default)]
    pub devices: u64,
    #[serde(default)]
    pub cursor: u64,
    /// Tells this mailbox from one that took its place; cursors are per mailbox.
    #[serde(default)]
    pub mailbox: String,
    #[serde(default)]
    pub packages: Vec<RelayPackage>,
    /// There are packages after `cursor` that did not fit this reply.
    #[serde(default)]
    pub more: bool,
    #[serde(default)]
    pub key_packages: Vec<RelayKeyPackage>,
    /// Of the files asked about, those the relay has.
    #[serde(default)]
    pub file_ids: Vec<String>,
    #[serde(default)]
    pub file: Option<RelayFile>,
}

/// The mailbox of a shared book. Every member can derive it from the ACL. It
/// begins with the owner's user id, which is a hash of the owner's key, so the
/// relay can tell that whoever registers it is that owner.
pub(crate) fn shared_mailbox(owner_user_id: &str, book_id: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(SHARED_MAILBOX_LABEL.as_bytes());
    if crate::dev::on() {
        hasher.update(b"dev|");
    }
    hasher.update(owner_user_id.as_bytes());
    hasher.update(b"|");
    hasher.update(book_id.as_bytes());
    let owner = owner_user_id.trim_start_matches("user-");
    format!("{owner}-{}", hex(&hasher.finalize()))
}

/// Whether `mailbox` is one of the owner with this key.
pub(crate) fn mailbox_belongs_to(mailbox: &str, owner_public_key: &str) -> bool {
    let key = base64_decode(owner_public_key)
        .and_then(|bytes| VerifyingKey::from_sec1_bytes(&bytes).ok());
    key.is_some_and(|key| {
        let owner = user_id_for(&key);
        mailbox.split_once('-').map(|(owner, _)| owner) == owner.strip_prefix("user-")
    })
}

pub(crate) fn file_id(key: &[u8; 32], file: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(FILE_LABEL.as_bytes());
    hasher.update(key);
    hasher.update(file.as_bytes());
    hex(&hasher.finalize())
}

fn file_aad(book_id: &str, id: &str) -> String {
    format!("{FILE_LABEL}{book_id}|{id}")
}

pub(crate) fn seal_file(
    key: &[u8; 32],
    book_id: &str,
    file: &str,
    bytes: &[u8],
) -> Result<RelayFile, String> {
    let id = file_id(key, file);
    let sealed = crypto::seal(key, file_aad(book_id, &id).as_bytes(), bytes)?;
    Ok(RelayFile { id, sealed })
}

pub(crate) fn open_file(key: &[u8; 32], book_id: &str, file: &RelayFile) -> Result<Vec<u8>, String> {
    crypto::open(key, file_aad(book_id, &file.id).as_bytes(), &file.sealed)
}

pub(crate) fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

pub(crate) fn random_id() -> Result<String, String> {
    Ok(hex(&crypto::random_bytes::<16>()?))
}

pub(crate) fn random_token() -> Result<String, String> {
    Ok(hex(&crypto::random_bytes::<32>()?))
}

pub(crate) fn random_secret() -> Result<[u8; 32], String> {
    crypto::random_bytes::<32>()
}

/// Sorts every object key so client and relay sign the same bytes.
fn canonical_value(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let sorted: BTreeMap<&str, Value> = map
                .iter()
                .map(|(key, value)| (key.as_str(), canonical_value(value)))
                .collect();
            Value::Object(
                sorted
                    .into_iter()
                    .map(|(key, value)| (key.to_string(), value))
                    .collect(),
            )
        }
        Value::Array(items) => Value::Array(items.iter().map(canonical_value).collect()),
        other => other.clone(),
    }
}

fn canonical<T: Serialize>(value: &T) -> Result<String, String> {
    let value = serde_json::to_value(value).map_err(|error| error.to_string())?;
    serde_json::to_string(&canonical_value(&value)).map_err(|error| error.to_string())
}

pub(crate) fn capability_bytes(body: &RelayCapabilityBody) -> Result<Vec<u8>, String> {
    Ok(format!("{CAPABILITY_LABEL}{}", canonical(body)?).into_bytes())
}

pub(crate) fn owner_proof_bytes(
    book_id: &str,
    public_key: &str,
    challenge: &str,
) -> Result<Vec<u8>, String> {
    canonical(&serde_json::json!({
        "book_id": book_id,
        "public_key": public_key,
        "challenge": challenge,
    }))
    .map(|text| format!("{OWNER_LABEL}{text}").into_bytes())
}

pub(crate) fn device_proof_bytes(
    book_id: &str,
    device_id: &str,
    public_key: &str,
    challenge: &str,
    payload_hash: &str,
) -> Result<Vec<u8>, String> {
    canonical(&serde_json::json!({
        "book_id": book_id,
        "device_id": device_id,
        "public_key": public_key,
        "challenge": challenge,
        "payload_hash": payload_hash,
    }))
    .map(|text| format!("{DEVICE_LABEL}{text}").into_bytes())
}

/// A digest of what a sync request uploads, bound into the device proof.
pub(crate) fn sync_target_hash(
    package: Option<&RelayPackage>,
    keys: &[RelayKeyPackage],
    after: u64,
    files: &RelayFileRequest,
) -> Result<String, String> {
    let package_id = package
        .map(|package| package.id.as_str())
        .unwrap_or_default();
    let key_ids: Vec<&str> = keys.iter().map(|key| key.id.as_str()).collect();
    let text = canonical(&serde_json::json!({
        "package_id": package_id,
        "key_ids": key_ids,
        "after": after,
        "file_ask": files.ask,
        "file_get": files.get,
        "file_put": files.put.as_ref().map(|file| file.id.as_str()),
    }))?;
    let mut hasher = Sha256::new();
    hasher.update(SYNC_HASH_LABEL.as_bytes());
    hasher.update(text.as_bytes());
    Ok(hex(&hasher.finalize()))
}

pub(crate) fn sign_bytes(secret: &[u8], message: &[u8]) -> Result<String, String> {
    let key = SigningKey::from_slice(secret).map_err(|_| "the signing key is malformed")?;
    let signature: Signature = key.sign(message);
    Ok(base64_encode(&signature.to_bytes()))
}

pub(crate) fn verify_bytes(
    public_key: &str,
    message: &[u8],
    signature: &str,
) -> Result<(), String> {
    let public = base64_decode(public_key).ok_or("the public key is not base64")?;
    let key = VerifyingKey::from_sec1_bytes(&public).map_err(|_| "the public key is malformed")?;
    let signature = base64_decode(signature).ok_or("the signature is not base64")?;
    let signature = Signature::from_slice(&signature).map_err(|_| "the signature is malformed")?;
    key.verify(message, &signature)
        .map_err(|_| "the signature is invalid".into())
}

pub(crate) fn verify_capability(
    capability: &RelayCapability,
    owner_public_key: &str,
) -> Result<(), String> {
    let message = capability_bytes(&capability.body)?;
    verify_bytes(owner_public_key, &message, &capability.signature)
}

pub(crate) fn verify_owner_proof(proof: &RelayOwnerProof, challenge: &str) -> Result<(), String> {
    let message = owner_proof_bytes(&proof.book_id, &proof.public_key, challenge)?;
    verify_bytes(&proof.public_key, &message, &proof.signature)
}

pub(crate) fn verify_device_proof(
    proof: &RelayDeviceProof,
    challenge: &str,
    payload_hash: &str,
) -> Result<(), String> {
    let message = device_proof_bytes(
        &proof.book_id,
        &proof.device_id,
        &proof.public_key,
        challenge,
        payload_hash,
    )?;
    verify_bytes(&proof.public_key, &message, &proof.signature)
}

fn package_aad(package: &RelayPackage) -> String {
    format!(
        "{PACKAGE_LABEL}{}|{}|{}|{}|{}|{}",
        package.book_id, package.device_id, package.epoch, package.key_id, package.id, package.base
    )
}

pub(crate) fn seal_package(
    payload: &RelayPayload,
    key: &[u8; 32],
    book_id: &str,
    device_id: &str,
    epoch: i64,
    key_id: &str,
    base: &str,
) -> Result<RelayPackage, String> {
    let mut package = RelayPackage {
        v: 2,
        id: random_id()?,
        base: base.into(),
        book_id: book_id.into(),
        device_id: device_id.into(),
        epoch,
        key_id: key_id.into(),
        sealed: String::new(),
        sent_at: now_secs(),
    };
    let plain = serde_json::to_vec(payload).map_err(|error| error.to_string())?;
    package.sealed = crypto::seal(key, package_aad(&package).as_bytes(), &plain)?;
    Ok(package)
}

pub(crate) fn open_package(package: &RelayPackage, key: &[u8; 32]) -> Result<RelayPayload, String> {
    if package.v != 2 {
        return Err("relay 密文版本不受支持".into());
    }
    let plain = crypto::open(key, package_aad(package).as_bytes(), &package.sealed)?;
    serde_json::from_slice(&plain).map_err(|error| format!("relay 密文内容无效: {error}"))
}

fn key_aad(package: &RelayKeyPackage) -> String {
    format!(
        "{KEY_PACKAGE_LABEL}{}|{}|{}|{}|{}",
        package.book_id, package.target_user_id, package.epoch, package.key_id, package.id
    )
}

pub(crate) fn seal_key_package(
    payload: &RelayKeyPayload,
    secret: &[u8; 32],
    book_id: &str,
    target_user_id: &str,
    epoch: i64,
    key_id: &str,
) -> Result<RelayKeyPackage, String> {
    let mut package = RelayKeyPackage {
        v: 1,
        id: random_id()?,
        book_id: book_id.into(),
        target_user_id: target_user_id.into(),
        epoch,
        key_id: key_id.into(),
        sealed: String::new(),
        sent_at: now_secs(),
    };
    let plain = serde_json::to_vec(payload).map_err(|error| error.to_string())?;
    package.sealed = crypto::seal(secret, key_aad(&package).as_bytes(), &plain)?;
    Ok(package)
}

pub(crate) fn open_key_package(
    package: &RelayKeyPackage,
    secret: &[u8; 32],
) -> Result<RelayKeyPayload, String> {
    if package.v != 1 {
        return Err("relay 密钥包版本不受支持".into());
    }
    let plain = crypto::open(secret, key_aad(package).as_bytes(), &package.sealed)?;
    serde_json::from_slice(&plain).map_err(|error| format!("relay 密钥包内容无效: {error}"))
}

pub(crate) fn package_bytes(package: &RelayPackage) -> u64 {
    serde_json::to_vec(package)
        .map(|bytes| bytes.len() as u64)
        .unwrap_or(0)
}

pub(crate) fn key_package_bytes(package: &RelayKeyPackage) -> u64 {
    serde_json::to_vec(package)
        .map(|bytes| bytes.len() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capabilities_and_packages_are_tamper_evident() {
        let secret = [5u8; 32];
        let signing = SigningKey::from_slice(&secret).unwrap();
        let public = base64_encode(signing.verifying_key().to_sec1_point(false).as_bytes());
        let body = RelayCapabilityBody {
            book_id: "book-a".into(),
            subject_user_id: "user-a".into(),
            subject_device_id: "device-a".into(),
            subject_public_key: public.clone(),
            role: ROLE_OWNER.into(),
            epoch: 1,
            acl_rev: 1,
            not_before: 1,
            not_after: u64::MAX,
            nonce: "n".into(),
        };
        let signature = sign_bytes(&secret, &capability_bytes(&body).unwrap()).unwrap();
        let capability = RelayCapability {
            body: body.clone(),
            signer_device_id: "device-a".into(),
            signature,
        };
        verify_capability(&capability, &public).unwrap();
        let mut altered = capability.clone();
        altered.body.role = ROLE_VIEWER.into();
        assert!(verify_capability(&altered, &public).is_err());

        let package = seal_package(
            &RelayPayload {
                acl: None,
                update: "123456".into(),
                signatures: String::new(),
            },
            &[9u8; 32],
            "book-a",
            "device-a",
            1,
            "key-1",
            "",
        )
        .unwrap();
        assert!(!package.sealed.contains("123456"));
        let opened = open_package(&package, &[9u8; 32]).unwrap();
        assert_eq!(opened.update, "123456");
        assert!(open_package(&package, &[8u8; 32]).is_err());
    }
}
