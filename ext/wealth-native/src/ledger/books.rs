//! The books of this device: switching, exporting, leaving and deleting them.

use super::*;

pub(super) fn profile_root_secret(profile: &LoroDoc) -> Option<Vec<u8>> {
    let value = profile.get_deep_value();
    value
        .as_map()?
        .get(PROFILE_ROOT)?
        .as_map()?
        .get("root_secret")?
        .as_string()
        .and_then(|text| base64_decode(text))
        .filter(|bytes| bytes.len() == 32)
}

/// Which app instance a native call acts for. A process can run several
/// engines (two windows, or two headless test apps). `EngineId` names one
/// when the native module is called on its thread; the headless runner does
/// not enter an engine graph, so a thread stands in for it there. Code off an
/// engine thread (Rust tests, a sync worker) carries the key it captured.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum InstanceKey {
    Engine(EngineId),
    Thread(std::thread::ThreadId),
}

pub(crate) fn instance_key() -> InstanceKey {
    engine_id().map_or_else(
        || InstanceKey::Thread(std::thread::current().id()),
        InstanceKey::Engine,
    )
}

/// A book this install keeps but does not currently show. Its Profile is the
/// Ledger's single shared Profile; only the Book and ACL documents differ.
#[derive(Default)]
pub(crate) struct ShelvedBook {
    pub(super) book: LoroDoc,
    pub(super) acl: LoroDoc,
    pub(super) signatures: Signatures,
    pub(super) quotes: PriceHistories,
    pub(super) pair_quotes: PairPriceHistories,
}

/// One install's books: the active one plus the ones on the shelf. Every
/// screen and the sync worker operate on the active book; switching swaps
/// documents rather than merging them.
pub(crate) struct Ledger {
    pub(super) active: Store,
    pub(super) shelved: BTreeMap<String, ShelvedBook>,
    /// What the ledger files hold, once they were read or written.
    pub(super) stored: Option<Versions>,
    /// What they will hold when the file `next_file` made is written.
    pub(super) storing: Option<Versions>,
}

/// How far each document's history goes.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Versions {
    pub(super) profile: VersionVector,
    pub(super) books: BTreeMap<String, BookVersions>,
}

#[derive(Debug, Clone, PartialEq)]
pub(super) struct BookVersions {
    pub(super) book: VersionVector,
    pub(super) acl: VersionVector,
    pub(super) signatures: VersionVector,
}

impl Versions {
    /// Whether these documents are later states of `earlier`'s. They are not
    /// when a backup, another identity or a deletion took their place.
    fn continue_from(&self, earlier: &Versions) -> bool {
        self.profile.includes_vv(&earlier.profile)
            && earlier.books.iter().all(|(id, earlier)| {
                self.books.get(id).is_some_and(|now| {
                    now.book.includes_vv(&earlier.book) && now.acl.includes_vv(&earlier.acl)
                })
            })
    }
}

/// The next file to write, and whether it takes the place of the others.
pub(crate) struct NextFile {
    pub bytes: Vec<u8>,
    /// It holds everything.
    pub whole: bool,
    /// The others are of documents this ledger no longer has.
    pub replaces: bool,
}

impl Deref for Ledger {
    type Target = Store;

    fn deref(&self) -> &Store {
        &self.active
    }
}

impl DerefMut for Ledger {
    fn deref_mut(&mut self) -> &mut Store {
        &mut self.active
    }
}

impl Ledger {
    pub(super) fn new() -> Self {
        Self {
            active: Store::new(),
            shelved: BTreeMap::new(),
            stored: None,
            storing: None,
        }
    }

    /// Makes `book` the active one and returns the one it replaces.
    fn swap_active(&mut self, book_id: String, book: ShelvedBook) -> (String, ShelvedBook) {
        let active = &mut self.active;
        (
            std::mem::replace(&mut active.book_id, book_id),
            ShelvedBook {
                book: std::mem::replace(&mut active.book, book.book),
                acl: std::mem::replace(&mut active.acl, book.acl),
                signatures: std::mem::replace(&mut active.signatures, book.signatures),
                quotes: std::mem::replace(&mut active.quotes, book.quotes),
                pair_quotes: std::mem::replace(&mut active.pair_quotes, book.pair_quotes),
            },
        )
    }

    /// Switches the active book. The Profile (identity, device keys and book
    /// index) stays; the Book and ACL documents trade places with the shelf.
    pub(super) fn switch_book(&mut self, book_id: &str) -> Result<Snapshot, String> {
        if book_id == self.active.book_id {
            return self.snapshot();
        }
        let target = self
            .shelved
            .remove(book_id)
            .ok_or("the book is not on this install")?;
        let (old_id, old) = self.swap_active(book_id.to_string(), target);
        self.shelved.insert(old_id, old);
        self.active.touch_active_book()?;
        // An invite names one book; keeping it alive across a switch would let
        // a peer pair into the wrong document.
        crate::sync::drop_invite();
        self.snapshot()
    }

    /// Creates an empty local book owned by this profile and opens it.
    pub(super) fn create_book(&mut self, name: &str) -> Result<Snapshot, String> {
        self.active.ensure_identity()?;
        self.active.ensure_acl()?;
        if self.active.snapshot()?.acl.role != ROLE_OWNER {
            return Err("只有所有者可以新建账本".into());
        }
        let name = name.trim();
        if name.is_empty() {
            return Err("a book needs a name".into());
        }
        let book_id = new_book_id()?;
        let (old_id, old) = self.swap_active(book_id, ShelvedBook::default());
        self.shelved.insert(old_id, old);
        self.active.create_book_docs(name)?;
        self.active.write_book_summary(name, ROLE_OWNER)?;
        self.active.touch_active_book()?;
        crate::sync::drop_invite();
        self.snapshot()
    }

    /// Recovery rotates the identity root, which every book's epoch keys are
    /// wrapped under. Until multi-book recovery lands, refuse rather than
    /// leave the other books unreadable.
    pub(super) fn recover_identity(&mut self, phrase: &str) -> Result<Snapshot, String> {
        if !self.shelved.is_empty() {
            return Err("多账本暂不支持恢复身份；请先导出或移除其他账本".into());
        }
        self.active.recover_identity(phrase)
    }

    /// Forgets every book except the active one. Used after joining a shared
    /// book, which replaces the seeded local one instead of keeping it.
    pub(super) fn collapse_to_active(&mut self) -> Result<(), String> {
        self.shelved.clear();
        self.active.prune_book_summaries()
    }

    pub(super) fn snapshot(&self) -> Result<Snapshot, String> {
        let mut snapshot = self.active.snapshot()?;
        snapshot.books = read_book_summaries(&self.active.profile, &self.active.book_id);
        snapshot.other_accounts = self
            .shelved
            .iter()
            .map(|(book_id, book)| book_accounts(book_id, &book.book))
            .collect();
        let mut orphans = Vec::new();
        for transaction in &mut snapshot.transactions {
            if transaction.peer_book_id.is_empty() || !transaction.reversed_by.is_empty() {
                continue;
            }
            let peer_ok = if transaction.peer_book_id == self.active.book_id {
                true
            } else {
                self.shelved
                    .get(&transaction.peer_book_id)
                    .is_some_and(|book| peer_leg_is_posted(&book.book, &transaction.peer_tx_id))
            };
            transaction.orphan = !peer_ok;
            if transaction.orphan {
                orphans.push(CrossBookOrphan {
                    transaction_id: transaction.id.clone(),
                    group_id: transaction.cross_book_group_id.clone(),
                    peer_book_id: transaction.peer_book_id.clone(),
                    description: transaction.description.clone(),
                    amount_minor: transaction.amount_minor,
                    currency: transaction.currency.clone(),
                    scale: transaction.scale,
                    book_id: snapshot.book_id.clone(),
                });
            }
        }
        snapshot.orphans = orphans;
        Ok(snapshot)
    }

    /// Checks the active book and adds cross-book legs whose other half is
    /// missing or reversed. Other books on the shelf are not checked.
    pub(super) fn data_health(&self) -> HealthReport {
        let mut report = self.active.health_report();
        let mut extra = Vec::new();
        if let Ok(snapshot) = self.snapshot() {
            for orphan in snapshot.orphans {
                let amount = format!(
                    "{:.*} {}",
                    orphan.scale.max(0) as usize,
                    orphan.amount_minor as f64 / 10f64.powi(orphan.scale as i32),
                    orphan.currency
                );
                push_health(
                    &mut extra,
                    &self.active.book_id,
                    "reference",
                    "error",
                    format!("orphan-{}", orphan.transaction_id),
                    "跨账本转账缺少另一腿".into(),
                    format!(
                        "「{}」的 {amount} 在账本 {} 中缺失或已冲正。",
                        orphan.description, orphan.peer_book_id
                    ),
                    "在另一账本补记或恢复对应的转账，或冲正本账本的这一腿。".into(),
                );
            }
        }
        if !extra.is_empty() {
            report.issues.extend(extra);
            report = health_report_from(report.book_id.clone(), report.issues);
        }
        report
    }

    /// Runs `act` with another book active, then swaps back. The Profile is
    /// shared, so identity and device keys stay put.
    pub(super) fn with_book<R>(
        &mut self,
        book_id: &str,
        act: impl FnOnce(&mut Store) -> Result<R, String>,
    ) -> Result<R, String> {
        if book_id == self.active.book_id {
            return act(&mut self.active);
        }
        let target = self
            .shelved
            .remove(book_id)
            .ok_or("the book is not on this install")?;
        let (old_id, old) = self.swap_active(book_id.to_string(), target);
        let result = act(&mut self.active);
        let (_, target) = self.swap_active(old_id, old);
        self.shelved.insert(book_id.to_string(), target);
        result
    }

    fn role_in_book(&self, book_id: &str) -> Result<String, String> {
        if book_id == self.active.book_id {
            return Ok(self.active.snapshot()?.acl.role);
        }
        let book = self
            .shelved
            .get(book_id)
            .ok_or("the book is not on this install")?;
        let probe = Store {
            profile: self.active.profile.clone(),
            book: LoroDoc::new(),
            acl: book.acl.clone(),
            signatures: Signatures::default(),
            book_id: book_id.to_string(),
            quotes: BTreeMap::new(),
            pair_quotes: BTreeMap::new(),
        };
        let view = probe.verify_acl()?;
        let identity = read_identity(&self.active.profile);
        Ok(view
            .role_for_device(&identity.user_id, &identity.device_id)
            .unwrap_or("none")
            .to_string())
    }

    /// Signs and applies one command in a named book. Cross-book legs must be
    /// signed by the same local device, each against its own ACL revision.
    pub(super) fn dispatch_in_book(
        &mut self,
        book_id: &str,
        command_id: &str,
        payload: Value,
    ) -> Result<(), String> {
        let book_id = book_id.to_string();
        self.with_book(&book_id, |store| {
            store.ensure_identity()?;
            store.ensure_acl()?;
            let device = store.active_device()?.id;
            let rev = store.verify_acl()?.rev;
            let command = json!({
                "command_id": command_id,
                "book_id": book_id,
                "device_id": device,
                "acl_rev": rev,
                "issued_at": CREATED_AT,
                "payload": payload,
            });
            let signed = store.sign(&command.to_string())?;
            store.execute_signed_inner(&signed)
        })
    }

    /// Moves money between two books. Each book posts one leg against its
    /// clearing account and both legs share a group id.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn post_cross_book_transfer(
        &mut self,
        from_account_id: &str,
        to_book_id: &str,
        to_account_id: &str,
        amount_minor: i64,
        currency: &str,
        to_currency: &str,
        to_amount_minor: i64,
        occurred_on: &str,
        description: &str,
    ) -> Result<Snapshot, String> {
        self.active.ensure_identity()?;
        self.active.ensure_acl()?;
        if to_book_id == self.active.book_id {
            return Err("a cross-book transfer needs another book".into());
        }
        if !matches!(
            self.role_in_book(&self.active.book_id)?.as_str(),
            ROLE_OWNER | ROLE_EDITOR
        ) {
            return Err("you cannot write in the source book".into());
        }
        if !matches!(
            self.role_in_book(to_book_id)?.as_str(),
            ROLE_OWNER | ROLE_EDITOR
        ) {
            return Err("you cannot write in the destination book".into());
        }
        let to_currency = if to_currency.trim().is_empty() {
            currency
        } else {
            to_currency.trim()
        };
        let to_amount_minor = if to_amount_minor == 0 && to_currency == currency {
            amount_minor
        } else {
            to_amount_minor
        };
        if amount_minor <= 0 || to_amount_minor <= 0 {
            return Err("both transfer amounts must be greater than zero".into());
        }
        {
            let source = self.active.book.get_map(BOOK_ROOT);
            check_posting_currency(&source, from_account_id, currency)?;
            require_currency(&source, currency)?;
        }
        let target = self
            .shelved
            .get(to_book_id)
            .ok_or("the destination book is not on this install")?;
        let probe = Store {
            profile: self.active.profile.clone(),
            book: target.book.clone(),
            acl: target.acl.clone(),
            signatures: Signatures::default(),
            book_id: to_book_id.to_string(),
            quotes: BTreeMap::new(),
            pair_quotes: BTreeMap::new(),
        };
        let target_book = probe.book.get_map(BOOK_ROOT);
        check_posting_currency(&target_book, to_account_id, to_currency)?;
        require_currency(&target_book, to_currency)?;
        if map_string(&account_map(&target_book, to_account_id)?, "kind").as_deref()
            == Some("clearing")
        {
            return Err("a cross-book transfer cannot target the clearing account".into());
        }

        let group_id = new_command_id()?;
        let source_description = if description.trim().is_empty() {
            "跨账本转账"
        } else {
            description.trim()
        };
        self.dispatch_in_book(
            &self.active.book_id.clone(),
            &group_id,
            json!({
                "type": "post_cross_book_transfer",
                "group_id": group_id,
                "peer_book_id": to_book_id,
                "account_id": from_account_id,
                "amount_minor": amount_minor,
                "currency": currency,
                "occurred_on": occurred_on,
                "direction": "out",
                "description": source_description,
            }),
        )?;
        self.dispatch_in_book(
            to_book_id,
            &group_id,
            json!({
                "type": "post_cross_book_transfer",
                "group_id": group_id,
                "peer_book_id": self.active.book_id,
                "account_id": to_account_id,
                "amount_minor": to_amount_minor,
                "currency": to_currency,
                "occurred_on": occurred_on,
                "direction": "in",
                "description": source_description,
            }),
        )?;
        self.snapshot()
    }

    /// Repairs an orphan leg by reversing it in its own book. The orphan list
    /// names exactly which transaction to pass here.
    pub(super) fn repair_cross_book_transfer(&mut self, transaction_id: &str) -> Result<Snapshot, String> {
        let snapshot = self.snapshot()?;
        if !snapshot
            .orphans
            .iter()
            .any(|orphan| orphan.transaction_id == transaction_id)
        {
            return Err("the transaction is not an orphaned cross-book leg".into());
        }
        let command_id = new_command_id()?;
        self.dispatch_in_book(
            &snapshot.book_id.clone(),
            &command_id,
            json!({
                "type": "reverse_transaction",
                "transaction_id": transaction_id,
                "occurred_on": CREATED_AT,
                "description": "修复跨账本孤立腿",
            }),
        )?;
        self.snapshot()
    }

    /// The active book and the ones on the shelf, by id.
    pub(super) fn book_parts(&self) -> BTreeMap<&str, (&LoroDoc, &LoroDoc, &Signatures)> {
        let active = &self.active;
        let mut parts: BTreeMap<&str, _> = self
            .shelved
            .iter()
            .map(|(id, book)| (id.as_str(), (&book.book, &book.acl, &book.signatures)))
            .collect();
        parts.insert(&active.book_id, (&active.book, &active.acl, &active.signatures));
        parts
    }

    pub(super) fn versions(&self) -> Versions {
        Versions {
            profile: self.active.profile.oplog_vv(),
            books: self
                .book_parts()
                .into_iter()
                .map(|(id, (book, acl, signatures))| {
                    let versions = BookVersions {
                        book: book.oplog_vv(),
                        acl: acl.oplog_vv(),
                        signatures: signatures.version(),
                    };
                    (id.to_string(), versions)
                })
                .collect(),
        }
    }

    /// Every document whole, or what is new in them after `since`; the books
    /// encrypted.
    pub(super) fn saved(&self, since: Option<&Versions>) -> Result<SavedLedger, String> {
        let now = self.versions();
        let mut books = Vec::new();
        for (id, (book, acl, signatures)) in self.book_parts() {
            let since = match since {
                Some(since) if since.books.get(id) == now.books.get(id) => continue,
                Some(since) => since.books.get(id),
                None => None,
            };
            books.push(saved_book(&self.active.profile, acl, book, signatures, id, since)?);
        }
        Ok(SavedLedger {
            profile: export_since(&self.active.profile, since.map(|since| &since.profile))?,
            books,
        })
    }

    /// What the ledger files still lack, as one more file; everything when
    /// `whole` asks for it or the files hold other documents. `None` when they
    /// lack nothing. It counts as stored after `file_written`.
    pub(super) fn next_file(&mut self, whole: bool) -> Result<Option<NextFile>, String> {
        let now = self.versions();
        let replaces = self
            .stored
            .as_ref()
            .is_some_and(|stored| !now.continue_from(stored));
        let since = self.stored.as_ref().filter(|_| !whole && !replaces);
        if since == Some(&now) {
            return Ok(None);
        }
        let file = NextFile {
            bytes: ledger_file::encode(&self.saved(since)?)?,
            whole: since.is_none(),
            replaces,
        };
        self.storing = Some(now);
        Ok(Some(file))
    }

    /// The file `next_file` made is on the disk.
    pub(super) fn file_written(&mut self) {
        if let Some(stored) = self.storing.take() {
            self.stored = Some(stored);
        }
    }

    /// The documents as text: what a `.pennygrid` backup carries, and what
    /// `Storage` keeps on a host without files.
    pub(super) fn export(&self) -> Result<String, String> {
        let saved = self.saved(None)?;
        let books: Vec<Value> = saved
            .books
            .into_iter()
            .map(|book| {
                let mut envelope = book.envelope;
                envelope.ciphertext = base64_encode(&book.ciphertext);
                json!({
                    "book": envelope,
                    "acl": base64_encode(&book.acl),
                    "signatures": base64_encode(&book.signatures),
                })
            })
            .collect();
        Ok(json!({
            "schema": 3,
            "active_book_id": self.active.book_id,
            "profile": base64_encode(&saved.profile),
            "books": books,
        })
        .to_string())
    }

    /// Opens what `export` made.
    pub(super) fn import(&mut self, raw: &str) -> Result<(), String> {
        let value: Value =
            serde_json::from_str(raw).map_err(|error| format!("not a ledger snapshot: {error}"))?;
        let schema = value.get("schema").and_then(Value::as_i64).unwrap_or(1);
        if schema < 3 {
            let mut active = Store::new();
            active.import(raw)?;
            *self = Ledger::new();
            self.active = active;
            return Ok(());
        }
        let (active_book_id, saved) = parse_export(&value)?;
        self.restore(Some(&active_book_id), &[saved])
    }

    /// Merges what `export` made in another window. One of another identity
    /// (the profile was replaced) takes over.
    pub(super) fn merge_export(&mut self, raw: &str) -> Result<(), String> {
        let value: Value =
            serde_json::from_str(raw).map_err(|error| format!("not a ledger snapshot: {error}"))?;
        let (_, saved) = parse_export(&value)?;
        let theirs = LoroDoc::new();
        theirs
            .import(&saved.profile)
            .map_err(|error| error.to_string())?;
        let root = profile_root_secret(&self.active.profile);
        if root.is_none() || root != profile_root_secret(&theirs) {
            return self.import(raw);
        }
        self.merge(&[saved])
    }

    /// Reads saved parts, in any order, on top of copies of the open documents
    /// or on their own, so a damaged one cannot half-open.
    fn read_parts(
        &self,
        onto_open: bool,
        parts: &[SavedLedger],
    ) -> Result<(LoroDoc, BTreeMap<String, ShelvedBook>), String> {
        let profile = if onto_open { self.active.profile.fork() } else { LoroDoc::new() };
        import_all(&profile, parts.iter().map(|part| part.profile.clone()).collect())?;
        let mut by_book: BTreeMap<&str, Vec<&SavedBook>> = BTreeMap::new();
        for book in parts.iter().flat_map(|part| &part.books) {
            by_book.entry(&book.envelope.book_id).or_default().push(book);
        }
        let open = self.book_parts();
        let mut books = BTreeMap::new();
        for (book_id, saved) in by_book {
            let open = open.get(book_id).filter(|_| onto_open);
            let (book, acl) = open.map_or_else(
                || (LoroDoc::new(), LoroDoc::new()),
                |(book, acl, _)| (book.fork(), acl.fork()),
            );
            import_all(&acl, saved.iter().map(|saved| saved.acl.clone()).collect())?;
            let probe = Store {
                profile: profile.clone(),
                acl,
                book_id: book_id.to_string(),
                ..Store::new()
            };
            probe.verify_acl()?;
            let mut signatures = Signatures::default();
            let mut updates = Vec::new();
            for saved in saved {
                let envelope = &saved.envelope;
                let (epoch, key) = probe.epoch_key(&envelope.key_id)?;
                updates.push(crypto::open_book(
                    envelope,
                    &saved.ciphertext,
                    &key,
                    book_id,
                    epoch,
                    &envelope.key_id,
                )?);
                signatures.extend(Signatures::decode(&saved.signatures)?);
            }
            import_all(&book, updates)?;
            let read = ShelvedBook { book, acl: probe.acl, signatures, ..Default::default() };
            books.insert(book_id.to_string(), read);
        }
        Ok((profile, books))
    }

    /// Opens saved parts in place of the open ledger. The Profile names the
    /// active book, unless `active_book_id` does.
    pub(super) fn restore(
        &mut self,
        active_book_id: Option<&str>,
        parts: &[SavedLedger],
    ) -> Result<(), String> {
        let (profile, mut books) = self.read_parts(false, parts)?;
        let active_book_id = active_book_id
            .map(str::to_string)
            .or_else(|| map_string(&profile.get_map(PROFILE_ROOT), "active_book_id"))
            .ok_or("the ledger names no active book")?;
        let active = books
            .remove(&active_book_id)
            .ok_or("the active book is missing")?;
        *self = Ledger::new();
        self.active.profile = profile;
        self.swap_active(active_book_id, active);
        self.shelved = books;
        Ok(())
    }

    /// Merges saved parts another window wrote into the open documents, so
    /// neither side's changes are lost.
    pub(super) fn merge(&mut self, parts: &[SavedLedger]) -> Result<(), String> {
        let (profile, books) = self.read_parts(true, parts)?;
        let nothing_unsaved = self.stored.as_ref() == Some(&self.versions());
        merge_doc(&self.active.profile, &profile)?;
        let merged: Vec<String> = books.keys().cloned().collect();
        for (book_id, theirs) in books {
            let (book, acl, signatures) = if book_id == self.active.book_id {
                let active = &mut self.active;
                (&active.book, &active.acl, &mut active.signatures)
            } else if let Some(ours) = self.shelved.get_mut(&book_id) {
                (&ours.book, &ours.acl, &mut ours.signatures)
            } else {
                self.shelved.insert(book_id, theirs);
                continue;
            };
            merge_doc(acl, &theirs.acl)?;
            merge_doc(book, &theirs.book)?;
            signatures.extend(theirs.signatures);
        }
        if nothing_unsaved {
            self.stored = Some(self.versions());
        }
        for book_id in merged {
            self.with_book(&book_id, Store::settle)?;
        }
        Ok(())
    }

    /// Writes one passphrase-protected `.pennygrid` package. The payload is the
    /// same three-document snapshot Storage keeps, sealed under a random key;
    /// that key is wrapped under the recovery root and, when given, an
    /// independent passphrase. No recovery words or plaintext
    /// amount is written outside the ciphertext.
    pub(super) fn export_wealth(&self, passphrase: &str) -> Result<String, String> {
        let root_secret =
            profile_root_secret(&self.active.profile).ok_or("the profile has no recovery root")?;
        let payload = self.export()?;
        let file_key = crypto::random_bytes::<32>()?;
        let data = crypto::seal(&file_key, EXPORT_AAD, payload.as_bytes())?;
        let root = crypto::wrap_epoch_key(&file_key, &root_secret, EXPORT_LABEL, 1, "file")?;
        let passphrase = if passphrase.trim().is_empty() {
            String::new()
        } else {
            crate::security::wrap_passphrase(&file_key, passphrase)?
        };
        Ok(json!({
            "format": EXPORT_FORMAT,
            "schema": EXPORT_SCHEMA,
            "created_at": CREATED_AT,
            "root": root,
            "passphrase": passphrase,
            "data": data,
        })
        .to_string())
    }

    /// Opens a `.pennygrid` package and replaces every local document with it.
    /// The passphrase opens the file key directly; without one the recovery
    /// phrase derives the root that wraps it. The inner snapshot's ACL
    /// signatures and Book ciphertext are verified before anything is
    /// replaced.
    pub(super) fn import_wealth(
        &mut self,
        passphrase: &str,
        recovery_phrase: &str,
        raw: &str,
    ) -> Result<Snapshot, String> {
        let value: Value =
            serde_json::from_str(raw).map_err(|error| format!("不是 .pennygrid 备份：{error}"))?;
        if value.get("format").and_then(Value::as_str) != Some(EXPORT_FORMAT) {
            return Err("不是 wealth 加密备份".into());
        }
        if value.get("schema").and_then(Value::as_i64) != Some(EXPORT_SCHEMA) {
            return Err("备份的 schema 版本不受支持".into());
        }
        let data = value
            .get("data")
            .and_then(Value::as_str)
            .ok_or("备份没有密文")?;
        let passphrase_wrap = value
            .get("passphrase")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let file_key = if !passphrase_wrap.is_empty() && !passphrase.trim().is_empty() {
            crate::security::unwrap_passphrase(passphrase, passphrase_wrap)?
        } else if !recovery_phrase.trim().is_empty() {
            let normalized = recovery_phrase
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase();
            let mnemonic = Mnemonic::parse_normalized(&normalized)
                .map_err(|_| "恢复码无效，请检查 24 个单词".to_string())?;
            let entropy = mnemonic.to_entropy();
            if entropy.len() != 32 {
                return Err("恢复码必须是 24 个单词".into());
            }
            let root = value
                .get("root")
                .and_then(Value::as_str)
                .ok_or("备份没有恢复码封装")?;
            crypto::unwrap_epoch_key(root, &entropy, EXPORT_LABEL, 1, "file")
                .map_err(|_| "恢复码无法打开这个备份".to_string())?
        } else if !passphrase.trim().is_empty() {
            return Err("这个备份没有口令封装，请使用恢复码".into());
        } else {
            return Err("请输入备份口令或 24 个单词的恢复码".into());
        };
        let plaintext = crypto::open(&file_key, EXPORT_AAD, data)?;
        let payload =
            String::from_utf8(plaintext).map_err(|_| "备份内容不是 UTF-8".to_string())?;
        let stored = self.stored.take();
        self.import(&payload)?;
        self.stored = stored;
        self.active.complete_book()?;
        self.snapshot()
    }

    /// Hands ownership to an existing editor with one signed ACL revision and
    /// a new epoch, then demotes or revokes the old owner.
    pub(super) fn transfer_owner(
        &mut self,
        target_user_id: &str,
        old_owner_role: &str,
    ) -> Result<Snapshot, String> {
        self.active.ensure_identity()?;
        self.active.ensure_acl()?;
        let (view, signer, secret) = self.active.require_owner()?;
        if target_user_id == view.owner_user_id {
            return Err("目标成员已经是所有者".into());
        }
        if !matches!(old_owner_role, ROLE_EDITOR | ROLE_VIEWER | "leave") {
            return Err("旧所有者的角色只能是编辑者、只读或退出".into());
        }
        let target = view
            .members
            .get(target_user_id)
            .ok_or("只能把所有权转让给现有成员")?;
        if target.status != MEMBER_ACTIVE || target.role != ROLE_EDITOR {
            return Err("只能把所有权转让给活跃的编辑者".into());
        }
        let next_rev = view.rev + 1;
        let next_epoch = self.active.stage_epoch_rotation(&view, next_rev)?;
        commit_message(&self.active.acl, "Transfer ownership");
        {
            let acl = self.active.acl.get_map(ACL_ROOT);
            acl.insert("owner_user_id", target_user_id)
                .map_err(|error| error.to_string())?;
            let members = acl
                .ensure_mergeable_map("members")
                .map_err(|error| error.to_string())?;
            let target_map = members
                .ensure_mergeable_map(target_user_id)
                .map_err(|error| error.to_string())?;
            target_map
                .insert("role", ROLE_OWNER)
                .map_err(|error| error.to_string())?;
            target_map
                .insert("status", MEMBER_ACTIVE)
                .map_err(|error| error.to_string())?;
            let old_map = members
                .ensure_mergeable_map(&view.owner_user_id)
                .map_err(|error| error.to_string())?;
            if old_owner_role == "leave" {
                old_map
                    .insert("role", ROLE_VIEWER)
                    .map_err(|error| error.to_string())?;
                old_map
                    .insert("status", MEMBER_REVOKED)
                    .map_err(|error| error.to_string())?;
                old_map
                    .insert("revoked_at_rev", json!(next_rev))
                    .map_err(|error| error.to_string())?;
                if let Some(devices) = old_map.get("devices").and_then(ValueExt::map) {
                    let ids: Vec<String> = devices.keys().map(|id| id.to_string()).collect();
                    for device_id in ids {
                        if let Some(certificate) = devices.get(&device_id).and_then(ValueExt::map) {
                            certificate
                                .insert("status", DEVICE_REVOKED)
                                .map_err(|error| error.to_string())?;
                            certificate
                                .insert("revoked_at_rev", json!(next_rev))
                                .map_err(|error| error.to_string())?;
                        }
                    }
                }
            } else {
                old_map
                    .insert("role", old_owner_role)
                    .map_err(|error| error.to_string())?;
            }
        }
        self.active.append_audit(
            next_rev,
            "owner_transferred",
            target_user_id,
            &format!("from {}", view.owner_user_id),
        )?;
        self.active.append_audit(
            next_rev,
            "epoch_rotated",
            "",
            &format!("epoch {next_epoch}"),
        )?;
        self.active.advance_acl(&signer, &secret, CREATED_AT)?;
        self.snapshot()
    }

    /// Removes this device's copy of a book. The Profile and every other book
    /// stay; the local copy is what goes.
    pub(super) fn delete_local_book(&mut self, book_id: &str) -> Result<Snapshot, String> {
        self.remove_local_book(book_id)?;
        self.snapshot()
    }

    /// Builds a signed leave request, then removes the local copy. The owner
    /// accepts the request with [`process_leave_request`].
    pub(super) fn leave_book(&mut self, book_id: &str) -> Result<LeaveReceipt, String> {
        let role = self.role_in_book(book_id)?;
        if role == ROLE_OWNER {
            return Err("所有者不能退出自己的账本；请先转让或删除账本".into());
        }
        if role == "none" {
            return Err("这台设备不在该账本的 ACL 里".into());
        }
        let identity = read_identity(&self.active.profile);
        let active = self.active.active_device()?;
        let secret = active
            .secret_key
            .ok_or("this install has no active device key")?;
        let signature = crypto::sign_bytes(
            &base64_decode(&secret).ok_or("the device key is corrupt")?,
            leave_request_bytes(book_id, &identity.user_id, &identity.device_id, CREATED_AT)
                .as_bytes(),
        )?;
        let request = json!({
            "kind": "leave_book",
            "book_id": book_id,
            "user_id": identity.user_id,
            "device_id": identity.device_id,
            "created_at": CREATED_AT,
            "signature": signature,
        })
        .to_string();
        self.remove_local_book(book_id)?;
        Ok(LeaveReceipt {
            request,
            snapshot: self.snapshot()?,
        })
    }

    /// The owner verifies and executes a member's signed leave request.
    pub(super) fn process_leave_request(&mut self, raw: &str) -> Result<Snapshot, String> {
        let value: Value =
            serde_json::from_str(raw).map_err(|error| format!("退出请求格式无效：{error}"))?;
        let book_id = value
            .get("book_id")
            .and_then(Value::as_str)
            .ok_or("退出请求缺少账本")?
            .to_string();
        self.with_book(&book_id, |store| store.accept_leave_request(raw))
    }

    /// Owner deletes a book: signs a tombstone, returns the package peers need
    /// to see it, then removes the local copy. Backups and other devices'
    /// copies are not recalled by this.
    pub(super) fn delete_book(
        &mut self,
        book_id: &str,
        confirm_name: &str,
    ) -> Result<DeleteBookReceipt, String> {
        let tombstone = self.with_book(book_id, |store| {
            store.write_delete_tombstone(confirm_name)?;
            store.sync_package()
        })?;
        self.remove_local_book(book_id)?;
        Ok(DeleteBookReceipt {
            tombstone,
            snapshot: self.snapshot()?,
        })
    }

    /// Destroys the local profile after every owned book is personal and
    /// empty and every shared book has been left. A fresh identity (and so a
    /// fresh recovery code) replaces it; Storage cleanup is the caller's.
    pub(super) fn destroy_profile(&mut self) -> Result<Snapshot, String> {
        let mut ids = vec![self.active.book_id.clone()];
        ids.extend(self.shelved.keys().cloned());
        for book_id in ids {
            let role = self.role_in_book(&book_id)?;
            if role != ROLE_OWNER {
                return Err("请先退出所有共享账本，再销毁本地 profile".into());
            }
            self.with_book(&book_id, |store| {
                let view = store.verify_acl()?;
                let members = view
                    .members
                    .values()
                    .filter(|member| member.status == MEMBER_ACTIVE)
                    .count();
                if members > 1 {
                    return Err("请先转让或删除仍有其他成员的账本".into());
                }
                if store.book_has_data() {
                    return Err("请先删除账本里的数据或删除账本".into());
                }
                Ok(())
            })?;
        }
        let stored = self.stored.take();
        *self = Ledger::new();
        self.stored = stored;
        self.seed()?;
        self.snapshot()
    }

    /// Drops one book from the shelf or replaces the active one. With no book
    /// left, a fresh empty book under the same identity keeps the app usable.
    fn remove_local_book(&mut self, book_id: &str) -> Result<(), String> {
        let was_active = book_id == self.active.book_id;
        if was_active {
            if let Some(next_id) = self.shelved.keys().next().cloned() {
                let target = self
                    .shelved
                    .remove(&next_id)
                    .ok_or("the next book is missing")?;
                self.swap_active(next_id, target);
                self.active.touch_active_book()?;
            } else {
                self.swap_active(new_book_id()?, ShelvedBook::default());
                let name = starter_name(REPLACEMENT_BOOK_NAMES);
                self.active.create_book_docs(name)?;
                self.active.write_book_summary(name, ROLE_OWNER)?;
                self.active.touch_active_book()?;
            }
        } else {
            self.shelved
                .remove(book_id)
                .ok_or("the book is not on this install")?;
        }
        self.active.forget_book_summary(book_id)?;
        crate::sync::drop_invite();
        Ok(())
    }
}

/// Reads what `Ledger::export` made: the active book's id and the documents.
fn parse_export(value: &Value) -> Result<(String, SavedLedger), String> {
    let bytes = |value: &Value, key: &str| {
        value
            .get(key)
            .and_then(Value::as_str)
            .and_then(base64_decode)
            .ok_or_else(|| format!("the snapshot has no readable {key}"))
    };
    let mut books = Vec::new();
    for entry in value
        .get("books")
        .and_then(Value::as_array)
        .ok_or("snapshot has no books")?
    {
        let mut envelope: crypto::EncryptedBook =
            serde_json::from_value(entry.get("book").cloned().ok_or("a book is missing")?)
                .map_err(|error| format!("a book is not an encrypted envelope: {error}"))?;
        books.push(SavedBook {
            ciphertext: base64_decode(&std::mem::take(&mut envelope.ciphertext))
                .ok_or("the book ciphertext is not base64")?,
            acl: bytes(entry, "acl")?,
            // One from before histories were signed is signed when it opens.
            signatures: match entry.get("signatures") {
                Some(_) => bytes(entry, "signatures")?,
                None => Vec::new(),
            },
            envelope,
        });
    }
    let active_book_id = value
        .get("active_book_id")
        .and_then(Value::as_str)
        .ok_or("snapshot has no active book")?;
    let profile = bytes(value, "profile")?;
    Ok((active_book_id.to_string(), SavedLedger { profile, books }))
}

/// A document whole, or what is new in it after `since`.
pub(super) fn export_since(doc: &LoroDoc, since: Option<&VersionVector>) -> Result<Vec<u8>, String> {
    doc.export(since.map_or(ExportMode::Snapshot, ExportMode::updates))
        .map_err(|error| error.to_string())
}

/// Imports snapshots and updates in any order; together they must be complete.
pub(super) fn import_all(doc: &LoroDoc, updates: Vec<Vec<u8>>) -> Result<(), String> {
    let status = doc
        .import_batch(&updates)
        .map_err(|error| error.to_string())?;
    if status.pending.is_some() {
        return Err("part of the ledger is missing".into());
    }
    Ok(())
}

/// One book as it is stored: ciphertext plus its signed ACL. Unwrapped keys
/// never leave the ACL/Profile.
fn saved_book(
    profile: &LoroDoc,
    acl: &LoroDoc,
    book: &LoroDoc,
    signatures: &Signatures,
    book_id: &str,
    since: Option<&BookVersions>,
) -> Result<SavedBook, String> {
    let probe = Store {
        profile: profile.clone(),
        acl: acl.clone(),
        book_id: book_id.to_string(),
        ..Store::new()
    };
    let (epoch, key_id, key) = probe.current_epoch_key()?;
    let plaintext = export_since(book, since.map(|since| &since.book))?;
    let (envelope, ciphertext) = crypto::seal_book(&plaintext, &key, book_id, epoch, &key_id)?;
    let new_signatures = match since {
        Some(since) => signatures.since(&since.signatures).encode()?,
        None => signatures.encode()?,
    };
    Ok(SavedBook {
        envelope,
        ciphertext,
        acl: export_since(acl, since.map(|since| &since.acl))?,
        signatures: new_signatures,
    })
}

fn new_book_id() -> Result<String, String> {
    Ok(format!("book-{}", hex(&crypto::random_bytes::<8>()?)))
}

fn new_command_id() -> Result<String, String> {
    Ok(format!("cmd-{}", hex(&crypto::random_bytes::<12>()?)))
}

/// Whether a peer book still has the posted leg this local transaction names.
fn peer_leg_is_posted(book: &LoroDoc, transaction_id: &str) -> bool {
    let value = book.get_deep_value();
    value
        .as_map()
        .and_then(|root| root.get(BOOK_ROOT))
        .and_then(LoroValue::as_map)
        .and_then(|book| book.get("transactions"))
        .and_then(LoroValue::as_map)
        .and_then(|transactions| transactions.get(transaction_id))
        .and_then(LoroValue::as_map)
        .is_some_and(|transaction| {
            string_of(Some(transaction), "status").as_deref() == Some("posted")
                && string_of(Some(transaction), "reversed_by")
                    .unwrap_or_default()
                    .is_empty()
        })
}

/// A non-active book's visible accounts, for the transfer form.
fn book_accounts(book_id: &str, book: &LoroDoc) -> BookAccounts {
    let value = book.get_deep_value();
    let root = value
        .as_map()
        .and_then(|root| root.get(BOOK_ROOT))
        .and_then(LoroValue::as_map);
    let name = root
        .and_then(|book| book.get("meta"))
        .and_then(LoroValue::as_map)
        .and_then(|meta| string_of(Some(meta), "name"))
        .unwrap_or_else(|| "我的账本".into());
    let balances = root.map(account_balances).unwrap_or_default();
    let currencies = root
        .and_then(|book| book.get("currencies"))
        .and_then(LoroValue::as_map);
    let accounts = root
        .map(|book| read_accounts(book, currencies, &balances))
        .unwrap_or_default()
        .into_iter()
        .filter(|account| !account.archived)
        .map(|account| BookAccount {
            id: account.id,
            name: account.name,
            currency: account.primary_currency,
            scale: account.primary_scale,
        })
        .collect();
    BookAccounts {
        book_id: book_id.to_string(),
        book_name: name,
        accounts,
    }
}

/// The Profile's book index, active book first. The active entry's role comes
/// from its ACL; the cached summary is only a fallback for other books.
fn read_book_summaries(profile: &LoroDoc, active_id: &str) -> Vec<BookSummary> {
    let value = profile.get_deep_value();
    let books = value
        .as_map()
        .and_then(|root| root.get(PROFILE_ROOT))
        .and_then(LoroValue::as_map)
        .and_then(|profile| profile.get("books"))
        .and_then(LoroValue::as_map);
    let mut out: Vec<BookSummary> = books
        .map(|books| {
            books
                .iter()
                .map(|(id, value)| {
                    let entry = value.as_map();
                    BookSummary {
                        id: id.clone(),
                        name: string_of(entry, "name").unwrap_or_else(|| "我的账本".into()),
                        base_currency: string_of(entry, "base_currency")
                            .unwrap_or_else(|| BASE_CURRENCY.into()),
                        role: string_of(entry, "role").unwrap_or_default(),
                        active: id == active_id,
                        last_opened_at: string_of(entry, "last_opened_at").unwrap_or_default(),
                    }
                })
                .collect()
        })
        .unwrap_or_default();
    if !out.iter().any(|book| book.id == active_id) {
        out.push(BookSummary {
            id: active_id.to_string(),
            name: "我的账本".into(),
            base_currency: BASE_CURRENCY.into(),
            role: ROLE_OWNER.into(),
            active: true,
            last_opened_at: String::new(),
        });
    }
    out.sort_by(|left, right| {
        right
            .active
            .cmp(&left.active)
            .then_with(|| left.name.cmp(&right.name))
            .then_with(|| left.id.cmp(&right.id))
    });
    out
}
