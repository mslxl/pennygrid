//! One Book with its Profile and ACL: creating, saving and reading it whole.

use super::*;

impl Store {
    pub(super) fn new() -> Self {
        Self {
            profile: LoroDoc::new(),
            book: LoroDoc::new(),
            acl: LoroDoc::new(),
            signatures: Signatures::default(),
            book_id: BOOK_ID.into(),
            quotes: BTreeMap::new(),
            pair_quotes: BTreeMap::new(),
        }
    }

    /// Creates the first local book and its owner-only ACL. The app opens this
    /// when Storage has nothing; demo data from the old portfolio is discarded.
    pub(super) fn seed(&mut self) -> Result<(), String> {
        let device_id = new_device_id()?;
        self.seed_with_device(&device_id, "本机")
    }

    /// Tests pin the first device id so their envelopes stay readable; real
    /// installs always get a random id, which keeps devices distinct.
    #[cfg(test)]
    pub(super) fn seed_for_test(&mut self) -> Result<(), String> {
        self.seed_with_device(DEVICE_ID, "本机")
    }

    pub(super) fn seed_with_device(&mut self, device_id: &str, device_name: &str) -> Result<(), String> {
        commit_message(&self.profile, "Create profile");
        let profile = self.profile.get_map(PROFILE_ROOT);
        profile
            .insert("schema_version", json!(1))
            .map_err(|error| error.to_string())?;
        profile
            .insert("profile_id", PROFILE_ID)
            .map_err(|error| error.to_string())?;
        profile
            .insert("active_book_id", self.book_id.as_str())
            .map_err(|error| error.to_string())?;
        let identity = LocalIdentity::generate(device_id, device_name)?;
        write_identity(&profile, &identity, false)?;
        let books = profile
            .ensure_mergeable_map("books")
            .map_err(|error| error.to_string())?;
        let summary = books
            .ensure_mergeable_map(&self.book_id)
            .map_err(|error| error.to_string())?;
        summary
            .insert("name", starter_name(FIRST_BOOK_NAMES))
            .map_err(|error| error.to_string())?;
        summary
            .insert("base_currency", BASE_CURRENCY)
            .map_err(|error| error.to_string())?;
        summary
            .insert("role", "owner")
            .map_err(|error| error.to_string())?;
        summary
            .insert("joined_at", "2026-12-07")
            .map_err(|error| error.to_string())?;
        summary
            .insert("last_opened_at", "2026-12-07")
            .map_err(|error| error.to_string())?;
        summary
            .insert("archived", json!(false))
            .map_err(|error| error.to_string())?;
        self.profile.commit();

        self.create_book_docs(starter_name(FIRST_BOOK_NAMES))
    }

    /// Fills a fresh Book document and its owner-only ACL. The Profile must
    /// already hold the identity that owns it; both the first book and books
    /// added later go through here.
    pub(super) fn create_book_docs(&mut self, name: &str) -> Result<(), String> {
        let identity = read_identity(&self.profile);
        let active = self.active_device()?;
        let public_key = self
            .device(&active.id)
            .ok_or("the active device is not registered")?
            .public_key;
        let secret_key = active
            .secret_key
            .ok_or("the active device has no secret key")?;
        let root_secret =
            profile_root_secret(&self.profile).ok_or("the profile has no recovery root")?;
        commit_message(&self.book, "Create book");
        let book = self.book.get_map(BOOK_ROOT);
        let meta = book
            .ensure_mergeable_map("meta")
            .map_err(|error| error.to_string())?;
        for (key, value) in [
            ("id", self.book_id.as_str()),
            ("name", name),
            ("base_currency", BASE_CURRENCY),
            ("timezone", "Asia/Shanghai"),
            ("locale", "zh-CN"),
            ("created_at", "2026-12-07"),
            ("owner_user_id", identity.user_id.as_str()),
        ] {
            meta.insert(key, value).map_err(|error| error.to_string())?;
        }
        meta.insert("schema_version", json!(1))
            .map_err(|error| error.to_string())?;

        let currencies = book
            .ensure_mergeable_map("currencies")
            .map_err(|error| error.to_string())?;
        for (code, symbol) in [("CNY", "¥"), ("USD", "$")] {
            let currency = currencies
                .ensure_mergeable_map(code)
                .map_err(|error| error.to_string())?;
            currency
                .insert("scale", json!(2))
                .map_err(|error| error.to_string())?;
            currency
                .insert("symbol", symbol)
                .map_err(|error| error.to_string())?;
        }

        let accounts = book
            .ensure_mergeable_map("accounts")
            .map_err(|error| error.to_string())?;
        let cash = accounts
            .ensure_mergeable_map("acc-cash")
            .map_err(|error| error.to_string())?;
        cash.insert("name", starter_name(CASH_NAMES))
            .map_err(|error| error.to_string())?;
        cash.insert("kind", "cash")
            .map_err(|error| error.to_string())?;
        cash.insert("subtype", "cash")
            .map_err(|error| error.to_string())?;
        cash.insert("primary_currency", BASE_CURRENCY)
            .map_err(|error| error.to_string())?;
        cash.insert("sort_order", json!(0))
            .map_err(|error| error.to_string())?;
        cash.insert("archived", json!(false))
            .map_err(|error| error.to_string())?;
        cash.insert("hidden", json!(false))
            .map_err(|error| error.to_string())?;
        insert_clearing_account(&accounts)?;

        let categories = book
            .ensure_mergeable_map("categories")
            .map_err(|error| error.to_string())?;
        insert_categories(&categories, DEFAULT_CATEGORIES)?;

        for container in [
            "account_groups",
            "tags",
            "events",
            "transactions",
            "postings",
            "commands",
            "instruments",
            "portfolios",
            "prices",
            "fx_rates",
            "plans",
            "occurrences",
            "budgets",
            "goals",
            "fire_plans",
        ] {
            book.ensure_mergeable_map(container)
                .map_err(|error| error.to_string())?;
        }
        self.book.commit();

        self.write_owner_acl(
            &identity.user_id,
            &active.id,
            &public_key,
            &secret_key,
            &root_secret,
        )?;
        self.sign_rest()
    }

    /// Adds the internal clearing account a cross-book transfer posts
    /// against. It never appears in the account list or net worth.
    fn ensure_clearing_account(&mut self) -> Result<(), String> {
        let book = self.book.get_map(BOOK_ROOT);
        let accounts = book
            .ensure_mergeable_map("accounts")
            .map_err(|error| error.to_string())?;
        if accounts.get("acc-clearing").is_some() {
            return Ok(());
        }
        commit_message(&self.book, "Add clearing account");
        insert_clearing_account(&accounts)?;
        self.book.commit();
        Ok(())
    }

    /// Puts the names a new book started with (its own and its cash account's)
    /// in the app's language, unless the user gave them others. A book other
    /// devices have too is no longer a new one.
    pub(super) fn localize_starter_names(&mut self) -> Result<bool, String> {
        if !self.can_write() || self.active_devices()?.len() > 1 {
            return Ok(false);
        }
        self.prepare_write()?;
        let book = self.book.get_map(BOOK_ROOT);
        let mut renamed = false;
        commit_message(&self.book, "Name starter book");
        if let Ok(cash) = account_map(&book, "acc-cash") {
            renamed |= localize_name(&cash, CASH_NAMES)?;
        }
        if let Some(meta) = book.get("meta").and_then(ValueExt::map) {
            renamed |= localize_name(&meta, FIRST_BOOK_NAMES)?;
        }
        self.sign_rest()?;
        // The Profile's list of books has the name too.
        let summary = self
            .profile
            .get_map(PROFILE_ROOT)
            .get("books")
            .and_then(ValueExt::map)
            .and_then(|books| books.get(&self.book_id))
            .and_then(ValueExt::map);
        if let Some(summary) = summary {
            commit_message(&self.profile, "Name starter book");
            renamed |= localize_name(&summary, FIRST_BOOK_NAMES)?;
            self.profile.commit();
        }
        Ok(renamed)
    }

    /// Records a book in the Profile index screens read. The Profile is
    /// shared by every book, so it is the only place that lists them.
    pub(super) fn write_book_summary(&mut self, name: &str, role: &str) -> Result<(), String> {
        commit_message(&self.profile, "Add book summary");
        let profile = self.profile.get_map(PROFILE_ROOT);
        let books = profile
            .ensure_mergeable_map("books")
            .map_err(|error| error.to_string())?;
        let summary = books
            .ensure_mergeable_map(&self.book_id)
            .map_err(|error| error.to_string())?;
        for (key, value) in [
            ("name", name),
            ("base_currency", BASE_CURRENCY),
            ("role", role),
            ("joined_at", CREATED_AT),
            ("last_opened_at", CREATED_AT),
        ] {
            summary
                .insert(key, value)
                .map_err(|error| error.to_string())?;
        }
        summary
            .insert("archived", json!(false))
            .map_err(|error| error.to_string())?;
        self.profile.commit();
        Ok(())
    }

    pub(super) fn touch_active_book(&mut self) -> Result<(), String> {
        commit_message(&self.profile, "Open book");
        let profile = self.profile.get_map(PROFILE_ROOT);
        profile
            .insert("active_book_id", self.book_id.as_str())
            .map_err(|error| error.to_string())?;
        if let Some(summary) = profile
            .get("books")
            .and_then(ValueExt::map)
            .and_then(|books| books.get(&self.book_id))
            .and_then(ValueExt::map)
        {
            summary
                .insert("last_opened_at", CREATED_AT)
                .map_err(|error| error.to_string())?;
        }
        self.profile.commit();
        Ok(())
    }

    /// Drops index entries of books this install no longer holds. Joining a
    /// shared book replaces the whole ledger, including the seeded local one.
    pub(super) fn prune_book_summaries(&mut self) -> Result<(), String> {
        let value = self.profile.get_deep_value();
        let stale: Vec<String> = value
            .as_map()
            .and_then(|root| root.get(PROFILE_ROOT))
            .and_then(LoroValue::as_map)
            .and_then(|profile| profile.get("books"))
            .and_then(LoroValue::as_map)
            .map(|books| {
                books
                    .keys()
                    .filter(|id| *id != &self.book_id)
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        if stale.is_empty() {
            return Ok(());
        }
        commit_message(&self.profile, "Forget other books");
        let profile = self.profile.get_map(PROFILE_ROOT);
        profile
            .insert("active_book_id", self.book_id.as_str())
            .map_err(|error| error.to_string())?;
        if let Some(books) = profile.get("books").and_then(ValueExt::map) {
            for id in stale {
                books.delete(&id).map_err(|error| error.to_string())?;
            }
        }
        self.profile.commit();
        Ok(())
    }

    /// Drops one book from the Profile index. Used when a
    /// local copy is deleted or leaves the shelf.
    pub(super) fn forget_book_summary(&mut self, book_id: &str) -> Result<(), String> {
        commit_message(&self.profile, "Forget book");
        let profile = self.profile.get_map(PROFILE_ROOT);
        if let Some(books) = profile.get("books").and_then(ValueExt::map) {
            if books.get(book_id).is_some() {
                books
                    .delete(book_id)
                    .map_err(|error| error.to_string())?;
            }
        }
        self.profile.commit();
        Ok(())
    }

    /// Adds what every book has and an older one may lack, on a device that may
    /// write in it, and signs what has no signature yet.
    pub(super) fn complete_book(&mut self) -> Result<(), String> {
        self.ensure_identity()?;
        self.ensure_acl()?;
        if !self.can_write() {
            return Ok(());
        }
        self.prepare_write()?;
        self.ensure_default_categories()?;
        self.ensure_clearing_account()?;
        self.sign_rest()
    }

    /// Gives an older book the categories added since it was made. Idempotent;
    /// it commits only when something is missing.
    pub(super) fn ensure_default_categories(&mut self) -> Result<(), String> {
        let book = self.book.get_map(BOOK_ROOT);
        let categories = book
            .ensure_mergeable_map("categories")
            .map_err(|error| error.to_string())?;
        let missing: Vec<(&str, &str, &str, i64, &str)> = DEFAULT_CATEGORIES
            .iter()
            .filter(|entry| categories.get(entry.0).is_none())
            .map(|entry| *entry)
            .collect();
        if missing.is_empty() {
            return Ok(());
        }
        commit_message(&self.book, "Add default categories");
        insert_categories(&categories, &missing)?;
        self.book.commit();
        Ok(())
    }

    #[cfg(test)]
    pub(super) fn export(&self) -> Result<String, String> {
        self.verify_acl()?;
        let (epoch, key_id, key) = self.current_epoch_key()?;
        let book = self
            .book
            .export(ExportMode::Snapshot)
            .map_err(|error| error.to_string())?;
        let encrypted = crypto::encrypt_book(&book, &key, &self.book_id, epoch, &key_id)?;
        let profile = self
            .profile
            .export(ExportMode::Snapshot)
            .map_err(|error| error.to_string())?;
        let acl = self
            .acl
            .export(ExportMode::Snapshot)
            .map_err(|error| error.to_string())?;
        Ok(json!({
            "schema": SNAPSHOT_SCHEMA,
            "profile": base64_encode(&profile),
            "book": encrypted,
            "acl": base64_encode(&acl),
        })
        .to_string())
    }

    /// Imports into fresh documents first, so a forged ACL or a tampered
    /// ciphertext is rejected before it can touch the open ledger.
    pub(super) fn import(&mut self, raw: &str) -> Result<(), String> {
        let value: Value =
            serde_json::from_str(raw).map_err(|error| format!("not a ledger snapshot: {error}"))?;
        let schema = value.get("schema").and_then(Value::as_i64).unwrap_or(1);
        let profile = value
            .get("profile")
            .and_then(Value::as_str)
            .ok_or("snapshot has no profile")?;
        let acl = value
            .get("acl")
            .and_then(Value::as_str)
            .ok_or("snapshot has no acl")?;
        let mut profile_doc = LoroDoc::new();
        profile_doc
            .import(&base64_decode(profile).ok_or("profile is not base64")?)
            .map_err(|error| error.to_string())?;
        let mut acl_doc = LoroDoc::new();
        acl_doc
            .import(&base64_decode(acl).ok_or("acl is not base64")?)
            .map_err(|error| error.to_string())?;

        let book = if schema >= 2 {
            let encrypted: crypto::EncryptedBook =
                serde_json::from_value(value.get("book").cloned().ok_or("snapshot has no book")?)
                    .map_err(|error| format!("the book is not an encrypted envelope: {error}"))?;
            if encrypted.book_id != self.book_id {
                return Err("the encrypted book is for another book".into());
            }
            let probe = Store {
                profile: profile_doc,
                book: LoroDoc::new(),
                acl: acl_doc,
                signatures: Signatures::default(),
                book_id: encrypted.book_id.clone(),
                quotes: BTreeMap::new(),
                pair_quotes: BTreeMap::new(),
            };
            probe.verify_acl()?;
            let (epoch, key) = probe.epoch_key(&encrypted.key_id)?;
            let plaintext = crypto::decrypt_book(
                &encrypted,
                &key,
                &encrypted.book_id,
                epoch,
                &encrypted.key_id,
            )?;
            profile_doc = probe.profile;
            acl_doc = probe.acl;
            plaintext
        } else {
            base64_decode(
                value
                    .get("book")
                    .and_then(Value::as_str)
                    .ok_or("snapshot has no book")?,
            )
            .ok_or("book is not base64")?
        };

        let profile_update = profile_doc
            .export(ExportMode::Snapshot)
            .map_err(|error| error.to_string())?;
        let acl_update = acl_doc
            .export(ExportMode::Snapshot)
            .map_err(|error| error.to_string())?;
        self.profile
            .import(&profile_update)
            .map_err(|error| error.to_string())?;
        self.acl
            .import(&acl_update)
            .map_err(|error| error.to_string())?;
        self.book.import(&book).map_err(|error| error.to_string())?;
        Ok(())
    }

    pub(super) fn net_worth_report(&self, from: &str, to: &str) -> Result<NetWorthReport, String> {
        let value = self.book.get_deep_value();
        let root = value.as_map().ok_or("the book document is not a map")?;
        let book = root
            .get(BOOK_ROOT)
            .and_then(LoroValue::as_map)
            .ok_or("the book document has no book")?;
        net_worth_report_on(book, &self.quotes, from, to)
    }

    pub(super) fn snapshot(&self) -> Result<Snapshot, String> {
        let value = self.book.get_deep_value();
        let root = value.as_map().ok_or("the book document is not a map")?;
        let book = root
            .get(BOOK_ROOT)
            .and_then(LoroValue::as_map)
            .ok_or("the book document has no book")?;
        let meta = book.get("meta").and_then(LoroValue::as_map);
        let currencies = book.get("currencies").and_then(LoroValue::as_map);
        let base_currency =
            string_of(meta, "base_currency").unwrap_or_else(|| BASE_CURRENCY.into());
        let base_scale = currency_scale(currencies, &base_currency).unwrap_or(BASE_SCALE);
        let balances = account_balances(book);
        let accounts = read_accounts(book, currencies, &balances);
        let categories = read_categories(book, &base_currency, base_scale);
        let transactions = read_transactions(book, currencies, &base_currency, base_scale);
        let budgets = read_budgets(book, &base_currency, base_scale);
        let price_histories = read_price_histories(book, &self.quotes);
        let instruments = read_instruments(
            book,
            currencies,
            &read_price_histories(book, &live_quotes(&self.quotes)),
        );
        let crypto_fiat_rates = read_crypto_fiat_rates(book, currencies);
        let pair_histories = read_pair_histories(book, &self.pair_quotes);
        let pair_prices = read_pair_prices(&pair_histories);
        let cost = replay_cost(book);
        let holdings = read_holdings(
            book,
            &accounts,
            &instruments,
            &cost.positions,
            &cost.lots,
            &base_currency,
            &crypto_fiat_rates,
            &pair_prices,
        );
        let lots = read_lots(&cost.lots, &accounts, &instruments, &base_currency);
        let benchmark_instrument_id =
            string_of(meta, "benchmark_instrument_id").unwrap_or_default();
        let performance = read_performance(
            book,
            &accounts,
            &instruments,
            &price_histories,
            &base_currency,
            base_scale,
            &benchmark_instrument_id,
        );
        let totals = totals_of(&accounts, &holdings, book, &base_currency, base_scale);
        let today = app_day();
        let plans = read_plans(book, currencies, &balances, base_scale);
        let goals = read_goals(
            book,
            currencies,
            &accounts,
            &holdings,
            &plans,
            &base_currency,
            base_scale,
            &today,
        );
        let fire_plans = read_fire_plans(
            book,
            currencies,
            &accounts,
            &holdings,
            &plans,
            &goals,
            &base_currency,
            base_scale,
            &today,
        );
        let identity = read_identity(&self.profile);
        let acl = self.read_acl_summary()?;
        let audit = read_audit(&self.acl);

        Ok(Snapshot {
            book_id: string_of(meta, "id").unwrap_or_else(|| self.book_id.clone()),
            book_name: string_of(meta, "name").unwrap_or_else(|| "我的账本".into()),
            books: Vec::new(),
            device_id: identity.device_id.clone(),
            base_currency,
            base_scale,
            currencies: read_currencies(currencies),
            accounts,
            groups: read_groups(book),
            events: read_events(book),
            portfolios: read_portfolios(book),
            fx_rates: read_fx_rates(book),
            crypto_fiat_rates,
            pair_prices,
            categories,
            transactions,
            plans,
            credit_cards: credit_card_bills_on(book, currencies, &today),
            budgets,
            goals,
            fire_plans,
            instruments,
            holdings,
            lots,
            performance,
            benchmark_instrument_id,
            allocation_targets: read_allocation_targets(meta),
            totals,
            identity,
            acl,
            audit,
            orphans: Vec::new(),
            other_accounts: Vec::new(),
            commands: read_commands(book),
            history: read_history(&self.book),
            relay: self.relay_status(),
            version: "latest".into(),
        })
    }

    /// Checks the active book without changing it. The report covers dangling
    /// references, postings that do not balance, missing FX rates and prices,
    /// and ACL states that would block signing or syncing. Each issue carries
    /// a suggested repair; the check itself never repairs anything.
    pub(super) fn health_report(&self) -> HealthReport {
        let mut issues = Vec::new();
        let value = self.book.get_deep_value();
        let book = value
            .as_map()
            .and_then(|root| root.get(BOOK_ROOT))
            .and_then(LoroValue::as_map);
        if let Some(book) = book {
            health_book(book, &self.book_id, &live_quotes(&self.quotes), &mut issues);
        }
        health_acl(self, &mut issues);
        health_report_from(self.book_id.clone(), issues)
    }

    /// The revision that signed this book's deletion tombstone, or 0.
    pub(super) fn acl_deleted_at_rev(&self) -> i64 {
        let value = self.acl.get_deep_value();
        value
            .as_map()
            .and_then(|map| map.get(ACL_ROOT))
            .and_then(LoroValue::as_map)
            .map(|root| int_of(Some(root), "deleted_at_rev"))
            .unwrap_or(0)
    }

    /// The book's display name from its own meta, for delete confirmation.
    pub(super) fn book_name(&self) -> String {
        let value = self.book.get_deep_value();
        value
            .as_map()
            .and_then(|root| root.get(BOOK_ROOT))
            .and_then(LoroValue::as_map)
            .and_then(|book| book.get("meta"))
            .and_then(LoroValue::as_map)
            .and_then(|meta| string_of(Some(meta), "name"))
            .unwrap_or_else(|| "我的账本".into())
    }

    /// Whether this book carries user data. Used before a recovery identity
    /// change could orphan ciphertext under another owner's epoch key.
    pub(crate) fn book_has_data(&self) -> bool {
        self.book
            .get_deep_value()
            .as_map()
            .and_then(|map| map.get(BOOK_ROOT))
            .and_then(LoroValue::as_map)
            .map(|book| {
                let part = |key: &str| book.get(key).and_then(LoroValue::as_map);
                // The app itself writes the day's exchange rates into every
                // book, a new one too.
                part("transactions").is_some_and(|rows| !rows.is_empty())
                    || part("commands").is_some_and(|commands| {
                        commands.values().any(|command| {
                            string_of(command.as_map(), "type").as_deref() != Some("set_fx_rate")
                        })
                    })
            })
            .unwrap_or(false)
    }
}
