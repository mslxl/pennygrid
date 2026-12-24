//! Service discovery where the system offers none to apps.

use std::collections::HashMap;
use std::net::IpAddr;
use std::thread;

use libp2p::multiaddr::Protocol;
use libp2p::{Multiaddr, PeerId};
use mdns_sd::{ServiceDaemon, ServiceEvent, ServiceInfo};
use tokio::sync::mpsc::UnboundedSender;

use crate::{crypto, ledger::hex};

const SERVICE: &str = "_wealth-sync._tcp.local.";

/// Announces this device and hears of others until it is dropped.
pub(crate) struct Mdns {
    own: PeerId,
    /// Random; it stands for this run in the network's records.
    name: String,
    /// `None` when the system does not let an app use multicast.
    daemon: Option<ServiceDaemon>,
}

impl Mdns {
    pub(crate) fn start(own: PeerId, found: UnboundedSender<(PeerId, Multiaddr)>) -> Self {
        let daemon = ServiceDaemon::new()
            .and_then(|daemon| {
                let events = daemon.browse(SERVICE)?;
                thread::spawn(move || {
                    // Ends when the daemon does.
                    while let Ok(event) = events.recv() {
                        if let ServiceEvent::ServiceResolved(service) = event {
                            let properties = service
                                .get_properties()
                                .iter()
                                .map(|property| (property.key(), property.val_str()));
                            for (peer, address) in super::read(properties) {
                                if peer != own {
                                    let _ = found.send((peer, address));
                                }
                            }
                        }
                    }
                });
                Ok(daemon)
            })
            .inspect_err(|error| log::warn!("mDNS is not available: {error}"))
            .ok();
        let name = crypto::random_bytes::<16>().map(|bytes| hex(&bytes)).unwrap_or_default();
        Self { own, name, daemon }
    }

    /// Where this device can be reached now.
    pub(crate) fn announce(&self, addresses: Vec<Multiaddr>) {
        let Some(daemon) = self.daemon.as_ref().filter(|_| !addresses.is_empty()) else {
            return;
        };
        let hosts: Vec<IpAddr> = addresses
            .iter()
            .flat_map(|address| address.iter())
            .filter_map(|part| match part {
                Protocol::Ip4(host) => Some(IpAddr::V4(host)),
                _ => None,
            })
            .collect();
        let properties: HashMap<String, String> =
            super::properties(self.own, &addresses).into_iter().collect();
        let registered = ServiceInfo::new(
            SERVICE,
            &self.name,
            &format!("{}.local.", self.name),
            &hosts[..],
            super::port_of(&addresses),
            properties,
        )
        .and_then(|service| daemon.register(service));
        if let Err(error) = registered {
            log::warn!("this device could not be announced: {error}");
        }
    }
}

impl Drop for Mdns {
    fn drop(&mut self) {
        if let Some(daemon) = &self.daemon {
            let _ = daemon.shutdown();
        }
    }
}
