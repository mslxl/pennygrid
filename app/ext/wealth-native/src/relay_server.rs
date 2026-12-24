//! The relay: where two devices that cannot reach each other meet. Both open a
//! WebSocket to the same room, and the relay passes on what each sends to the
//! other for as long as both stay. It keeps nothing, neither on disk nor for a
//! device that is away, and sees only the devices' own Noise encryption.
//!
//! A reverse proxy in front of it does TLS. Anyone may connect, so connections
//! are limited in all and per address, and a slow reader holds back its sender
//! instead of filling the memory here.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv6Addr, SocketAddr, TcpListener};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use libp2p::futures::stream::{SplitSink, SplitStream};
use libp2p::futures::{SinkExt, StreamExt};
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;
use tokio::sync::oneshot;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::HeaderMap;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::{WebSocketStream, accept_hdr_async_with_config};

use crate::relay::{INVITE_HEADER, MAX_MESSAGE_BYTES, MEET_PATH, MET, private};

const HEAD_TIME: Duration = Duration::from_secs(10);
/// Both a waiting and a connected device say something far more often.
const SILENCE: Duration = Duration::from_secs(75);

#[derive(Debug, Clone)]
pub struct RelayConfig {
    pub listen: String,
    /// Connections at once, in all and for one address. A device has one for
    /// each other device it looks for or is connected to.
    pub max_connections: usize,
    pub max_client_connections: usize,
    pub invite_code: String,
    /// The header the reverse proxy names the client's address in; empty for
    /// the last `X-Forwarded-For` entry.
    pub client_ip_header: String,
}

impl Default for RelayConfig {
    fn default() -> Self {
        Self {
            listen: "127.0.0.1:8787".into(),
            max_connections: 4096,
            max_client_connections: 128,
            invite_code: String::new(),
            client_ip_header: String::new(),
        }
    }
}

type Socket = WebSocketStream<TcpStream>;

/// A device alone in its room.
struct Waiting {
    id: u64,
    side: String,
    /// Takes the other device's connection.
    hand: oneshot::Sender<(Socket, Visit)>,
}

struct Shared {
    config: RelayConfig,
    rooms: Mutex<HashMap<String, Waiting>>,
    /// Open connections; `None` counts all of them.
    visits: Mutex<HashMap<Option<IpAddr>, usize>>,
    next: AtomicU64,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// A connection's share of a limit, given back when it ends.
struct Count {
    shared: Arc<Shared>,
    of: Option<IpAddr>,
}

impl Count {
    fn new(shared: &Arc<Shared>, of: Option<IpAddr>, most: usize) -> Option<Self> {
        let mut visits = lock(&shared.visits);
        let open = visits.entry(of).or_default();
        if *open >= most {
            return None;
        }
        *open += 1;
        Some(Self { shared: shared.clone(), of })
    }
}

impl Drop for Count {
    fn drop(&mut self) {
        let mut visits = lock(&self.shared.visits);
        if let Some(open) = visits.get_mut(&self.of) {
            *open -= 1;
            if *open == 0 {
                visits.remove(&self.of);
            }
        }
    }
}

struct Visit {
    _all: Count,
    /// `None` when the address is not known: behind a proxy that does not say,
    /// or on a private network. Only the limit for all applies then.
    _client: Option<Count>,
}

/// A bound relay. `serve` accepts connections until the process ends; tests
/// bind port 0 and run it on a thread.
pub struct RelayServer {
    listener: TcpListener,
    address: SocketAddr,
    shared: Arc<Shared>,
}

impl RelayServer {
    pub fn bind(config: RelayConfig) -> Result<Self, String> {
        let failed = |error| format!("cannot listen on {}: {error}", config.listen);
        let listener = TcpListener::bind(&config.listen).map_err(failed)?;
        listener.set_nonblocking(true).map_err(failed)?;
        let address = listener.local_addr().map_err(failed)?;
        let shared = Arc::new(Shared {
            config,
            rooms: Mutex::default(),
            visits: Mutex::default(),
            next: AtomicU64::new(0),
        });
        Ok(Self { listener, address, shared })
    }

    /// The address actually bound, which is useful when the config asked for
    /// port 0.
    pub fn address(&self) -> String {
        self.address.to_string()
    }

    pub fn serve(self) -> Result<(), String> {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|error| error.to_string())?;
        runtime.block_on(async {
            let listener = tokio::net::TcpListener::from_std(self.listener)
                .map_err(|error| error.to_string())?;
            loop {
                // Out of file descriptors, or the client is gone: the next may do.
                let Ok((stream, peer)) = listener.accept().await else {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    continue;
                };
                let most = self.shared.config.max_connections;
                if let Some(all) = Count::new(&self.shared, None, most) {
                    tokio::spawn(handle(self.shared.clone(), all, stream, peer.ip()));
                }
            }
        })
    }
}

/// Who asks, as far as it can be told. Only a peer on a private network, that
/// is the reverse proxy, is believed about it.
fn client_of(peer: IpAddr, headers: &HeaderMap, config: &RelayConfig) -> Option<IpAddr> {
    let client = if private(peer) {
        let name = match config.client_ip_header.as_str() {
            "" => "x-forwarded-for",
            name => name,
        };
        let named = headers.get_all(name).iter().next_back()?.to_str().ok()?;
        named.rsplit(',').next()?.trim().parse().ok().filter(|ip| !private(*ip))?
    } else {
        peer
    };
    // One IPv6 customer has a whole network of addresses.
    Some(match client.to_canonical() {
        IpAddr::V6(ip) => {
            let [a, b, c, d, ..] = ip.segments();
            Ipv6Addr::new(a, b, c, d, 0, 0, 0, 0).into()
        }
        ip => ip,
    })
}

/// The room and the side of it a path names.
fn place(path: &str) -> Option<(String, String)> {
    let (_, place) = path.split_once(MEET_PATH)?;
    let (room, side) = place.split_once('/')?;
    let named = room.len() == 64 && room.bytes().all(|byte| byte.is_ascii_hexdigit());
    (named && matches!(side, "a" | "b")).then(|| (room.to_string(), side.to_string()))
}

fn refusal(status: u16) -> ErrorResponse {
    let mut response = ErrorResponse::new(Some("refused".into()));
    *response.status_mut() = status.try_into().expect("an HTTP status");
    response
}

/// Whether this asks for the health page, which is no WebSocket.
async fn asks_health(stream: &TcpStream) -> bool {
    let mut start = [0; 512];
    let Ok(Ok(length)) = timeout(HEAD_TIME, stream.peek(&mut start)).await else {
        return false;
    };
    let mut words = start[..length].split(|byte| *byte == b' ');
    words.next() == Some(b"GET") && words.next().is_some_and(|path| path.ends_with(b"/health"))
}

async fn handle(shared: Arc<Shared>, all: Count, mut stream: TcpStream, peer: IpAddr) {
    let _ = stream.set_nodelay(true);
    if asks_health(&stream).await {
        let reply = b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 2\r\n\
                      Cache-Control: no-store\r\nConnection: close\r\n\r\nok";
        let _ = timeout(HEAD_TIME, stream.write_all(reply)).await;
        // Closing with the request unread would reset the connection.
        let _ = stream.shutdown().await;
        let mut rest = [0; 4096];
        let _ = timeout(HEAD_TIME, async {
            while stream.readable().await.is_ok() {
                match stream.try_read(&mut rest) {
                    Ok(0) => break,
                    Ok(_) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {}
                    Err(_) => break,
                }
            }
        })
        .await;
        return;
    }
    let mut entered = None;
    #[allow(clippy::result_large_err)]
    let check = |request: &Request, response: Response| {
        let config = &shared.config;
        let invite = request.headers().get(INVITE_HEADER).map_or(&b""[..], |code| code.as_bytes());
        if !config.invite_code.is_empty() && invite != config.invite_code.as_bytes() {
            return Err(refusal(403));
        }
        let place = place(request.uri().path()).ok_or_else(|| refusal(404))?;
        let client = match client_of(peer, request.headers(), config) {
            Some(ip) => {
                let count = Count::new(&shared, Some(ip), config.max_client_connections);
                Some(count.ok_or_else(|| refusal(429))?)
            }
            None => None,
        };
        entered = Some((place, client));
        Ok(response)
    };
    let limits = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE_BYTES))
        .max_frame_size(Some(MAX_MESSAGE_BYTES))
        .read_buffer_size(16 * 1024)
        .write_buffer_size(0)
        .max_write_buffer_size(4 * MAX_MESSAGE_BYTES);
    let opened = accept_hdr_async_with_config(stream, check, Some(limits));
    let Ok(Ok(socket)) = timeout(HEAD_TIME, opened).await else { return };
    let Some(((room, side), client)) = entered else { return };
    meet(&shared, room, side, socket, Visit { _all: all, _client: client }).await;
}

/// Hands the connection to the device already in the room, or waits there for
/// one. The same device coming back takes the place of its old connection.
async fn meet(shared: &Shared, room: String, side: String, socket: Socket, visit: Visit) {
    let id = shared.next.fetch_add(1, Ordering::Relaxed);
    let (hand, mut handed) = oneshot::channel();
    let (mut socket, visit) = {
        let mut rooms = lock(&shared.rooms);
        let mut own = (socket, visit);
        if rooms.get(&room).is_some_and(|other| other.side != side) {
            if let Some(other) = rooms.remove(&room) {
                match other.hand.send(own) {
                    Ok(()) => return,
                    Err(back) => own = back,
                }
            }
        }
        rooms.insert(room.clone(), Waiting { id, side, hand });
        own
    };
    let other = loop {
        tokio::select! {
            other = &mut handed => break other.ok(),
            said = timeout(SILENCE, socket.next()) => match said {
                Ok(Some(Ok(Message::Ping(_) | Message::Pong(_)))) => {}
                _ => break None,
            },
        }
    };
    {
        let mut rooms = lock(&shared.rooms);
        if rooms.get(&room).is_some_and(|waiting| waiting.id == id) {
            rooms.remove(&room);
        }
    }
    if let Some((other, _visit)) = other {
        join(socket, other).await;
    }
    drop(visit);
}

async fn join(mut one: Socket, mut two: Socket) {
    for socket in [&mut one, &mut two] {
        if !matches!(timeout(HEAD_TIME, socket.send(Message::text(MET))).await, Ok(Ok(()))) {
            return;
        }
    }
    let (to_one, from_one) = one.split();
    let (to_two, from_two) = two.split();
    tokio::select! {
        _ = pass(from_one, to_two) => {}
        _ = pass(from_two, to_one) => {}
    }
}

/// Passes on one message at a time, so the memory a pair takes stays small.
async fn pass(mut from: SplitStream<Socket>, mut to: SplitSink<Socket, Message>) {
    while let Ok(Some(Ok(message))) = timeout(SILENCE, from.next()).await {
        match message {
            Message::Binary(_) => {
                if !matches!(timeout(SILENCE, to.send(message)).await, Ok(Ok(()))) {
                    return;
                }
            }
            Message::Ping(_) | Message::Pong(_) => {}
            _ => return,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio_tungstenite::connect_async;
    use tokio_tungstenite::tungstenite::Error;
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;

    type Client = WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;

    async fn enter(address: &str, room: u8, side: &str, code: &str) -> Result<Client, u16> {
        let room = format!("{room:064x}");
        let mut request =
            format!("ws://{address}{MEET_PATH}{room}/{side}").into_client_request().unwrap();
        request.headers_mut().insert(INVITE_HEADER, code.parse().unwrap());
        request.headers_mut().insert("x-forwarded-for", "203.0.113.9".parse().unwrap());
        match connect_async(request).await {
            Ok((socket, _)) => Ok(socket),
            Err(Error::Http(response)) => Err(response.status().as_u16()),
            Err(error) => panic!("{error}"),
        }
    }

    async fn next(socket: &mut Client) -> Option<Message> {
        timeout(Duration::from_secs(5), socket.next()).await.unwrap()?.ok()
    }

    #[test]
    fn a_room_passes_on_what_two_sides_say_and_keeps_nothing() {
        let server = RelayServer::bind(RelayConfig {
            listen: "127.0.0.1:0".into(),
            invite_code: "code".into(),
            max_client_connections: 2,
            ..Default::default()
        })
        .unwrap();
        let address = server.address();
        let shared = server.shared.clone();
        std::thread::spawn(move || server.serve());
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        runtime.block_on(async {
            assert_eq!(enter(&address, 1, "a", "wrong").await.err(), Some(403));
            assert_eq!(enter(&address, 1, "c", "code").await.err(), Some(404));

            // One that comes back takes its own place and does not meet itself.
            let mut old = enter(&address, 1, "a", "code").await.unwrap();
            let mut one = enter(&address, 1, "a", "code").await.unwrap();
            assert!(!matches!(next(&mut old).await, Some(Message::Text(_))));
            drop(old);
            let mut elsewhere = enter(&address, 2, "b", "code").await.unwrap();
            // Connections of one address are limited.
            assert_eq!(enter(&address, 3, "a", "code").await.err(), Some(429));
            elsewhere.close(None).await.unwrap();
            while next(&mut elsewhere).await.is_some() {}
            while lock(&shared.visits).values().any(|open| *open > 1) {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }

            let mut two = enter(&address, 1, "b", "code").await.unwrap();
            for socket in [&mut one, &mut two] {
                assert_eq!(next(socket).await, Some(Message::text(MET)));
            }
            one.send(Message::binary(vec![1; MAX_MESSAGE_BYTES])).await.unwrap();
            two.send(Message::binary(vec![2])).await.unwrap();
            assert_eq!(next(&mut two).await, Some(Message::binary(vec![1; MAX_MESSAGE_BYTES])));
            assert_eq!(next(&mut one).await, Some(Message::binary(vec![2])));

            // When one leaves, so does the other, and the room is gone.
            drop(one);
            while next(&mut two).await.is_some() {}
            assert!(lock(&shared.rooms).is_empty());
        });
    }
}
