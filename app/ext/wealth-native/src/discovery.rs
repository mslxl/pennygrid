//! Finding devices on the local network by DNS service discovery: each says
//! which device it is and where, and hears the others. Nothing is searched.
//!
//! On Apple platforms the system's Bonjour does it: an iPhone lets an app use
//! multicast itself only with an entitlement from Apple. Elsewhere `mdns-sd`
//! speaks the same protocol. (libp2p's own mDNS answers from a port of its own,
//! which others, Bonjour among them, must ignore.)

use std::collections::BTreeMap;

use libp2p::multiaddr::Protocol;
use libp2p::{Multiaddr, PeerId};

#[cfg(target_vendor = "apple")]
mod bonjour;
#[cfg(any(test, not(target_vendor = "apple")))]
mod mdns;

#[cfg(target_vendor = "apple")]
pub(crate) use bonjour::Bonjour as Discovery;
#[cfg(not(target_vendor = "apple"))]
pub(crate) use mdns::Mdns as Discovery;

/// More addresses than a device has networks, few enough for one packet.
const MAX_ADDRESSES: usize = 8;

/// What a device announces, as the service's TXT properties.
fn properties(own: PeerId, addresses: &[Multiaddr]) -> BTreeMap<String, String> {
    addresses
        .iter()
        .take(MAX_ADDRESSES)
        .enumerate()
        .map(|(index, address)| (format!("a{index}"), address.to_string()))
        .chain([("id".to_string(), own.to_string())])
        .collect()
}

/// The device and its addresses out of a service's TXT properties.
fn read<'a>(properties: impl Iterator<Item = (&'a str, &'a str)>) -> Vec<(PeerId, Multiaddr)> {
    let mut peer = None;
    let mut addresses = Vec::new();
    for (key, value) in properties {
        if key == "id" {
            peer = value.parse::<PeerId>().ok();
        } else if key.starts_with('a') && addresses.len() < MAX_ADDRESSES {
            addresses.extend(value.parse::<Multiaddr>().ok());
        }
    }
    peer.map(|peer| addresses.into_iter().map(|address| (peer, address)).collect())
        .unwrap_or_default()
}

fn port_of(addresses: &[Multiaddr]) -> u16 {
    addresses
        .iter()
        .flat_map(|address| address.iter())
        .find_map(|part| match part {
            Protocol::Tcp(port) => Some(port),
            _ => None,
        })
        .unwrap_or(0)
}

#[cfg(all(test, target_vendor = "apple"))]
mod tests {
    use super::*;
    use std::time::Duration;
    use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};

    type Heard = UnboundedReceiver<(PeerId, Multiaddr)>;

    fn address(port: u16) -> Multiaddr {
        format!("/ip4/192.0.2.7/tcp/{port}").parse().unwrap()
    }

    async fn hears(who: &str, from: &mut Heard, what: (PeerId, Multiaddr)) {
        let heard = async { while from.recv().await.unwrap() != what {} };
        let heard = tokio::time::timeout(Duration::from_secs(30), heard).await;
        assert!(heard.is_ok(), "{who} did not hear");
    }

    #[tokio::test]
    async fn apple_devices_hear_of_each_other_and_of_new_addresses() {
        let (one, two) = (PeerId::random(), PeerId::random());
        let (say_one, mut to_one) = unbounded_channel();
        let (say_two, mut to_two) = unbounded_channel();
        let first = bonjour::Bonjour::start(one, say_one);
        first.announce(vec![address(4001), address(4002)]);
        let second = bonjour::Bonjour::start(two, say_two);
        second.announce(vec![address(4003)]);
        hears("the second", &mut to_two, (one, address(4002))).await;
        hears("the first", &mut to_one, (two, address(4003))).await;
        // One that comes later hears the address the first has by then.
        first.announce(vec![address(4004)]);
        tokio::time::sleep(Duration::from_secs(2)).await;
        let (say_late, mut to_late) = unbounded_channel();
        let _late = bonjour::Bonjour::start(PeerId::random(), say_late);
        hears("the late one", &mut to_late, (one, address(4004))).await;
    }

    #[tokio::test]
    async fn apple_devices_and_others_hear_of_each_other() {
        let (phone, other) = (PeerId::random(), PeerId::random());
        let (say_phone, mut to_phone) = unbounded_channel();
        let (say_other, mut to_other) = unbounded_channel();
        let bonjour = bonjour::Bonjour::start(phone, say_phone);
        bonjour.announce(vec![address(4005)]);
        let mdns = mdns::Mdns::start(other, say_other);
        // It speaks only on the networks its addresses are in.
        let socket = std::net::UdpSocket::bind("0.0.0.0:0").unwrap();
        socket.connect("224.0.0.251:5353").unwrap();
        let here = socket.local_addr().unwrap().ip();
        let real: Multiaddr = format!("/ip4/{here}/tcp/4006").parse().unwrap();
        mdns.announce(vec![real.clone()]);
        hears("the other system", &mut to_other, (phone, address(4005))).await;
        hears("the Apple device", &mut to_phone, (other, real)).await;
    }
}
