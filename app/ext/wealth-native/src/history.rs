//! Who wrote each part of a Book's Loro history.
//!
//! Devices exchange Loro updates as they are, so every replica holds the same
//! history. Loro itself does not say who may write, so each device signs what
//! it wrote. Loro names a writer by peer id (a new one each time a document is
//! opened) and numbers its operations from 0. For each peer, a hash chain runs
//! over the operations; a signature names the device, the ACL revision it wrote
//! under, how far it reaches and the chain there. One signature thus covers
//! everything before it, and is replaced as the same device writes on under the
//! same revision.
//!
//! The chain is over single operations with their causal position, not over
//! Loro's encoded bytes: replicas group and compress the same operations
//! differently. Commit times and messages are not covered.

use std::collections::BTreeMap;

use loro::json::{JsonOpContent, MapOp};
use loro::{ContainerID, IdSpan, LoroDoc, LoroValue, VersionVector};
use sha2::{Digest, Sha256};

use crate::ledger_file::{push, take, take_array};
use crate::relay_proto;

const CHAIN_LABEL: &[u8] = b"wealth-book-op-v1";
const SIGN_LABEL: &str = "wealth-book-history-v1";

/// One device's signature under a peer's operations up to `end`.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Signed {
    pub device_id: String,
    pub acl_rev: i64,
    /// The number of operations covered, from the peer's first.
    pub end: i32,
    pub chain: [u8; 32],
    pub signature: String,
}

/// The signatures of one Book, by Loro peer, each list from first to last.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Signatures(BTreeMap<u64, Vec<Signed>>);

fn message(book_id: &str, peer: u64, signed: &Signed) -> Vec<u8> {
    format!(
        "{SIGN_LABEL}|{book_id}|{}|{peer}|{}|{}|{}",
        signed.device_id,
        signed.acl_rev,
        signed.end,
        crate::ledger::hex(&signed.chain),
    )
    .into_bytes()
}

impl Signatures {
    fn last(&self, peer: u64) -> Option<&Signed> {
        self.0.get(&peer)?.last()
    }

    /// The device that writes as `peer`.
    pub(crate) fn device(&self, peer: u64) -> Option<&str> {
        self.last(peer).map(|signed| signed.device_id.as_str())
    }

    /// The signed history as a version: what another replica may be sent.
    pub(crate) fn version(&self) -> VersionVector {
        let mut version = VersionVector::new();
        for (peer, list) in &self.0 {
            version.insert(*peer, list.last().map_or(0, |signed| signed.end));
        }
        version
    }

    /// The signatures that reach past `known`.
    pub(crate) fn since(&self, known: &VersionVector) -> Signatures {
        let mut out = BTreeMap::new();
        for (peer, list) in &self.0 {
            let from = known.get(peer).copied().unwrap_or(0);
            let list: Vec<Signed> =
                list.iter().filter(|signed| signed.end > from).cloned().collect();
            if !list.is_empty() {
                out.insert(*peer, list);
            }
        }
        Signatures(out)
    }

    fn insert(&mut self, peer: u64, signed: Signed) {
        let list = self.0.entry(peer).or_default();
        match list.iter_mut().find(|known| known.acl_rev == signed.acl_rev) {
            Some(known) if known.end >= signed.end => return,
            Some(known) => *known = signed,
            None => list.push(signed),
        }
        list.sort_by_key(|signed| signed.end);
    }

    /// Adds signatures this install stored or already checked.
    pub(crate) fn extend(&mut self, other: Signatures) {
        for (peer, list) in other.0 {
            for signed in list {
                self.insert(peer, signed);
            }
        }
    }

    /// Signs everything in `doc` that is not signed yet.
    pub(crate) fn sign(
        &mut self,
        doc: &LoroDoc,
        book_id: &str,
        device_id: &str,
        secret_key: &[u8],
        acl_rev: i64,
    ) -> Result<(), String> {
        for (peer, end) in doc.oplog_vv().iter() {
            let (from, chain) = self
                .last(*peer)
                .map_or((0, [0; 32]), |signed| (signed.end, signed.chain));
            if *end <= from {
                continue;
            }
            if self.device(*peer).is_some_and(|owner| owner != device_id) {
                return Err("another device already writes under this peer id".into());
            }
            let mut signed = Signed {
                device_id: device_id.into(),
                acl_rev,
                end: *end,
                chain: extend_chain(doc, *peer, from, *end, chain, &mut |_, _| Ok(()))?,
                signature: String::new(),
            };
            signed.signature =
                relay_proto::sign_bytes(secret_key, &message(book_id, *peer, &signed))?;
            self.insert(*peer, signed);
        }
        Ok(())
    }

    /// Checks everything `doc` holds beyond `before`: it must be covered to its
    /// end by `incoming`, continuing the history known here. `signer` returns
    /// the public key of a device that was allowed to write at a revision, and
    /// whether as the owner; `visit` sees that with each new operation. Returns
    /// the signatures that were checked.
    pub(crate) fn check(
        &self,
        doc: &LoroDoc,
        before: &VersionVector,
        incoming: &Signatures,
        book_id: &str,
        signer: impl Fn(&str, i64) -> Result<(String, bool), String>,
        mut visit: impl FnMut(bool, &ContainerID, &MapOp) -> Result<(), String>,
    ) -> Result<Signatures, String> {
        let mut checked = Signatures::default();
        for (peer, end) in doc.oplog_vv().iter() {
            if before.get(peer).copied().unwrap_or(0) >= *end {
                continue;
            }
            let known = self.last(*peer);
            let (mut from, mut chain) = known.map_or((0, [0; 32]), |signed| (signed.end, signed.chain));
            let mut rev = known.map_or(0, |signed| signed.acl_rev);
            let mut device = known.map(|signed| signed.device_id.as_str());
            for signed in incoming.0.get(peer).into_iter().flatten() {
                if signed.end <= from {
                    continue;
                }
                if signed.end > *end || signed.acl_rev < rev {
                    return Err("a history signature is out of order".into());
                }
                if *device.get_or_insert(&signed.device_id) != signed.device_id {
                    return Err("two devices claim the same history".into());
                }
                let (key, owner) = signer(&signed.device_id, signed.acl_rev)?;
                chain = extend_chain(doc, *peer, from, signed.end, chain, &mut |container, op| {
                    visit(owner, container, op)
                })?;
                if chain != signed.chain {
                    return Err("the history does not match its signature".into());
                }
                relay_proto::verify_bytes(&key, &message(book_id, *peer, signed), &signed.signature)
                    .map_err(|_| "a history signature is invalid")?;
                from = signed.end;
                rev = signed.acl_rev;
                checked.insert(*peer, signed.clone());
            }
            if from != *end {
                return Err("part of the history is not signed".into());
            }
        }
        Ok(checked)
    }

    pub(crate) fn encode(&self) -> Result<Vec<u8>, String> {
        let mut out = Vec::new();
        for (peer, list) in &self.0 {
            for signed in list {
                out.extend_from_slice(&peer.to_le_bytes());
                out.extend_from_slice(&signed.acl_rev.to_le_bytes());
                out.extend_from_slice(&signed.end.to_le_bytes());
                out.extend_from_slice(&signed.chain);
                push(&mut out, signed.device_id.as_bytes())?;
                push(&mut out, signed.signature.as_bytes())?;
            }
        }
        Ok(out)
    }

    pub(crate) fn decode(bytes: &[u8]) -> Result<Self, String> {
        let text = |bytes: &[u8]| {
            String::from_utf8(bytes.to_vec()).map_err(|_| "a history signature is damaged".to_string())
        };
        let mut rest = bytes;
        let mut out = Self::default();
        while !rest.is_empty() {
            let peer = u64::from_le_bytes(take_array(&mut rest)?);
            let signed = Signed {
                acl_rev: i64::from_le_bytes(take_array(&mut rest)?),
                end: i32::from_le_bytes(take_array(&mut rest)?),
                chain: take_array(&mut rest)?,
                device_id: text(take(&mut rest)?)?,
                signature: text(take(&mut rest)?)?,
            };
            out.insert(peer, signed);
        }
        Ok(out)
    }
}

/// Runs a peer's hash chain over its operations `from..to`.
fn extend_chain(
    doc: &LoroDoc,
    peer: u64,
    from: i32,
    to: i32,
    mut chain: [u8; 32],
    visit: &mut dyn FnMut(&ContainerID, &MapOp) -> Result<(), String>,
) -> Result<[u8; 32], String> {
    let mut next = from;
    for change in doc.export_json_in_id_span(IdSpan::new(peer, from, to)) {
        for (index, op) in change.ops.iter().enumerate() {
            if op.counter != next {
                return Err("the history has a gap".into());
            }
            let JsonOpContent::Map(content) = &op.content else {
                return Err("a book only holds maps".into());
            };
            let mut hash = Sha256::new();
            hash.update(CHAIN_LABEL);
            hash.update(chain);
            let lamport = change.lamport + (op.counter - change.id.counter) as u32;
            hash.update(lamport.to_le_bytes());
            // What else its writer had seen. Following its own last operation
            // goes without saying, and replicas differ in whether they say it.
            let mut deps: Vec<(u64, i32)> = Vec::new();
            if index == 0 {
                deps.extend(
                    change
                        .deps
                        .iter()
                        .map(|id| (id.peer, id.counter))
                        .filter(|id| *id != (peer, op.counter - 1)),
                );
                deps.sort_unstable();
            }
            hash.update((deps.len() as u32).to_le_bytes());
            for (peer, counter) in deps {
                hash.update(peer.to_le_bytes());
                hash.update(counter.to_le_bytes());
            }
            hash_text(&mut hash, &op.container.to_string());
            match content {
                MapOp::Insert { key, value } => {
                    hash.update([1]);
                    hash_text(&mut hash, key);
                    hash_value(&mut hash, value);
                }
                MapOp::Delete { key } => {
                    hash.update([0]);
                    hash_text(&mut hash, key);
                }
            }
            chain = hash.finalize().into();
            visit(&op.container, content)?;
            next += 1;
        }
    }
    if next != to {
        return Err("the history has a gap".into());
    }
    Ok(chain)
}

fn hash_bytes(hash: &mut Sha256, bytes: &[u8]) {
    hash.update((bytes.len() as u64).to_le_bytes());
    hash.update(bytes);
}

fn hash_text(hash: &mut Sha256, text: &str) {
    hash_bytes(hash, text.as_bytes());
}

fn hash_value(hash: &mut Sha256, value: &LoroValue) {
    match value {
        LoroValue::Null => hash.update([0]),
        LoroValue::Bool(value) => hash.update([1, *value as u8]),
        LoroValue::Double(value) => {
            hash.update([2]);
            hash.update(value.to_bits().to_le_bytes());
        }
        LoroValue::I64(value) => {
            hash.update([3]);
            hash.update(value.to_le_bytes());
        }
        LoroValue::Binary(value) => {
            hash.update([4]);
            hash_bytes(hash, value);
        }
        LoroValue::String(value) => {
            hash.update([5]);
            hash_text(hash, value);
        }
        LoroValue::List(items) => {
            hash.update([6]);
            hash.update((items.len() as u64).to_le_bytes());
            for item in items.iter() {
                hash_value(hash, item);
            }
        }
        LoroValue::Map(map) => {
            hash.update([7]);
            hash.update((map.len() as u64).to_le_bytes());
            let sorted: BTreeMap<&str, &LoroValue> =
                map.iter().map(|(key, value)| (key.as_str(), value)).collect();
            for (key, value) in sorted {
                hash_text(hash, key);
                hash_value(hash, value);
            }
        }
        LoroValue::Container(id) => {
            hash.update([8]);
            hash_text(hash, &id.to_string());
        }
    }
}
