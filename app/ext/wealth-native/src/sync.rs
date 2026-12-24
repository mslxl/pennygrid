//! Direct sync between the devices of a book, over libp2p on the local network.
//!
//! A device's libp2p identity is the P-256 key its ACL entry names, so the
//! Noise handshake already proves which device is on the other end, and a
//! revoked one is turned away. To let a new device in, one that has the book
//! shows a short code: the end of its local address and a few random digits.
//! The new device connects there and both prove with SPAKE2 that they know the
//! code, bound to their network identities, so nobody can guess it offline or
//! stand in between; a few wrong tries end the invitation. Then the new device
//! receives the signed ACL and the Book. An owner sibling also receives the
//! user root; a member keeps its own identity and receives only the book key.
//!
//! From then on the devices find each other as they announce
//! themselves (`discovery`), or at the address they last had, whenever both run.
//! Pairing is for good: the ACL names the devices, not where they are. While
//! they are not on one network they meet at the relay, if it is on, and talk
//! through it just the same (`relay`). Each asks for what it lacks by naming how
//! far its copy goes, and the other answers with a Loro update and its
//! signatures (`history`), checked before it is imported. A device that changed
//! says so, and the others ask again.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, TcpListener, UdpSocket};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, mpsc};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use libp2p::core::upgrade::Version;
use libp2p::futures::StreamExt;
use libp2p::identity::{Keypair, PublicKey, ecdsa};
use libp2p::multiaddr::Protocol;
use libp2p::request_response::{self, OutboundRequestId, ProtocolSupport, ResponseChannel, cbor};
use libp2p::swarm::dial_opts::{DialOpts, PeerCondition};
use libp2p::swarm::{ConnectionId, NetworkBehaviour, SwarmEvent};
use libp2p::{Multiaddr, PeerId, StreamProtocol, Swarm, SwarmBuilder, Transport, noise, ping, tcp, yamux};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use spake2::{Ed25519Group, Identity, Password, Spake2};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};
use tokio::task::AbortHandle;

use crate::discovery::Discovery;
use crate::ledger::{
    self, Bootstrap, BookPull, BookReply, InstanceKey, PeerDevice, SyncBook, SyncMarks,
    base64_decode, base64_encode, instance_key,
};
use crate::relay::{self, Room, Tunnel, Tunnels};
use crate::{InvitePreview, SyncPeer, SyncStatus, crypto, dev};

/// Development builds speak their own protocol, so they never pair or sync
/// with the released app.
fn protocol() -> StreamProtocol {
    StreamProtocol::new(if dev::on() { "/wealth-dev/sync/2" } else { "/wealth/sync/2" })
}

/// Where a device listens if it can, so a short code need not say the port.
/// Several, for installs that share a machine.
fn ports() -> std::ops::Range<u16> {
    if dev::on() { 47830..47846 } else { 47810..47826 }
}

/// How a peer connected through the relay is shown.
const RELAYED: &str = "relay";
const TRANSPORT: &str = "LAN · libp2p";
const INVITE_TTL: Duration = Duration::from_secs(10 * 60);
/// How often the node looks for changes made in the app.
const TICK: Duration = Duration::from_millis(350);
/// A device that does not answer for this long is gone: it changed networks or
/// sleeps, and its connection would look alive for minutes.
const PING: Duration = Duration::from_secs(10);
const REDIAL: Duration = Duration::from_secs(5);
/// Asks again without being told of a change, in case a word was lost.
const REPULL: Duration = Duration::from_secs(60);
/// How long to look for the device that shows a code.
const FIND_TIMEOUT: Duration = Duration::from_secs(8);
/// Wrong codes an invitation survives.
const MAX_TRIES: u8 = 5;
const JOIN_TIMEOUT: Duration = Duration::from_secs(30);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
/// Between tries to reach the relay: the first, and the longest after failures.
const RELAY_RETRY: Duration = Duration::from_secs(2);
const RELAY_RETRY_MOST: Duration = Duration::from_secs(60);
/// Longer than any wait here: the device slept, and its sockets may be gone.
const SLEPT: u64 = 10;
/// How long an unknown device may stay connected without joining.
const STRANGER_TTL: Duration = Duration::from_secs(20);
/// A node whose window no longer asks for the status ends, so another window
/// of the same install can take over.
const ABANDONED: Duration = Duration::from_secs(120);
const MAX_REPLY_BYTES: u64 = 256 * 1024 * 1024;

const ROLE_OWNER: &str = "owner";
const ROLE_EDITOR: &str = "editor";
const ROLE_VIEWER: &str = "viewer";
const DEVICE_INVITE: &str = "device";
const MEMBER_INVITE: &str = "member";
const MEMBER_DEVICE_INVITE: &str = "member-device";

/// What an invitation is for. A device learns it once it proved the code.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Offer {
    kind: String,
    role: String,
    book_id: String,
    book_name: String,
    expires_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
enum Request {
    /// A new device starts SPAKE2 with the code it was given.
    Hello {
        #[serde(with = "serde_bytes")]
        message: Vec<u8>,
    },
    /// It shows that it came to the same key.
    Confirm {
        #[serde(with = "serde_bytes")]
        proof: Vec<u8>,
    },
    /// It accepts what it was offered.
    Join { device: PeerDevice },
    /// What the sender lacks of a book. `port` is where it listens.
    Pull { pull: BookPull, port: u16 },
    /// The sender's copy of a book changed.
    Changed { book_id: String },
    /// An attachment the book names and the sender lacks.
    File { book_id: String, file: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
enum Reply {
    Hello {
        #[serde(with = "serde_bytes")]
        message: Vec<u8>,
        #[serde(with = "serde_bytes")]
        proof: Vec<u8>,
    },
    Offer { offer: Offer },
    Joined { bootstrap: Box<Bootstrap> },
    Book { reply: Box<BookReply> },
    /// The attachment, `None` when it is not here either.
    File {
        #[serde(with = "serde_bytes")]
        bytes: Option<Vec<u8>>,
    },
    Noted,
    Refused { error: String },
}

struct InviteState {
    offer: Offer,
    code: String,
    expires: Instant,
    /// Devices that started with a code and did not show it was right.
    tries: u8,
    sessions: HashMap<PeerId, Session>,
    used_by: Option<String>,
}

/// SPAKE2 with one device: the key, and whether the device has it too.
struct Session {
    key: Vec<u8>,
    confirmed: bool,
}

#[derive(Default)]
struct ServiceState {
    port: u16,
    /// The addresses this device listens on.
    hosts: Vec<String>,
    invite: Option<InviteState>,
    revoked: bool,
    peers: BTreeMap<String, SyncPeer>,
    message: String,
    received: u64,
    /// When the app last asked for the status, and last looked for peers.
    asked: Option<Instant>,
    looked: Option<Instant>,
    paired: bool,
    /// What the relay last said, shown on its card.
    relay: String,
    /// Tests take the local network away.
    #[cfg(test)]
    no_lan: bool,
    /// The way to the running node.
    orders: Option<UnboundedSender<Order>>,
}

type Joined = Result<(Box<Bootstrap>, String), String>;

enum Order {
    /// Finds the device that shows a code.
    Find { code: Code, done: mpsc::Sender<Result<Offer, String>> },
    /// Joins what the device found last offers.
    Join { device: PeerDevice, done: mpsc::Sender<Joined> },
    /// The relay was turned on or off, or is another one.
    Relay,
    Stop,
}

struct Service {
    instance: InstanceKey,
    state: Mutex<ServiceState>,
}

impl Service {
    fn state(&self) -> MutexGuard<'_, ServiceState> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn error(&self, message: impl Into<String>) {
        self.state().message = message.into();
    }

    fn bump(&self) {
        self.state().received += 1;
    }

    fn running(&self) -> bool {
        self.state()
            .orders
            .as_ref()
            .is_some_and(|orders| !orders.is_closed())
    }

    fn order(&self, order: Order) -> Result<(), String> {
        self.state()
            .orders
            .as_ref()
            .and_then(|orders| orders.send(order).ok())
            .ok_or_else(|| "局域网同步没有运行".into())
    }
}

fn services() -> MutexGuard<'static, HashMap<InstanceKey, Arc<Service>>> {
    static SERVICES: OnceLock<Mutex<HashMap<InstanceKey, Arc<Service>>>> = OnceLock::new();
    SERVICES
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn service_for(instance: InstanceKey) -> Arc<Service> {
    services()
        .entry(instance)
        .or_insert_with(|| Arc::new(Service { instance, state: Mutex::default() }))
        .clone()
}

fn current_service() -> Arc<Service> {
    service_for(instance_key())
}

/// Ends the sync service of the app instance being reset.
pub(crate) fn reset_current() {
    let service = services().remove(&instance_key());
    if let Some(service) = service {
        let _ = service.order(Order::Stop);
    }
}

/// The relay's settings changed.
pub(crate) fn relay_changed() {
    let service = current_service();
    service.state().relay.clear();
    let _ = service.order(Order::Relay);
}

/// Drops the current invitation; the paired devices stay connected.
pub(crate) fn drop_invite() {
    if let Some(service) = services().get(&instance_key()) {
        service.state().invite = None;
    }
}

/// Letters and digits that are not mistaken for each other (Crockford's).
const CODE_DIGITS: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// An invitation as the user types it: eight digits, 16 bits of the device's
/// address and 24 random ones; after an `@`, where the device is when it is
/// not on the same network.
#[derive(Debug, Clone, PartialEq)]
struct Code {
    digits: String,
    host: [u8; 2],
    at: Option<(IpAddr, Option<u16>)>,
}

fn make_code(host: Ipv4Addr) -> Result<String, String> {
    let [_, _, high, low] = host.octets();
    let [a, b, c] = crypto::random_bytes::<3>()?;
    let bits = u64::from_be_bytes([0, 0, 0, high, low, a, b, c]);
    let digits: String = (0..8)
        .rev()
        .map(|place| CODE_DIGITS[(bits >> (place * 5)) as usize & 31] as char)
        .collect();
    Ok(format!("{}-{}", &digits[..4], &digits[4..]))
}

fn parse_code(text: &str) -> Result<Code, String> {
    const WRONG: &str = "邀请码格式不正确";
    let (code, at) = match text.split_once('@') {
        Some((code, at)) => (code, Some(at.trim())),
        None => (text, None),
    };
    let mut digits = String::new();
    let mut bits = 0u64;
    for c in code.chars().filter(|c| !c.is_whitespace() && *c != '-') {
        let c = match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        };
        let value = CODE_DIGITS.iter().position(|digit| *digit as char == c).ok_or(WRONG)?;
        bits = (bits << 5) | value as u64;
        digits.push(c);
        if digits.len() > 8 {
            return Err(WRONG.into());
        }
    }
    if digits.len() != 8 {
        return Err(WRONG.into());
    }
    let at = match at {
        None => None,
        Some(at) => Some(match at.parse::<std::net::SocketAddr>() {
            Ok(address) => (address.ip(), Some(address.port())),
            Err(_) => (at.parse().map_err(|_| WRONG)?, None),
        }),
    };
    let [.., high, low, _, _, _] = bits.to_be_bytes();
    Ok(Code { digits, host: [high, low], at })
}

impl Code {
    /// Where the device may be: there, or at the end the code names of each
    /// network this device is in. The same machine comes first.
    fn addresses(&self, own: &[String]) -> Vec<Multiaddr> {
        let mut hosts: Vec<IpAddr> = Vec::new();
        if let Some((host, port)) = self.at {
            if let Some(port) = port {
                return vec![address_of(host, port)];
            }
            hosts.push(host);
        } else {
            for own in own.iter().filter_map(|host| host.parse::<Ipv4Addr>().ok()) {
                let host = if own.is_loopback() {
                    own
                } else {
                    let [a, b, ..] = own.octets();
                    Ipv4Addr::new(a, b, self.host[0], self.host[1])
                };
                if !hosts.contains(&host.into()) {
                    hosts.push(host.into());
                }
            }
        }
        hosts
            .into_iter()
            .flat_map(|host| {
                // Another device is asked at one port only, never searched.
                let tried = if host.is_loopback() { ports().len() } else { 1 };
                ports().take(tried).map(move |port| address_of(host, port))
            })
            .collect()
    }

    fn password(&self) -> Password {
        Password::new(format!("wealth-pair-v3|{}", self.digits))
    }
}

/// The address other devices most likely reach this one at: the way to the
/// internet unless a VPN or a proxy is on it, else a home network's.
fn best_host(hosts: &[String]) -> Ipv4Addr {
    let route = UdpSocket::bind("0.0.0.0:0")
        .and_then(|socket| {
            socket.connect("8.8.8.8:80")?;
            socket.local_addr()
        })
        .ok()
        .map(|address| address.ip().to_string());
    hosts
        .iter()
        .filter_map(|text| Some((text, text.parse::<Ipv4Addr>().ok()?)))
        .min_by_key(|(text, host)| {
            let network = match host.octets() {
                [192, 168, ..] => 1,
                [10, ..] => 2,
                _ if host.is_private() => 3,
                _ if host.is_loopback() => 5,
                _ => 4,
            };
            if network < 4 && Some(*text) == route.as_ref() { 0 } else { network }
        })
        .map_or(Ipv4Addr::LOCALHOST, |(_, host)| host)
}

/// Shows that one side came to the key, each in its own way.
fn key_proof(key: &[u8], side: &str) -> Vec<u8> {
    let mut hasher = Sha256::new();
    hasher.update(b"wealth-pair-proof-v3|");
    hasher.update(side.as_bytes());
    hasher.update(key);
    hasher.finalize().to_vec()
}

/// Starts the node and makes a fresh one-time
/// invitation for another device of the same user.
pub(crate) fn start() -> Result<SyncStatus, String> {
    let instance = instance_key();
    let snapshot = ledger::snapshot_for(instance)?;
    if snapshot.acl.role != ROLE_OWNER {
        return Err("只有所有者设备可以配对另一台设备".into());
    }
    let service = service_for(instance);
    ensure_running(&service)?;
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
    ensure_running(&service)?;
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
    ensure_running(&service)?;
    make_invite(&service, MEMBER_DEVICE_INVITE, &role)
}

fn make_invite(service: &Arc<Service>, kind: &str, role: &str) -> Result<SyncStatus, String> {
    let snapshot = ledger::snapshot_for(service.instance)?;
    let hosts = service.state().hosts.clone();
    let invite = InviteState {
        offer: Offer {
            kind: kind.into(),
            role: role.into(),
            book_id: snapshot.book_id,
            book_name: snapshot.book_name,
            expires_at: unix_now() + INVITE_TTL.as_secs(),
        },
        code: make_code(best_host(&hosts))?,
        expires: Instant::now() + INVITE_TTL,
        tries: 0,
        sessions: HashMap::new(),
        used_by: None,
    };
    {
        let mut state = service.state();
        state.invite = Some(invite);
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
            .map(|invite| invite.offer.kind.clone())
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

/// Finds the device that shows a code and returns what it offers.
fn find(service: &Arc<Service>, code: &str) -> Result<Offer, String> {
    let code = parse_code(code)?;
    ensure_running(service)?;
    let (done, found) = mpsc::channel();
    service.order(Order::Find { code, done })?;
    found
        .recv_timeout(JOIN_TIMEOUT)
        .map_err(|_| "等待配对超时".to_string())?
}

/// Shows what an invitation is for without joining.
pub(crate) fn preview(code: &str) -> Result<InvitePreview, String> {
    let instance = instance_key();
    let offer = find(&service_for(instance), code)?;
    let message = match can_join(instance, &offer) {
        Ok(()) => String::new(),
        Err(error) => error,
    };
    Ok(InvitePreview {
        kind: offer.kind,
        role: offer.role,
        book_name: offer.book_name,
        expires_at: offer.expires_at as i64,
        can_join: message.is_empty(),
        message,
    })
}

fn can_join(instance: InstanceKey, offer: &Offer) -> Result<(), String> {
    if ledger::snapshot_for(instance)?.book_id != offer.book_id {
        return Err("邀请码属于另一个账本".into());
    }
    if ledger::book_has_data_for(instance)? {
        return Err("只有空账本可以加入共享账本".into());
    }
    Ok(())
}

/// Joins the book an invitation names. The joining install must still be
/// empty; after pairing its local documents are replaced by the peer's.
pub(crate) fn join(code: &str) -> Result<crate::Snapshot, String> {
    let instance = instance_key();
    let service = service_for(instance);
    let offer = find(&service, code)?;
    can_join(instance, &offer)?;
    let local = ledger::snapshot_for(instance)?;
    let device = local
        .identity
        .devices
        .into_iter()
        .find(|device| device.id == local.identity.device_id)
        .map(PeerDevice::from)
        .ok_or("the active device is not registered")?;
    let (done, joined) = mpsc::channel();
    service.order(Order::Join { device, done })?;
    let (bootstrap, address) = joined
        .recv_timeout(JOIN_TIMEOUT)
        .map_err(|_| "等待配对超时".to_string())??;

    let snapshot = if bootstrap.root_secret.is_empty() {
        ledger::install_member_bootstrap_for(instance, &bootstrap)?
    } else {
        ledger::install_bootstrap_for(instance, &bootstrap)?
    };
    // Joining replaces the seeded empty local book; it must not survive on
    // the shelf as a phantom the switcher can open.
    ledger::collapse_to_active_for(instance)?;
    if let Some(host) = address
        .parse()
        .ok()
        .and_then(|address| device_at(&bootstrap.devices, &address))
    {
        ledger::remember_address_for(instance, &host, &address)?;
    }
    service.state().message = format!("已加入 {}", offer.book_name);
    Ok(snapshot)
}

/// The device a libp2p address ends in.
fn device_at(devices: &[PeerDevice], address: &Multiaddr) -> Option<String> {
    let peer = address.iter().find_map(|part| match part {
        Protocol::P2p(peer) => Some(peer),
        _ => None,
    })?;
    devices
        .iter()
        .find(|device| peer_id(&device.public_key).is_ok_and(|known| known == peer))
        .map(|device| device.id.clone())
}

/// Drops the invitation after a member or device was revoked. The node closes
/// the revoked device's connection when it notices the ACL change.
pub(crate) fn membership_changed() {
    let service = current_service();
    let mut state = service.state();
    state.invite = None;
    state.revoked = true;
    state.message = "成员或设备已撤销".into();
}

/// What the sync card shows: whether the node runs, the current invite and the
/// other devices. `received` changes when remote data was applied, which is
/// how the UI knows to refresh its snapshot. A book that has other devices
/// starts the node, so they reconnect without a new invitation.
pub(crate) fn status_now() -> SyncStatus {
    let service = current_service();
    let look = {
        let mut state = service.state();
        let now = Instant::now();
        state.asked = Some(now);
        let look = state.looked.is_none_or(|looked| now - looked > REDIAL);
        if look {
            state.looked = Some(now);
        }
        look
    };
    if look && !service.running() {
        let paired = ledger::sync_books_for(service.instance)
            .is_ok_and(|books| books.iter().any(|book| !book.devices.is_empty()));
        service.state().paired = paired;
        if paired {
            if let Err(error) = ensure_running(&service) {
                service.error(error);
            }
        }
    }
    status(&service)
}

fn status(service: &Service) -> SyncStatus {
    let running = service.running();
    let state = service.state();
    let invite = state.invite.as_ref();
    SyncStatus {
        running,
        paired: state.paired,
        invite: invite.map(|invite| invite.code.clone()).unwrap_or_default(),
        invite_address: invite
            .map(|_| format!("{}:{}", best_host(&state.hosts), state.port))
            .unwrap_or_default(),
        invite_kind: invite.map(|invite| invite.offer.kind.clone()).unwrap_or_default(),
        invite_role: invite.map(|invite| invite.offer.role.clone()).unwrap_or_default(),
        peers: state.peers.values().cloned().collect(),
        message: state.message.clone(),
        relay_message: state.relay.clone(),
        received: state.received as i64,
        transport: TRANSPORT.into(),
    }
}

/// The devices of this process that have a node. Two windows of one install
/// are the same device, and only one of them may speak for it.
fn nodes() -> MutexGuard<'static, HashSet<String>> {
    static NODES: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    NODES
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Starts the node if it does not run, and waits until it listens.
fn ensure_running(service: &Arc<Service>) -> Result<(), String> {
    if service.running() {
        return Ok(());
    }
    let marks = ledger::sync_marks_for(service.instance)?;
    let secret = ledger::device_secret_for(service.instance)?;
    if !nodes().insert(marks.device_id.clone()) {
        return Err("同步正在另一个窗口中运行".into());
    }
    let (orders, inbox) = unbounded_channel();
    {
        let mut state = service.state();
        state.asked = Some(Instant::now());
        state.orders = Some(orders);
    }
    let (ready, listening) = mpsc::channel();
    let node_service = service.clone();
    let device_id = marks.device_id;
    thread::spawn(move || {
        let ran = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|error| error.to_string())
            .and_then(|runtime| {
                runtime.block_on(async {
                    let mut node = Node::listen(node_service.clone(), &device_id, secret).await?;
                    let _ = ready.send(Ok(()));
                    node.run(inbox).await;
                    Ok(())
                })
            });
        {
            let mut state = node_service.state();
            state.orders = None;
            // Whoever ended it, the next look at the status starts it again.
            state.looked = None;
            if state.peers.values().any(|peer| peer.connected) {
                state.message = "等待另一台设备连接".into();
            }
            for peer in state.peers.values_mut() {
                peer.connected = false;
            }
        }
        nodes().remove(&device_id);
        if let Err(error) = ran {
            let _ = ready.send(Err(format!("无法监听局域网端口: {error}")));
        }
    });
    listening
        .recv_timeout(JOIN_TIMEOUT)
        .map_err(|_| "无法监听局域网端口: 超时".to_string())??;
    let mut state = service.state();
    if state.message.is_empty() {
        state.message = "等待另一台设备加入".into();
    }
    Ok(())
}

#[derive(NetworkBehaviour)]
struct Behaviour {
    sync: cbor::Behaviour<Request, Reply>,
    /// Notices a device that went away without closing its connection.
    ping: ping::Behaviour,
}

struct Link {
    connection: ConnectionId,
    address: Multiaddr,
    dialed: bool,
    since: Instant,
}

/// The search for the device that shows a code.
struct Finding {
    code: Code,
    dials: HashSet<ConnectionId>,
    /// Devices asked already, each once however many addresses it has.
    asked: HashSet<PeerId>,
    hellos: HashMap<OutboundRequestId, (PeerId, Spake2<Ed25519Group>)>,
    confirms: HashMap<OutboundRequestId, PeerId>,
    refused: Option<String>,
    since: Instant,
    done: mpsc::Sender<Result<Offer, String>>,
}

/// The device a code led to.
struct Host {
    code: Code,
    peer: PeerId,
    offer: Offer,
}

struct Joining {
    peer: PeerId,
    id: OutboundRequestId,
    done: mpsc::Sender<Joined>,
}

/// What a device waiting at the relay for another has to say.
enum AtRelay {
    Waiting,
    Met(Tunnel),
    Failed(String),
}

/// Waits at the relay until the other device comes, again and again if the
/// relay cannot be reached.
async fn wait_at_relay(
    address: String,
    room: Room,
    peer: PeerId,
    tell: UnboundedSender<(PeerId, AtRelay)>,
) {
    let mut pause = RELAY_RETRY;
    loop {
        let began = Instant::now();
        let waiting = || drop(tell.send((peer, AtRelay::Waiting)));
        match relay::meet(&address, &room, waiting).await {
            Ok(tunnel) => {
                let _ = tell.send((peer, AtRelay::Met(tunnel)));
                return;
            }
            Err(error) => drop(tell.send((peer, AtRelay::Failed(error)))),
        }
        if began.elapsed() > RELAY_RETRY_MOST {
            pause = RELAY_RETRY;
        }
        tokio::time::sleep(pause).await;
        pause = (pause * 2).min(RELAY_RETRY_MOST);
    }
}

/// One device's libp2p node, on a thread of its own.
struct Node {
    service: Arc<Service>,
    swarm: Swarm<Behaviour>,
    port: u16,
    marks: SyncMarks,
    books: Vec<SyncBook>,
    /// The other devices the ACLs name, by their libp2p identity.
    known: HashMap<PeerId, PeerDevice>,
    links: HashMap<PeerId, Link>,
    /// Known devices that were asked for their books on this connection.
    greeted: HashSet<PeerId>,
    found: HashMap<PeerId, HashSet<Multiaddr>>,
    /// Requests under way, and whether to ask again after the answer.
    pulls: HashMap<(PeerId, String), bool>,
    asked: HashMap<OutboundRequestId, (PeerId, String)>,
    /// Attachments to get, each with its book; read again when `look` is set.
    missing: Vec<(String, String)>,
    look: bool,
    fetching: HashMap<OutboundRequestId, (PeerId, String)>,
    /// Devices that do not have an attachment either.
    lacking: HashSet<(PeerId, String)>,
    finding: Option<Finding>,
    host: Option<Host>,
    joining: Option<Joining>,
    /// Devices that announced themselves.
    heard: UnboundedReceiver<(PeerId, Multiaddr)>,
    discovery: Discovery,
    /// The device's own keys, to find the rooms at the relay.
    keys: (Vec<u8>, String),
    /// The relay in use, `None` while it is off.
    relay: Option<String>,
    /// The devices this one waits for there.
    waits: HashMap<PeerId, AbortHandle>,
    tunnels: Tunnels,
    tell: UnboundedSender<(PeerId, AtRelay)>,
    at_relay: UnboundedReceiver<(PeerId, AtRelay)>,
    dialed: Option<Instant>,
    pulled: Instant,
}

impl Node {
    async fn listen(
        service: Arc<Service>,
        device_id: &str,
        secret: Vec<u8>,
    ) -> Result<Self, String> {
        let key = ecdsa::Keypair::from(
            ecdsa::SecretKey::try_from_bytes(&secret).map_err(|error| error.to_string())?,
        );
        let keys = (secret, base64_encode(&key.public().to_bytes()));
        let tunnels = Tunnels::default();
        let mut swarm = SwarmBuilder::with_existing_identity(Keypair::from(key))
            .with_tokio()
            .with_tcp(
                tcp::Config::default().nodelay(true),
                noise::Config::new,
                yamux::Config::default,
            )
            .map_err(|error| error.to_string())?
            .with_other_transport(|key| {
                Ok(tunnels
                    .clone()
                    .upgrade(Version::V1Lazy)
                    .authenticate(noise::Config::new(key)?)
                    .multiplex(yamux::Config::default()))
            })
            .map_err(|error| error.to_string())?
            .with_behaviour(|_| {
                let codec = cbor::codec::Codec::default().set_response_size_maximum(MAX_REPLY_BYTES);
                Behaviour {
                    sync: request_response::Behaviour::with_codec(
                        codec,
                        [(protocol(), ProtocolSupport::Full)],
                        request_response::Config::default().with_request_timeout(REQUEST_TIMEOUT),
                    ),
                    ping: ping::Behaviour::new(
                        ping::Config::new().with_interval(PING).with_timeout(PING),
                    ),
                }
            })
            .unwrap_or_else(|never| match never {})
            .with_swarm_config(|config| {
                config.with_idle_connection_timeout(Duration::from_secs(u32::MAX.into()))
            })
            .build();

        // A usual port, so a short code finds this device; the same one across
        // launches while it is free, so the address others remember stays right.
        let wanted = ledger::sync_port_for(service.instance)?;
        let mut port = 0;
        let usual = ports();
        let first = Some(wanted).filter(|port| usual.contains(port));
        for candidate in first.into_iter().chain(usual).chain([0]) {
            let address = address_of(IpAddr::from([0, 0, 0, 0]), candidate);
            {
                // libp2p shares a port with whoever else listens there; another
                // install on this machine would get this one's connections.
                static LISTENING: Mutex<()> = Mutex::new(());
                let _alone = LISTENING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                if TcpListener::bind(("0.0.0.0", candidate)).is_err()
                    || swarm.listen_on(address).is_err()
                {
                    continue;
                }
            }
            port = loop {
                match swarm.select_next_some().await {
                    SwarmEvent::NewListenAddr { address, .. } => {
                        break port_of(&address).unwrap_or(0);
                    }
                    SwarmEvent::ListenerClosed { .. } | SwarmEvent::ListenerError { .. } => break 0,
                    _ => {}
                }
            };
            if port != 0 {
                break;
            }
        }
        if port == 0 {
            return Err("no free port".into());
        }
        if port != wanted {
            ledger::remember_port_for(service.instance, port)?;
        }
        // The other interfaces report themselves right after the first.
        let settle = tokio::time::sleep(Duration::from_millis(200));
        tokio::pin!(settle);
        loop {
            tokio::select! {
                _ = &mut settle => break,
                _ = swarm.select_next_some() => {}
            }
        }
        {
            let mut state = service.state();
            state.port = port;
            state.hosts = hosts_of(swarm.listeners());
        }
        let (tell, heard) = unbounded_channel();
        let discovery = Discovery::start(*swarm.local_peer_id(), tell);
        discovery.announce(announced(swarm.listeners(), port));
        let (tell, at_relay) = unbounded_channel();
        Ok(Self {
            service,
            swarm,
            port,
            marks: SyncMarks { device_id: device_id.into(), ..SyncMarks::default() },
            books: Vec::new(),
            known: HashMap::new(),
            links: HashMap::new(),
            greeted: HashSet::new(),
            found: HashMap::new(),
            pulls: HashMap::new(),
            asked: HashMap::new(),
            missing: Vec::new(),
            look: true,
            fetching: HashMap::new(),
            lacking: HashSet::new(),
            finding: None,
            host: None,
            joining: None,
            heard,
            discovery,
            keys,
            relay: None,
            waits: HashMap::new(),
            tunnels,
            tell,
            at_relay,
            dialed: None,
            pulled: Instant::now(),
        })
    }

    async fn run(&mut self, mut inbox: UnboundedReceiver<Order>) {
        let mut tick = tokio::time::interval(TICK);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            let waiting = unix_now();
            tokio::select! {
                event = self.swarm.select_next_some() => self.on_event(event),
                order = inbox.recv() => match order {
                    Some(Order::Find { code, done }) => self.find(code, done),
                    Some(Order::Join { device, done }) => self.join(device, done),
                    Some(Order::Relay) => self.dialed = None,
                    Some(Order::Stop) | None => return,
                },
                Some((peer, address)) = self.heard.recv() => self.on_heard(peer, address),
                Some((peer, word)) = self.at_relay.recv() => self.on_relay(peer, word),
                _ = tick.tick() => if !self.on_tick() { return },
            }
            // A phone that slept may have lost its sockets without a word.
            if unix_now().saturating_sub(waiting) > SLEPT {
                return;
            }
        }
    }

    fn find(&mut self, code: Code, done: mpsc::Sender<Result<Offer, String>>) {
        if let Some(host) = &self.host {
            if host.code == code && self.links.contains_key(&host.peer) {
                let _ = done.send(Ok(host.offer.clone()));
                return;
            }
        }
        self.host = None;
        let own = hosts_of(self.swarm.listeners());
        let mut addresses = code.addresses(&own);
        if code.at.is_none() {
            // One that announces itself there, at whatever port.
            let there = |address: &&Multiaddr| {
                matches!(host_of(address), Some(IpAddr::V4(host)) if host.octets()[2..] == code.host)
            };
            addresses.extend(self.found.values().flatten().filter(there).cloned());
        }
        let mut dials = HashSet::new();
        for address in addresses {
            // From a port of its own: there may be a connection to it already.
            let dial =
                DialOpts::unknown_peer_id().address(address).allocate_new_port().build();
            let id = dial.connection_id();
            if self.swarm.dial(dial).is_ok() {
                dials.insert(id);
            }
        }
        self.finding = Some(Finding {
            code,
            dials,
            asked: HashSet::new(),
            hellos: HashMap::new(),
            confirms: HashMap::new(),
            refused: None,
            since: Instant::now(),
            done,
        });
        self.check_find();
    }

    fn say_hello(&mut self, peer: PeerId) {
        let own = *self.swarm.local_peer_id();
        let Some(finding) = &mut self.finding else {
            return;
        };
        if !finding.asked.insert(peer) {
            return;
        }
        let (spake, message) = Spake2::<Ed25519Group>::start_a(
            &finding.code.password(),
            &Identity::new(&own.to_bytes()),
            &Identity::new(&peer.to_bytes()),
        );
        let request = Request::Hello { message };
        let id = self.swarm.behaviour_mut().sync.send_request(&peer, request);
        finding.hellos.insert(id, (peer, spake));
    }

    /// Takes an answer that belongs to the search; returns any other.
    fn on_find_reply(&mut self, id: OutboundRequestId, reply: Reply) -> Option<Reply> {
        let Some(finding) = &mut self.finding else {
            return Some(reply);
        };
        if let Some((peer, spake)) = finding.hellos.remove(&id) {
            match reply {
                Reply::Hello { message, proof } => match spake.finish(&message) {
                    Ok(key) if same_bytes(&key_proof(&key, "host"), &proof) => {
                        let request = Request::Confirm { proof: key_proof(&key, "guest") };
                        let id = self.swarm.behaviour_mut().sync.send_request(&peer, request);
                        finding.confirms.insert(id, peer);
                    }
                    _ => finding.refused = Some("邀请码不正确".into()),
                },
                Reply::Refused { error } => {
                    // Other installs nearby have no invitation at all.
                    if finding.refused.is_none() || error != NO_INVITE {
                        finding.refused = Some(error);
                    }
                }
                _ => {}
            }
        } else if let Some(peer) = finding.confirms.remove(&id) {
            match reply {
                Reply::Offer { offer } => {
                    if let Some(finding) = self.finding.take() {
                        let _ = finding.done.send(Ok(offer.clone()));
                        self.host = Some(Host { code: finding.code, peer, offer });
                    }
                }
                Reply::Refused { error } => finding.refused = Some(error),
                _ => {}
            }
        } else {
            return Some(reply);
        }
        self.check_find();
        None
    }

    /// Ends the search when nobody is left to ask.
    fn check_find(&mut self) {
        let over = self.finding.as_ref().is_some_and(|finding| {
            finding.confirms.is_empty()
                && ((finding.dials.is_empty() && finding.hellos.is_empty())
                    || finding.since.elapsed() > FIND_TIMEOUT)
        });
        if over {
            if let Some(finding) = self.finding.take() {
                let error = finding.refused.unwrap_or_else(|| {
                    "找不到显示这个邀请码的设备；请确认两台设备在同一网络".into()
                });
                let _ = finding.done.send(Err(error));
            }
        }
    }

    fn join(&mut self, device: PeerDevice, done: mpsc::Sender<Joined>) {
        match &self.host {
            Some(host) => {
                let peer = host.peer;
                let request = Request::Join { device };
                let id = self.swarm.behaviour_mut().sync.send_request(&peer, request);
                self.joining = Some(Joining { peer, id, done });
            }
            None => {
                let _ = done.send(Err("当前没有可用的邀请".into()));
            }
        }
    }

    fn end_join(&mut self, result: Joined) {
        if let Some(joining) = self.joining.take() {
            let _ = joining.done.send(result);
        }
    }

    /// Whether the node should go on.
    fn on_tick(&mut self) -> bool {
        let now = Instant::now();
        if self.service.state().asked.is_none_or(|asked| now - asked > ABANDONED) {
            return false;
        }
        let Ok(marks) = ledger::sync_marks_for(self.service.instance) else {
            return false;
        };
        // Another identity took over (a backup, a recovery): start again as it.
        if marks.device_id != self.marks.device_id {
            return false;
        }
        if marks != self.marks {
            let changed: Vec<String> = marks
                .books
                .iter()
                .filter(|(id, mark)| self.marks.books.get(*id) != Some(mark))
                .map(|(id, _)| id.clone())
                .collect();
            self.marks = marks;
            self.look = true;
            self.read_books();
            for book_id in changed {
                for peer in self.devices_of(&book_id) {
                    if self.greeted.contains(&peer) {
                        let request = Request::Changed { book_id: book_id.clone() };
                        self.swarm.behaviour_mut().sync.send_request(&peer, request);
                    }
                }
            }
        }
        self.check_find();
        self.greet();
        if now - self.pulled > REPULL {
            self.pulled = now;
            self.greeted.clear();
            self.lacking.clear();
            self.look = true;
        }
        self.fetch_files();
        if self.dialed.is_none_or(|dialed| now - dialed > REDIAL) {
            self.dialed = Some(now);
            self.redial();
            self.look_at_relay();
        }
        self.show_peers();
        true
    }

    /// Reads which devices share which books, and lets go of those that no
    /// longer do.
    fn read_books(&mut self) {
        match ledger::sync_books_for(self.service.instance) {
            Ok(books) => self.books = books,
            Err(error) => {
                self.service.error(error);
                return;
            }
        }
        let mut known = HashMap::new();
        for device in self.books.iter().flat_map(|book| &book.devices) {
            if let Ok(peer) = peer_id(&device.public_key) {
                known.insert(peer, device.clone());
            }
        }
        for peer in std::mem::take(&mut self.known).into_keys() {
            if !known.contains_key(&peer) && self.links.contains_key(&peer) {
                let _ = self.swarm.disconnect_peer_id(peer);
            }
        }
        self.known = known;
        self.service.state().paired = !self.known.is_empty();
    }

    fn devices_of(&self, book_id: &str) -> Vec<PeerId> {
        self.books
            .iter()
            .filter(|book| book.book_id == book_id)
            .flat_map(|book| &book.devices)
            .filter_map(|device| peer_id(&device.public_key).ok())
            .collect()
    }

    /// Asks each connected device for the books it shares, once, and closes
    /// connections of strangers that did not join.
    fn greet(&mut self) {
        let mut new = Vec::new();
        let mut strangers = Vec::new();
        let mut guests: HashSet<PeerId> = self
            .service
            .state()
            .invite
            .as_ref()
            .map(|invite| invite.sessions.keys().copied().collect())
            .unwrap_or_default();
        guests.extend(self.host.as_ref().map(|host| host.peer));
        for (peer, link) in &self.links {
            if self.known.contains_key(peer) {
                if self.greeted.insert(*peer) {
                    new.push(*peer);
                }
            } else if link.since.elapsed() > STRANGER_TTL
                && !guests.contains(peer)
            {
                strangers.push(*peer);
            }
        }
        for peer in strangers {
            let _ = self.swarm.disconnect_peer_id(peer);
        }
        for peer in new {
            let books: Vec<String> = self.books.iter().map(|book| book.book_id.clone()).collect();
            for book_id in books {
                if self.devices_of(&book_id).contains(&peer) {
                    self.pull(peer, &book_id);
                }
            }
        }
    }

    fn relayed(&self, peer: &PeerId) -> bool {
        self.links.get(peer).is_some_and(|link| relay::relayed(&link.address))
    }

    /// Waits at the relay for each device that is not connected.
    fn look_at_relay(&mut self) {
        let relay = ledger::relay_address_for(self.service.instance).unwrap_or_default();
        if relay != self.relay {
            for (_, wait) in self.waits.drain() {
                wait.abort();
            }
            for link in self.links.values().filter(|link| relay::relayed(&link.address)) {
                self.swarm.close_connection(link.connection);
            }
            self.relay = relay;
        }
        let (known, links) = (&self.known, &self.links);
        self.waits.retain(|peer, wait| {
            let needed = known.contains_key(peer) && !links.contains_key(peer);
            if !needed {
                wait.abort();
            }
            needed
        });
        if self.relay.is_none() || !self.known.is_empty() && self.waits.is_empty()
            && self.known.keys().all(|peer| self.links.contains_key(peer) && !self.relayed(peer))
        {
            self.service.state().relay.clear();
        }
        let Some(address) = &self.relay else {
            return;
        };
        for (peer, device) in &self.known {
            if self.links.contains_key(peer) || self.waits.contains_key(peer) {
                continue;
            }
            match Room::between(&self.keys.0, &self.keys.1, &device.public_key) {
                Ok(room) => {
                    let wait = wait_at_relay(address.clone(), room, *peer, self.tell.clone());
                    self.waits.insert(*peer, tokio::spawn(wait).abort_handle());
                }
                Err(error) => self.service.error(error),
            }
        }
    }

    fn on_relay(&mut self, peer: PeerId, word: AtRelay) {
        // One that was called off may have spoken before.
        if !self.waits.contains_key(&peer) {
            return;
        }
        let message = match word {
            AtRelay::Waiting => "relay 已连接；等待另一台设备上线".into(),
            AtRelay::Failed(error) => error,
            AtRelay::Met(tunnel) => {
                self.waits.remove(&peer);
                if !self.links.contains_key(&peer) {
                    self.enter(peer, tunnel);
                }
                "relay 已连接".into()
            }
        };
        self.service.state().relay = message;
    }

    /// Both devices dial, so one takes the part of the listener.
    fn enter(&mut self, peer: PeerId, tunnel: Tunnel) {
        let first = self
            .known
            .get(&peer)
            .is_some_and(|device| self.keys.1 < device.public_key);
        let mut dial = DialOpts::peer_id(peer)
            .condition(PeerCondition::Always)
            .addresses(vec![self.tunnels.add(tunnel)]);
        if !first {
            dial = dial.override_role();
        }
        let _ = self.swarm.dial(dial.build());
    }

    fn redial(&mut self) {
        #[cfg(test)]
        if self.service.state().no_lan {
            return;
        }
        let remembered = ledger::addresses_for(self.service.instance).unwrap_or_default();
        for (peer, device) in &self.known {
            // One reached through the relay may be near again.
            if self.links.contains_key(peer) && !self.relayed(peer) {
                continue;
            }
            let mut addresses: Vec<Multiaddr> =
                self.found.get(peer).into_iter().flatten().cloned().collect();
            if let Some(address) = remembered.get(&device.id).and_then(|text| text.parse().ok()) {
                addresses.push(address);
            }
            if !addresses.is_empty() {
                // It may simply not run now.
                let _ = self.swarm.dial(
                    DialOpts::peer_id(*peer)
                        .condition(PeerCondition::NotDialing)
                        .addresses(addresses)
                        .build(),
                );
            }
        }
    }

    fn show_peers(&self) {
        let mut state = self.service.state();
        let ways = |peers: &BTreeMap<String, SyncPeer>| -> Vec<(String, bool)> {
            let connected = peers.values().filter(|peer| peer.connected);
            connected.map(|peer| (peer.device_id.clone(), peer.direction == RELAYED)).collect()
        };
        let before = ways(&state.peers);
        state.peers = self
            .known
            .iter()
            .map(|(peer, device)| {
                let link = self.links.get(peer);
                let shown = SyncPeer {
                    device_id: device.id.clone(),
                    name: device.name.clone(),
                    address: link
                        .and_then(|link| host_of(&link.address))
                        .map(|host| host.to_string())
                        .unwrap_or_default(),
                    direction: match link {
                        Some(link) if relay::relayed(&link.address) => RELAYED.into(),
                        Some(link) if link.dialed => "outgoing".into(),
                        Some(_) => "incoming".into(),
                        None => String::new(),
                    },
                    connected: link.is_some(),
                };
                (device.id.clone(), shown)
            })
            .collect();
        if ways(&state.peers) != before {
            let message = match state.peers.values().find(|peer| peer.connected) {
                Some(peer) if peer.direction == RELAYED => format!("已通过 relay 连接 {}", peer.name),
                Some(peer) => format!("已直连 {}", peer.name),
                None => "等待另一台设备连接".into(),
            };
            state.message = message;
        }
    }

    fn pull(&mut self, peer: PeerId, book_id: &str) {
        if let Some(again) = self.pulls.get_mut(&(peer, book_id.to_string())) {
            *again = true;
            return;
        }
        match ledger::book_pull_for(self.service.instance, book_id) {
            Ok(pull) => {
                let request = Request::Pull { pull, port: self.port };
                let id = self.swarm.behaviour_mut().sync.send_request(&peer, request);
                self.asked.insert(id, (peer, book_id.to_string()));
                self.pulls.insert((peer, book_id.to_string()), false);
            }
            Err(error) => self.service.error(error),
        }
    }

    /// Asks connected devices for missing attachments, one at a time each.
    fn fetch_files(&mut self) {
        if std::mem::take(&mut self.look) {
            match ledger::missing_files_for(self.service.instance) {
                Ok(missing) => self.missing = missing,
                Err(error) => self.service.error(error),
            }
        }
        if self.missing.is_empty() {
            return;
        }
        for peer in self.greeted.iter().copied().collect::<Vec<_>>() {
            if self.fetching.values().any(|(busy, _)| *busy == peer) {
                continue;
            }
            let next = self.missing.iter().find(|(book_id, file)| {
                !self.fetching.values().any(|(_, other)| other == file)
                    && !self.lacking.contains(&(peer, file.clone()))
                    && self.devices_of(book_id).contains(&peer)
            });
            if let Some((book_id, file)) = next.cloned() {
                let request = Request::File { book_id, file: file.clone() };
                let id = self.swarm.behaviour_mut().sync.send_request(&peer, request);
                self.fetching.insert(id, (peer, file));
            }
        }
    }

    fn on_file(&mut self, peer: PeerId, file: String, reply: Reply) {
        let dir = crate::files::dir_of(self.service.instance);
        let kept = match (reply, dir) {
            (Reply::File { bytes: Some(bytes) }, Some(dir)) => {
                crate::files::receive(&dir, &file, &bytes)
                    .inspect_err(|error| self.service.error(format!("同步失败: {error}")))
                    .is_ok()
            }
            _ => false,
        };
        if kept {
            self.missing.retain(|(_, other)| *other != file);
            self.service.bump();
        } else {
            self.lacking.insert((peer, file));
        }
        self.fetch_files();
    }

    fn on_heard(&mut self, peer: PeerId, address: Multiaddr) {
        let addresses = self.found.entry(peer).or_default();
        // Old ones do not always expire.
        if addresses.len() >= 8 && !addresses.contains(&address) {
            addresses.clear();
        }
        // The first word from a device is the moment to dial.
        if addresses.insert(address) && self.known.contains_key(&peer) {
            self.dialed = None;
        }
    }

    fn announce(&self) {
        self.discovery.announce(announced(self.swarm.listeners(), self.port));
    }

    fn on_event(&mut self, event: SwarmEvent<BehaviourEvent>) {
        match event {
            SwarmEvent::ConnectionEstablished { peer_id, connection_id, endpoint, .. } => {
                let link = Link {
                    connection: connection_id,
                    address: endpoint.get_remote_address().clone(),
                    dialed: endpoint.is_dialer(),
                    since: Instant::now(),
                };
                let direct = !relay::relayed(&link.address);
                if !self.links.contains_key(&peer_id) {
                    self.links.insert(peer_id, link);
                } else if direct && self.relayed(&peer_id) {
                    // Near again: go on without the relay, and ask anew for what
                    // was on its way there.
                    if let Some(old) = self.links.insert(peer_id, link) {
                        self.swarm.close_connection(old.connection);
                    }
                    self.greeted.remove(&peer_id);
                } else if !direct {
                    self.swarm.close_connection(connection_id);
                }
                if self.finding.as_mut().is_some_and(|find| find.dials.remove(&connection_id)) {
                    self.say_hello(peer_id);
                    self.check_find();
                }
            }
            SwarmEvent::ConnectionClosed { peer_id, num_established: 0, .. } => {
                self.links.remove(&peer_id);
                self.greeted.remove(&peer_id);
                self.dialed = None;
            }
            SwarmEvent::OutgoingConnectionError { connection_id, .. } => {
                if let Some(finding) = &mut self.finding {
                    finding.dials.remove(&connection_id);
                }
                self.check_find();
            }
            // A network was joined or left.
            SwarmEvent::NewListenAddr { .. } | SwarmEvent::ExpiredListenAddr { .. } => {
                self.service.state().hosts = hosts_of(self.swarm.listeners());
                self.announce();
                self.dialed = None;
            }
            SwarmEvent::Behaviour(BehaviourEvent::Ping(ping::Event {
                connection,
                result: Err(ping::Failure::Timeout | ping::Failure::Other { .. }),
                ..
            })) => {
                self.swarm.close_connection(connection);
                self.dialed = None;
            }
            SwarmEvent::Behaviour(BehaviourEvent::Sync(event)) => self.on_sync(event),
            _ => {}
        }
    }

    fn on_sync(&mut self, event: request_response::Event<Request, Reply>) {
        match event {
            request_response::Event::Message { peer, message, .. } => match message {
                request_response::Message::Request { request, channel, .. } => {
                    self.on_request(peer, request, channel);
                }
                request_response::Message::Response { request_id, response } => {
                    self.on_reply(request_id, response);
                }
            },
            request_response::Event::OutboundFailure { request_id, error, .. } => {
                if self.joining.as_ref().is_some_and(|joining| joining.id == request_id) {
                    self.end_join(Err(format!("无法连接: {error}")));
                } else if let Some(pull) = self.asked.remove(&request_id) {
                    self.pulls.remove(&pull);
                } else if let Some(failed) = self.fetching.remove(&request_id) {
                    self.lacking.insert(failed);
                } else if let Some(finding) = &mut self.finding {
                    finding.hellos.remove(&request_id);
                    finding.confirms.remove(&request_id);
                    self.check_find();
                }
            }
            _ => {}
        }
    }

    fn on_request(&mut self, peer: PeerId, request: Request, channel: ResponseChannel<Reply>) {
        let reply = match request {
            Request::Hello { message } => {
                greet_guest(&self.service, *self.swarm.local_peer_id(), peer, &message)
                    .unwrap_or_else(|error| Reply::Refused { error })
            }
            Request::Confirm { proof } => confirm_guest(&self.service, peer, &proof)
                .map_or_else(|error| Reply::Refused { error }, |offer| Reply::Offer { offer }),
            Request::Join { device } => {
                match admit(&self.service, peer, &device) {
                    Ok(bootstrap) => {
                        self.service.bump();
                        Reply::Joined { bootstrap: Box::new(bootstrap) }
                    }
                    Err(error) => {
                        self.service.error(format!("连接失败: {error}"));
                        Reply::Refused { error }
                    }
                }
            }
            Request::Pull { pull, port } => self
                .answer(peer, &pull, port)
                .unwrap_or_else(|error| Reply::Refused { error }),
            Request::Changed { book_id } => {
                if self.devices_of(&book_id).contains(&peer) {
                    self.lacking.retain(|(other, _)| *other != peer);
                    self.pull(peer, &book_id);
                }
                Reply::Noted
            }
            Request::File { book_id, file } => self
                .device_id(peer, &book_id)
                .and_then(|_| ledger::attachment_for(self.service.instance, &book_id, &file))
                .map_or_else(|error| Reply::Refused { error }, |bytes| Reply::File { bytes }),
        };
        let _ = self.swarm.behaviour_mut().sync.send_response(channel, reply);
    }

    /// The device behind a connection, if it is in the book. The ACL decides at
    /// this moment, not as of the last tick.
    fn device_id(&self, peer: PeerId, book_id: &str) -> Result<String, String> {
        ledger::device_in_book_for(self.service.instance, book_id, |public_key| {
            peer_id(public_key).is_ok_and(|known| known == peer)
        })?
        .ok_or_else(|| "这台设备尚未加入当前账本".into())
    }

    fn answer(&mut self, peer: PeerId, pull: &BookPull, port: u16) -> Result<Reply, String> {
        let instance = self.service.instance;
        let device_id = self.device_id(peer, &pull.book_id)?;
        let (reply, behind) = ledger::book_reply_for(instance, pull)?;
        if behind {
            self.pull(peer, &pull.book_id);
        }
        if let Some(host) = self.links.get(&peer).and_then(|link| host_of(&link.address)) {
            let address = address_of(host, port).to_string();
            if ledger::remember_address_for(instance, &device_id, &address)? {
                self.service.bump();
            }
        }
        Ok(Reply::Book { reply: Box::new(reply) })
    }

    fn on_reply(&mut self, id: OutboundRequestId, reply: Reply) {
        let Some(reply) = self.on_find_reply(id, reply) else {
            return;
        };
        if self.joining.as_ref().is_some_and(|joining| joining.id == id) {
            let address = self
                .joining
                .as_ref()
                .and_then(|joining| {
                    let link = self.links.get(&joining.peer)?;
                    link.address.clone().with_p2p(joining.peer).ok()
                })
                .map(|address| address.to_string())
                .unwrap_or_default();
            self.end_join(match reply {
                Reply::Joined { bootstrap } => Ok((bootstrap, address)),
                Reply::Refused { error } => Err(error),
                _ => Err("配对没有返回账本".into()),
            });
            return;
        }
        if let Some((peer, file)) = self.fetching.remove(&id) {
            return self.on_file(peer, file, reply);
        }
        let Some((peer, book_id)) = self.asked.remove(&id) else {
            return;
        };
        let again = self.pulls.remove(&(peer, book_id.clone())).unwrap_or(false);
        match reply {
            Reply::Book { reply } if reply.book_id == book_id => {
                match ledger::apply_book_reply_for(self.service.instance, &reply) {
                    Ok(true) => self.service.bump(),
                    Ok(false) => {}
                    Err(error) => {
                        self.service.error(format!("同步失败: {error}"));
                        return;
                    }
                }
            }
            Reply::Refused { error } => {
                self.service.error(error);
                return;
            }
            _ => return,
        }
        if again {
            self.pull(peer, &book_id);
        }
    }
}

const NO_INVITE: &str = "当前没有可用的邀请";

/// The invitation, if it still stands.
fn standing(state: &mut ServiceState) -> Result<&mut InviteState, String> {
    let revoked = state.revoked;
    let invite = state
        .invite
        .as_mut()
        .ok_or(if revoked { "邀请已撤销" } else { NO_INVITE })?;
    if Instant::now() > invite.expires {
        return Err("邀请码已过期".into());
    }
    if invite.tries >= MAX_TRIES {
        return Err("输错次数过多，邀请已作废".into());
    }
    Ok(invite)
}

/// Answers a device that says it knows the code. Its try counts until it shows
/// that it does: this answer already lets it check one guess.
fn greet_guest(
    service: &Service,
    own: PeerId,
    peer: PeerId,
    message: &[u8],
) -> Result<Reply, String> {
    let mut state = service.state();
    let invite = standing(&mut state)?;
    invite.tries += 1;
    let (spake, answer) = Spake2::<Ed25519Group>::start_b(
        &parse_code(&invite.code)?.password(),
        &Identity::new(&peer.to_bytes()),
        &Identity::new(&own.to_bytes()),
    );
    let key = spake.finish(message).map_err(|_| "邀请码不正确")?;
    let proof = key_proof(&key, "host");
    invite.sessions.insert(peer, Session { key, confirmed: false });
    Ok(Reply::Hello { message: answer, proof })
}

fn confirm_guest(service: &Service, peer: PeerId, proof: &[u8]) -> Result<Offer, String> {
    let mut state = service.state();
    let revoked = state.revoked;
    let invite = state
        .invite
        .as_mut()
        .ok_or(if revoked { "邀请已撤销" } else { NO_INVITE })?;
    let session = invite.sessions.get_mut(&peer).ok_or("邀请码不正确")?;
    if !same_bytes(&key_proof(&session.key, "guest"), proof) {
        return Err("邀请码不正确".into());
    }
    if !session.confirmed {
        session.confirmed = true;
        invite.tries -= 1;
    }
    Ok(invite.offer.clone())
}

/// Lets a device in that has shown the code. The invitation is used up by the
/// first one that joins with it.
fn admit(service: &Service, peer: PeerId, device: &PeerDevice) -> Result<Bootstrap, String> {
    let (book_id, kind, role) = {
        let mut state = service.state();
        let invite = standing(&mut state)?;
        if !invite.sessions.get(&peer).is_some_and(|session| session.confirmed)
            || peer_id(&device.public_key)? != peer
        {
            return Err("邀请校验失败".into());
        }
        if invite.used_by.as_ref().is_some_and(|used| used != &device.id) {
            return Err("邀请码已被另一台设备使用".into());
        }
        let offer = &invite.offer;
        (offer.book_id.clone(), offer.kind.clone(), offer.role.clone())
    };
    let bootstrap = ledger::admit_device_for(service.instance, &book_id, |store| {
        match kind.as_str() {
            MEMBER_INVITE => {
                store.pair_member(device, &role)?;
                store.member_bootstrap_data(&role)
            }
            MEMBER_DEVICE_INVITE => {
                store.pair_member_device(device)?;
                store.member_device_bootstrap_data()
            }
            _ => {
                store.pair_device(device)?;
                store.bootstrap_data()
            }
        }
    })?;
    if let Some(invite) = service.state().invite.as_mut() {
        invite.used_by = Some(device.id.clone());
    }
    Ok(bootstrap)
}

/// The libp2p identity of a device's public key, as the ACL keeps it.
fn peer_id(public_key: &str) -> Result<PeerId, String> {
    let bytes = base64_decode(public_key).ok_or("a device public key is not base64")?;
    let key = ecdsa::PublicKey::try_from_bytes(&bytes)
        .map_err(|_| "a device public key is malformed")?;
    Ok(PublicKey::from(key).to_peer_id())
}

/// The addresses of this device others can use.
fn announced<'a>(listeners: impl Iterator<Item = &'a Multiaddr>, port: u16) -> Vec<Multiaddr> {
    hosts_of(listeners)
        .iter()
        .filter_map(|host| host.parse::<Ipv4Addr>().ok())
        .filter(|host| !host.is_loopback())
        .map(|host| address_of(host.into(), port))
        .collect()
}

fn address_of(host: IpAddr, port: u16) -> Multiaddr {
    Multiaddr::from(host).with(Protocol::Tcp(port))
}

fn host_of(address: &Multiaddr) -> Option<IpAddr> {
    address.iter().find_map(|part| match part {
        Protocol::Ip4(host) => Some(host.into()),
        Protocol::Ip6(host) => Some(host.into()),
        _ => None,
    })
}

fn port_of(address: &Multiaddr) -> Option<u16> {
    address.iter().find_map(|part| match part {
        Protocol::Tcp(port) => Some(port),
        _ => None,
    })
}

/// Where another device may reach this one: every IPv4 address it listens on.
/// The way to the internet does not tell; with a VPN or a proxy on, it is not
/// the local network's. Loopback comes first so two installs on one machine
/// (tests, a desktop and a simulator) pair without touching the network.
fn hosts_of<'a>(listeners: impl Iterator<Item = &'a Multiaddr>) -> Vec<String> {
    let mut hosts: Vec<Ipv4Addr> = listeners
        .filter_map(host_of)
        .filter_map(|host| match host {
            IpAddr::V4(host) if !host.is_loopback() && !host.is_unspecified() => Some(host),
            _ => None,
        })
        .collect();
    hosts.sort_by_key(|host| (!host.is_private(), *host));
    hosts.dedup();
    std::iter::once(Ipv4Addr::LOCALHOST)
        .chain(hosts)
        .map(|host| host.to_string())
        .collect()
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn same_bytes(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len()
        && left
            .iter()
            .zip(right)
            .fold(0u8, |difference, (left, right)| difference | (left ^ right))
            == 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ledger::hex;
    use serde_json::json;

    #[test]
    fn a_code_is_short_and_forgives_how_it_is_typed() {
        let code = make_code(Ipv4Addr::new(192, 168, 101, 199)).unwrap();
        assert_eq!(code.len(), 9);
        let parsed = parse_code(&code).unwrap();
        assert_eq!(parsed.host, [101, 199]);
        let typed = format!(" {} ", code.to_lowercase().replace('-', " ").replace('0', "o"));
        assert_eq!(parse_code(&typed).unwrap(), parsed);
        assert_eq!(parse_code("L0Oi-0000").unwrap().digits, "10010000");
        for wrong in ["", "1234", "1234-56789", "1234-567U", "1234-5678@", "1234-5678@home"] {
            assert!(parse_code(wrong).is_err(), "{wrong}");
        }

        // It leads to the same end in each network this device is in.
        let own = ["127.0.0.1".to_string(), "192.168.3.4".into(), "192.168.9.9".into()];
        let addresses = parsed.addresses(&own);
        assert_eq!(addresses.len(), ports().len() + 1);
        assert_eq!(host_of(addresses.last().unwrap()), Some([192, 168, 101, 199].into()));
        let elsewhere = parse_code(&format!("{code}@10.1.2.3:99")).unwrap();
        assert_eq!(elsewhere.addresses(&own), [address_of([10, 1, 2, 3].into(), 99)]);
    }

    #[test]
    fn an_invitation_names_a_home_network_before_a_vpn() {
        let listeners: Vec<Multiaddr> = ["203.0.113.9", "127.0.0.2", "172.17.0.1", "10.99.0.7"]
            .into_iter()
            .map(|host| address_of(host.parse().unwrap(), 1))
            .collect();
        let hosts = hosts_of(listeners.iter());
        assert_eq!(hosts, ["127.0.0.1", "10.99.0.7", "172.17.0.1", "203.0.113.9"]);
        assert_eq!(best_host(&hosts), Ipv4Addr::new(10, 99, 0, 7));
    }

    /// The code with this machine's port: other tests have nodes here too.
    fn code_of(status: SyncStatus) -> String {
        let port = status.invite_address.rsplit(':').next().unwrap().to_string();
        format!("{}@127.0.0.1:{port}", status.invite)
    }

    #[test]
    fn wrong_and_late_codes_do_not_get_in() {
        let (host, guest) = (Install::open(""), Install::open(""));
        let code = host.run(|| code_of(start().unwrap()));
        let last = if code.as_bytes()[8] == b'0' { "1" } else { "0" };
        let wrong = format!("{}{last}{}", &code[..8], &code[9..]);
        let look = |code: &str| {
            let code = code.to_string();
            guest.run(move || preview(&code))
        };
        // The right code does not use up tries, wrong ones do.
        for _ in 0..8 {
            assert!(look(&code).unwrap().can_join);
        }
        for _ in 0..MAX_TRIES {
            assert_eq!(look(&wrong).unwrap_err(), "邀请码不正确");
        }
        assert!(look(&code).unwrap_err().contains("作废"));

        let code = host.run(|| code_of(start().unwrap()));
        host.run(|| {
            current_service().state().invite.as_mut().unwrap().expires = Instant::now();
        });
        assert_eq!(look(&code).unwrap_err(), "邀请码已过期");
        assert_eq!(guest.run(|| ledger::current().unwrap().acl.members.len()), 1);
    }

    /// An install of the app: its ledger and node belong to this thread.
    struct Install {
        orders: mpsc::Sender<Box<dyn FnOnce() + Send>>,
    }

    impl Install {
        fn open(saved: &str) -> Self {
            let (orders, inbox) = mpsc::channel::<Box<dyn FnOnce() + Send>>();
            thread::spawn(move || inbox.into_iter().for_each(|order| order()));
            let install = Self { orders };
            let saved = saved.to_string();
            install.run(move || ledger::load(&saved).unwrap());
            install
        }

        fn run<R: Send + 'static>(&self, act: impl FnOnce() -> R + Send + 'static) -> R {
            let (done, result) = mpsc::channel();
            self.orders.send(Box::new(move || drop(done.send(act())))).unwrap();
            result.recv().unwrap()
        }

        fn spend(&self, amount: i64) {
            self.run(move || {
                let now = ledger::current().unwrap();
                let command = json!({
                    "command_id": format!("cmd-{}-{amount}", now.device_id),
                    "book_id": now.book_id,
                    "device_id": now.device_id,
                    "acl_rev": now.acl.rev,
                    "issued_at": "2026-12-08T00:00:00Z",
                    "payload": {
                        "type": "post_expense",
                        "account_id": "acc-cash",
                        "category_id": "cat-food",
                        "amount_minor": amount,
                        "currency": "CNY",
                        "occurred_on": "2026-12-08",
                    },
                });
                ledger::dispatch(&ledger::sign(&command.to_string()).unwrap()).unwrap();
            });
        }

        fn worth(&self) -> i64 {
            self.run(|| ledger::current().unwrap().totals.net_worth_minor)
        }

        /// Asks for the status as the app does, until `ready`.
        fn wait(&self, what: &str, ready: impl Fn(&Self, &SyncStatus) -> bool) {
            let started = Instant::now();
            loop {
                let status = self.run(status_now);
                if ready(self, &status) {
                    return;
                }
                assert!(started.elapsed() < Duration::from_secs(40), "{what}: {status:?}");
                thread::sleep(Duration::from_millis(100));
            }
        }
    }

    #[test]
    fn devices_pair_sync_reconnect_and_part_over_the_network() {
        let first = Install::open("");
        first.spend(100);
        let invite = first.run(|| code_of(start_member(ROLE_EDITOR).unwrap()));
        let second = Install::open("");
        let code = invite.clone();
        assert_eq!(second.run(move || join(&code).unwrap().totals.net_worth_minor), -100);
        // The invitation lets in one device.
        let third = Install::open("");
        assert!(third.run(move || join(&invite).unwrap_err()).contains("另一台设备使用"));

        first.wait("connected", |_, status| status.peers.iter().any(|peer| peer.connected));
        second.spend(10);
        first.wait("the second's change", |first, _| first.worth() == -110);
        first.spend(5);
        second.wait("the first's change", |second, _| second.worth() == -115);

        // The second device restarts, having changed something while away, and
        // the first moved on too. No invitation is needed again.
        second.spend(1);
        first.wait("the last change", |first, _| first.worth() == -116);
        let saved = second.run(|| {
            let saved = ledger::export_update().unwrap();
            reset_current();
            saved
        });
        first.wait("the second is gone", |_, status| {
            status.peers.iter().all(|peer| !peer.connected)
        });
        first.spend(7);
        let second = Install::open(&saved);
        second.spend(3);
        second.wait("caught up", |second, _| second.worth() == -126);
        first.wait("caught up too", |first, _| first.worth() == -126);

        // A revoked member is let go and learns nothing more.
        let member = second.run(|| ledger::current().unwrap().identity.user_id);
        first.run(move || {
            ledger::revoke_member(&member).unwrap();
            membership_changed();
        });
        second.wait("cut off", |_, status| status.peers.iter().all(|peer| !peer.connected));
        first.spend(9);
        thread::sleep(Duration::from_secs(7));
        assert_eq!(second.worth(), -126);
        assert_eq!(first.worth(), -135);
    }

    /// A data folder of a test's own, deleted with it.
    struct Folder(std::path::PathBuf);

    impl Folder {
        fn new() -> Self {
            let id = hex(&crypto::random_bytes::<8>().unwrap());
            let path = std::env::temp_dir().join(format!("wealth-files-{id}"));
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn path(&self) -> String {
            self.0.display().to_string()
        }

        fn read(&self, file: &str) -> Option<Vec<u8>> {
            crate::files::read(&self.path(), file).unwrap()
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    impl Install {
        fn keep_files_in(&self, folder: &Folder) {
            let path = folder.path();
            self.run(move || crate::files::set_dir(instance_key(), path));
        }

        /// Records an expense with a file, as the app does.
        fn attach(&self, folder: &Folder, id: &str, bytes: &[u8]) -> String {
            let file = crate::files::attachment_name(bytes, "png");
            crate::files::write(&folder.path(), &file, bytes).unwrap();
            let (id, named) = (id.to_string(), file.clone());
            self.run(move || {
                let now = ledger::current().unwrap();
                let command = json!({
                    "command_id": id,
                    "book_id": now.book_id,
                    "device_id": now.device_id,
                    "acl_rev": now.acl.rev,
                    "issued_at": "2026-12-08T00:00:00Z",
                    "payload": {
                        "type": "post_expense",
                        "account_id": "acc-cash",
                        "category_id": "cat-food",
                        "amount_minor": 1,
                        "currency": "CNY",
                        "occurred_on": "2026-12-08",
                        "attachments": [{ "name": "receipt.png", "file": named }],
                    },
                });
                ledger::dispatch(&ledger::sign(&command.to_string()).unwrap()).unwrap();
            });
            file
        }
    }

    #[test]
    fn attachments_follow_over_the_network() {
        let (one, two) = (Folder::new(), Folder::new());
        let (first, second) = (Install::open(""), Install::open(""));
        first.keep_files_in(&one);
        second.keep_files_in(&two);
        let photo = vec![7u8; 3 * 1024 * 1024];
        let before = first.attach(&one, "cmd-photo", &photo);
        crate::files::write(&one.path(), "attachments/private.png", b"not in the book").unwrap();
        let invite = first.run(|| code_of(start_member(ROLE_EDITOR).unwrap()));
        second.run(move || join(&invite).map(drop).unwrap());
        second.wait("the file from before", |_, _| two.read(&before).as_ref() == Some(&photo));
        first.run(status_now);
        let after = second.attach(&two, "cmd-back", b"from the second");
        first.wait("the file back", |_, _| one.read(&after).is_some());

        // Only what the book names is handed out, and never a path elsewhere.
        for file in ["attachments/private.png", "ledger/0-1.bin", "../secret"] {
            let handed = first.run(move || {
                let book = ledger::current().unwrap().book_id;
                ledger::attachment_for(instance_key(), &book, file).unwrap()
            });
            assert_eq!(handed, None, "{file}");
        }
        // Content that is not what its name says is refused.
        let name = crate::files::attachment_name(b"true", "png");
        assert!(crate::files::receive(&two.path(), &name, b"false").is_err());
        assert_eq!(two.read(&name), None);
    }

    fn paired() -> (Install, Install) {
        let (first, second) = (Install::open(""), Install::open(""));
        let invite = first.run(|| code_of(start().unwrap()));
        second.run(move || join(&invite).map(drop).unwrap());
        (first, second)
    }

    fn connected(status: &SyncStatus) -> bool {
        status.peers.iter().any(|peer| peer.connected)
    }

    /// Where they were is forgotten; only their announcements are left.
    #[test]
    fn devices_that_both_moved_find_each_other_by_announcement() {
        let (first, second) = paired();
        first.wait("connected", |_, status| connected(status));
        second.wait("connected", |_, status| connected(status));
        for install in [&first, &second] {
            install.run(|| {
                let instance = instance_key();
                for id in ledger::addresses_for(instance).unwrap().into_keys() {
                    let gone = address_of([192, 0, 2, 1].into(), 9).to_string();
                    ledger::remember_address_for(instance, &id, &gone).unwrap();
                }
                current_service().order(Order::Stop).unwrap();
            });
        }
        second.spend(10);
        first.wait("the change of the device that moved", |first, _| {
            second.run(status_now);
            first.worth() == -10
        });
    }

    fn relay_on(port: u16) {
        use crate::relay_server::{RelayConfig, RelayServer};
        let listen = format!("127.0.0.1:{port}");
        let server = RelayServer::bind(RelayConfig { listen, ..Default::default() }).unwrap();
        thread::spawn(move || server.serve());
    }

    fn free_port() -> u16 {
        TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port()
    }

    /// Takes the local network away; only the relay is left.
    fn part(install: &Install, address: String) {
        install.run(move || {
            crate::relay::configure("custom", &address, true).map(drop).unwrap();
            current_service().state().no_lan = true;
            let _ = current_service().order(Order::Stop);
        });
    }

    fn through_relay(status: &SyncStatus) -> bool {
        status.peers.iter().any(|peer| peer.connected && peer.direction == RELAYED)
    }

    #[test]
    fn devices_apart_sync_through_the_relay() {
        through_the_relay(start);
    }

    #[test]
    fn a_member_apart_syncs_through_the_relay() {
        through_the_relay(|| start_member(ROLE_EDITOR));
    }

    fn through_the_relay(invite: fn() -> Result<SyncStatus, String>) {
        let (one, two) = (Folder::new(), Folder::new());
        let (first, second) = (Install::open(""), Install::open(""));
        first.keep_files_in(&one);
        second.keep_files_in(&two);
        let code = first.run(move || code_of(invite().unwrap()));
        second.run(move || join(&code).map(drop).unwrap());
        // The relay is not there at first; both go on.
        let port = free_port();
        part(&first, format!("127.0.0.1:{port}"));
        part(&second, format!("127.0.0.1:{port}"));
        first.spend(100);
        second.spend(10);
        first.wait("the relay to fail", |_, status| {
            second.run(status_now);
            !status.relay_message.is_empty()
        });
        relay_on(port);
        first.wait("both changes", |_, status| {
            second.run(status_now);
            first.worth() == -110 && second.worth() == -110 && through_relay(status)
        });
        let photo: Vec<u8> = (0..3_000_000u32).map(|at| (at * 7 % 251) as u8).collect();
        let file = first.attach(&one, "cmd-photo", &photo);
        second.wait("the attachment", |_, _| {
            first.run(status_now);
            two.read(&file).as_ref() == Some(&photo)
        });
        // Near again, they go on without the relay.
        for install in [&first, &second] {
            install.run(|| {
                current_service().state().no_lan = false;
                current_service().order(Order::Relay).unwrap();
            });
        }
        second.wait("a direct connection", |_, status| {
            let other = first.run(status_now);
            connected(status) && !through_relay(status) && connected(&other) && !through_relay(&other)
        });
        first.spend(1);
        second.wait("a change after that", |_, _| {
            first.run(status_now);
            second.worth() == -112
        });
    }
}
