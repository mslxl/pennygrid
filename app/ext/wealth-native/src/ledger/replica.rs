//! A Book as one replica of a shared Loro document: signing what this device
//! writes, handing other devices what they lack, taking in what they wrote,
//! and settling what no single command could have written.

use super::*;
use crate::history::Signatures;
use loro::json::MapOp;
use loro::{ContainerID, ContainerType, IdSpan, VersionVector};

/// Loro names a mergeable child by its path under the root map it is in.
const CHILD_OF_BOOK: &str = "🤝:$book>";

/// The parts of a Book that must always be there.
const FIXED_PARTS: [&str; 5] = ["meta", "accounts", "transactions", "postings", "commands"];

/// What one replica sends another: Loro's own update and its signatures.
#[derive(Debug, Clone, Default)]
pub(crate) struct BookUpdate {
    pub update: Vec<u8>,
    pub signatures: Vec<u8>,
}

/// The keys from the Book's root to a container in it.
fn path_in_book(container: &ContainerID) -> Option<Vec<&str>> {
    let ContainerID::Root { name, container_type: ContainerType::Map } = container else {
        return None;
    };
    if name.as_str() == BOOK_ROOT {
        return Some(Vec::new());
    }
    Some(name.as_str().strip_prefix(CHILD_OF_BOOK)?.split('>').collect())
}

impl Store {
    /// Loro numbers a writer's operations under its peer id, and one device
    /// signs them all: after a switch of device the document takes a new id.
    pub(super) fn prepare_write(&mut self) -> Result<(), String> {
        let active = self.active_device()?.id;
        if self
            .signatures
            .device(self.book.peer_id())
            .is_some_and(|device| device != active)
        {
            self.book.commit();
            self.book
                .set_peer_id(u64::from_le_bytes(crypto::random_bytes::<8>()?))
                .map_err(|error| error.to_string())?;
        }
        Ok(())
    }

    /// Whether this device may write in the Book now.
    pub(super) fn can_write(&self) -> bool {
        let identity = read_identity(&self.profile);
        self.verify_acl().is_ok_and(|view| {
            matches!(
                view.role_for_device(&identity.user_id, &identity.device_id),
                Some(ROLE_OWNER | ROLE_EDITOR)
            )
        })
    }

    /// Signs what this device wrote, under the ACL revision it wrote it at.
    pub(super) fn sign_history(&mut self, acl_rev: i64) -> Result<(), String> {
        self.book.commit();
        let active = self.active_device()?;
        let secret = active
            .secret_key
            .as_deref()
            .and_then(base64_decode)
            .ok_or("the active device has no secret key")?;
        self.signatures
            .sign(&self.book, &self.book_id, &active.id, &secret, acl_rev)
    }

    /// Signs whatever has no signature yet: what the app itself wrote into the
    /// Book, or a Book from before histories were signed. A device that may
    /// not write leaves it alone; peers would refuse it.
    pub(super) fn sign_rest(&mut self) -> Result<(), String> {
        if self.can_write() {
            let rev = self.verify_acl()?.rev;
            self.sign_history(rev)?;
        }
        Ok(())
    }

    /// The part of the signed history that `known` lacks.
    pub(crate) fn book_update(&self, known: &VersionVector) -> Result<BookUpdate, String> {
        let spans: Vec<IdSpan> = self
            .signatures
            .version()
            .iter()
            .filter_map(|(peer, end)| {
                let from = known.get(peer).copied().unwrap_or(0);
                (from < *end).then(|| IdSpan::new(*peer, from, *end))
            })
            .collect();
        if spans.is_empty() {
            return Ok(BookUpdate::default());
        }
        Ok(BookUpdate {
            update: self
                .book
                .export(ExportMode::updates_in_range(spans))
                .map_err(|error| error.to_string())?,
            signatures: self.signatures.since(known).encode()?,
        })
    }

    /// Takes in what another device sent. Everything new must be signed by a
    /// device that could write at the revision it names, and touch only what a
    /// Book holds; it is checked in a copy before the open Book changes.
    /// Returns whether anything was new.
    pub(crate) fn apply_book_update(&mut self, incoming: &BookUpdate) -> Result<bool, String> {
        if incoming.update.is_empty() {
            return Ok(false);
        }
        self.book.commit();
        let before = self.book.oplog_vv();
        let probe = self.book.fork();
        let status = probe
            .import(&incoming.update)
            .map_err(|error| error.to_string())?;
        if status.pending.is_some() {
            return Err("the update continues a history this device does not have".into());
        }
        let signatures = Signatures::decode(&incoming.signatures)?;
        let mut last_seen = BTreeMap::new();
        let checked = self.check_history(&probe, &before, &signatures, |command| {
            let seen: &mut String = last_seen.entry(command.device_id.clone()).or_default();
            if *seen < command.issued_at {
                *seen = command.issued_at.clone();
            }
            self.verify_command(command)
        })?;
        if probe.oplog_vv() == before {
            return Ok(false);
        }
        self.book
            .import(&incoming.update)
            .map_err(|error| error.to_string())?;
        self.signatures.extend(checked);
        for (device_id, issued_at) in last_seen {
            self.note_device_command(&device_id, &issued_at)?;
        }
        self.settle()?;
        Ok(true)
    }

    /// Checks the signatures under everything `doc` holds beyond `before`, and
    /// that it only does what the app does. `command` sees each new command
    /// record; the rows a command wrote are its signing device's word.
    pub(super) fn check_history(
        &self,
        doc: &LoroDoc,
        before: &VersionVector,
        incoming: &Signatures,
        mut command: impl FnMut(&CommandEnvelope) -> Result<(), String>,
    ) -> Result<Signatures, String> {
        let acl = self.acl.get_deep_value();
        let signer = |device_id: &str, rev: i64| {
            let device = self
                .device(device_id)
                .ok_or("the history is signed by an unknown device")?;
            match self.role_at(&acl, &device.user_id, device_id, rev)?.as_deref() {
                Some(role @ (ROLE_OWNER | ROLE_EDITOR)) => {
                    Ok((device.public_key, role == ROLE_OWNER))
                }
                Some(_) => Err("the history is signed by a viewer".to_string()),
                None => Err("the history is signed by a device with no active role".into()),
            }
        };
        self.signatures
            .check(doc, before, incoming, &self.book_id, signer, |owner, container, op| {
                let path = path_in_book(container).ok_or("the update writes outside the book")?;
                match (path.as_slice(), op) {
                    ([], MapOp::Delete { key }) if FIXED_PARTS.contains(&key.as_str()) => {
                        Err("the update removes part of the book".into())
                    }
                    (["meta"], MapOp::Insert { key, value }) if key == "id" => {
                        if value.as_string().map(|id| id.as_str()) == Some(self.book_id.as_str()) {
                            Ok(())
                        } else {
                            Err("the update renames the book's id".into())
                        }
                    }
                    (["meta"], MapOp::Insert { key, .. }) if key == "owner_user_id" && !owner => {
                        Err("only the owner names the book's owner".into())
                    }
                    (["meta"], MapOp::Delete { .. }) => {
                        Err("the update removes part of the book".into())
                    }
                    (["commands"], MapOp::Insert { key, value }) => {
                        let mut record =
                            serde_json::to_value(value).map_err(|error| error.to_string())?;
                        record
                            .as_object_mut()
                            .ok_or("a command record is malformed")?
                            .insert("command_id".into(), json!(key));
                        let envelope: CommandEnvelope = serde_json::from_value(record)
                            .map_err(|error| format!("invalid command: {error}"))?;
                        if envelope.book_id != self.book_id {
                            return Err("the command is for another book".into());
                        }
                        command(&envelope)
                    }
                    (["commands", ..], _) => Err("a command record cannot be changed".into()),
                    _ => Ok(()),
                }
            })
    }

    /// The role a device had when ACL revision `rev` was current. What it wrote
    /// then stays valid after it is demoted or revoked: other history builds on
    /// it. A revoked device cannot use that to write more, as no device talks
    /// to it any longer.
    fn role_at(
        &self,
        acl: &LoroValue,
        user_id: &str,
        device_id: &str,
        rev: i64,
    ) -> Result<Option<String>, String> {
        let record = acl
            .as_map()
            .and_then(|root| root.get(ACL_ROOT))
            .and_then(LoroValue::as_map)
            .and_then(|root| root.get("revisions"))
            .and_then(LoroValue::as_map)
            .and_then(|revisions| revisions.get(&rev.to_string()))
            .and_then(LoroValue::as_map)
            .ok_or("the history names an unknown ACL revision")?;
        let Some(state) = string_of(Some(record), "state") else {
            // Revisions from before 1.0 do not keep their state.
            let view = self.verify_acl()?;
            return Ok(view
                .role_for_device_at(user_id, device_id, rev)
                .map(str::to_string));
        };
        let state = parse_acl_body(&state, &self.book_id)?;
        let member = &state["members"][user_id];
        let active = member["status"] == MEMBER_ACTIVE
            && member["devices"][device_id]["status"] == DEVICE_ACTIVE;
        Ok(member["role"].as_str().filter(|_| active).map(str::to_string))
    }

    /// Brings the Book to the state its rules ask for after two replicas wrote
    /// at once. Loro already made both hold the same rows; this fixes what the
    /// rows mean together, the same way on every device:
    ///
    /// - a transaction reversed twice keeps the reversal it names;
    /// - a reversal cancels the transaction as it is now, edited or not;
    /// - an occurrence one device posted and another skipped is posted;
    /// - realized gains are derived again from every trade.
    ///
    /// The result is an ordinary signed write. Devices that settle the same
    /// state write the same values, so it ends after one round.
    pub(super) fn settle(&mut self) -> Result<(), String> {
        if !self.can_write() {
            return Ok(());
        }
        self.prepare_write()?;
        commit_message(&self.book, "Settle concurrent changes");
        let book = self.book.get_map(BOOK_ROOT);
        settle_reversals(&book)?;
        settle_occurrences(&book)?;
        settle_gains(&book);
        self.sign_rest()
    }
}

/// The Book's `part` as plain values, by id.
fn rows(deep: &LoroValue, part: &str) -> Vec<(String, LoroMapValue)> {
    deep.as_map()
        .and_then(|book| book.get(part))
        .and_then(LoroValue::as_map)
        .map(|rows| {
            let mut rows: Vec<_> = rows
                .iter()
                .filter_map(|(id, row)| Some((id.to_string(), row.as_map()?.clone())))
                .collect();
            rows.sort_by(|left, right| left.0.cmp(&right.0));
            rows
        })
        .unwrap_or_default()
}

fn settle_reversals(book: &LoroMap) -> Result<(), String> {
    let deep = book.get_deep_value();
    let transactions: BTreeMap<String, LoroMapValue> =
        rows(&deep, "transactions").into_iter().collect();
    let mut legs: BTreeMap<String, Vec<(String, LoroMapValue)>> = BTreeMap::new();
    for (id, posting) in rows(&deep, "postings") {
        if let Some(transaction) = string_of(Some(&posting), "transaction_id") {
            legs.entry(transaction).or_default().push((id, posting));
        }
    }
    let (Some(transaction_maps), Some(postings)) = (
        book.get("transactions").and_then(ValueExt::map),
        book.get("postings").and_then(ValueExt::map),
    ) else {
        return Ok(());
    };
    let none = Vec::new();
    for (id, reversal) in &transactions {
        let Some(original_id) = string_of(Some(reversal), "reverses").filter(|id| !id.is_empty())
        else {
            continue;
        };
        let Some(original) = transactions.get(&original_id) else {
            continue;
        };
        let mirrored = legs.get(id).unwrap_or(&none);
        if string_of(Some(original), "reversed_by").as_ref() != Some(id) {
            for (posting, _) in mirrored {
                postings.delete(posting).map_err(|error| error.to_string())?;
            }
            transaction_maps.delete(id).map_err(|error| error.to_string())?;
            continue;
        }
        let mut kept = BTreeSet::new();
        for (index, (_, leg)) in legs.get(&original_id).unwrap_or(&none).iter().enumerate() {
            let key = format!("{id}-{}", index + 1);
            let mirror = mirrored.iter().find(|(id, _)| *id == key).map(|(_, leg)| leg);
            let mut wanted = vec![("transaction_id", json!(id)), ("reverses", json!(original_id))];
            for field in ["target_type", "target_id", "currency"] {
                if let Some(value) = string_of(Some(leg), field) {
                    wanted.push((field, json!(value)));
                }
            }
            for field in ["amount_minor", "book_value_minor"] {
                wanted.push((field, json!(-int_of(Some(leg), field))));
            }
            for (field, value) in wanted {
                let value = LoroValue::from(value);
                if mirror.and_then(|mirror| mirror.get(field)) != Some(&value) {
                    postings
                        .ensure_mergeable_map(&key)
                        .and_then(|mirror| mirror.insert(field, value))
                        .map_err(|error| error.to_string())?;
                }
            }
            kept.insert(key);
        }
        for (posting, _) in mirrored.iter().filter(|(id, _)| !kept.contains(id)) {
            postings.delete(posting).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn settle_occurrences(book: &LoroMap) -> Result<(), String> {
    let deep = book.get_deep_value();
    let mut posted: BTreeMap<String, String> = BTreeMap::new();
    for (id, transaction) in rows(&deep, "transactions") {
        if let Some(occurrence) = string_of(Some(&transaction), "occurrence_id") {
            // Of an occurrence's transactions, the main one comes last: the
            // payment after its fee, the principal after its interest.
            posted.insert(occurrence, id);
        }
    }
    let Some(occurrences) = book.get("occurrences").and_then(ValueExt::map) else {
        return Ok(());
    };
    for (id, occurrence) in rows(&deep, "occurrences") {
        let Some(transaction) = posted.get(&id) else {
            continue;
        };
        let skipped = string_of(Some(&occurrence), "status").as_deref() == Some("skipped");
        let disputed =
            skipped || string_of(Some(&occurrence), "skipped_by").is_some_and(|by| !by.is_empty());
        let mut fixes: Vec<(&str, LoroValue)> = Vec::new();
        if skipped {
            fixes.push(("status", "posted".into()));
            fixes.push(("transaction_id", transaction.as_str().into()));
        }
        if disputed && occurrence.get("conflict") != Some(&LoroValue::Bool(true)) {
            fixes.push(("conflict", true.into()));
        }
        for (field, value) in fixes {
            occurrences
                .ensure_mergeable_map(&id)
                .and_then(|occurrence| occurrence.insert(field, value))
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn settle_gains(book: &LoroMap) {
    let deep = book.get_deep_value();
    let Some(value) = deep.as_map() else {
        return;
    };
    let accounts: BTreeSet<String> = security_events(value)
        .into_iter()
        .map(|event| event.account_id)
        .collect();
    for account in accounts {
        // Two devices may together have sold more than there was. The data
        // health check names it; the rest of the Book still settles.
        if let Err(error) = recompute_realized(book, &account) {
            log::warn!("realized gains could not be derived again: {error}");
        }
    }
}

/// What a device asks another for: the book as far as it has it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct BookPull {
    pub book_id: String,
    acl_rev: i64,
    acl_hash: String,
    #[serde(with = "serde_bytes")]
    version: Vec<u8>,
}

/// The answer: the ACL if it differs, the current book key, and the Loro
/// update the asking device lacks.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct BookReply {
    pub book_id: String,
    acl: Option<AclExchange>,
    epoch: i64,
    key_id: String,
    key: String,
    #[serde(with = "serde_bytes")]
    update: Vec<u8>,
    #[serde(with = "serde_bytes")]
    signatures: Vec<u8>,
}

/// How far the shared documents go, to notice a change cheaply.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct SyncMarks {
    pub device_id: String,
    pub books: BTreeMap<String, (VersionVector, VersionVector)>,
}

/// A book and the other devices that share it.
#[derive(Debug, Clone)]
pub(crate) struct SyncBook {
    pub book_id: String,
    pub devices: Vec<PeerDevice>,
}

impl Store {
    pub(super) fn book_pull(&self) -> Result<BookPull, String> {
        let view = self.verify_acl()?;
        Ok(BookPull {
            book_id: self.book_id.clone(),
            acl_rev: view.rev,
            acl_hash: view.state_hash,
            version: self.signatures.version().encode(),
        })
    }

    /// Answers a pull, and says whether the asking device has something this
    /// one lacks.
    pub(super) fn book_reply(&self, pull: &BookPull) -> Result<(BookReply, bool), String> {
        let view = self.verify_acl()?;
        let known = VersionVector::decode(&pull.version).map_err(|error| error.to_string())?;
        let (epoch, key_id, key) = self.current_epoch_key()?;
        let update = self.book_update(&known)?;
        let differs = pull.acl_rev == view.rev && pull.acl_hash != view.state_hash;
        let reply = BookReply {
            book_id: self.book_id.clone(),
            acl: if pull.acl_rev < view.rev || differs { Some(self.acl_exchange()?) } else { None },
            epoch,
            key_id,
            key: base64_encode(&key),
            update: update.update,
            signatures: update.signatures,
        };
        let behind = pull.acl_rev > view.rev || !self.signatures.version().includes_vv(&known);
        Ok((reply, behind))
    }

    /// Takes in an answer. The ACL goes first: it admits the devices whose
    /// signatures follow, and names the book key.
    pub(super) fn apply_book_reply(&mut self, reply: &BookReply) -> Result<bool, String> {
        let mut changed = match &reply.acl {
            Some(acl) => self.apply_acl_exchange(acl)?,
            None => false,
        };
        // A device with a newer ACL than the sender has the newer key too.
        if self.verify_acl()?.key_id == reply.key_id {
            changed |= self.install_book_key(reply.epoch, &reply.key_id, &reply.key)?;
        }
        let update = BookUpdate {
            update: reply.update.clone(),
            signatures: reply.signatures.clone(),
        };
        Ok(self.apply_book_update(&update)? || changed)
    }

    /// The book key another device handed over. It is checked against the ACL's
    /// commitment before it is stored.
    fn install_book_key(&mut self, epoch: i64, key_id: &str, encoded: &str) -> Result<bool, String> {
        let key = base64_decode(encoded)
            .filter(|key| key.len() == 32)
            .ok_or("the shared book key is malformed")?;
        let key: [u8; 32] = key.try_into().expect("a 32-byte key");
        let Some((acl_epoch, commitment)) = self.epoch_entry(key_id) else {
            return Err("the shared book key is not in the ACL".into());
        };
        if acl_epoch != epoch || commitment != crypto::key_commitment(&key) {
            return Err("the shared book key does not match the ACL".into());
        }
        if Store::profile_book_key(&self.profile, key_id) == Some(key) {
            return Ok(false);
        }
        Store::write_profile_book_key(&self.profile, epoch, key_id, &key)?;
        Ok(true)
    }

    /// The active devices of the book's active members.
    pub(super) fn active_devices(&self) -> Result<Vec<Device>, String> {
        let view = self.verify_acl()?;
        Ok(view
            .members
            .values()
            .flat_map(|member| member.devices.keys())
            .filter_map(|id| self.device(id))
            .filter(|device| view.role_for_device(&device.user_id, &device.id).is_some())
            .collect())
    }

    /// What this install remembers for direct sync: its port, and where the
    /// other devices were last. It stays in the Profile, which is not shared.
    fn sync_settings(&self) -> Option<LoroMap> {
        self.profile.get_map(PROFILE_ROOT).get("sync").and_then(ValueExt::map)
    }

    fn set_sync_setting(&mut self, key: &str, value: LoroValue) -> Result<bool, String> {
        let known = self
            .sync_settings()
            .and_then(|settings| settings.get(key))
            .and_then(ValueExt::value);
        if known.as_ref() == Some(&value) {
            return Ok(false);
        }
        commit_message(&self.profile, "Remember sync address");
        self.profile
            .get_map(PROFILE_ROOT)
            .ensure_mergeable_map("sync")
            .and_then(|settings| settings.insert(key, value))
            .map_err(|error| error.to_string())?;
        self.profile.commit();
        Ok(true)
    }
}

impl Store {
    /// Every attachment the Book's transactions name.
    pub(super) fn attachment_files(&self) -> BTreeSet<String> {
        let deep = self.book.get_map(BOOK_ROOT).get_deep_value();
        rows(&deep, "transactions")
            .iter()
            .flat_map(|(_, row)| read_attachments(Some(row)))
            .map(|attachment| attachment.file)
            .filter(|file| valid_attachment_file(file))
            .collect()
    }
}

// What the sync node calls, by the app instance it belongs to.

/// The attachments the books here name that this device lacks, each with a
/// book that names it.
pub(crate) fn missing_files_for(instance: InstanceKey) -> Result<Vec<(String, String)>, String> {
    let Some(dir) = crate::files::dir_of(instance) else {
        return Ok(Vec::new());
    };
    with_ledger(instance, |ledger| {
        let ids: Vec<String> = ledger.book_parts().keys().map(|id| id.to_string()).collect();
        let mut missing = Vec::new();
        for book_id in ids {
            let files = ledger.with_book(&book_id, |store| Ok(store.attachment_files()))?;
            missing.extend(
                files
                    .into_iter()
                    .filter(|file| !crate::files::exists(&dir, file))
                    .map(|file| (book_id.clone(), file)),
            );
        }
        Ok(missing)
    })
}

/// An attachment for another device of the book: only what the book names.
pub(crate) fn attachment_for(
    instance: InstanceKey,
    book_id: &str,
    file: &str,
) -> Result<Option<Vec<u8>>, String> {
    let named = with_ledger(instance, |ledger| {
        ledger.with_book(book_id, |store| Ok(store.attachment_files().contains(file)))
    })?;
    match crate::files::dir_of(instance) {
        Some(dir) if named => crate::files::read(&dir, file),
        _ => Ok(None),
    }
}

fn with_ledger<R>(
    instance: InstanceKey,
    act: impl FnOnce(&mut Ledger) -> Result<R, String>,
) -> Result<R, String> {
    act(&mut store_slot(instance)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()))
}

pub(crate) fn sync_marks_for(instance: InstanceKey) -> Result<SyncMarks, String> {
    with_ledger(instance, |ledger| {
        Ok(SyncMarks {
            device_id: map_string(&ledger.profile.get_map(PROFILE_ROOT), "active_device_id")
                .ok_or("the profile has no active device")?,
            books: ledger
                .book_parts()
                .into_iter()
                .map(|(id, (_, acl, signatures))| {
                    (id.to_string(), (acl.oplog_vv(), signatures.version()))
                })
                .collect(),
        })
    })
}

/// The books this device takes part in, each with the other devices to sync
/// with. Local preview members are devices of this install, not peers.
pub(crate) fn sync_books_for(instance: InstanceKey) -> Result<Vec<SyncBook>, String> {
    with_ledger(instance, |ledger| {
        let ids: Vec<String> = ledger.book_parts().keys().map(|id| id.to_string()).collect();
        let mut books = Vec::new();
        for book_id in ids {
            let devices = ledger.with_book(&book_id, |store| {
                let devices = store.active_devices()?;
                let own = store.active_device()?.id;
                if !devices.iter().any(|device| device.id == own) {
                    return Ok(Vec::new());
                }
                Ok(devices
                    .into_iter()
                    .filter(|device| !device.local && device.id != own)
                    .map(PeerDevice::from)
                    .collect())
            })?;
            books.push(SyncBook { book_id, devices });
        }
        Ok(books)
    })
}

/// The active device's private key: its identity on the network too.
pub(crate) fn device_secret_for(instance: InstanceKey) -> Result<Vec<u8>, String> {
    with_ledger(instance, |ledger| {
        ledger
            .active_device()?
            .secret_key
            .as_deref()
            .and_then(base64_decode)
            .ok_or_else(|| "the active device has no secret key".into())
    })
}

pub(crate) fn book_pull_for(instance: InstanceKey, book_id: &str) -> Result<BookPull, String> {
    with_ledger(instance, |ledger| ledger.with_book(book_id, |store| store.book_pull()))
}

pub(crate) fn book_reply_for(
    instance: InstanceKey,
    pull: &BookPull,
) -> Result<(BookReply, bool), String> {
    with_ledger(instance, |ledger| {
        ledger.with_book(&pull.book_id, |store| store.book_reply(pull))
    })
}

pub(crate) fn apply_book_reply_for(
    instance: InstanceKey,
    reply: &BookReply,
) -> Result<bool, String> {
    with_ledger(instance, |ledger| {
        ledger.with_book(&reply.book_id, |store| store.apply_book_reply(reply))
    })
}

/// The active device of the book whose public key `is_it` recognizes.
pub(crate) fn device_in_book_for(
    instance: InstanceKey,
    book_id: &str,
    is_it: impl Fn(&str) -> bool,
) -> Result<Option<String>, String> {
    with_ledger(instance, |ledger| {
        ledger.with_book(book_id, |store| {
            Ok(store
                .active_devices()?
                .into_iter()
                .find(|device| is_it(&device.public_key))
                .map(|device| device.id))
        })
    })
}

/// Lets an invited device into a book: `admit` changes its ACL and returns
/// what the device starts from.
pub(crate) fn admit_device_for(
    instance: InstanceKey,
    book_id: &str,
    admit: impl FnOnce(&mut Store) -> Result<Bootstrap, String>,
) -> Result<Bootstrap, String> {
    with_ledger(instance, |ledger| ledger.with_book(book_id, admit))
}

pub(crate) fn sync_port_for(instance: InstanceKey) -> Result<u16, String> {
    with_ledger(instance, |ledger| {
        let port = ledger.sync_settings().map_or(0, |settings| map_int(&settings, "port"));
        Ok(u16::try_from(port).unwrap_or(0))
    })
}

pub(crate) fn remember_port_for(instance: InstanceKey, port: u16) -> Result<bool, String> {
    with_ledger(instance, |ledger| ledger.set_sync_setting("port", i64::from(port).into()))
}

/// Where each device was last, as a libp2p address, by device id.
pub(crate) fn addresses_for(instance: InstanceKey) -> Result<BTreeMap<String, String>, String> {
    with_ledger(instance, |ledger| {
        let settings = ledger.sync_settings().map(|settings| settings.get_deep_value());
        Ok(settings
            .as_ref()
            .and_then(LoroValue::as_map)
            .into_iter()
            .flat_map(|settings| settings.iter())
            .filter_map(|(id, address)| Some((id.to_string(), address.as_string()?.to_string())))
            .collect())
    })
}

/// Returns whether the address is a new one.
pub(crate) fn remember_address_for(
    instance: InstanceKey,
    device_id: &str,
    address: &str,
) -> Result<bool, String> {
    with_ledger(instance, |ledger| ledger.set_sync_setting(device_id, address.into()))
}
