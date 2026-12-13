//! A small self-hostable store-and-forward relay. It authenticates anonymous
//! profile tokens, verifies Owner-signed capabilities on shared books, and
//! stores only opaque AES-GCM packages. A personal book uses an opaque
//! mailbox id and no member index; a shared book exposes its id, ACL revision,
//! epoch and member user ids, but never an amount or a plaintext amount field.
//!
//! Run it with the `wealth-relay` binary. One process plus a data volume is
//! enough; put TLS in front of it when exposing it beyond localhost.

use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::ledger::hex;
use crate::relay_proto::{
    self, FREE_BYTES, FREE_DEVICES, FREE_RETENTION_DAYS, MAX_REQUEST_BYTES, ROLE_OWNER,
    ROLE_VIEWER, RelayCapability, RelayHello, RelayKeyPackage, RelayOwnerProof, RelayPackage,
    RelayReply, RelaySyncRequest,
};

/// The relay's limits. The defaults are the free quota: 1 GiB of ciphertext,
/// a 30-day offline queue and ten publishing devices per book.
#[derive(Debug, Clone)]
pub struct RelayConfig {
    pub listen: String,
    pub data_dir: Option<PathBuf>,
    pub official: bool,
    pub max_bytes: u64,
    pub retention_days: u64,
    pub max_devices: u64,
    pub rate_limit_per_min: u64,
    pub invite_code: String,
}

impl Default for RelayConfig {
    fn default() -> Self {
        Self {
            listen: "127.0.0.1:8787".into(),
            data_dir: None,
            official: false,
            max_bytes: FREE_BYTES,
            retention_days: FREE_RETENTION_DAYS,
            max_devices: FREE_DEVICES,
            rate_limit_per_min: 120,
            invite_code: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredPackage {
    seq: u64,
    token: String,
    bytes: u64,
    package: RelayPackage,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredKey {
    seq: u64,
    token: String,
    bytes: u64,
    package: RelayKeyPackage,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct BookRecord {
    mode: String,
    #[serde(default)]
    owner_public_key: String,
    #[serde(default)]
    owner_token: String,
    #[serde(default)]
    acl_rev: i64,
    #[serde(default)]
    epoch: i64,
    #[serde(default)]
    seq: u64,
    #[serde(default)]
    updated_at: u64,
    #[serde(default)]
    packages: BTreeMap<String, StoredPackage>,
    #[serde(default)]
    keys: BTreeMap<String, StoredKey>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct TokenAccount {
    #[serde(default)]
    created_at: u64,
    #[serde(default)]
    bytes: u64,
    #[serde(skip)]
    requests: Vec<u64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct State {
    #[serde(default)]
    tokens: BTreeMap<String, TokenAccount>,
    #[serde(default)]
    books: BTreeMap<String, BookRecord>,
}

struct SharedState {
    state: Mutex<State>,
    config: RelayConfig,
}

/// A bound relay. `serve` accepts connections until the process ends; tests
/// bind port 0 and run it on a thread.
pub struct RelayServer {
    listener: TcpListener,
    shared: Arc<SharedState>,
    address: SocketAddr,
}

impl RelayServer {
    pub fn bind(config: RelayConfig) -> Result<Self, String> {
        let state = load_state(config.data_dir.as_deref())?;
        let listener = TcpListener::bind(&config.listen)
            .map_err(|error| format!("无法监听 {}: {error}", config.listen))?;
        let address = listener.local_addr().map_err(|error| error.to_string())?;
        Ok(Self {
            listener,
            shared: Arc::new(SharedState {
                state: Mutex::new(state),
                config,
            }),
            address,
        })
    }

    /// The address actually bound, which is useful when the config asked for
    /// port 0.
    pub fn address(&self) -> String {
        self.address.to_string()
    }

    pub fn serve(self) {
        for incoming in self.listener.incoming() {
            let Ok(stream) = incoming else {
                break;
            };
            let shared = self.shared.clone();
            thread::spawn(move || {
                if let Err(error) = handle_connection(shared, stream) {
                    // Never log request contents or package bytes.
                    eprintln!("relay connection: {error}");
                }
            });
        }
    }
}

fn load_state(data_dir: Option<&Path>) -> Result<State, String> {
    let Some(dir) = data_dir else {
        return Ok(State::default());
    };
    let path = dir.join("relay-state.json");
    if !path.exists() {
        return Ok(State::default());
    }
    let text =
        fs::read_to_string(&path).map_err(|error| format!("无法读取 relay 状态: {error}"))?;
    serde_json::from_str(&text).map_err(|error| format!("relay 状态损坏: {error}"))
}

fn save_state(shared: &SharedState) -> Result<(), String> {
    let Some(dir) = shared.config.data_dir.as_deref() else {
        return Ok(());
    };
    fs::create_dir_all(dir).map_err(|error| format!("无法创建 relay 数据目录: {error}"))?;
    let state = shared
        .state
        .lock()
        .map_err(|_| "relay state lock poisoned".to_string())?;
    let text = serde_json::to_string_pretty(&*state).map_err(|error| error.to_string())?;
    let path = dir.join("relay-state.json");
    let temporary = dir.join("relay-state.json.tmp");
    fs::write(&temporary, text).map_err(|error| format!("无法写入 relay 状态: {error}"))?;
    fs::rename(&temporary, &path).map_err(|error| format!("无法替换 relay 状态: {error}"))
}

fn handle_connection(shared: Arc<SharedState>, mut stream: TcpStream) -> Result<(), String> {
    stream
        .set_read_timeout(Some(Duration::from_secs(30)))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(30)))
        .map_err(|error| error.to_string())?;
    let mut reader = BufReader::new(stream.try_clone().map_err(|error| error.to_string())?);
    let hello_line = read_line(&mut reader)?;
    let hello: RelayHello =
        serde_json::from_str(&hello_line).map_err(|_| "relay 请求不是有效的 JSON".to_string())?;
    if hello.v != 1 || hello.op != "hello" {
        return write_reply(
            &mut stream,
            RelayReply {
                ok: false,
                code: "bad_request".into(),
                error: "relay 协议版本或操作无效".into(),
                ..Default::default()
            },
        );
    }
    let token_hash = match authenticate(&shared, &hello) {
        Ok(token_hash) => token_hash,
        Err((code, error)) => {
            return write_reply(
                &mut stream,
                RelayReply {
                    ok: false,
                    code,
                    error,
                    ..Default::default()
                },
            );
        }
    };
    let challenge = match relay_proto::random_id() {
        Ok(challenge) => challenge,
        Err(error) => return Err(error),
    };
    let (quota_bytes, retention_days, max_devices, provider) = {
        let config = &shared.config;
        (
            config.max_bytes,
            config.retention_days,
            config.max_devices,
            if config.official {
                "official".to_string()
            } else {
                "self-hosted".to_string()
            },
        )
    };
    write_reply(
        &mut stream,
        RelayReply {
            ok: true,
            challenge: challenge.clone(),
            provider,
            quota_bytes,
            retention_days,
            max_devices,
            ..Default::default()
        },
    )?;

    let sync_line = read_line(&mut reader)?;
    let request: RelaySyncRequest = serde_json::from_str(&sync_line)
        .map_err(|_| "relay 同步请求不是有效的 JSON".to_string())?;
    if request.v != 1 || request.op != "sync" || request.token != hello.token {
        return write_reply(
            &mut stream,
            RelayReply {
                ok: false,
                code: "bad_request".into(),
                error: "relay 同步请求无效".into(),
                ..Default::default()
            },
        );
    }
    let reply = match sync(&shared, &token_hash, &challenge, &request) {
        Ok(reply) => reply,
        Err((code, error)) => RelayReply {
            ok: false,
            code,
            error,
            ..Default::default()
        },
    };
    let ok = reply.ok;
    write_reply(&mut stream, reply)?;
    if ok {
        save_state(&shared)?;
    }
    Ok(())
}

fn read_line(reader: &mut BufReader<TcpStream>) -> Result<String, String> {
    let mut line = String::new();
    let read = reader
        .by_ref()
        .take(MAX_REQUEST_BYTES)
        .read_line(&mut line)
        .map_err(|error| format!("relay 读取失败: {error}"))?;
    if read == 0 {
        return Err("relay 连接已关闭".into());
    }
    if !line.ends_with('\n') && read as u64 >= MAX_REQUEST_BYTES {
        return Err("relay 请求过大".into());
    }
    Ok(line)
}

fn write_reply(stream: &mut TcpStream, reply: RelayReply) -> Result<(), String> {
    let text = serde_json::to_string(&reply).map_err(|error| error.to_string())?;
    stream
        .write_all(text.as_bytes())
        .and_then(|_| stream.write_all(b"\n"))
        .and_then(|_| stream.flush())
        .map_err(|error| format!("relay 回复失败: {error}"))
}

fn authenticate(shared: &SharedState, hello: &RelayHello) -> Result<String, (String, String)> {
    if !valid_token(&hello.token) {
        return Err((
            "token_invalid".into(),
            "relay 令牌无效：需要 256 位随机令牌".into(),
        ));
    }
    if !shared.config.invite_code.is_empty() && hello.invite != shared.config.invite_code {
        return Err((
            "token_invalid".into(),
            "relay 邀请码无效，无法注册匿名令牌".into(),
        ));
    }
    let token_hash = token_hash(&hello.token);
    let now = relay_proto::now_secs();
    let mut state = shared
        .state
        .lock()
        .map_err(|_| ("internal".to_string(), "relay state lock poisoned".into()))?;
    let account = state.tokens.entry(token_hash.clone()).or_default();
    if account.created_at == 0 {
        account.created_at = now;
    }
    account.requests.retain(|at| now.saturating_sub(*at) < 60);
    if account.requests.len() as u64 >= shared.config.rate_limit_per_min {
        return Err((
            "rate_limited".into(),
            "relay 请求过于频繁，请稍后再试".into(),
        ));
    }
    account.requests.push(now);
    Ok(token_hash)
}

fn valid_token(token: &str) -> bool {
    token.len() == 64 && token.chars().all(|ch| ch.is_ascii_hexdigit())
}

fn token_hash(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"wealth-relay-token-v1|");
    hasher.update(token.as_bytes());
    hex(&hasher.finalize())
}

type RelayError = (String, String);

fn sync(
    shared: &SharedState,
    token_hash: &str,
    challenge: &str,
    request: &RelaySyncRequest,
) -> Result<RelayReply, RelayError> {
    if request.challenge != challenge {
        return Err(("bad_request".into(), "relay challenge 不匹配".into()));
    }
    if request.mode != "shared" && request.mode != "personal" {
        return Err(("bad_request".into(), "relay 账本模式无效".into()));
    }
    let now = relay_proto::now_secs();
    let retention = shared.config.retention_days.saturating_mul(24 * 60 * 60);
    let mut state = shared
        .state
        .lock()
        .map_err(|_| ("internal".to_string(), "relay state lock poisoned".into()))?;

    // Expire old blobs before enforcing quota. The state is only ciphertext,
    // so dropping an expired package loses no plaintext the server could read.
    prune(&mut state, now, retention);

    let mut record = state.books.remove(&request.book_id).unwrap_or_default();
    let existing = !record.mode.is_empty();
    if existing && record.mode != request.mode {
        state.books.insert(request.book_id.clone(), record);
        return Err((
            "book_conflict".into(),
            "relay 账本模式与已有记录不一致".into(),
        ));
    }
    if request.mode == "shared" {
        if !existing {
            if request.owner_public_key.is_empty() || request.owner_proof.is_empty() {
                return Err((
                    "capability_invalid".into(),
                    "共享账本首次使用 relay 需要所有者签名".into(),
                ));
            }
            let proof = RelayOwnerProof {
                book_id: request.book_id.clone(),
                public_key: request.owner_public_key.clone(),
                challenge: challenge.into(),
                signature: request.owner_proof.clone(),
            };
            relay_proto::verify_owner_proof(&proof, challenge).map_err(|_| {
                (
                    "capability_invalid".to_string(),
                    "所有者 relay 注册签名无效".into(),
                )
            })?;
            record = BookRecord {
                mode: "shared".into(),
                owner_public_key: request.owner_public_key.clone(),
                acl_rev: 0,
                epoch: 0,
                seq: 0,
                updated_at: now,
                ..Default::default()
            };
        } else if !request.owner_public_key.is_empty()
            && request.owner_public_key != record.owner_public_key
        {
            state.books.insert(request.book_id.clone(), record);
            return Err((
                "capability_invalid".into(),
                "relay 账本的所有者公钥不一致".into(),
            ));
        }
        let capability = request.capability.as_ref().ok_or_else(|| {
            (
                "capability_invalid".to_string(),
                "共享账本 relay 需要 Owner 签名的 capability".into(),
            )
        })?;
        if !existing && capability.body.role != ROLE_OWNER {
            state.books.insert(request.book_id.clone(), record);
            return Err((
                "capability_invalid".into(),
                "共享账本首次注册需要 Owner capability".into(),
            ));
        }
        verify_shared(&record, capability, request, challenge, now)?;
        if capability.body.role == ROLE_OWNER {
            record.acl_rev = record.acl_rev.max(capability.body.acl_rev);
            record.epoch = record.epoch.max(capability.body.epoch);
        }
    } else {
        if !existing {
            record = BookRecord {
                mode: "personal".into(),
                owner_token: token_hash.into(),
                updated_at: now,
                ..Default::default()
            };
        } else if record.owner_token != token_hash {
            state.books.insert(request.book_id.clone(), record);
            return Err((
                "forbidden".into(),
                "这个 relay 邮箱属于另一个匿名令牌".into(),
            ));
        }
    }

    let mut charges: BTreeMap<String, i64> = BTreeMap::new();
    if let Some(package) = &request.package {
        if package.v != 1 || package.book_id != request.book_id {
            state.books.insert(request.book_id.clone(), record);
            return Err(("bad_request".into(), "relay 密文头与账本不匹配".into()));
        }
        if request.mode == "shared" {
            let role = request
                .capability
                .as_ref()
                .map(|capability| capability.body.role.as_str())
                .unwrap_or(ROLE_VIEWER);
            if role == ROLE_VIEWER {
                state.books.insert(request.book_id.clone(), record);
                return Err(("forbidden".into(), "只读成员不能向 relay 上传".into()));
            }
        }
        let previous = record.packages.get(&package.device_id).cloned();
        if previous.as_ref().map(|stored| stored.package.id.as_str()) != Some(package.id.as_str())
            && previous.is_none()
            && record.packages.len() as u64 >= shared.config.max_devices
        {
            state.books.insert(request.book_id.clone(), record);
            return Err((
                "quota_exceeded".into(),
                format!("免费额度最多 {} 台设备", shared.config.max_devices),
            ));
        }
        let bytes = relay_proto::package_bytes(package);
        if let Some(old) = &previous {
            *charges.entry(old.token.clone()).or_default() -= old.bytes as i64;
        }
        *charges.entry(token_hash.to_string()).or_default() += bytes as i64;
        if bytes > shared.config.max_bytes {
            state.books.insert(request.book_id.clone(), record);
            return Err((
                "quota_exceeded".into(),
                "单个同步包超过 relay 免费额度".into(),
            ));
        }
        record.packages.insert(
            package.device_id.clone(),
            StoredPackage {
                seq: record.seq + 1,
                token: token_hash.into(),
                bytes,
                package: package.clone(),
            },
        );
        record.seq += 1;
    }

    if !request.key_packages.is_empty() {
        if request.mode != "shared"
            || request
                .capability
                .as_ref()
                .map(|cap| cap.body.role.as_str())
                != Some(ROLE_OWNER)
        {
            state.books.insert(request.book_id.clone(), record);
            return Err(("forbidden".into(), "只有所有者能发布密钥包".into()));
        }
        for package in &request.key_packages {
            if package.v != 1 || package.book_id != request.book_id {
                state.books.insert(request.book_id.clone(), record);
                return Err(("bad_request".into(), "relay 密钥包头无效".into()));
            }
            let previous = record.keys.get(&package.target_user_id).cloned();
            let bytes = relay_proto::key_package_bytes(package);
            if let Some(old) = &previous {
                *charges.entry(old.token.clone()).or_default() -= old.bytes as i64;
            }
            *charges.entry(token_hash.to_string()).or_default() += bytes as i64;
            record.keys.insert(
                package.target_user_id.clone(),
                StoredKey {
                    seq: record.seq + 1,
                    token: token_hash.into(),
                    bytes,
                    package: package.clone(),
                },
            );
            record.seq += 1;
        }
    }

    // Charge each uploader token for the bytes it owns. A replacement moves
    // the charge from the old uploader to the new one.
    let own_charge = charges.get(token_hash).copied().unwrap_or(0);
    let usage = state
        .tokens
        .get(token_hash)
        .map(|account| account.bytes)
        .unwrap_or(0);
    if usage as i64 + own_charge > shared.config.max_bytes as i64 {
        state.books.insert(request.book_id.clone(), record);
        return Err((
            "quota_exceeded".into(),
            "relay 免费额度已满，新密文暂停上传；直连仍然可用".into(),
        ));
    }
    for (token, delta) in charges {
        if let Some(account) = state.tokens.get_mut(&token) {
            account.bytes = (account.bytes as i64 + delta).max(0) as u64;
        }
    }
    record.updated_at = now;

    let cursor = record.seq;
    let requester = request
        .proof
        .as_ref()
        .map(|proof| proof.device_id.as_str())
        .unwrap_or_default();
    let mut packages: Vec<RelayPackage> = record
        .packages
        .values()
        .filter(|stored| stored.seq > request.after && stored.package.device_id != requester)
        .map(|stored| stored.package.clone())
        .collect();
    packages.sort_by_key(|package| package.sent_at);
    let mut keys: Vec<RelayKeyPackage> = record
        .keys
        .values()
        .filter(|stored| stored.seq > request.after)
        .map(|stored| stored.package.clone())
        .collect();
    keys.sort_by_key(|package| package.sent_at);
    let devices = record.packages.len() as u64;
    let usage_bytes = state
        .tokens
        .get(token_hash)
        .map(|account| account.bytes)
        .unwrap_or(0);
    state.books.insert(request.book_id.clone(), record);
    Ok(RelayReply {
        ok: true,
        cursor,
        packages,
        key_packages: keys,
        usage_bytes,
        devices,
        quota_bytes: shared.config.max_bytes,
        retention_days: shared.config.retention_days,
        max_devices: shared.config.max_devices,
        ..Default::default()
    })
}

fn verify_shared(
    record: &BookRecord,
    capability: &RelayCapability,
    request: &RelaySyncRequest,
    challenge: &str,
    now: u64,
) -> Result<(), RelayError> {
    let body = &capability.body;
    if body.book_id != request.book_id || body.subject_user_id.is_empty() {
        return Err((
            "capability_invalid".into(),
            "capability 的账本或成员无效".into(),
        ));
    }
    if body.role != ROLE_OWNER && body.role != "editor" && body.role != ROLE_VIEWER {
        return Err(("capability_invalid".into(), "capability 的角色无效".into()));
    }
    relay_proto::verify_capability(capability, &record.owner_public_key).map_err(|_| {
        (
            "capability_invalid".to_string(),
            "capability 的 Owner 签名无效".into(),
        )
    })?;
    if now < body.not_before || now > body.not_after {
        return Err(("capability_invalid".into(), "capability 已过期".into()));
    }
    // A member whose grant predates the newest owner revision may still poll
    // to receive the refreshed grant and key package, but it may not upload.
    let stale = body.acl_rev < record.acl_rev || body.epoch < record.epoch;
    if stale && (request.package.is_some() || !request.key_packages.is_empty()) {
        return Err((
            "capability_invalid".into(),
            "capability 的 ACL 版本或 epoch 已过期，请先接收新的密钥包".into(),
        ));
    }
    let proof = request.proof.as_ref().ok_or_else(|| {
        (
            "capability_invalid".to_string(),
            "共享账本 relay 需要设备持有证明".into(),
        )
    })?;
    if proof.book_id != request.book_id {
        return Err(("capability_invalid".into(), "设备证明的账本不匹配".into()));
    }
    if !body.subject_device_id.is_empty()
        && (proof.device_id != body.subject_device_id
            || proof.public_key != body.subject_public_key)
    {
        return Err((
            "capability_invalid".into(),
            "capability 不适用于这台设备".into(),
        ));
    }
    let payload_hash = relay_proto::sync_target_hash(
        request.package.as_ref(),
        &request.key_packages,
        request.after,
    )
    .map_err(|error| ("bad_request".to_string(), error))?;
    relay_proto::verify_device_proof(proof, challenge, &payload_hash)
        .map_err(|_| ("capability_invalid".to_string(), "设备持有证明无效".into()))?;
    Ok(())
}

fn prune(state: &mut State, now: u64, retention: u64) {
    let cutoff = now.saturating_sub(retention);
    for record in state.books.values_mut() {
        let expired: Vec<(String, u64, String)> = record
            .packages
            .iter()
            .filter(|(_, stored)| stored.package.sent_at < cutoff)
            .map(|(id, stored)| (id.clone(), stored.bytes, stored.token.clone()))
            .collect();
        for (id, bytes, token) in expired {
            record.packages.remove(&id);
            if let Some(account) = state.tokens.get_mut(&token) {
                account.bytes = account.bytes.saturating_sub(bytes);
            }
        }
        let expired: Vec<(String, u64, String)> = record
            .keys
            .iter()
            .filter(|(_, stored)| stored.package.sent_at < cutoff)
            .map(|(id, stored)| (id.clone(), stored.bytes, stored.token.clone()))
            .collect();
        for (id, bytes, token) in expired {
            record.keys.remove(&id);
            if let Some(account) = state.tokens.get_mut(&token) {
                account.bytes = account.bytes.saturating_sub(bytes);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ledger::base64_encode;
    use crate::relay_proto::{
        self, RelayCapability, RelayCapabilityBody, RelayDeviceProof, RelayHello, RelayKeyPackage,
        RelayPackage, RelayPayload, RelayReply, RelaySyncRequest, sign_bytes,
    };
    use p256::ecdsa::SigningKey;
    use serde::de::DeserializeOwned;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpStream;

    fn start(mut config: RelayConfig) -> String {
        config.listen = "127.0.0.1:0".into();
        let server = RelayServer::bind(config).unwrap();
        let address = server.address();
        thread::spawn(move || server.serve());
        address
    }

    fn round_trip<T: DeserializeOwned>(address: &str, value: &impl Serialize) -> T {
        let mut stream = TcpStream::connect(address).unwrap();
        stream
            .write_all(serde_json::to_string(value).unwrap().as_bytes())
            .unwrap();
        stream.write_all(b"\n").unwrap();
        let mut reader = BufReader::new(stream);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    }

    /// The server issues a challenge per connection; hello and sync must use
    /// the same socket.
    fn sync_call(
        address: &str,
        token: &str,
        make: impl FnOnce(&str) -> RelaySyncRequest,
    ) -> RelayReply {
        let mut stream = TcpStream::connect(address).unwrap();
        let hello = RelayHello {
            v: 1,
            op: "hello".into(),
            token: token.into(),
            invite: String::new(),
        };
        stream
            .write_all(serde_json::to_string(&hello).unwrap().as_bytes())
            .unwrap();
        stream.write_all(b"\n").unwrap();
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        let reply: RelayReply = serde_json::from_str(&line).unwrap();
        if !reply.ok {
            return reply;
        }
        let request = make(&reply.challenge);
        stream
            .write_all(serde_json::to_string(&request).unwrap().as_bytes())
            .unwrap();
        stream.write_all(b"\n").unwrap();
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        serde_json::from_str(&line).unwrap()
    }

    fn keypair() -> ([u8; 32], String) {
        let secret = [4u8; 32];
        let signing = SigningKey::from_slice(&secret).unwrap();
        let public = base64_encode(signing.verifying_key().to_sec1_point(false).as_bytes());
        (secret, public)
    }

    fn hello(address: &str, token: &str) -> RelayReply {
        round_trip(
            address,
            &RelayHello {
                v: 1,
                op: "hello".into(),
                token: token.into(),
                invite: String::new(),
            },
        )
    }

    fn owner_capability(
        book_id: &str,
        user_id: &str,
        device_id: &str,
        public_key: &str,
        role: &str,
        epoch: i64,
        acl_rev: i64,
        secret: &[u8; 32],
    ) -> RelayCapability {
        let body = RelayCapabilityBody {
            book_id: book_id.into(),
            subject_user_id: user_id.into(),
            subject_device_id: device_id.into(),
            subject_public_key: public_key.into(),
            role: role.into(),
            epoch,
            acl_rev,
            not_before: 1,
            not_after: u64::MAX,
            nonce: "nonce".into(),
        };
        let signature = sign_bytes(secret, &relay_proto::capability_bytes(&body).unwrap()).unwrap();
        RelayCapability {
            body,
            signer_device_id: device_id.into(),
            signature,
        }
    }

    fn sync_request(
        token: &str,
        challenge: &str,
        book_id: &str,
        mode: &str,
        owner: Option<(&str, &str)>,
        capability: Option<RelayCapability>,
        package: Option<RelayPackage>,
        key_packages: Vec<RelayKeyPackage>,
        after: u64,
    ) -> RelaySyncRequest {
        let mut request = RelaySyncRequest {
            v: 1,
            op: "sync".into(),
            token: token.into(),
            challenge: challenge.into(),
            book_id: book_id.into(),
            mode: mode.into(),
            after,
            owner_public_key: owner
                .map(|(public, _)| public.to_string())
                .unwrap_or_default(),
            owner_proof: owner
                .map(|(_, proof)| proof.to_string())
                .unwrap_or_default(),
            capability,
            proof: None,
            package,
            key_packages,
        };
        let payload_hash =
            relay_proto::sync_target_hash(request.package.as_ref(), &request.key_packages, after)
                .unwrap();
        if let Some(cap) = &request.capability {
            let (secret, public) = keypair();
            let message = relay_proto::device_proof_bytes(
                book_id,
                &cap.body.subject_device_id,
                &public,
                challenge,
                &payload_hash,
            )
            .unwrap();
            request.proof = Some(RelayDeviceProof {
                book_id: book_id.into(),
                device_id: cap.body.subject_device_id.clone(),
                public_key: public,
                challenge: challenge.into(),
                signature: sign_bytes(&secret, &message).unwrap(),
            });
        }
        request
    }

    fn owner_material(book_id: &str, challenge: &str) -> (String, String) {
        let (secret, public) = keypair();
        let message = relay_proto::owner_proof_bytes(book_id, &public, challenge).unwrap();
        (public, sign_bytes(&secret, &message).unwrap())
    }

    fn sample_package(book_id: &str, device_id: &str) -> RelayPackage {
        relay_proto::seal_package(
            &RelayPayload {
                acl: None,
                commands: vec![serde_json::json!({"amount_minor": 998877})],
            },
            &[7u8; 32],
            book_id,
            device_id,
            1,
            "key-1",
        )
        .unwrap()
    }

    #[test]
    fn shared_relay_verifies_capabilities_and_stores_only_ciphertext() {
        let address = start(RelayConfig::default());
        let token = "a".repeat(64);
        let (secret, public) = keypair();
        let capability = owner_capability(
            "book-shared",
            "user-a",
            "device-a",
            &public,
            ROLE_OWNER,
            1,
            1,
            &secret,
        );
        let reply = sync_call(&address, &token, |challenge| {
            let (owner_public, owner_proof) = owner_material("book-shared", challenge);
            sync_request(
                &token,
                challenge,
                "book-shared",
                "shared",
                Some((&owner_public, &owner_proof)),
                Some(capability.clone()),
                Some(sample_package("book-shared", "device-a")),
                Vec::new(),
                0,
            )
        });
        assert!(reply.ok, "{:?}", reply.error);
        assert_eq!(reply.devices, 1);

        // Another device of the same book receives the queued ciphertext; its
        // sealed bytes contain no amount.
        let (reader_secret, reader_public) = keypair();
        let reader_cap = owner_capability(
            "book-shared",
            "user-a",
            "device-reader",
            &reader_public,
            ROLE_OWNER,
            1,
            1,
            &reader_secret,
        );
        let fetched = sync_call(&address, &token, |challenge| {
            sync_request(
                &token,
                challenge,
                "book-shared",
                "shared",
                None,
                Some(reader_cap),
                None,
                Vec::new(),
                0,
            )
        });
        assert!(fetched.ok, "{}", fetched.error);
        assert_eq!(fetched.packages.len(), 1);
        assert!(!fetched.packages[0].sealed.contains("998877"));

        let mut bad = capability.clone();
        bad.body.role = "viewer".into();
        let rejected = sync_call(&address, &token, |challenge| {
            sync_request(
                &token,
                challenge,
                "book-shared",
                "shared",
                None,
                Some(bad),
                None,
                Vec::new(),
                0,
            )
        });
        assert!(!rejected.ok);
        assert_eq!(rejected.code, "capability_invalid");
    }

    #[test]
    fn relay_state_on_disk_contains_only_ciphertext() {
        let dir = std::env::temp_dir().join(format!("wealth-relay-state-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let address = start(RelayConfig {
            data_dir: Some(dir.clone()),
            ..Default::default()
        });
        let token = "e".repeat(64);
        let (secret, public) = keypair();
        let capability = owner_capability(
            "book-disk", "user-a", "device-a", &public, ROLE_OWNER, 1, 1, &secret,
        );
        let published = sync_call(&address, &token, |challenge| {
            let (owner_public, owner_proof) = owner_material("book-disk", challenge);
            sync_request(
                &token,
                challenge,
                "book-disk",
                "shared",
                Some((&owner_public, &owner_proof)),
                Some(capability),
                Some(sample_package("book-disk", "device-a")),
                Vec::new(),
                0,
            )
        });
        assert!(published.ok, "{:?}", published.error);

        // The relay persists only the sealed package. Its amount, 998877, must
        // not appear in the state file that an operator or a backup can read.
        let path = dir.join("relay-state.json");
        let mut saved = String::new();
        for _ in 0..40 {
            if let Ok(text) = std::fs::read_to_string(&path) {
                saved = text;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        assert!(!saved.is_empty(), "relay state was not persisted");
        assert!(saved.contains("sealed"));
        assert!(
            !saved.contains("998877"),
            "a plaintext amount reached the relay state file"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn relay_queues_for_offline_devices_and_advances_the_cursor() {
        let address = start(RelayConfig::default());
        let token = "b".repeat(64);
        let (secret_a, public_a) = keypair();
        let cap_a = owner_capability(
            "book-q", "user-a", "device-a", &public_a, ROLE_OWNER, 1, 1, &secret_a,
        );
        let published = sync_call(&address, &token, |challenge| {
            let (owner_public, owner_proof) = owner_material("book-q", challenge);
            sync_request(
                &token,
                challenge,
                "book-q",
                "shared",
                Some((&owner_public, &owner_proof)),
                Some(cap_a),
                Some(sample_package("book-q", "device-a")),
                Vec::new(),
                0,
            )
        });
        assert!(published.ok);

        let (secret_b, public_b) = keypair();
        let cap_b = owner_capability(
            "book-q", "user-a", "device-b", &public_b, ROLE_OWNER, 1, 1, &secret_b,
        );
        let fetched = sync_call(&address, &token, |challenge| {
            sync_request(
                &token,
                challenge,
                "book-q",
                "shared",
                None,
                Some(cap_b.clone()),
                None,
                Vec::new(),
                0,
            )
        });
        assert!(fetched.ok);
        assert_eq!(fetched.packages.len(), 1);
        assert_eq!(fetched.packages[0].device_id, "device-a");
        assert_eq!(fetched.cursor, 1);

        let after_b = sync_call(&address, &token, |challenge| {
            sync_request(
                &token,
                challenge,
                "book-q",
                "shared",
                None,
                Some(cap_b),
                Some(sample_package("book-q", "device-b")),
                Vec::new(),
                1,
            )
        });
        assert!(after_b.ok);
        assert_eq!(after_b.packages.len(), 0);
        assert_eq!(after_b.cursor, 2);
    }

    #[test]
    fn quota_rate_and_token_errors_are_visible() {
        let address = start(RelayConfig {
            max_bytes: 1200,
            rate_limit_per_min: 2,
            ..Default::default()
        });
        let short = hello(&address, "not-a-token");
        assert!(!short.ok);
        assert_eq!(short.code, "token_invalid");

        let token = "c".repeat(64);
        assert!(hello(&address, &token).ok);
        let second = hello(&address, &token);
        assert!(second.ok);
        let third = hello(&address, &token);
        // Only two requests are allowed in the window.
        assert!(!third.ok);
        assert_eq!(third.code, "rate_limited");
    }

    #[test]
    fn key_and_viewer_rules_are_enforced() {
        let address = start(RelayConfig::default());
        let token = "d".repeat(64);
        let (owner_secret, owner_device_public) = keypair();
        let owner = owner_capability(
            "book-r",
            "user-o",
            "device-o",
            &owner_device_public,
            ROLE_OWNER,
            1,
            1,
            &owner_secret,
        );
        let created = sync_call(&address, &token, |challenge| {
            let (owner_public, owner_proof) = owner_material("book-r", challenge);
            sync_request(
                &token,
                challenge,
                "book-r",
                "shared",
                Some((&owner_public, &owner_proof)),
                Some(owner),
                None,
                Vec::new(),
                0,
            )
        });
        assert!(created.ok, "{}", created.error);

        let (viewer_secret, viewer_public) = keypair();
        let viewer = owner_capability(
            "book-r",
            "user-v",
            "device-v",
            &viewer_public,
            ROLE_VIEWER,
            1,
            1,
            &viewer_secret,
        );
        let rejected = sync_call(&address, &token, |challenge| {
            sync_request(
                &token,
                challenge,
                "book-r",
                "shared",
                None,
                Some(viewer),
                Some(sample_package("book-r", "device-v")),
                Vec::new(),
                0,
            )
        });
        assert!(!rejected.ok);
        assert_eq!(rejected.code, "forbidden");
    }
}
