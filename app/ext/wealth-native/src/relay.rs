//! The client side of the optional relay: another way for two paired devices to
//! reach each other when both are online but not on one network. Each opens a
//! WebSocket to a room only the two can name, and once both are there it
//! carries the same libp2p connection a local network would (`sync`), Noise
//! encryption included. The relay keeps nothing.

use std::collections::HashMap;
use std::io;
use std::net::IpAddr;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, ready};
use std::time::Duration;

use libp2p::Multiaddr;
use libp2p::core::transport::{DialOpts, ListenerId, TransportError, TransportEvent};
use libp2p::futures::future::{Pending, Ready, ready as done};
use libp2p::futures::{AsyncRead, AsyncWrite, Sink, SinkExt, Stream, StreamExt};
use libp2p::multiaddr::Protocol;
use p256::elliptic_curve::sec1::FromSec1Point;
use sha2::{Digest, Sha256};
use tokio::net::TcpStream;
use tokio::time::{interval, timeout};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::tungstenite::{Bytes, Error, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async_with_config};

use crate::ledger::{self, base64_decode, hex, instance_key};
use crate::{RelayStatus, Snapshot, dev};

pub(crate) const MEET_PATH: &str = "/v1/meet/";
pub(crate) const INVITE_HEADER: &str = "x-relay-invite";
/// What the relay says when the other device is there.
pub(crate) const MET: &str = "met";
pub(crate) const MAX_MESSAGE_BYTES: usize = 64 * 1024;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Often enough for proxies, which close what is silent for a minute or so.
const KEEP_ALIVE: Duration = Duration::from_secs(25);

pub(crate) fn configure(provider: &str, url: &str, enabled: bool) -> Result<Snapshot, String> {
    if !url.trim().is_empty() {
        parse_address(url)?;
    }
    let snapshot = ledger::relay_configure_for(instance_key(), provider, url, enabled)?;
    crate::sync::relay_changed();
    Ok(snapshot)
}

pub(crate) fn status_now() -> RelayStatus {
    ledger::relay_status_for(instance_key()).unwrap_or_default()
}

/// The base URL and the invite code of an address. `https://` may be left out,
/// and `code@` before the host names the code of a relay that asks for one.
/// The devices encrypt for each other, but without TLS the code and the room
/// would be there for the whole way to read, so that is only for a relay on
/// this machine or a private network.
pub(crate) fn parse_address(address: &str) -> Result<(String, String), String> {
    let address = address.trim().trim_end_matches('/');
    if address.is_empty() {
        return Err("relay 地址为空".into());
    }
    let (scheme, rest) = match address.split_once("://") {
        Some((scheme, rest)) => (Some(scheme.to_ascii_lowercase()), rest),
        None => (None, address),
    };
    let (invite, rest) = rest.rsplit_once('@').unwrap_or(("", rest));
    let authority = rest.split('/').next().unwrap_or_default();
    let (host, port) = match authority.strip_prefix('[').and_then(|v6| v6.split_once(']')) {
        Some((host, port)) => (host, port.strip_prefix(':')),
        None => match authority.split_once(':') {
            Some((host, port)) => (host, Some(port)),
            None => (authority, None),
        },
    };
    let port_holds = port.is_none_or(|port| port.parse::<u16>().is_ok_and(|port| port > 0));
    if host.is_empty()
        || !port_holds
        || rest.contains(char::is_whitespace)
        || rest.contains(['?', '#'])
    {
        return Err("relay 地址无效".into());
    }
    let ip = host.parse::<IpAddr>().ok();
    let here = host == "localhost" || ip.is_some_and(|ip| ip.is_loopback());
    let near = here || host.ends_with(".local") || ip.is_some_and(private);
    let scheme = scheme.unwrap_or_else(|| if here { "http" } else { "https" }.into());
    match scheme.as_str() {
        "https" => {}
        "http" if near => {}
        "http" => return Err("公网 relay 必须使用 https://".into()),
        _ => return Err("relay 地址无效".into()),
    }
    Ok((format!("{scheme}://{rest}"), invite.into()))
}

/// An address that is not on the internet.
pub(crate) fn private(address: IpAddr) -> bool {
    match address.to_canonical() {
        IpAddr::V4(ip) => {
            let [a, b, ..] = ip.octets();
            // 100.64.0.0/10 is shared by carriers and private networks.
            ip.is_loopback()
                || ip.is_private()
                || ip.is_link_local()
                || a == 100 && (64..128).contains(&b)
        }
        IpAddr::V6(ip) => {
            ip.is_loopback() || ip.is_unique_local() || ip.is_unicast_link_local()
        }
    }
}

/// Where two devices meet at a relay.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Room {
    name: String,
    /// The first side opens the connection inside, the second answers it.
    pub first: bool,
}

impl Room {
    /// Both devices come to the same name from their own key and the other's,
    /// and nobody else can.
    pub(crate) fn between(secret: &[u8], own: &str, other: &str) -> Result<Self, String> {
        let malformed = || "a device key is malformed".to_string();
        let secret = p256::SecretKey::from_slice(secret).map_err(|_| malformed())?;
        let point = base64_decode(other)
            .and_then(|bytes| p256::Sec1Point::from_bytes(bytes).ok())
            .ok_or_else(malformed)?;
        let public: p256::PublicKey =
            Option::from(p256::PublicKey::from_sec1_point(&point)).ok_or_else(malformed)?;
        let shared = p256::ecdh::diffie_hellman(secret.to_nonzero_scalar(), public.as_affine());
        let mut hasher = Sha256::new();
        // A development build never meets the released app.
        hasher.update(if dev::on() { &b"wealth-dev-relay-room-v4|"[..] } else { b"wealth-relay-room-v4|" });
        hasher.update(shared.raw_secret_bytes());
        Ok(Self { name: hex(&hasher.finalize()), first: own < other })
    }
}

type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// Goes to a room and waits there for the other device, however long.
/// `waiting` is called once the relay let this one in.
pub(crate) async fn meet(
    address: &str,
    room: &Room,
    waiting: impl FnOnce(),
) -> Result<Tunnel, String> {
    let (base, invite) = parse_address(address)?;
    let side = if room.first { "a" } else { "b" };
    let url = format!("ws{}{MEET_PATH}{}/{side}", &base["http".len()..], room.name);
    let failed = |error: Error| match error {
        Error::Http(response) => format!("relay 返回 HTTP {}", response.status().as_u16()),
        error => format!("无法连接 relay {base}: {error}"),
    };
    let mut request = url.into_client_request().map_err(failed)?;
    if !invite.is_empty() {
        let invite = invite.parse().map_err(|_| "relay 地址无效")?;
        request.headers_mut().insert(INVITE_HEADER, invite);
    }
    let limits = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE_BYTES))
        .max_frame_size(Some(MAX_MESSAGE_BYTES));
    let (mut socket, _) =
        timeout(CONNECT_TIMEOUT, connect_async_with_config(request, Some(limits), true))
            .await
            .map_err(|_| format!("无法连接 relay {base}: 超时"))?
            .map_err(failed)?;
    waiting();
    let mut keep_alive = interval(KEEP_ALIVE);
    let mut answered = true;
    loop {
        tokio::select! {
            said = socket.next() => match said {
                Some(Ok(Message::Text(word))) if word.as_str() == MET => {
                    return Ok(Tunnel { socket, unread: Bytes::new() });
                }
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => answered = true,
                Some(Err(error)) => return Err(failed(error)),
                _ => return Err(format!("无法连接 relay {base}: 连接已断开")),
            },
            _ = keep_alive.tick() => {
                if !std::mem::take(&mut answered) {
                    return Err(format!("无法连接 relay {base}: 超时"));
                }
                socket.send(Message::Ping(Bytes::new())).await.map_err(failed)?;
            }
        }
    }
}

/// The bytes the other device sends and receives, through the relay.
pub(crate) struct Tunnel {
    socket: Socket,
    unread: Bytes,
}

impl AsyncRead for Tunnel {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buffer: &mut [u8],
    ) -> Poll<io::Result<usize>> {
        while self.unread.is_empty() {
            match ready!(Pin::new(&mut self.socket).poll_next(cx)) {
                Some(Ok(Message::Binary(bytes))) => self.unread = bytes,
                Some(Ok(Message::Close(_))) | None => return Poll::Ready(Ok(0)),
                Some(Ok(_)) => {}
                Some(Err(error)) => return Poll::Ready(Err(io::Error::other(error))),
            }
        }
        let length = buffer.len().min(self.unread.len());
        buffer[..length].copy_from_slice(&self.unread.split_to(length));
        Poll::Ready(Ok(length))
    }
}

impl AsyncWrite for Tunnel {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bytes: &[u8],
    ) -> Poll<io::Result<usize>> {
        let mut socket = Pin::new(&mut self.socket);
        ready!(socket.as_mut().poll_ready(cx)).map_err(io::Error::other)?;
        let part = &bytes[..bytes.len().min(MAX_MESSAGE_BYTES)];
        let message = Message::Binary(Bytes::copy_from_slice(part));
        socket.start_send(message).map_err(io::Error::other)?;
        Poll::Ready(Ok(part.len()))
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.socket).poll_flush(cx).map_err(io::Error::other)
    }

    fn poll_close(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.socket).poll_close(cx).map_err(io::Error::other)
    }
}

/// Hands tunnels to libp2p. One that is ready gets an address, and dialing that
/// address takes it.
#[derive(Clone, Default)]
pub(crate) struct Tunnels(Arc<Mutex<HashMap<u64, Tunnel>>>);

impl Tunnels {
    pub(crate) fn add(&self, tunnel: Tunnel) -> Multiaddr {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).insert(id, tunnel);
        Protocol::Memory(id).into()
    }

    fn take(&self, address: &Multiaddr) -> Option<Tunnel> {
        let Some(Protocol::Memory(id)) = address.iter().next() else {
            return None;
        };
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).remove(&id)
    }
}

/// Whether a connection goes through the relay.
pub(crate) fn relayed(address: &Multiaddr) -> bool {
    matches!(address.iter().next(), Some(Protocol::Memory(_)))
}

impl libp2p::Transport for Tunnels {
    type Output = Tunnel;
    type Error = io::Error;
    type ListenerUpgrade = Pending<io::Result<Tunnel>>;
    type Dial = Ready<io::Result<Tunnel>>;

    fn listen_on(&mut self, _: ListenerId, address: Multiaddr) -> Result<(), TransportError<io::Error>> {
        Err(TransportError::MultiaddrNotSupported(address))
    }

    fn remove_listener(&mut self, _: ListenerId) -> bool {
        false
    }

    fn dial(&mut self, address: Multiaddr, _: DialOpts) -> Result<Self::Dial, TransportError<io::Error>> {
        match self.take(&address) {
            Some(tunnel) => Ok(done(Ok(tunnel))),
            None => Err(TransportError::MultiaddrNotSupported(address)),
        }
    }

    fn poll(
        self: Pin<&mut Self>,
        _: &mut Context<'_>,
    ) -> Poll<TransportEvent<Self::ListenerUpgrade, io::Error>> {
        Poll::Pending
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ledger::base64_encode;
    use p256::elliptic_curve::sec1::ToSec1Point;

    #[test]
    fn addresses_need_tls_unless_the_relay_is_near() {
        for (address, base, invite) in [
            ("relay.example.com", "https://relay.example.com", ""),
            ("https://code@relay.example.com/sync/", "https://relay.example.com/sync", "code"),
            ("127.0.0.1:8787", "http://127.0.0.1:8787", ""),
            ("http://192.168.1.5:8787", "http://192.168.1.5:8787", ""),
            ("http://[fd00::1]:8787", "http://[fd00::1]:8787", ""),
        ] {
            assert_eq!(parse_address(address).unwrap(), (base.into(), invite.into()));
        }
        for address in ["", "http://relay.example.com", "http://1.1.1.1", "ftp://a", "a b", "https://a.comhttp://b.com", "a:0"] {
            assert!(parse_address(address).is_err(), "{address}");
        }
    }

    #[test]
    fn a_room_is_known_to_its_two_devices_only() {
        let device = |seed: u8| {
            let secret = p256::SecretKey::from_slice(&[seed; 32]).unwrap();
            let public = secret.public_key().to_sec1_point(false);
            (secret.to_bytes().to_vec(), base64_encode(public.as_bytes()))
        };
        let (one, two, stranger) = (device(1), device(2), device(3));
        let here = Room::between(&one.0, &one.1, &two.1).unwrap();
        let there = Room::between(&two.0, &two.1, &one.1).unwrap();
        assert_eq!(here.name, there.name);
        assert_ne!(here.first, there.first);
        // Knowing both public keys, as the book's other members do, is not enough.
        assert_ne!(here.name, Room::between(&stranger.0, &stranger.1, &one.1).unwrap().name);
        assert_ne!(here.name, Room::between(&stranger.0, &one.1, &two.1).unwrap().name);
    }
}
