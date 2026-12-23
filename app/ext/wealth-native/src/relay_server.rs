//! The relay server, embedded in the native module and shipped as the
//! `wealth-relay` binary. A reverse proxy in front of it does TLS. An exchange
//! is two requests: `/v1/challenge` checks the token and gives a challenge,
//! `/v1/sync` carries the proofs over it and the packages. The relay never
//! receives a plaintext amount, note, account or category name; it validates
//! the envelopes, stores the sealed bytes and routes them to another device.
//!
//! Anyone may use it, so nothing a stranger sends may cost more than its
//! limits: `Clients` counts per address, `Budget` holds the memory.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::{BufReader, Write};
use std::net::{IpAddr, Ipv6Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::ledger::hex;
use crate::relay_http::{self, Head, Timed};
use crate::relay_proto::{
    self, CHALLENGE_HEADER, CHALLENGE_PATH, FREE_BYTES, FREE_DEVICES, FREE_RETENTION_DAYS,
    MAX_REQUEST_BYTES, ROLE_OWNER, ROLE_VIEWER, RelayCapability, RelayHello, RelayKeyPackage,
    RelayOwnerProof, RelayPackage, RelayReply, RelaySyncRequest, SYNC_PATH, TOKEN_HEADER,
};

/// Connections at once, in all and for one address.
const MAX_CONNECTIONS: usize = 512;
const MAX_CLIENT_CONNECTIONS: usize = 32;
/// Request and reply bodies in memory at once, in all and for one address.
const MAX_HELD_BYTES: usize = 160 * 1024 * 1024;
const MAX_CLIENT_HELD_BYTES: usize = 64 * 1024 * 1024;
/// What one address may do.
const CLIENT_REQUESTS_PER_MINUTE: u64 = 600;
const CLIENT_MAILBOXES_PER_DAY: u64 = 100;
/// How often what one address may upload in a day fills a token's quota.
const CLIENT_QUOTAS_PER_DAY: u64 = 2;

const HEAD_TIME: Duration = Duration::from_secs(10);
const BODY_TIME: Duration = Duration::from_secs(5 * 60);
const CHALLENGE_SECS: u64 = 120;
const MAX_HELLO_BYTES: usize = 4 * 1024;

/// Packages in one reply; the rest follows in the next one.
const PAGE_BYTES: u64 = 16 * 1024 * 1024;
/// A device sends everything again long before this many.
const MAX_DEVICE_PACKAGES: usize = 1000;
const MAX_KEY_PACKAGES: usize = 200;
const MAX_FILES: usize = 20_000;
const MAX_ASKED_FILES: usize = 1000;
const MAX_ID_LEN: usize = 200;
/// What an attachment counts for besides its bytes.
const FILE_OVERHEAD: u64 = 256;

const HOUR: u64 = 60 * 60;
const DAY: u64 = 24 * HOUR;

/// The relay's limits. The defaults are the free quota: 1 GiB of ciphertext,
/// a 30-day offline queue and ten publishing devices per book.
#[derive(Debug, Clone)]
pub struct RelayConfig {
    pub listen: String,
    pub data_dir: Option<PathBuf>,
    pub official: bool,
    pub max_bytes: u64,
    /// All tokens together: the disk this relay may fill.
    pub max_total_bytes: u64,
    pub retention_days: u64,
    pub max_devices: u64,
    pub rate_limit_per_min: u64,
    pub invite_code: String,
    /// The header the reverse proxy names the client's address in; empty for
    /// the last `X-Forwarded-For` entry.
    pub client_ip_header: String,
}

impl Default for RelayConfig {
    fn default() -> Self {
        Self {
            listen: "127.0.0.1:8787".into(),
            data_dir: None,
            official: false,
            max_bytes: FREE_BYTES,
            max_total_bytes: 20 * 1024 * 1024 * 1024,
            retention_days: FREE_RETENTION_DAYS,
            max_devices: FREE_DEVICES,
            rate_limit_per_min: 120,
            invite_code: String::new(),
            client_ip_header: String::new(),
        }
    }
}

/// Sealed bytes, apart from the state so that stays small: files in the data
/// folder, or in memory without one.
struct Blobs {
    dir: Option<PathBuf>,
    memory: Mutex<HashMap<String, String>>,
}

impl Blobs {
    fn path(dir: &Path, name: &str) -> PathBuf {
        dir.join("files").join(hex(&Sha256::digest(name.as_bytes())))
    }

    fn put(&self, name: &str, sealed: &str) -> Result<(), String> {
        let Some(dir) = &self.dir else {
            lock(&self.memory).insert(name.into(), sealed.into());
            return Ok(());
        };
        write_durably(&Self::path(dir, name), sealed)
    }

    fn get(&self, name: &str) -> Option<String> {
        match &self.dir {
            Some(dir) => fs::read_to_string(Self::path(dir, name)).ok(),
            None => lock(&self.memory).get(name).cloned(),
        }
    }

    fn remove(&self, name: &str) {
        match &self.dir {
            Some(dir) => drop(fs::remove_file(Self::path(dir, name))),
            None => drop(lock(&self.memory).remove(name)),
        }
    }

    /// Deletes what a crash left between a blob and the state naming it.
    fn sweep(&self, state: &State) {
        let Some(dir) = &self.dir else { return };
        let named: std::collections::HashSet<PathBuf> =
            state.books.iter().flat_map(|(id, record)| record.blobs(id)).map(|name| Self::path(dir, &name)).collect();
        for entry in fs::read_dir(dir.join("files")).into_iter().flatten().flatten() {
            if !named.contains(&entry.path()) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

fn write_durably(path: &Path, text: &str) -> Result<(), String> {
    let failed = |error: std::io::Error| format!("无法写入 relay 状态: {error}");
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("无法创建 relay 数据目录: {error}"))?;
    }
    let temporary = path.with_extension("tmp");
    let mut file = fs::File::create(&temporary).map_err(failed)?;
    file.write_all(text.as_bytes()).and_then(|_| file.sync_all()).map_err(failed)?;
    fs::rename(&temporary, path).map_err(|error| format!("无法替换 relay 状态: {error}"))
}

/// A package without its sealed bytes; those are the blob `seq` names.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Stored<T> {
    seq: u64,
    token: String,
    bytes: u64,
    /// By the relay's clock; the sender's may be wrong, or lie.
    received_at: u64,
    package: T,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredFile {
    token: String,
    bytes: u64,
    /// When it was last uploaded or asked about, to the hour.
    used_at: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct BookRecord {
    /// Random, made with the record.
    id: String,
    mode: String,
    owner_public_key: String,
    owner_token: String,
    acl_rev: i64,
    epoch: i64,
    seq: u64,
    /// To the hour.
    updated_at: u64,
    /// Each device's packages, every one continuing the one before it.
    packages: BTreeMap<String, Vec<Stored<RelayPackage>>>,
    keys: BTreeMap<String, Stored<RelayKeyPackage>>,
    files: BTreeMap<String, StoredFile>,
}

impl BookRecord {
    fn package_blob(&self, seq: u64) -> String {
        format!("package/{}/{seq}", self.id)
    }

    fn blobs(&self, book_id: &str) -> Vec<String> {
        let packages = self.packages.values().flatten().map(|stored| stored.seq);
        let keys = self.keys.values().map(|stored| stored.seq);
        let files = self.files.keys().map(|id| file_blob(book_id, id));
        packages.chain(keys).map(|seq| self.package_blob(seq)).chain(files).collect()
    }
}

fn file_blob(book_id: &str, id: &str) -> String {
    format!("{book_id}|{id}")
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct State {
    /// The bytes each token's uploads take.
    #[serde(default)]
    tokens: BTreeMap<String, u64>,
    #[serde(default)]
    books: BTreeMap<String, BookRecord>,
    #[serde(skip)]
    pruned_at: u64,
}

impl State {
    fn charge(&mut self, token: &str, delta: i64) {
        let bytes = self.tokens.entry(token.into()).or_default();
        *bytes = bytes.saturating_add_signed(delta);
        if *bytes == 0 {
            self.tokens.remove(token);
        }
    }
}

/// One address, or one IPv6 network, and what it did lately.
#[derive(Default)]
struct Client {
    connections: usize,
    held: usize,
    minute: u64,
    requests: u64,
    day: u64,
    mailboxes: u64,
    uploaded: u64,
}

struct SharedState {
    state: Mutex<State>,
    blobs: Blobs,
    clients: Mutex<HashMap<IpAddr, Client>>,
    /// Requests of each token in the current minute.
    rates: Mutex<(u64, HashMap<String, u64>)>,
    connections: AtomicUsize,
    held: AtomicUsize,
    /// Marks the challenges this process gave.
    secret: [u8; 32],
    config: RelayConfig,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// A connection's share of the limits, given back when it ends.
struct Visit {
    shared: Arc<SharedState>,
    /// `None` when the address is not known: behind a proxy that does not say,
    /// or on a private network. Only the limits for all apply then.
    client: Option<IpAddr>,
    held: usize,
}

impl Visit {
    fn new(shared: &Arc<SharedState>) -> Option<Self> {
        let open = shared.connections.fetch_add(1, Ordering::Relaxed);
        let visit = Self { shared: shared.clone(), client: None, held: 0 };
        (open < MAX_CONNECTIONS).then_some(visit)
    }

    fn with<R>(&self, act: impl FnOnce(&mut Client) -> R) -> Option<R> {
        self.client.map(|ip| act(lock(&self.shared.clients).entry(ip).or_default()))
    }

    /// Whether this address may have one more connection.
    fn belongs_to(&mut self, ip: IpAddr) -> bool {
        if self.client.is_some() {
            return true;
        }
        self.client = Some(match ip.to_canonical() {
            IpAddr::V6(ip) => {
                let [a, b, c, d, ..] = ip.segments();
                IpAddr::V6(Ipv6Addr::new(a, b, c, d, 0, 0, 0, 0))
            }
            ip => ip,
        });
        self.with(|client| {
            client.connections += 1;
            client.connections <= MAX_CLIENT_CONNECTIONS
        })
        .unwrap_or(true)
    }

    fn may_request(&self, now: u64) -> bool {
        self.with(|client| {
            if client.minute != now / 60 {
                (client.minute, client.requests) = (now / 60, 0);
            }
            client.requests += 1;
            client.requests <= CLIENT_REQUESTS_PER_MINUTE
        })
        .unwrap_or(true)
    }

    /// Whether this address may still make a mailbox and upload as much today.
    fn may_store(&self, now: u64, mailboxes: u64, bytes: u64) -> bool {
        let most = self.shared.config.max_bytes.saturating_mul(CLIENT_QUOTAS_PER_DAY);
        self.with(|client| {
            if client.day != now / DAY {
                (client.day, client.mailboxes, client.uploaded) = (now / DAY, 0, 0);
            }
            let fits = client.mailboxes + mailboxes <= CLIENT_MAILBOXES_PER_DAY
                && client.uploaded.saturating_add(bytes) <= most;
            if fits {
                client.mailboxes += mailboxes;
                client.uploaded += bytes;
            }
            fits
        })
        .unwrap_or(true)
    }

    /// Takes `bytes` of the memory for bodies until this ends.
    fn hold(&mut self, bytes: usize) -> bool {
        self.held += bytes;
        let all = self.shared.held.fetch_add(bytes, Ordering::Relaxed) + bytes;
        let own = self.with(|client| {
            client.held += bytes;
            client.held
        });
        all <= MAX_HELD_BYTES && own.unwrap_or(0) <= MAX_CLIENT_HELD_BYTES
    }
}

impl Drop for Visit {
    fn drop(&mut self) {
        self.shared.connections.fetch_sub(1, Ordering::Relaxed);
        self.shared.held.fetch_sub(self.held, Ordering::Relaxed);
        self.with(|client| {
            client.connections -= 1;
            client.held -= self.held;
        });
    }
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
        let blobs = Blobs { dir: config.data_dir.clone(), memory: Mutex::default() };
        blobs.sweep(&state);
        let listener = TcpListener::bind(&config.listen)
            .map_err(|error| format!("无法监听 {}: {error}", config.listen))?;
        let address = listener.local_addr().map_err(|error| error.to_string())?;
        Ok(Self {
            listener,
            shared: Arc::new(SharedState {
                state: Mutex::new(state),
                blobs,
                clients: Mutex::default(),
                rates: Mutex::default(),
                connections: AtomicUsize::new(0),
                held: AtomicUsize::new(0),
                secret: relay_proto::random_secret()?,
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
            // Out of file descriptors, or the client is gone: the next may do.
            let Ok(stream) = incoming else {
                thread::sleep(Duration::from_millis(50));
                continue;
            };
            let Some(visit) = Visit::new(&self.shared) else {
                continue;
            };
            // Without a thread to spare the connection just closes.
            let _ = thread::Builder::new().spawn(move || handle_connection(visit, stream));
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

fn save_state(shared: &SharedState, state: &State) -> Result<(), String> {
    let Some(dir) = shared.config.data_dir.as_deref() else {
        return Ok(());
    };
    let text = serde_json::to_string(state).map_err(|error| error.to_string())?;
    write_durably(&dir.join("relay-state.json"), &text)
}

/// Who asks, as far as it can be told. Only a peer on a private network, that
/// is the reverse proxy, is believed about it.
fn client_of(peer: IpAddr, head: &Head, config: &RelayConfig) -> Option<IpAddr> {
    if !relay_http::private(peer) {
        return Some(peer);
    }
    let name = config.client_ip_header.to_ascii_lowercase();
    let named = head.header(if name.is_empty() { "x-forwarded-for" } else { &name });
    let last = named.rsplit(',').next().unwrap_or_default().trim();
    last.parse().ok().filter(|ip| !relay_http::private(*ip))
}

fn handle_connection(mut visit: Visit, stream: TcpStream) {
    let Ok(peer) = stream.peer_addr() else { return };
    if !relay_http::private(peer.ip()) && !visit.belongs_to(peer.ip()) {
        return;
    }
    let mut reader = BufReader::new(Timed::new(stream, HEAD_TIME));
    let Some(head) = relay_http::read_head(&mut reader) else { return };
    let client = client_of(peer.ip(), &head, &visit.shared.config);
    let busy = client.is_some_and(|ip| !visit.belongs_to(ip));
    let answer = if head.method == "GET" && head.path.ends_with("/health") {
        Err(200)
    } else if busy || !visit.may_request(relay_proto::now_secs()) {
        Ok(refuse("rate_limited", "relay 请求过于频繁，请稍后再试"))
    } else if head.method != "POST" {
        Err(404)
    } else if head.path.ends_with(CHALLENGE_PATH) {
        relay_http::read_body(&mut reader, &head, MAX_HELLO_BYTES, |bytes| visit.hold(bytes))
            .map(|body| challenge(&visit.shared, &body))
    } else if head.path.ends_with(SYNC_PATH) {
        receive(&mut visit, &mut reader, &head)
    } else {
        Err(404)
    };
    let (status, kind, body) = match answer {
        Ok(reply) => match serde_json::to_vec(&reply) {
            Ok(body) => (200, "application/json", body),
            Err(_) => (500, "text/plain", Vec::new()),
        },
        Err(status) => {
            let text = if status == 200 { "ok" } else { "refused" };
            (status, "text/plain", text.as_bytes().to_vec())
        }
    };
    let stream = reader.get_mut();
    stream.until = Instant::now() + if body.len() > 4096 { BODY_TIME } else { HEAD_TIME };
    let _ = relay_http::write_reply(stream, status, kind, &body);
}

fn refuse(code: &str, error: &str) -> RelayReply {
    RelayReply { code: code.into(), error: error.into(), ..Default::default() }
}

fn challenge(shared: &SharedState, body: &[u8]) -> RelayReply {
    let Ok(hello) = serde_json::from_slice::<RelayHello>(body) else {
        return refuse("bad_request", "relay 请求不是有效的 JSON");
    };
    if !valid_token(&hello.token) {
        return refuse("token_invalid", "relay 令牌无效：需要 256 位随机令牌");
    }
    let config = &shared.config;
    if !config.invite_code.is_empty() && hello.invite != config.invite_code {
        return refuse("token_invalid", "relay 邀请码无效，无法注册匿名令牌");
    }
    let Ok(nonce) = relay_proto::random_id() else {
        return refuse("internal", "no secure randomness");
    };
    let time = relay_proto::now_secs();
    let mark = challenge_mark(shared, time, &nonce, &token_hash(&hello.token));
    RelayReply {
        ok: true,
        challenge: format!("{time}.{nonce}.{mark}"),
        provider: if config.official { "official" } else { "self-hosted" }.into(),
        quota_bytes: config.max_bytes,
        retention_days: config.retention_days,
        max_devices: config.max_devices,
        ..Default::default()
    }
}

/// Only this process can make it, so a challenge needs no memory until it
/// comes back.
fn challenge_mark(shared: &SharedState, time: u64, nonce: &str, token_hash: &str) -> String {
    let inner = Sha256::digest(format!("{time}.{nonce}.{token_hash}").as_bytes());
    let mut hasher = Sha256::new();
    hasher.update(shared.secret);
    hasher.update(inner);
    hex(&hasher.finalize())
}

fn challenge_holds(shared: &SharedState, challenge: &str, token_hash: &str) -> bool {
    let mut parts = challenge.split('.');
    let (Some(time), Some(nonce), Some(mark), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    let Ok(time) = time.parse::<u64>() else { return false };
    let age = relay_proto::now_secs().saturating_sub(time);
    age <= CHALLENGE_SECS && mark == challenge_mark(shared, time, nonce, token_hash)
}

fn receive(
    visit: &mut Visit,
    reader: &mut BufReader<Timed>,
    head: &Head,
) -> Result<RelayReply, u16> {
    let shared = visit.shared.clone();
    let token = head.header(TOKEN_HEADER);
    let challenge = head.header(CHALLENGE_HEADER);
    let token_hash = token_hash(token);
    if !valid_token(token) || !challenge_holds(&shared, challenge, &token_hash) {
        return Ok(refuse("bad_request", "relay challenge 不匹配"));
    }
    if !token_may_request(&shared, &token_hash) {
        return Ok(refuse("rate_limited", "relay 请求过于频繁，请稍后再试"));
    }
    reader.get_mut().until = Instant::now() + BODY_TIME;
    let body =
        relay_http::read_body(reader, head, MAX_REQUEST_BYTES as usize, |bytes| visit.hold(bytes))?;
    let Ok(request) = serde_json::from_slice::<RelaySyncRequest>(&body) else {
        return Ok(refuse("bad_request", "relay 同步请求不是有效的 JSON"));
    };
    drop(body);
    Ok(sync(visit, &token_hash, challenge, request).unwrap_or_else(|(code, error)| {
        if code == "internal" {
            // The disk, never what was sent.
            eprintln!("relay: {error}");
        }
        refuse(&code, &error)
    }))
}

fn token_may_request(shared: &SharedState, token_hash: &str) -> bool {
    let minute = relay_proto::now_secs() / 60;
    let mut rates = lock(&shared.rates);
    if rates.0 != minute {
        *rates = (minute, HashMap::new());
        lock(&shared.clients).retain(|_, client| client.connections > 0 || client.day == minute * 60 / DAY);
    }
    let count = rates.1.entry(token_hash.into()).or_default();
    *count += 1;
    *count <= shared.config.rate_limit_per_min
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

fn error<T>(code: &str, message: &str) -> Result<T, RelayError> {
    Err((code.into(), message.into()))
}

/// Sizes and names a sender chooses, before any of it is kept.
fn check_shape(request: &RelaySyncRequest) -> Result<(), RelayError> {
    let short = |texts: &[&str]| texts.iter().all(|text| text.len() <= MAX_ID_LEN);
    let mailbox = &request.book_id;
    let personal = mailbox.strip_prefix("dev-").unwrap_or(mailbox);
    let named = match request.mode.as_str() {
        "shared" => short(&[mailbox]),
        "personal" => valid_token(personal),
        _ => return error("bad_request", "relay 账本模式无效"),
    };
    let package = request.package.as_ref().is_none_or(|package| {
        package.v == 2
            && package.book_id == *mailbox
            && short(&[&package.id, &package.base, &package.device_id, &package.key_id])
    });
    if !named || !package {
        return error("bad_request", "relay 密文头与账本不匹配");
    }
    let keys = request.key_packages.iter().all(|package| {
        package.v == 1
            && package.book_id == *mailbox
            && short(&[&package.id, &package.target_user_id, &package.key_id])
    });
    if !keys || request.key_packages.len() > MAX_KEY_PACKAGES {
        return error("bad_request", "relay 密钥包头无效");
    }
    let file_id = |id: &str| id.len() == 64 && id.bytes().all(|byte| byte.is_ascii_hexdigit());
    if request.files.put.as_ref().is_some_and(|file| !file_id(&file.id))
        || request.files.ask.len() > MAX_ASKED_FILES
    {
        return error("bad_request", "relay 附件标识无效");
    }
    Ok(())
}

/// Whoever may not do this changes nothing: the mailbox is worked on as a copy
/// that takes its place only at the end.
fn sync(
    visit: &mut Visit,
    token_hash: &str,
    challenge: &str,
    mut request: RelaySyncRequest,
) -> Result<RelayReply, RelayError> {
    check_shape(&request)?;
    let shared = visit.shared.clone();
    let config = &shared.config;
    let now = relay_proto::now_secs();
    let hour = now / HOUR * HOUR;
    let mut state = lock(&shared.state);
    // Before the quota: what expired no longer counts.
    if now.saturating_sub(state.pruned_at) > HOUR / 6 {
        state.pruned_at = now;
        let cutoff = now.saturating_sub(config.retention_days.saturating_mul(DAY));
        let expired = prune(&mut state, cutoff);
        save_state(&shared, &state).map_err(|error| ("internal".to_string(), error))?;
        for name in expired {
            shared.blobs.remove(&name);
        }
    }
    let (mut dirty, mut dropped) = (false, Vec::new());

    let known = state.books.get(&request.book_id).cloned();
    let existing = known.is_some();
    let mut record = match known {
        Some(record) => record,
        None => BookRecord {
            id: relay_proto::random_id().map_err(|error| ("internal".to_string(), error))?,
            mode: request.mode.clone(),
            ..Default::default()
        },
    };
    if record.mode != request.mode {
        return error("book_conflict", "relay 账本模式与已有记录不一致");
    }
    let mut role = ROLE_OWNER.to_string();
    if request.mode == "shared" {
        if !existing {
            register_owner(&mut record, challenge, &request)?;
        } else if !request.owner_public_key.is_empty()
            && request.owner_public_key != record.owner_public_key
        {
            return error("capability_invalid", "relay 账本的所有者公钥不一致");
        }
        let Some(capability) = request.capability.as_ref() else {
            return error("capability_invalid", "共享账本 relay 需要 Owner 签名的 capability");
        };
        verify_shared(&record, capability, &request, challenge, now)?;
        role = capability.body.role.clone();
        if role == ROLE_OWNER {
            dirty |= record.acl_rev < capability.body.acl_rev || record.epoch < capability.body.epoch;
            record.acl_rev = record.acl_rev.max(capability.body.acl_rev);
            record.epoch = record.epoch.max(capability.body.epoch);
        }
    } else if !existing {
        record.owner_token = token_hash.into();
    } else if record.owner_token != token_hash {
        return error("forbidden", "这个 relay 邮箱属于另一个匿名令牌");
    }

    let requester = request
        .proof
        .as_ref()
        .map(|proof| proof.device_id.clone())
        .or(request.package.as_ref().map(|package| package.device_id.clone()))
        .unwrap_or_default();
    let mut charges: BTreeMap<String, i64> = BTreeMap::new();
    let mut blobs: Vec<(String, String)> = Vec::new();
    let mut uploaded = 0;
    if role == ROLE_VIEWER && (request.package.is_some() || request.files.put.is_some()) {
        return error("forbidden", "只读成员不能向 relay 上传");
    }
    if let Some(mut package) = request.package.take() {
        let bytes = relay_proto::package_bytes(&package);
        let whole = package.base.is_empty();
        let devices = record.packages.len() as u64;
        let sent = record.packages.entry(package.device_id.clone()).or_default();
        if sent.is_empty() && whole && devices >= config.max_devices {
            return Err((
                "quota_exceeded".into(),
                format!("免费额度最多 {} 台设备", config.max_devices),
            ));
        }
        let continues = sent.last().is_some_and(|last| last.package.id == package.base)
            && sent.len() < MAX_DEVICE_PACKAGES;
        if !whole && !continues {
            return error("base_missing", "relay 没有上一个同步包，需要重新上传全部内容");
        }
        if whole {
            for old in std::mem::take(sent) {
                *charges.entry(old.token).or_default() -= old.bytes as i64;
                dropped.push(format!("package/{}/{}", record.id, old.seq));
            }
        }
        *charges.entry(token_hash.into()).or_default() += bytes as i64;
        uploaded += bytes;
        record.seq += 1;
        let sealed = std::mem::take(&mut package.sealed);
        blobs.push((format!("package/{}/{}", record.id, record.seq), sealed));
        sent.push(Stored {
            seq: record.seq,
            token: token_hash.into(),
            bytes,
            received_at: now,
            package,
        });
    }

    if !request.key_packages.is_empty() && (request.mode != "shared" || role != ROLE_OWNER) {
        return error("forbidden", "只有所有者能发布密钥包");
    }
    for mut package in std::mem::take(&mut request.key_packages) {
        let bytes = relay_proto::key_package_bytes(&package);
        *charges.entry(token_hash.into()).or_default() += bytes as i64;
        uploaded += bytes;
        record.seq += 1;
        let sealed = std::mem::take(&mut package.sealed);
        blobs.push((record.package_blob(record.seq), sealed));
        let target = package.target_user_id.clone();
        let stored = Stored {
            seq: record.seq,
            token: token_hash.into(),
            bytes,
            received_at: now,
            package,
        };
        if let Some(old) = record.keys.insert(target, stored) {
            *charges.entry(old.token.clone()).or_default() -= old.bytes as i64;
            dropped.push(record.package_blob(old.seq));
        }
    }
    if record.keys.len() > MAX_KEY_PACKAGES {
        return error("quota_exceeded", "relay 密钥包过多");
    }

    if let Some(file) = request.files.put.take().filter(|file| !record.files.contains_key(&file.id)) {
        let bytes = file.sealed.len() as u64 + FILE_OVERHEAD;
        *charges.entry(token_hash.into()).or_default() += bytes as i64;
        uploaded += bytes;
        if record.files.len() >= MAX_FILES {
            return error("quota_exceeded", "relay 附件过多");
        }
        blobs.push((file_blob(&request.book_id, &file.id), file.sealed));
        record
            .files
            .insert(file.id, StoredFile { token: token_hash.into(), bytes, used_at: hour });
    }

    // Each token pays for the bytes it uploaded. A replacement moves the
    // charge from the old uploader to the new one.
    let own = charges.get(token_hash).copied().unwrap_or(0);
    let usage = state.tokens.get(token_hash).copied().unwrap_or(0);
    if own > 0 && usage.saturating_add_signed(own) > config.max_bytes {
        return error("quota_exceeded", "relay 免费额度已满，新密文暂停上传；直连仍然可用");
    }
    let total: u64 = state.tokens.values().sum();
    if uploaded > 0 && total.saturating_add(uploaded) > config.max_total_bytes {
        return error("quota_exceeded", "relay 存储空间已满，新密文暂停上传；直连仍然可用");
    }

    let mut file_ids = Vec::new();
    for id in &request.files.ask {
        if let Some(stored) = record.files.get_mut(id) {
            dirty |= stored.used_at != hour;
            stored.used_at = hour;
            file_ids.push(id.clone());
        }
    }

    // What the reply carries: whole packages, as many as fit.
    let mut waiting: Vec<&Stored<RelayPackage>> = record
        .packages
        .values()
        .flatten()
        .filter(|stored| stored.seq > request.after && stored.package.device_id != requester)
        .collect();
    waiting.sort_by_key(|stored| stored.seq);
    let mut size = 0;
    let fits = waiting
        .iter()
        .take_while(|stored| {
            let first = size == 0;
            size += stored.bytes;
            first || size <= PAGE_BYTES
        })
        .count();
    let more = fits < waiting.len();
    waiting.truncate(fits);
    let cursor = match waiting.last() {
        Some(last) if more => last.seq,
        _ => record.seq,
    };
    let keys: Vec<&Stored<RelayKeyPackage>> =
        record.keys.values().filter(|stored| stored.seq > request.after).collect();
    let file = record.files.get(&request.files.get);
    let size = waiting.iter().map(|stored| stored.bytes).sum::<u64>()
        + keys.iter().map(|stored| stored.bytes).sum::<u64>()
        + file.map_or(0, |file| file.bytes);
    if !visit.hold(size as usize) {
        return error("rate_limited", "relay 正忙，请稍后再试");
    }
    if !visit.may_store(now, u64::from(!existing), uploaded) {
        return error("rate_limited", "这个网络今天上传得太多，请明天再试");
    }

    // Nothing is refused from here on.
    for (name, sealed) in &blobs {
        shared.blobs.put(name, sealed).map_err(|error| ("internal".to_string(), error))?;
    }
    let blob = |seq: u64| shared.blobs.get(&record.package_blob(seq));
    let packages = waiting
        .iter()
        .filter_map(|stored| {
            Some(RelayPackage { sealed: blob(stored.seq)?, ..stored.package.clone() })
        })
        .collect();
    let key_packages = keys
        .iter()
        .filter_map(|stored| {
            Some(RelayKeyPackage { sealed: blob(stored.seq)?, ..stored.package.clone() })
        })
        .collect();
    let file = file.and_then(|_| {
        let id = request.files.get.clone();
        let sealed = shared.blobs.get(&file_blob(&request.book_id, &id))?;
        Some(relay_proto::RelayFile { id, sealed })
    });
    let devices = record.packages.len() as u64;
    let mailbox = record.id.clone();
    dirty |= !existing || !blobs.is_empty() || record.updated_at != hour;
    record.updated_at = hour;
    for (token, delta) in charges {
        state.charge(&token, delta);
    }
    state.books.insert(request.book_id.clone(), record);
    if dirty {
        save_state(&shared, &state).map_err(|error| ("internal".to_string(), error))?;
    }
    // Only now does nothing on the disk name them.
    for name in dropped {
        shared.blobs.remove(&name);
    }
    Ok(RelayReply {
        ok: true,
        cursor,
        more,
        mailbox,
        packages,
        key_packages,
        file_ids,
        file,
        usage_bytes: state.tokens.get(token_hash).copied().unwrap_or(0),
        devices,
        quota_bytes: config.max_bytes,
        retention_days: config.retention_days,
        max_devices: config.max_devices,
        ..Default::default()
    })
}

/// A new shared mailbox. Its name says whose it is, so nobody else can take it.
fn register_owner(
    record: &mut BookRecord,
    challenge: &str,
    request: &RelaySyncRequest,
) -> Result<(), RelayError> {
    let owner = request.capability.as_ref().is_some_and(|cap| cap.body.role == ROLE_OWNER);
    if request.owner_public_key.is_empty() || request.owner_proof.is_empty() || !owner {
        return error("capability_invalid", "共享账本首次使用 relay 需要所有者签名");
    }
    let proof = RelayOwnerProof {
        book_id: request.book_id.clone(),
        public_key: request.owner_public_key.clone(),
        challenge: challenge.into(),
        signature: request.owner_proof.clone(),
    };
    if !relay_proto::mailbox_belongs_to(&request.book_id, &request.owner_public_key)
        || relay_proto::verify_owner_proof(&proof, challenge).is_err()
    {
        return error("capability_invalid", "所有者 relay 注册签名无效");
    }
    record.owner_public_key = request.owner_public_key.clone();
    Ok(())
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
    if stale
        && (request.package.is_some()
            || !request.key_packages.is_empty()
            || request.files.put.is_some())
    {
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
        &request.files,
    )
    .map_err(|error| ("bad_request".to_string(), error))?;
    relay_proto::verify_device_proof(proof, challenge, &payload_hash)
        .map_err(|_| ("capability_invalid".to_string(), "设备持有证明无效".into()))?;
    Ok(())
}

/// Forgets what nobody fetched since `cutoff`; returns the blobs to delete.
fn prune(state: &mut State, cutoff: u64) -> Vec<String> {
    let mut dropped = Vec::new();
    let mut refunds = Vec::new();
    state.books.retain(|book_id, record| {
        let before = record.blobs(book_id);
        record.files.retain(|_, stored| {
            let keep = stored.used_at >= cutoff;
            if !keep {
                refunds.push((stored.token.clone(), stored.bytes));
            }
            keep
        });
        // A device's packages build on each other, so they expire together.
        record.packages.retain(|_, packages| {
            let keep = packages.last().is_some_and(|stored| stored.received_at >= cutoff);
            if !keep {
                refunds.extend(packages.iter().map(|stored| (stored.token.clone(), stored.bytes)));
            }
            keep
        });
        record.keys.retain(|_, stored| {
            let keep = stored.received_at >= cutoff;
            if !keep {
                refunds.push((stored.token.clone(), stored.bytes));
            }
            keep
        });
        let after: std::collections::HashSet<String> = record.blobs(book_id).into_iter().collect();
        dropped.extend(before.into_iter().filter(|name| !after.contains(name)));
        !after.is_empty() || record.updated_at >= cutoff
    });
    for (token, bytes) in refunds {
        state.charge(&token, -(bytes as i64));
    }
    dropped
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

    const MAILBOX: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn start(mut config: RelayConfig) -> String {
        config.listen = "127.0.0.1:0".into();
        let server = RelayServer::bind(config).unwrap();
        let address = server.address();
        thread::spawn(move || server.serve());
        address
    }

    fn post(address: &str, path: &str, headers: [(&str, &str); 2], body: &impl Serialize) -> RelayReply {
        let mut request = ureq::post(format!("http://{address}{path}"));
        for (name, value) in headers {
            request = request.header(name, value);
        }
        let mut response = request.send(&serde_json::to_vec(body).unwrap()[..]).unwrap();
        let body = response.body_mut().with_config().limit(64 * 1024 * 1024).read_to_vec();
        serde_json::from_slice(&body.unwrap()).unwrap()
    }

    fn sync_call(
        address: &str,
        token: &str,
        make: impl FnOnce(&str) -> RelaySyncRequest,
    ) -> RelayReply {
        let reply = hello(address, token);
        if !reply.ok {
            return reply;
        }
        let headers = [(TOKEN_HEADER, token), (CHALLENGE_HEADER, reply.challenge.as_str())];
        post(address, SYNC_PATH, headers, &make(&reply.challenge))
    }

    /// The mailbox of a shared book whose owner has `keypair`.
    fn shared(book_id: &str) -> String {
        let key = SigningKey::from_slice(&keypair().0).unwrap();
        relay_proto::shared_mailbox(&crate::ledger::user_id_for(key.verifying_key()), book_id)
    }

    fn keypair() -> ([u8; 32], String) {
        let secret = [4u8; 32];
        let signing = SigningKey::from_slice(&secret).unwrap();
        let public = base64_encode(signing.verifying_key().to_sec1_point(false).as_bytes());
        (secret, public)
    }

    fn hello(address: &str, token: &str) -> RelayReply {
        let hello = RelayHello { token: token.into(), invite: String::new() };
        post(address, CHALLENGE_PATH, [("a", "b"), ("c", "d")], &hello)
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
            files: Default::default(),
        };
        let payload_hash =
            relay_proto::sync_target_hash(
                request.package.as_ref(),
                &request.key_packages,
                after,
                &request.files,
            )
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
                update: "998877".into(),
                signatures: String::new(),
            },
            &[7u8; 32],
            book_id,
            device_id,
            1,
            "key-1",
            "",
        )
        .unwrap()
    }

    #[test]
    fn shared_relay_verifies_capabilities_and_stores_only_ciphertext() {
        let address = start(RelayConfig::default());
        let token = "a".repeat(64);
        let (secret, public) = keypair();
        let capability = owner_capability(
            &shared("book-shared"),
            "user-a",
            "device-a",
            &public,
            ROLE_OWNER,
            1,
            1,
            &secret,
        );
        let reply = sync_call(&address, &token, |challenge| {
            let (owner_public, owner_proof) = owner_material(&shared("book-shared"), challenge);
            sync_request(
                challenge,
                &shared("book-shared"),
                "shared",
                Some((&owner_public, &owner_proof)),
                Some(capability.clone()),
                Some(sample_package(&shared("book-shared"), "device-a")),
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
            &shared("book-shared"),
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
                challenge,
                &shared("book-shared"),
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
                challenge,
                &shared("book-shared"),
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
            &shared("book-disk"), "user-a", "device-a", &public, ROLE_OWNER, 1, 1, &secret,
        );
        let published = sync_call(&address, &token, |challenge| {
            let (owner_public, owner_proof) = owner_material(&shared("book-disk"), challenge);
            sync_request(
                challenge,
                &shared("book-disk"),
                "shared",
                Some((&owner_public, &owner_proof)),
                Some(capability),
                Some(sample_package(&shared("book-disk"), "device-a")),
                Vec::new(),
                0,
            )
        });
        assert!(published.ok, "{:?}", published.error);

        // The relay persists only the sealed package. Its amount, 998877, must
        // not appear in the state file that an operator or a backup can read.
        let state = std::fs::read_to_string(dir.join("relay-state.json")).unwrap();
        let blobs: Vec<String> = std::fs::read_dir(dir.join("files"))
            .unwrap()
            .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
            .collect();
        assert_eq!(blobs.len(), 1);
        for text in blobs.iter().chain([&state]) {
            assert!(!text.contains("998877"), "a plaintext amount reached the relay's disk");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_devices_packages_build_on_each_other_until_it_sends_everything() {
        let address = start(RelayConfig::default());
        let token = "c".repeat(64);
        let send = |device: &str, base: &str| {
            let mut package = sample_package(MAILBOX, device);
            package.base = base.into();
            let id = package.id.clone();
            let reply = sync_call(&address, &token, |challenge| {
                let package = Some(package);
                sync_request(challenge, MAILBOX, "personal", None, None, package, vec![], 0)
            });
            (id, reply)
        };
        let (first, reply) = send("device-a", "");
        assert!(reply.ok);
        let (second, reply) = send("device-a", &first);
        assert!(reply.ok);
        // Only the last package can be continued.
        for base in [first.as_str(), "unknown"] {
            assert_eq!(send("device-a", base).1.code, "base_missing");
        }
        assert_eq!(send("device-b", &second).1.code, "base_missing");

        let (_, reply) = send("device-b", "");
        let ids: Vec<&str> = reply.packages.iter().map(|package| package.id.as_str()).collect();
        assert_eq!(ids, [first.as_str(), second.as_str()]);
        assert_eq!(reply.devices, 2);
        let used = reply.usage_bytes;

        let (whole, reply) = send("device-a", "");
        assert!(reply.usage_bytes < used);
        let (_, reply) = send("device-b", "");
        assert_eq!(reply.packages.len(), 1);
        assert_eq!(reply.packages[0].id, whole);
    }

    #[test]
    fn relay_queues_for_offline_devices_and_advances_the_cursor() {
        let address = start(RelayConfig::default());
        let token = "b".repeat(64);
        let (secret_a, public_a) = keypair();
        let cap_a = owner_capability(
            &shared("book-q"), "user-a", "device-a", &public_a, ROLE_OWNER, 1, 1, &secret_a,
        );
        let published = sync_call(&address, &token, |challenge| {
            let (owner_public, owner_proof) = owner_material(&shared("book-q"), challenge);
            sync_request(
                challenge,
                &shared("book-q"),
                "shared",
                Some((&owner_public, &owner_proof)),
                Some(cap_a),
                Some(sample_package(&shared("book-q"), "device-a")),
                Vec::new(),
                0,
            )
        });
        assert!(published.ok);

        let (secret_b, public_b) = keypair();
        let cap_b = owner_capability(
            &shared("book-q"), "user-a", "device-b", &public_b, ROLE_OWNER, 1, 1, &secret_b,
        );
        let fetched = sync_call(&address, &token, |challenge| {
            sync_request(
                challenge,
                &shared("book-q"),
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
                challenge,
                &shared("book-q"),
                "shared",
                None,
                Some(cap_b),
                Some(sample_package(&shared("book-q"), "device-b")),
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
        let send = |size: usize| {
            let mut package = sample_package(MAILBOX, "device-a");
            package.sealed = "A".repeat(size);
            sync_call(&address, &token, |challenge| {
                sync_request(challenge, MAILBOX, "personal", None, None, Some(package), vec![], 0)
            })
        };
        assert!(send(10).ok);
        assert_eq!(send(1200).code, "quota_exceeded");
        // Only two requests are allowed in the window.
        assert_eq!(send(10).code, "rate_limited");
    }

    /// Whoever only knows a mailbox can neither empty nor take it, and a
    /// refused upload leaves nothing behind.
    #[test]
    fn a_refused_request_changes_nothing() {
        let dir = std::env::temp_dir().join(format!("wealth-relay-refused-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let config = RelayConfig { data_dir: Some(dir.clone()), max_bytes: 3000, ..Default::default() };
        let address = start(config.clone());
        let (book, token) = (shared("book-x"), "a".repeat(64));
        let (secret, public) = keypair();
        let owner = |device: &str, package: Option<RelayPackage>| {
            let cap =
                owner_capability(&book, "user-a", device, &public, ROLE_OWNER, 1, 1, &secret);
            sync_call(&address, &token, |challenge| {
                let (key, proof) = owner_material(&book, challenge);
                let owner = Some((key.as_str(), proof.as_str()));
                sync_request(challenge, &book, "shared", owner, Some(cap), package, vec![], 0)
            })
        };
        assert!(owner("device-a", Some(sample_package(&book, "device-a"))).ok);
        let mut large = sample_package(&book, "device-b");
        large.sealed = "A".repeat(3000);
        assert_eq!(owner("device-b", Some(large)).code, "quota_exceeded");

        let stranger = "b".repeat(64);
        let ask = |mode: &str| {
            sync_call(&address, &stranger, |challenge| {
                sync_request(challenge, &book, mode, None, None, None, vec![], 0)
            })
        };
        assert_eq!(ask("shared").code, "capability_invalid");
        assert!(!ask("personal").ok);

        let other = [9u8; 32];
        let key = SigningKey::from_slice(&other).unwrap();
        let key = base64_encode(key.verifying_key().to_sec1_point(false).as_bytes());
        let free = shared("book-y");
        let taken = sync_call(&address, &stranger, |challenge| {
            let proof = relay_proto::owner_proof_bytes(&free, &key, challenge).unwrap();
            let proof = sign_bytes(&other, &proof).unwrap();
            let cap = owner_capability(&free, "user-b", "device-c", &key, ROLE_OWNER, 1, 1, &other);
            let owner = Some((key.as_str(), proof.as_str()));
            sync_request(challenge, &free, "shared", owner, Some(cap), None, vec![], 0)
        });
        assert_eq!(taken.code, "capability_invalid");

        let left = owner("reader", None);
        assert_eq!(left.packages.len(), 1);
        assert_eq!(left.devices, 1);
        // The same after a restart.
        assert_eq!(std::fs::read_dir(dir.join("files")).unwrap().count(), 1);
        let address = start(config);
        let cap = owner_capability(&book, "user-a", "reader", &public, ROLE_OWNER, 1, 1, &secret);
        let again = sync_call(&address, &token, |challenge| {
            sync_request(challenge, &book, "shared", None, Some(cap), None, vec![], 0)
        });
        assert_eq!(again.packages, left.packages);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_long_queue_comes_in_pages() {
        let address = start(RelayConfig::default());
        let token = "f".repeat(64);
        let mut base = String::new();
        for _ in 0..3 {
            let mut package = sample_package(MAILBOX, "device-a");
            package.sealed = "A".repeat(10 * 1024 * 1024);
            let id = package.id.clone();
            package.base = std::mem::replace(&mut base, id);
            let reply = sync_call(&address, &token, |challenge| {
                sync_request(challenge, MAILBOX, "personal", None, None, Some(package), vec![], 0)
            });
            assert!(reply.ok, "{}", reply.error);
        }
        let (mut after, mut got) = (0, 0);
        loop {
            let reply = sync_call(&address, &token, |challenge| {
                sync_request(challenge, MAILBOX, "personal", None, None, None, vec![], after)
            });
            assert_eq!(reply.packages.len(), 1);
            (after, got) = (reply.cursor, got + 1);
            if !reply.more {
                break;
            }
        }
        assert_eq!((after, got), (3, 3));
    }

    #[test]
    fn key_and_viewer_rules_are_enforced() {
        let address = start(RelayConfig::default());
        let token = "d".repeat(64);
        let (owner_secret, owner_device_public) = keypair();
        let owner = owner_capability(
            &shared("book-r"),
            "user-o",
            "device-o",
            &owner_device_public,
            ROLE_OWNER,
            1,
            1,
            &owner_secret,
        );
        let created = sync_call(&address, &token, |challenge| {
            let (owner_public, owner_proof) = owner_material(&shared("book-r"), challenge);
            sync_request(
                challenge,
                &shared("book-r"),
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
            &shared("book-r"),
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
                challenge,
                &shared("book-r"),
                "shared",
                None,
                Some(viewer),
                Some(sample_package(&shared("book-r"), "device-v")),
                Vec::new(),
                0,
            )
        });
        assert!(!rejected.ok);
        assert_eq!(rejected.code, "forbidden");
    }
}
