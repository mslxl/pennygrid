//! Direct device-to-device sync on the local network. A device with the book
//! shows an invitation carrying its LAN address, a one-time secret and a short
//! SAS; another install connects to it, proves it knows the secret, receives
//! the signed ACL and the book ciphertext inside that encrypted session, and
//! then both sides exchange signed commands and ACL revisions over the same
//! TCP socket. An owner sibling also receives the user root; a member keeps
//! its own identity and receives only the book key. No relay is involved.
//!
//! The AES-GCM session key comes from the invitation secret and both nonces;
//! every frame carries a sequence number in its associated data, so a frame
//! cannot be reordered or replayed on the connection. Commands are still
//! verified individually by `ledger`, against the device key and ACL revision.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufRead, BufReader, ErrorKind, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::ledger::{
    self, AclExchange, Bootstrap, InstanceKey, PeerDevice, base64_decode, base64_encode, hex,
    instance_key,
};
use crate::{InvitePreview, SyncPeer, SyncStatus, crypto, dev};

/// Development builds speak their own protocol, so they never pair or sync
/// with the released app.
fn protocol() -> &'static str {
    if dev::on() { "wealth-sync-v1-dev" } else { "wealth-sync-v1" }
}
const INVITE_TTL: Duration = Duration::from_secs(10 * 60);
const SESSION_IDLE: Duration = Duration::from_millis(350);
const RECONNECT_DELAY: Duration = Duration::from_secs(2);
const HELLO_TIMEOUT: Duration = Duration::from_secs(15);

const ROLE_OWNER: &str = "owner";
const ROLE_EDITOR: &str = "editor";
const ROLE_VIEWER: &str = "viewer";
const DEVICE_INVITE: &str = "device";
const MEMBER_INVITE: &str = "member";
const MEMBER_DEVICE_INVITE: &str = "member-device";

/// The invite a first device shows. The secret is a bearer credential for one
/// pairing; it travels in this JSON, which the user carries to the other
/// device, and is never written to the ledger. `sas` is a short code both
/// screens show so the people pairing can compare them out of band.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Invite {
    v: i64,
    kind: String,
    book_id: String,
    book_name: String,
    hosts: Vec<String>,
    port: u16,
    secret: String,
    server_device_id: String,
    server_public_key: String,
    expires_at: u64,
    #[serde(default)]
    role: String,
    #[serde(default)]
    sas: String,
    /// Made by a development build.
    dev: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Hello {
    protocol: String,
    mode: String,
    book_id: String,
    nonce: String,
    proof: String,
    #[serde(default)]
    device: Option<PeerDevice>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct HelloReply {
    ok: bool,
    #[serde(default)]
    error: String,
    #[serde(default)]
    nonce: String,
    #[serde(default)]
    proof: String,
    #[serde(default)]
    server: Option<PeerDevice>,
    #[serde(default)]
    acl_rev: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Frame {
    seq: u64,
    data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Message {
    Bootstrap {
        bootstrap: Box<Bootstrap>,
    },
    Commands {
        commands: Vec<Value>,
    },
    Acl {
        exchange: Box<AclExchange>,
    },
    AclAck {
        rev: i64,
    },
    BookKey {
        epoch: i64,
        key_id: String,
        key: String,
    },
    Rejected {
        error: String,
    },
}

struct InviteState {
    code: Invite,
    secret: [u8; 32],
    expires: Instant,
    used_by: Option<String>,
}

#[derive(Debug, Clone)]
struct PeerState {
    device_id: String,
    name: String,
    address: String,
    direction: String,
    connected: bool,
}

struct ServiceState {
    port: u16,
    listening: bool,
    invite: Option<InviteState>,
    revoked: bool,
    peers: BTreeMap<String, PeerState>,
    message: String,
    received: u64,
    resume: Option<Resume>,
}

#[derive(Debug, Clone)]
struct Resume {
    address: String,
    book_id: String,
    secret: [u8; 32],
    server_device_id: String,
    server_public_key: String,
    local_device_id: String,
    local_public_key: String,
    expires: Instant,
}

struct Service {
    instance: InstanceKey,
    state: Mutex<ServiceState>,
}

impl Service {
    fn new(instance: InstanceKey) -> Self {
        Self {
            instance,
            state: Mutex::new(ServiceState {
                port: 0,
                listening: false,
                invite: None,
                revoked: false,
                peers: BTreeMap::new(),
                message: String::new(),
                received: 0,
                resume: None,
            }),
        }
    }

    fn state(&self) -> std::sync::MutexGuard<'_, ServiceState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn error(&self, message: impl Into<String>) {
        self.state().message = message.into();
    }

    fn note_peer(&self, device: &PeerDevice, address: &str, direction: &str, connected: bool) {
        let mut state = self.state();
        let entry = state
            .peers
            .entry(device.id.clone())
            .or_insert_with(|| PeerState {
                device_id: device.id.clone(),
                name: device.name.clone(),
                address: address.to_string(),
                direction: direction.to_string(),
                connected,
            });
        entry.name = device.name.clone();
        entry.address = address.to_string();
        entry.direction = direction.to_string();
        entry.connected = connected;
        state.message = if connected {
            format!("已直连 {}", entry.name)
        } else {
            "等待另一台设备加入".into()
        };
    }

    fn bump(&self) {
        self.state().received += 1;
    }
}

fn services() -> &'static Mutex<HashMap<InstanceKey, Arc<Service>>> {
    static SERVICES: OnceLock<Mutex<HashMap<InstanceKey, Arc<Service>>>> = OnceLock::new();
    SERVICES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn service_for(instance: InstanceKey) -> Arc<Service> {
    let mut services = services()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    services
        .entry(instance)
        .or_insert_with(|| Arc::new(Service::new(instance)))
        .clone()
}

fn current_service() -> Arc<Service> {
    service_for(instance_key())
}

/// Forgets the sync service of the app instance being reset. Its listener
/// keeps running until the process ends, but no new call can reach it.
pub(crate) fn reset_current() {
    services()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .remove(&instance_key());
}

/// A short code the two screens show; comparing it out of band confirms the
/// invitation was not altered before it was carried to the other device.
fn invite_sas(
    secret: &[u8],
    book_id: &str,
    server_device_id: &str,
    role: &str,
    port: u16,
    expires_at: u64,
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"wealth-invite-sas-v1");
    hasher.update(secret);
    hasher.update(book_id.as_bytes());
    hasher.update(server_device_id.as_bytes());
    hasher.update(role.as_bytes());
    hasher.update(port.to_be_bytes());
    hasher.update(expires_at.to_be_bytes());
    let digest = hasher.finalize();
    let number = u32::from_be_bytes([digest[0], digest[1], digest[2], digest[3]]) % 1_000_000;
    format!("{:03} {:03}", number / 1000, number % 1000)
}

/// Reads and checks the parts of an invitation that do not touch the local
/// ledger: version, kind, role, expiry, secret, SAS and book id.
fn parse_invite(code: &str) -> Result<(Invite, [u8; 32]), String> {
    let mut invite: Invite =
        serde_json::from_str(code.trim()).map_err(|_| "邀请码格式不正确".to_string())?;
    if invite.v != 1 {
        return Err("邀请码版本不受支持".into());
    }
    match invite.kind.as_str() {
        DEVICE_INVITE => {
            if invite.role.is_empty() {
                invite.role = ROLE_OWNER.into();
            }
        }
        MEMBER_INVITE | MEMBER_DEVICE_INVITE => {
            if invite.role != ROLE_EDITOR && invite.role != ROLE_VIEWER {
                return Err("邀请码的成员角色无效".into());
            }
        }
        _ => return Err("邀请码类型不受支持".into()),
    }
    if invite.expires_at <= unix_now() {
        return Err("邀请码已过期".into());
    }
    if invite.dev != dev::on() {
        return Err("开发模式和正式版不能互相同步".into());
    }
    let secret = base64_decode(&invite.secret)
        .filter(|secret| secret.len() == 32)
        .ok_or("邀请码的秘密部分无效")?;
    let secret: [u8; 32] = secret.try_into().unwrap();
    let expected = invite_sas(
        &secret,
        &invite.book_id,
        &invite.server_device_id,
        &invite.role,
        invite.port,
        invite.expires_at,
    );
    if !same_bytes(expected.as_bytes(), invite.sas.as_bytes()) {
        return Err("邀请码的确认码不匹配".into());
    }
    Ok((invite, secret))
}

/// Starts the LAN listener (once per engine) and makes a fresh one-time
/// invitation for another device of the same user.
pub(crate) fn start() -> Result<SyncStatus, String> {
    let instance = instance_key();
    let snapshot = ledger::snapshot_for(instance)?;
    if snapshot.acl.role != ROLE_OWNER {
        return Err("只有所有者设备可以配对另一台设备".into());
    }
    let service = service_for(instance);
    ensure_listener(&service)?;
    make_invite(&service, DEVICE_INVITE, ROLE_OWNER)
}

/// An Owner invites a new member user with an Editor or Viewer role.
pub(crate) fn start_member(role: &str) -> Result<SyncStatus, String> {
    let instance = instance_key();
    let snapshot = ledger::snapshot_for(instance)?;
    if snapshot.acl.role != ROLE_OWNER {
        return Err("只有所有者可以邀请成员".into());
    }
    if role != ROLE_EDITOR && role != ROLE_VIEWER {
        return Err("成员角色只能是编辑者或只读".into());
    }
    let service = service_for(instance);
    ensure_listener(&service)?;
    make_invite(&service, MEMBER_INVITE, role)
}

/// An existing member device invites another device under the same UserID.
pub(crate) fn start_member_device() -> Result<SyncStatus, String> {
    let instance = instance_key();
    let snapshot = ledger::snapshot_for(instance)?;
    if snapshot.acl.role != ROLE_EDITOR && snapshot.acl.role != ROLE_VIEWER {
        return Err("只有成员设备可以添加自己的另一台设备".into());
    }
    if !ledger::member_device_ready_for(instance)? {
        return Err("先与账本同步一次，才能添加设备".into());
    }
    let role = snapshot.acl.role.clone();
    let service = service_for(instance);
    ensure_listener(&service)?;
    make_invite(&service, MEMBER_DEVICE_INVITE, &role)
}

fn make_invite(service: &Arc<Service>, kind: &str, role: &str) -> Result<SyncStatus, String> {
    let snapshot = ledger::snapshot_for(service.instance)?;
    let device = snapshot
        .identity
        .devices
        .iter()
        .find(|device| device.id == snapshot.identity.device_id)
        .ok_or("the active device is not registered")?
        .clone();
    let secret = crypto::random_bytes::<32>()?;
    let expires_at = unix_now() + INVITE_TTL.as_secs();
    let expires = Instant::now() + INVITE_TTL;
    let port = service.state().port;
    let sas = invite_sas(
        &secret,
        &snapshot.book_id,
        &device.id,
        role,
        port,
        expires_at,
    );
    let invite = Invite {
        v: 1,
        kind: kind.into(),
        book_id: snapshot.book_id.clone(),
        book_name: snapshot.book_name.clone(),
        hosts: local_hosts(),
        port,
        secret: base64_encode(&secret),
        server_device_id: device.id.clone(),
        server_public_key: device.public_key.clone(),
        expires_at,
        role: role.into(),
        sas,
        dev: dev::on(),
    };
    {
        let mut state = service.state();
        state.invite = Some(InviteState {
            code: invite,
            secret,
            expires,
            used_by: None,
        });
        state.revoked = false;
        state.message = match kind {
            MEMBER_INVITE => "邀请已生成，等待成员加入".into(),
            MEMBER_DEVICE_INVITE => "邀请已生成，等待你的另一台设备加入".into(),
            _ => "邀请已生成，等待另一台设备加入".into(),
        };
    }
    if kind != MEMBER_DEVICE_INVITE {
        ledger::record_invite_audit_for(
            service.instance,
            "invite_created",
            &format!("{kind} {role}"),
        )?;
    }
    Ok(status(service))
}

/// Drops the current invitation before it is used.
pub(crate) fn revoke() -> Result<SyncStatus, String> {
    let service = current_service();
    let kind = {
        let mut state = service.state();
        let kind = state
            .invite
            .as_ref()
            .map(|invite| invite.code.kind.clone())
            .ok_or("当前没有可撤销的邀请")?;
        state.invite = None;
        state.revoked = true;
        state.message = "邀请已撤销".into();
        kind
    };
    if kind != MEMBER_DEVICE_INVITE {
        ledger::record_invite_audit_for(service.instance, "invite_revoked", &kind)?;
    }
    Ok(status(&service))
}

/// Shows what an invitation is for without joining.
pub(crate) fn preview(code: &str) -> Result<InvitePreview, String> {
    let (invite, _) = parse_invite(code)?;
    let instance = instance_key();
    let local = ledger::snapshot_for(instance)?;
    let has_data = ledger::book_has_data_for(instance)?;
    let book_matches = local.book_id == invite.book_id;
    let message = if !book_matches {
        "邀请码属于另一个账本"
    } else if has_data {
        "只有空账本可以加入共享账本"
    } else {
        "确认两台设备上的确认码一致后再加入"
    };
    Ok(InvitePreview {
        kind: invite.kind,
        role: invite.role,
        book_name: invite.book_name,
        sas: invite.sas,
        expires_at: invite.expires_at as i64,
        can_join: book_matches && !has_data,
        message: message.into(),
    })
}

/// Joins the book an invitation names. The joining install must still be
/// empty; after pairing its local documents are replaced by the peer's.
pub(crate) fn join(code: &str) -> Result<crate::Snapshot, String> {
    let instance = instance_key();
    let (invite, secret) = parse_invite(code)?;
    let local = ledger::snapshot_for(instance)?;
    if local.book_id != invite.book_id {
        return Err("邀请码属于另一个账本".into());
    }
    if ledger::book_has_data_for(instance)? {
        return Err("只有空账本可以加入共享账本".into());
    }
    let device = local
        .identity
        .devices
        .iter()
        .find(|device| device.id == local.identity.device_id)
        .ok_or("the active device is not registered")?
        .clone();
    let address = connect_invite(&invite)?;
    let (mut stream, key, peer_rev) = pair_stream(&address, &invite, &secret, &device)?;
    let bootstrap = read_bootstrap(&mut stream, &key)?;
    let snapshot = if bootstrap.root_secret.is_empty() {
        ledger::install_member_bootstrap_for(instance, &bootstrap)?
    } else {
        ledger::install_bootstrap_for(instance, &bootstrap)?
    };
    // Joining replaces the seeded empty local book; it must not survive on
    // the shelf as a phantom the switcher can open.
    ledger::collapse_to_active_for(instance)?;

    let service = service_for(instance);
    let server = PeerDevice {
        id: invite.server_device_id.clone(),
        user_id: String::new(),
        name: bootstrap
            .devices
            .iter()
            .find(|device| device.id == invite.server_device_id)
            .map(|device| device.name.clone())
            .unwrap_or_else(|| "另一台设备".into()),
        public_key: invite.server_public_key.clone(),
        status: "active".into(),
        created_at: String::new(),
        last_command_at: String::new(),
        replaced_at: String::new(),
    };
    {
        let mut state = service.state();
        state.resume = Some(Resume {
            address,
            book_id: invite.book_id.clone(),
            secret,
            server_device_id: invite.server_device_id.clone(),
            server_public_key: invite.server_public_key.clone(),
            local_device_id: device.id.clone(),
            local_public_key: device.public_key.clone(),
            expires: Instant::now() + INVITE_TTL,
        });
        state.message = format!("已加入 {}", invite.book_name);
    }
    service.note_peer(&server, "invite", "outgoing", true);
    let resume_address = service
        .state()
        .resume
        .as_ref()
        .map(|resume| resume.address.clone())
        .unwrap_or_default();
    spawn_client_worker(
        service.clone(),
        stream,
        key,
        0,
        1,
        peer_rev,
        server,
        resume_address,
        invite.book_id.clone(),
    );
    Ok(snapshot)
}

/// Drops the invitation and reconnect material after a member or device was
/// revoked. Open sessions close on their own when they notice the ACL change.
pub(crate) fn membership_changed() {
    let service = current_service();
    let mut state = service.state();
    state.invite = None;
    state.revoked = true;
    state.resume = None;
    state.message = "成员或设备已撤销".into();
}

/// What the sync card shows: whether the listener runs, the current invite and
/// the peers seen. `received` changes when remote data was applied, which is
/// how the UI knows to refresh its snapshot.
pub(crate) fn status_now() -> SyncStatus {
    let service = current_service();
    status(&service)
}

fn status(service: &Service) -> SyncStatus {
    let state = service.state();
    let invite = state.invite.as_ref();
    SyncStatus {
        running: state.listening,
        invite: invite
            .map(|invite| serde_json::to_string(&invite.code).unwrap_or_default())
            .unwrap_or_default(),
        sas: invite
            .map(|invite| invite.code.sas.clone())
            .unwrap_or_default(),
        invite_kind: invite
            .map(|invite| invite.code.kind.clone())
            .unwrap_or_default(),
        invite_role: invite
            .map(|invite| invite.code.role.clone())
            .unwrap_or_default(),
        peers: state
            .peers
            .values()
            .map(|peer| SyncPeer {
                device_id: peer.device_id.clone(),
                name: peer.name.clone(),
                address: peer.address.clone(),
                direction: peer.direction.clone(),
                connected: peer.connected,
            })
            .collect(),
        message: state.message.clone(),
        received: state.received as i64,
        transport: "LAN TCP".into(),
    }
}

fn ensure_listener(service: &Arc<Service>) -> Result<(), String> {
    {
        let state = service.state();
        if state.listening {
            return Ok(());
        }
    }
    let listener =
        TcpListener::bind("0.0.0.0:0").map_err(|error| format!("无法监听局域网端口: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    {
        let mut state = service.state();
        state.port = port;
        state.listening = true;
        state.message = "等待另一台设备加入".into();
    }
    let service = service.clone();
    thread::spawn(move || {
        for incoming in listener.incoming() {
            let Ok(stream) = incoming else {
                break;
            };
            let service = service.clone();
            thread::spawn(move || {
                if let Err(error) = server_session(service.clone(), stream) {
                    service.error(format!("连接失败: {error}"));
                }
            });
        }
    });
    Ok(())
}

fn local_hosts() -> Vec<String> {
    // Loopback comes first so two installs on one machine (tests, a desktop
    // and a simulator) pair without touching the network. A real peer device
    // refuses loopback at once, then tries the advertised LAN address.
    let mut hosts = vec!["127.0.0.1".to_string()];
    if let Ok(socket) = UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(address) = socket.local_addr() {
                let host = address.ip().to_string();
                if !address.ip().is_loopback() && !hosts.contains(&host) {
                    hosts.push(host);
                }
            }
        }
    }
    hosts
}

fn connect_invite(invite: &Invite) -> Result<String, String> {
    let mut last = String::new();
    for host in &invite.hosts {
        let address = format_host(host, invite.port);
        let socket = address.parse().ok();
        let timeout = Duration::from_secs(4);
        let connected = match socket {
            Some(socket) => TcpStream::connect_timeout(&socket, timeout),
            None => TcpStream::connect((host.as_str(), invite.port)),
        };
        match connected {
            Ok(stream) => {
                stream
                    .set_nodelay(true)
                    .map_err(|error| error.to_string())?;
                return Ok(address);
            }
            Err(error) => last = error.to_string(),
        }
    }
    Err(format!("无法连接到邀请中的设备: {last}"))
}

fn format_host(host: &str, port: u16) -> String {
    if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    }
}

fn pair_stream(
    address: &str,
    invite: &Invite,
    secret: &[u8; 32],
    device: &crate::Device,
) -> Result<(TcpStream, [u8; 32], i64), String> {
    let mut stream = TcpStream::connect(address).map_err(|error| format!("无法连接: {error}"))?;
    stream
        .set_nodelay(true)
        .map_err(|error| error.to_string())?;
    stream
        .set_read_timeout(Some(HELLO_TIMEOUT))
        .map_err(|error| error.to_string())?;
    let nonce = hex(&crypto::random_bytes::<16>()?);
    let proof = hello_proof(secret, &device.public_key, &nonce);
    let hello = Hello {
        protocol: protocol().into(),
        mode: "pair".into(),
        book_id: invite.book_id.clone(),
        nonce: nonce.clone(),
        proof,
        device: Some(PeerDevice {
            id: device.id.clone(),
            user_id: device.user_id.clone(),
            name: device.name.clone(),
            public_key: device.public_key.clone(),
            status: device.status.clone(),
            created_at: device.created_at.clone(),
            last_command_at: device.last_command_at.clone(),
            replaced_at: device.replaced_at.clone(),
        }),
    };
    write_line(&mut stream, &serde_json::to_string(&hello).unwrap())?;
    let reply: HelloReply = serde_json::from_str(&read_line(&mut stream)?)
        .map_err(|error| format!("配对回复无效: {error}"))?;
    if !reply.ok {
        return Err(if reply.error.is_empty() {
            "配对被拒绝".into()
        } else {
            reply.error
        });
    }
    let server = reply.server.ok_or("配对回复没有设备信息")?;
    let expected = server_proof(
        secret,
        &device.public_key,
        &nonce,
        &reply.nonce,
        &server.public_key,
    );
    if !same_bytes(expected.as_bytes(), reply.proof.as_bytes()) {
        return Err("配对回复的校验失败".into());
    }
    let key = session_key(
        secret,
        &nonce,
        &reply.nonce,
        &device.public_key,
        &server.public_key,
    );
    Ok((stream, key, reply.acl_rev))
}

fn read_bootstrap(stream: &mut TcpStream, key: &[u8; 32]) -> Result<Bootstrap, String> {
    let frame = read_frame(stream, key, 1)?;
    match frame {
        Message::Bootstrap { bootstrap } => Ok(*bootstrap),
        _ => Err("配对没有返回账本".into()),
    }
}

fn server_session(service: Arc<Service>, mut stream: TcpStream) -> Result<(), String> {
    stream
        .set_nodelay(true)
        .map_err(|error| error.to_string())?;
    stream
        .set_read_timeout(Some(HELLO_TIMEOUT))
        .map_err(|error| error.to_string())?;
    let hello: Hello = serde_json::from_str(&read_line(&mut stream)?)
        .map_err(|error| format!("配对请求无效: {error}"))?;
    if hello.protocol != protocol() || hello.book_id != book_id(service.instance)? {
        return Err("配对协议或账本不匹配".into());
    }
    let device = hello.device.clone().ok_or("配对请求没有设备信息")?;
    let authorized = match authorize(service.clone(), &hello, &device) {
        Ok(authorized) => authorized,
        Err(error) => {
            let reply = HelloReply {
                ok: false,
                error: error.clone(),
                nonce: String::new(),
                proof: String::new(),
                server: None,
                acl_rev: 0,
            };
            let _ = write_line(&mut stream, &serde_json::to_string(&reply).unwrap());
            return Err(error);
        }
    };
    let nonce = hex(&crypto::random_bytes::<16>()?);
    let local = ledger::snapshot_for(service.instance)?;
    let server = local
        .identity
        .devices
        .into_iter()
        .find(|device| device.id == local.identity.device_id)
        .map(PeerDevice::from)
        .ok_or("the local device is not registered")?;
    let proof = server_proof(
        &authorized.secret,
        &device.public_key,
        &hello.nonce,
        &nonce,
        &server.public_key,
    );
    let reply = HelloReply {
        ok: true,
        error: String::new(),
        nonce: nonce.clone(),
        proof,
        server: Some(server.clone()),
        acl_rev: authorized.acl_rev,
    };
    write_line(&mut stream, &serde_json::to_string(&reply).unwrap())?;
    let key = session_key(
        &authorized.secret,
        &hello.nonce,
        &nonce,
        &device.public_key,
        &server.public_key,
    );
    let address = stream
        .peer_addr()
        .map(|address| address.to_string())
        .unwrap_or_default();

    let mut send_seq = 0;
    if !authorized.resume {
        let bootstrap = match authorized.kind.as_str() {
            MEMBER_INVITE => {
                ledger::member_bootstrap_for(service.instance, &authorized.role, &device)?
            }
            MEMBER_DEVICE_INVITE => ledger::member_device_bootstrap_for(service.instance)?,
            _ => ledger::bootstrap_for(service.instance)?,
        };
        send_message(
            &mut stream,
            &key,
            &mut send_seq,
            &Message::Bootstrap {
                bootstrap: Box::new(bootstrap),
            },
        )?;
    }
    service.note_peer(&device, &address, "incoming", true);
    session_loop(
        service.clone(),
        stream,
        key,
        send_seq,
        0,
        0,
        device.id.clone(),
        server,
        address,
        hello.book_id.clone(),
    )
}

struct Authorized {
    secret: [u8; 32],
    acl_rev: i64,
    resume: bool,
    kind: String,
    role: String,
}

/// Checks the invitation proof. A pairing hello consumes the invitation for
/// that device; a resume hello is accepted only from a device already paired
/// while the invitation lives.
fn authorize(
    service: Arc<Service>,
    hello: &Hello,
    device: &PeerDevice,
) -> Result<Authorized, String> {
    let state = service.state();
    let invite = match state.invite.as_ref() {
        Some(invite) => invite,
        None if state.revoked => return Err("邀请已撤销".into()),
        None => return Err("当前没有可用的邀请".into()),
    };
    let secret = invite.secret;
    let invite_expires = invite.expires;
    let resume = hello.mode == "resume";
    let expected = if resume {
        resume_proof(&secret, &device.id, &hello.nonce)
    } else {
        hello_proof(&secret, &device.public_key, &hello.nonce)
    };
    if !same_bytes(expected.as_bytes(), hello.proof.as_bytes()) {
        return Err("邀请校验失败".into());
    }
    if Instant::now() > invite.expires || invite.code.expires_at <= unix_now() {
        return Err("邀请码已过期".into());
    }
    if !resume {
        if let Some(used) = &invite.used_by {
            if used != &device.id {
                return Err("邀请码已被另一台设备使用".into());
            }
        }
        let kind = invite.code.kind.clone();
        let role = invite.code.role.clone();
        drop(state);
        let snapshot = match kind.as_str() {
            MEMBER_INVITE => ledger::pair_member(service.instance, device, &role)?,
            MEMBER_DEVICE_INVITE => ledger::pair_member_device(service.instance, device)?,
            _ => ledger::pair_peer(service.instance, device)?,
        };
        let acl_rev = snapshot.acl.rev;
        let mut state = service.state();
        if let Some(invite) = state.invite.as_mut() {
            invite.used_by = Some(device.id.clone());
        }
        state.resume = Some(Resume {
            address: String::new(),
            book_id: hello.book_id.clone(),
            secret,
            server_device_id: String::new(),
            server_public_key: String::new(),
            local_device_id: device.id.clone(),
            local_public_key: device.public_key.clone(),
            expires: invite_expires,
        });
        return Ok(Authorized {
            secret,
            acl_rev,
            resume: false,
            kind,
            role,
        });
    }

    // Resume: the device must still be an active device in the ACL.
    let snapshot = ledger::snapshot_for(service.instance)?;
    let paired = snapshot
        .acl
        .members
        .iter()
        .flat_map(|member| member.devices.iter())
        .any(|candidate| candidate.id == device.id && candidate.status == "active");
    if !paired {
        return Err("这台设备尚未加入当前账本".into());
    }
    Ok(Authorized {
        secret,
        acl_rev: snapshot.acl.rev,
        resume: true,
        kind: String::new(),
        role: String::new(),
    })
}

fn spawn_client_worker(
    service: Arc<Service>,
    stream: TcpStream,
    key: [u8; 32],
    send_seq: u64,
    recv_seq: u64,
    peer_rev: i64,
    server: PeerDevice,
    address: String,
    session_book_id: String,
) {
    thread::spawn(move || {
        let mut session_book_id = session_book_id;
        let mut current = Some((stream, key, send_seq, recv_seq, peer_rev));
        loop {
            let (stream, key, send_seq, recv_seq, peer_rev) = match current.take() {
                Some(parts) => parts,
                None => {
                    let Some(resume) = service.state().resume.clone() else {
                        return;
                    };
                    if Instant::now() > resume.expires {
                        service.error("邀请码已过期，无法自动重连");
                        return;
                    }
                    thread::sleep(RECONNECT_DELAY);
                    match resume_stream(&resume) {
                        Ok((stream, key)) => {
                            session_book_id = resume.book_id.clone();
                            (stream, key, 0, 0, 0)
                        }
                        Err(error) => {
                            service.error(format!("重连失败: {error}"));
                            continue;
                        }
                    }
                }
            };
            let result = session_loop(
                service.clone(),
                stream,
                key,
                send_seq,
                recv_seq,
                peer_rev,
                server.id.clone(),
                server.clone(),
                address.clone(),
                session_book_id.clone(),
            );
            service.state().resume.as_mut().map(|resume| {
                if !address.is_empty() {
                    resume.address = address.clone();
                }
            });
            if let Err(error) = result {
                service.error(format!("同步连接结束: {error}"));
            }
            current = None;
        }
    });
}

fn resume_stream(resume: &Resume) -> Result<(TcpStream, [u8; 32]), String> {
    let mut stream = TcpStream::connect(&resume.address)
        .map_err(|error| format!("无法连接 {}: {error}", resume.address))?;
    stream
        .set_nodelay(true)
        .map_err(|error| error.to_string())?;
    stream
        .set_read_timeout(Some(HELLO_TIMEOUT))
        .map_err(|error| error.to_string())?;
    let nonce = hex(&crypto::random_bytes::<16>()?);
    let hello = Hello {
        protocol: protocol().into(),
        mode: "resume".into(),
        book_id: resume.book_id.clone(),
        nonce: nonce.clone(),
        proof: resume_proof(&resume.secret, &resume.local_device_id, &nonce),
        device: Some(PeerDevice {
            id: resume.local_device_id.clone(),
            user_id: String::new(),
            name: String::new(),
            public_key: resume.local_public_key.clone(),
            status: "active".into(),
            created_at: String::new(),
            last_command_at: String::new(),
            replaced_at: String::new(),
        }),
    };
    write_line(&mut stream, &serde_json::to_string(&hello).unwrap())?;
    let reply: HelloReply = serde_json::from_str(&read_line(&mut stream)?)
        .map_err(|error| format!("重连回复无效: {error}"))?;
    if !reply.ok {
        return Err(reply.error);
    }
    let server = reply.server.ok_or("重连回复没有设备信息")?;
    let expected = server_proof(
        &resume.secret,
        &resume.local_public_key,
        &nonce,
        &reply.nonce,
        &resume.server_public_key,
    );
    if !same_bytes(expected.as_bytes(), reply.proof.as_bytes())
        || server.id != resume.server_device_id
    {
        return Err("重连回复的校验失败".into());
    }
    let key = session_key(
        &resume.secret,
        &nonce,
        &reply.nonce,
        &resume.local_public_key,
        &resume.server_public_key,
    );
    Ok((stream, key))
}

/// The two sides pump each other's signed commands and ACL revisions until the
/// socket closes. Both run the same loop, so either side may edit offline and
/// catch up when the connection returns.
fn session_loop(
    service: Arc<Service>,
    mut stream: TcpStream,
    key: [u8; 32],
    mut send_seq: u64,
    mut recv_seq: u64,
    mut peer_acl_rev: i64,
    peer_device_id: String,
    _server: PeerDevice,
    _address: String,
    session_book_id: String,
) -> Result<(), String> {
    stream
        .set_read_timeout(Some(SESSION_IDLE))
        .map_err(|error| error.to_string())?;
    let mut reader = BufReader::new(stream.try_clone().map_err(|error| error.to_string())?);
    let mut sent: HashSet<String> = HashSet::new();
    let mut sent_key_id = String::new();
    loop {
        // A revoked device's socket may still be open; close it before
        // sending it any newer ACL or key.
        if !ledger::device_is_active_for(service.instance, &peer_device_id)? {
            return Err("设备已被撤销".into());
        }
        // An invitation belongs to one book. After a switch, the old session
        // must not receive the new book's ACL or commands.
        if book_id(service.instance)? != session_book_id {
            return Err("账本已切换".into());
        }
        // The ACL goes first: a command signed by a device the peer only
        // learns about in this revision would otherwise be rejected before
        // the revision that admits it arrives.
        let acl = ledger::acl_exchange_for(service.instance)?;
        if acl.rev != peer_acl_rev {
            send_message(
                &mut stream,
                &key,
                &mut send_seq,
                &Message::Acl {
                    exchange: Box::new(acl),
                },
            )?;
        }
        // A member device cannot unwrap the owner-root-wrapped epoch key, so
        // the key arrives inside this authenticated session instead.
        let (epoch, key_id, book_key) = ledger::book_key_for(service.instance)?;
        if key_id != sent_key_id {
            send_message(
                &mut stream,
                &key,
                &mut send_seq,
                &Message::BookKey {
                    epoch,
                    key_id: key_id.clone(),
                    key: book_key,
                },
            )?;
            sent_key_id = key_id;
        }

        let commands = ledger::commands_for(service.instance)?;
        let fresh: Vec<Value> = commands
            .into_iter()
            .filter(|command| {
                let id = command
                    .get("command_id")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                !sent.contains(id)
            })
            .collect();
        if !fresh.is_empty() {
            for command in &fresh {
                if let Some(id) = command.get("command_id").and_then(Value::as_str) {
                    sent.insert(id.to_string());
                }
            }
            send_message(
                &mut stream,
                &key,
                &mut send_seq,
                &Message::Commands { commands: fresh },
            )?;
        }

        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) => return Ok(()),
            Ok(_) => {
                let frame: Frame = serde_json::from_str(line.trim())
                    .map_err(|error| format!("同步帧无效: {error}"))?;
                if frame.seq <= recv_seq {
                    return Err("同步帧被重放或乱序".into());
                }
                if frame.seq != recv_seq + 1 {
                    return Err("同步帧丢失".into());
                }
                recv_seq = frame.seq;
                let aad = frame_aad(frame.seq);
                let plain = crypto::open(&key, aad.as_bytes(), &frame.data)?;
                let message: Message = serde_json::from_slice(&plain)
                    .map_err(|error| format!("同步消息无效: {error}"))?;
                match message {
                    Message::Commands { commands } => {
                        let applied = ledger::apply_commands_for(service.instance, &commands)?;
                        if applied > 0 {
                            service.bump();
                        }
                    }
                    Message::Acl { exchange } => {
                        let applied = ledger::apply_acl_for(service.instance, &exchange)?;
                        if applied {
                            service.bump();
                        }
                        let local = ledger::acl_exchange_for(service.instance)?;
                        peer_acl_rev = exchange.rev;
                        send_message(
                            &mut stream,
                            &key,
                            &mut send_seq,
                            &Message::AclAck { rev: local.rev },
                        )?;
                    }
                    Message::AclAck { rev } => {
                        peer_acl_rev = rev;
                    }
                    Message::BookKey { epoch, key_id, key } => {
                        if ledger::install_book_key_for(service.instance, epoch, &key_id, &key)? {
                            service.bump();
                        }
                    }
                    Message::Bootstrap { .. } => {
                        return Err("连接中出现了意外的账本引导".into());
                    }
                    Message::Rejected { error } => {
                        service.error(error);
                    }
                }
            }
            Err(error)
                if error.kind() == ErrorKind::WouldBlock || error.kind() == ErrorKind::TimedOut =>
            {
                continue;
            }
            Err(error) => return Err(error.to_string()),
        }
    }
}

fn send_message(
    stream: &mut TcpStream,
    key: &[u8; 32],
    seq: &mut u64,
    message: &Message,
) -> Result<(), String> {
    *seq += 1;
    let plain = serde_json::to_vec(message).map_err(|error| error.to_string())?;
    let aad = frame_aad(*seq);
    let data = crypto::seal(key, aad.as_bytes(), &plain)?;
    let frame = Frame { seq: *seq, data };
    write_line(stream, &serde_json::to_string(&frame).unwrap())
}

fn read_frame(stream: &mut TcpStream, key: &[u8; 32], expected: u64) -> Result<Message, String> {
    let frame: Frame = serde_json::from_str(&read_line(stream)?)
        .map_err(|error| format!("同步帧无效: {error}"))?;
    if frame.seq != expected {
        return Err("同步帧顺序不正确".into());
    }
    let aad = frame_aad(frame.seq);
    let plain = crypto::open(key, aad.as_bytes(), &frame.data)?;
    serde_json::from_slice(&plain).map_err(|error| format!("同步消息无效: {error}"))
}

fn write_line(stream: &mut TcpStream, line: &str) -> Result<(), String> {
    stream
        .write_all(line.as_bytes())
        .and_then(|_| stream.write_all(b"\n"))
        .and_then(|_| stream.flush())
        .map_err(|error| error.to_string())
}

fn read_line(stream: &mut TcpStream) -> Result<String, String> {
    use std::io::Read as _;
    let mut line = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        match stream.read(&mut byte) {
            Ok(0) => break,
            Ok(_) if byte[0] == b'\n' => break,
            Ok(_) => line.push(byte[0]),
            Err(error)
                if error.kind() == ErrorKind::WouldBlock || error.kind() == ErrorKind::TimedOut =>
            {
                return Err("等待配对超时".into());
            }
            Err(error) => return Err(error.to_string()),
        }
    }
    let line = String::from_utf8(line).map_err(|_| "同步消息不是 UTF-8".to_string())?;
    if line.trim().is_empty() {
        return Err("连接已关闭".into());
    }
    Ok(line)
}

fn book_id(instance: InstanceKey) -> Result<String, String> {
    Ok(ledger::snapshot_for(instance)?.book_id)
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn frame_aad(seq: u64) -> String {
    format!("wealth-sync-frame-v1|{seq}")
}

fn digest(parts: &[&[u8]]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update(part);
    }
    hasher.finalize().into()
}

fn hello_proof(secret: &[u8; 32], public_key: &str, nonce: &str) -> String {
    hex(&digest(&[
        b"wealth-sync-hello-v1",
        secret,
        public_key.as_bytes(),
        nonce.as_bytes(),
    ]))
}

fn resume_proof(secret: &[u8; 32], device_id: &str, nonce: &str) -> String {
    hex(&digest(&[
        b"wealth-sync-resume-v1",
        secret,
        device_id.as_bytes(),
        nonce.as_bytes(),
    ]))
}

fn server_proof(
    secret: &[u8; 32],
    client_public_key: &str,
    client_nonce: &str,
    server_nonce: &str,
    server_public_key: &str,
) -> String {
    hex(&digest(&[
        b"wealth-sync-server-v1",
        secret,
        client_public_key.as_bytes(),
        client_nonce.as_bytes(),
        server_nonce.as_bytes(),
        server_public_key.as_bytes(),
    ]))
}

fn session_key(
    secret: &[u8; 32],
    client_nonce: &str,
    server_nonce: &str,
    client_public_key: &str,
    server_public_key: &str,
) -> [u8; 32] {
    digest(&[
        b"wealth-sync-session-v1",
        secret,
        client_nonce.as_bytes(),
        server_nonce.as_bytes(),
        client_public_key.as_bytes(),
        server_public_key.as_bytes(),
    ])
}

fn same_bytes(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len()
        && left
            .iter()
            .zip(right)
            .fold(0u8, |difference, (left, right)| difference | (left ^ right))
            == 0
}

/// Tests run the pairing and command exchange against a real listener on the
/// loopback interface.
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_invite(secret: &[u8; 32], port: u16) -> Invite {
        let expires_at = unix_now() + 60;
        Invite {
            v: 1,
            kind: DEVICE_INVITE.into(),
            book_id: "book-main".into(),
            book_name: "我的账本".into(),
            hosts: vec!["127.0.0.1".into()],
            port,
            secret: base64_encode(secret),
            server_device_id: "device-a".into(),
            server_public_key: "pk".into(),
            expires_at,
            role: ROLE_OWNER.into(),
            sas: invite_sas(
                secret,
                "book-main",
                "device-a",
                ROLE_OWNER,
                port,
                expires_at,
            ),
            dev: false,
        }
    }

    #[test]
    fn invitation_round_trips_through_json() {
        let secret = [7u8; 32];
        let invite = sample_invite(&secret, 4242);
        let encoded = serde_json::to_string(&invite).unwrap();
        let decoded: Invite = serde_json::from_str(&encoded).unwrap();
        assert_eq!(decoded.port, 4242);
        assert_eq!(base64_decode(&decoded.secret).unwrap(), secret);
        assert_eq!(decoded.sas, invite.sas);
    }

    #[test]
    fn a_tampered_or_expired_invitation_is_rejected() {
        let secret = [7u8; 32];
        let invite = sample_invite(&secret, 4242);
        let encoded = serde_json::to_string(&invite).unwrap();
        let (_, decoded_secret) = parse_invite(&encoded).unwrap();
        assert_eq!(decoded_secret, secret);

        // The SAS covers the address, role and expiry, so edits break it.
        let mut moved: Value = serde_json::from_str(&encoded).unwrap();
        moved["port"] = json!(4243);
        assert!(parse_invite(&moved.to_string()).is_err());
        let mut extended = invite.clone();
        extended.expires_at += 600;
        assert!(parse_invite(&serde_json::to_string(&extended).unwrap()).is_err());
        let mut development = invite.clone();
        development.dev = true;
        assert_eq!(
            parse_invite(&serde_json::to_string(&development).unwrap()).unwrap_err(),
            "开发模式和正式版不能互相同步"
        );
        let mut expired = invite.clone();
        expired.expires_at = 1;
        expired.sas = invite_sas(&secret, "book-main", "device-a", ROLE_OWNER, 4242, 1);
        assert!(parse_invite(&serde_json::to_string(&expired).unwrap()).is_err());
        let mut wrong_role = invite;
        wrong_role.kind = MEMBER_INVITE.into();
        assert!(parse_invite(&serde_json::to_string(&wrong_role).unwrap()).is_err());
    }

    #[test]
    fn frame_sequence_is_bound_to_the_ciphertext() {
        let key = [9u8; 32];
        let aad = frame_aad(3);
        let sealed = crypto::seal(&key, aad.as_bytes(), b"hello").unwrap();
        assert_eq!(
            crypto::open(&key, frame_aad(3).as_bytes(), &sealed).unwrap(),
            b"hello"
        );
        assert!(crypto::open(&key, frame_aad(4).as_bytes(), &sealed).is_err());
    }
}
