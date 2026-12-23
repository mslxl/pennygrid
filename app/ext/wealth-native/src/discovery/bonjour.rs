//! Service discovery through the system on Apple platforms, by <dns_sd.h>.

use std::ffi::{CStr, CString, c_char, c_int, c_void};
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use libp2p::{Multiaddr, PeerId};
use tokio::sync::mpsc::UnboundedSender;

use crate::{crypto, ledger::hex};

type Ref = *mut c_void;
type RegisterReply =
    extern "C" fn(Ref, u32, i32, *const c_char, *const c_char, *const c_char, *mut c_void);
type BrowseReply =
    extern "C" fn(Ref, u32, u32, i32, *const c_char, *const c_char, *const c_char, *mut c_void);
type QueryReply = extern "C" fn(
    Ref, u32, u32, i32, *const c_char, u16, u16, u16, *const c_void, u32, *mut c_void,
);

// <dns_sd.h>, part of the system library.
unsafe extern "C" {
    fn DNSServiceCreateConnection(service: *mut Ref) -> i32;
    fn DNSServiceRefSockFD(service: Ref) -> c_int;
    fn DNSServiceProcessResult(service: Ref) -> i32;
    fn DNSServiceRefDeallocate(service: Ref);
    fn DNSServiceRegister(
        service: *mut Ref, flags: u32, interface: u32, name: *const c_char, kind: *const c_char,
        domain: *const c_char, host: *const c_char, port: u16, txt_len: u16, txt: *const c_void,
        reply: Option<RegisterReply>, context: *mut c_void,
    ) -> i32;
    fn DNSServiceUpdateRecord(
        service: Ref, record: *mut c_void, flags: u32, len: u16, data: *const c_void, ttl: u32,
    ) -> i32;
    fn DNSServiceBrowse(
        service: *mut Ref, flags: u32, interface: u32, kind: *const c_char, domain: *const c_char,
        reply: BrowseReply, context: *mut c_void,
    ) -> i32;
    fn DNSServiceConstructFullName(
        full: *mut c_char, name: *const c_char, kind: *const c_char, domain: *const c_char,
    ) -> i32;
    fn DNSServiceQueryRecord(
        service: *mut Ref, flags: u32, interface: u32, name: *const c_char, kind: u16, class: u16,
        reply: QueryReply, context: *mut c_void,
    ) -> i32;
}

const SERVICE: &CStr = c"_wealth-sync._tcp";
const ADD: u32 = 0x2;
const SHARE_CONNECTION: u32 = 0x4000;
const TXT: u16 = 16;
const IN: u16 = 1;
/// `kDNSServiceMaxDomainName`.
const MAX_NAME: usize = 1009;
/// How long the system may take to tell what a name announces.
const ANSWER: Duration = Duration::from_secs(3);
const LOOK: c_int = 300;

/// What the system told, taken up once its call returned.
#[derive(Default)]
struct Heard {
    names: Vec<(CString, u32)>,
    records: Vec<Vec<u8>>,
    error: i32,
}

/// Announces this device and hears of others until it is dropped.
pub(crate) struct Bonjour {
    stop: Arc<AtomicBool>,
    addresses: Arc<Mutex<Vec<Multiaddr>>>,
}

impl Bonjour {
    pub(crate) fn start(own: PeerId, found: UnboundedSender<(PeerId, Multiaddr)>) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let addresses = Arc::new(Mutex::new(Vec::new()));
        let bonjour = Self { stop: stop.clone(), addresses: addresses.clone() };
        thread::spawn(move || {
            while !stop.load(Ordering::Relaxed) {
                if let Err(error) = run(own, &stop, &addresses, &found) {
                    // Not allowed on the local network (yet), or the system's
                    // responder restarted.
                    log::warn!("Bonjour stopped: {error}");
                }
                let again = Instant::now() + Duration::from_secs(5);
                while Instant::now() < again && !stop.load(Ordering::Relaxed) {
                    thread::sleep(Duration::from_millis(100));
                }
            }
        });
        bonjour
    }

    /// Where this device can be reached now.
    pub(crate) fn announce(&self, addresses: Vec<Multiaddr>) {
        *self.addresses.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = addresses;
    }
}

impl Drop for Bonjour {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

fn check(error: i32) -> Result<(), String> {
    if error == 0 { Ok(()) } else { Err(format!("error {error}")) }
}

/// A service or connection of the system's, given back when dropped.
struct Service(Ref);

impl Drop for Service {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { DNSServiceRefDeallocate(self.0) };
        }
    }
}

fn run(
    own: PeerId,
    stop: &AtomicBool,
    addresses: &Mutex<Vec<Multiaddr>>,
    found: &UnboundedSender<(PeerId, Multiaddr)>,
) -> Result<(), String> {
    // Calls back only from `DNSServiceProcessResult` below, on this thread, and
    // never after its service was given back; `heard` outlives them all.
    let mut heard = Box::new(Heard::default());
    let context: *mut c_void = (&raw mut *heard).cast();
    let mut connection = Service(null_mut());
    check(unsafe { DNSServiceCreateConnection(&mut connection.0) })?;
    let mut browse = Service(connection.0);
    check(unsafe {
        DNSServiceBrowse(
            &mut browse.0, SHARE_CONNECTION, 0, SERVICE.as_ptr(), null(), on_browse, context,
        )
    })
    .inspect_err(|_| browse.0 = null_mut())?;
    let name = CString::new(hex(&crypto::random_bytes::<16>()?)).map_err(|_| "a name")?;
    let mut announced = Service(null_mut());
    let mut said = Vec::new();
    let mut questions: Vec<(Service, Instant)> = Vec::new();
    while !stop.load(Ordering::Relaxed) {
        let now = addresses.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone();
        if now != said && !now.is_empty() {
            let txt = record(own, &now);
            if announced.0.is_null() {
                let mut service = connection.0;
                check(unsafe {
                    DNSServiceRegister(
                        &mut service, SHARE_CONNECTION, 0, name.as_ptr(), SERVICE.as_ptr(), null(),
                        null(), super::port_of(&now).to_be(), txt.len() as u16, txt.as_ptr().cast(),
                        Some(on_register), context,
                    )
                })?;
                announced.0 = service;
            } else {
                check(unsafe {
                    DNSServiceUpdateRecord(
                        announced.0, null_mut(), 0, txt.len() as u16, txt.as_ptr().cast(), 0,
                    )
                })?;
            }
            said = now;
        }

        let mut waits = libc::pollfd {
            fd: unsafe { DNSServiceRefSockFD(connection.0) },
            events: libc::POLLIN,
            revents: 0,
        };
        if unsafe { libc::poll(&mut waits, 1, LOOK) } > 0 {
            check(unsafe { DNSServiceProcessResult(connection.0) })?;
        }
        // Read through the pointer the system writes through.
        let news = std::mem::take(unsafe { &mut *context.cast::<Heard>() });
        check(news.error)?;
        for (name, interface) in news.names {
            let mut service = connection.0;
            check(unsafe {
                DNSServiceQueryRecord(
                    &mut service, SHARE_CONNECTION, interface, name.as_ptr(), TXT, IN, on_record,
                    context,
                )
            })?;
            questions.push((Service(service), Instant::now()));
        }
        for (peer, address) in news.records.iter().flat_map(|record| read(record)) {
            if peer != own {
                let _ = found.send((peer, address));
            }
        }
        questions.retain(|(_, asked)| asked.elapsed() < ANSWER);
    }
    // The parts go before the connection they share.
    drop(questions);
    drop(announced);
    drop(browse);
    Ok(())
}

/// A TXT record: `key=value` strings, each after a byte with its length.
fn record(own: PeerId, addresses: &[Multiaddr]) -> Vec<u8> {
    let mut out = Vec::new();
    for (key, value) in super::properties(own, addresses) {
        let text = format!("{key}={value}");
        if let Ok(len) = u8::try_from(text.len()) {
            out.push(len);
            out.extend_from_slice(text.as_bytes());
        }
    }
    out
}

fn read(mut record: &[u8]) -> Vec<(PeerId, Multiaddr)> {
    let mut properties = Vec::new();
    while let Some((len, rest)) = record.split_first() {
        let Some((text, rest)) = rest.split_at_checked(*len as usize) else {
            break;
        };
        record = rest;
        properties.extend(std::str::from_utf8(text).ok().and_then(|text| text.split_once('=')));
    }
    super::read(properties.into_iter())
}

extern "C" fn on_register(
    _: Ref, _: u32, error: i32, _: *const c_char, _: *const c_char, _: *const c_char,
    context: *mut c_void,
) {
    let heard = unsafe { &mut *context.cast::<Heard>() };
    if error != 0 {
        heard.error = error;
    }
}

extern "C" fn on_browse(
    _: Ref, flags: u32, interface: u32, error: i32, name: *const c_char, kind: *const c_char,
    domain: *const c_char, context: *mut c_void,
) {
    let heard = unsafe { &mut *context.cast::<Heard>() };
    if error != 0 {
        heard.error = error;
    } else if flags & ADD != 0 {
        let mut full = [0 as c_char; MAX_NAME];
        if unsafe { DNSServiceConstructFullName(full.as_mut_ptr(), name, kind, domain) } == 0 {
            let full = unsafe { CStr::from_ptr(full.as_ptr()) };
            heard.names.push((full.to_owned(), interface));
        }
    }
}

extern "C" fn on_record(
    _: Ref, flags: u32, _: u32, error: i32, _: *const c_char, _: u16, _: u16, len: u16,
    data: *const c_void, _: u32, context: *mut c_void,
) {
    let heard = unsafe { &mut *context.cast::<Heard>() };
    if error == 0 && flags & ADD != 0 && !data.is_null() {
        let data = unsafe { std::slice::from_raw_parts(data.cast::<u8>(), len as usize) };
        heard.records.push(data.to_vec());
    }
}
