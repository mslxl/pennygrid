//! The ledger behind the app. TSX imports this module as `wealth-native`; its
//! TypeScript declarations are generated from the types below.
//!
//! The app keeps three Loro documents (Profile, Book, ACL) and routes every
//! Book write through one signed-command entry point. The Profile holds the
//! local account-free identity and its P-256 device keys.

#[cfg(not(target_arch = "wasm32"))]
mod agent;
mod app_group;
mod capture;
mod crypto;
mod dev;
mod device_key;
mod evm;
#[cfg(not(target_arch = "wasm32"))]
mod discovery;
mod files;
mod history;
mod import;
mod ledger;
mod ledger_file;
mod performance;
mod plan;
#[cfg(target_arch = "wasm32")]
mod random_web;
#[cfg(not(target_arch = "wasm32"))]
mod relay;
#[cfg(not(target_arch = "wasm32"))]
pub mod relay_server;
mod risk;
mod security;
mod widget;
/// A browser tab cannot listen for other programs.
#[cfg(target_arch = "wasm32")]
mod agent {
    use crate::{AgentCall, AgentServer};

    pub(crate) fn start(_: u16, _: &str, _: &str, _: String) -> Result<AgentServer, String> {
        Err("网页版不能提供本机 API；请使用桌面端".into())
    }

    pub(crate) fn stop() {}

    pub(crate) async fn next(_server: i64) -> Option<AgentCall> {
        None
    }

    pub(crate) fn answer(_server: i64, _call: i64, _status: i64, _body: String) -> bool {
        false
    }
}
#[cfg(target_arch = "wasm32")]
mod relay {
    use crate::{RelayStatus, Snapshot};

    const UNSUPPORTED: &str = "网页版暂不支持 relay；请使用桌面或手机端";

    pub(crate) fn configure(
        _provider: &str,
        _url: &str,
        _enabled: bool,
    ) -> Result<Snapshot, String> {
        Err(UNSUPPORTED.into())
    }

    pub(crate) fn status_now() -> RelayStatus {
        RelayStatus::default()
    }
}
#[cfg(not(target_arch = "wasm32"))]
mod sync;
/// The web build has no sockets. The UI still gets a clear status instead of a
/// panic.
#[cfg(target_arch = "wasm32")]
mod sync {
    use crate::{InvitePreview, Snapshot, SyncStatus};

    const UNSUPPORTED: &str = "网页版暂不支持局域网直连；请使用桌面或手机端";

    pub(crate) fn start() -> Result<SyncStatus, String> {
        Err(UNSUPPORTED.into())
    }

    pub(crate) fn start_member(_role: &str) -> Result<SyncStatus, String> {
        Err(UNSUPPORTED.into())
    }

    pub(crate) fn start_member_device() -> Result<SyncStatus, String> {
        Err(UNSUPPORTED.into())
    }

    pub(crate) fn revoke() -> Result<SyncStatus, String> {
        Err(UNSUPPORTED.into())
    }

    pub(crate) fn preview(_invite: &str) -> Result<InvitePreview, String> {
        Err(UNSUPPORTED.into())
    }

    pub(crate) fn join(_invite: &str) -> Result<Snapshot, String> {
        Err(UNSUPPORTED.into())
    }

    pub(crate) fn drop_invite() {}

    pub(crate) fn status_now() -> SyncStatus {
        SyncStatus {
            running: false,
            paired: false,
            invite: String::new(),
            invite_address: String::new(),
            invite_kind: String::new(),
            invite_role: String::new(),
            peers: Vec::new(),
            message: "网页版暂不支持局域网直连".into(),
            relay_message: "网页版暂不支持 relay；请使用桌面或手机端".into(),
            received: 0,
            transport: "不可用".into(),
        }
    }

    pub(crate) fn reset_current() {}

    pub(crate) fn membership_changed() {}
}

use nsh_core::prelude::*;

/// The ledger document, shared by every screen of the app.
#[native_module("wealth-native")]
fn native(registry: &mut Registry) {
    registry.module::<Wealth>();
}

/// The ledger module TSX imports.
#[module]
pub struct Wealth;

#[module]
impl Wealth {
    /// Marks this run as a development build (`appInfo().development`), before
    /// anything else: a development build syncs only with other development
    /// builds.
    pub fn set_development(development: bool) {
        dev::set(development);
    }

    /// Starts this run on its own development data (`empty` or `demo`), apart
    /// from what development runs normally keep. True when the process has
    /// just started and earlier data of that profile must go.
    pub fn dev_start_profile(name: String) -> Result<bool, String> {
        dev::start_profile(&name)
    }

    /// Signs and applies a JSON array of `{ id, payload }` commands at once,
    /// for the demo data of development builds.
    pub fn dev_seed(commands_json: String, issued_at: String) -> Result<Snapshot, String> {
        if !dev::on() {
            return Err("only a development build has demo data".into());
        }
        ledger::seed_commands(&commands_json, &issued_at)
    }

    /// The folder a run that `nsh run` or `nsh dev` launched keeps its data in
    /// (the app's `.dev-data/`); "" when the app uses the system's.
    pub fn dev_data_dir() -> String {
        dev::data_dir().map(|dir| dir.display().to_string()).unwrap_or_default()
    }

    /// Whether `file_read`, `file_write` and `file_remove` work here: on every
    /// host but the web, whose files are nsh's `fs/promises`.
    pub fn has_files() -> bool {
        cfg!(not(target_arch = "wasm32"))
    }

    /// Names the app's data folder, `""` for none, so attachments can sync.
    pub fn set_data_dir(dir: String) {
        files::set_dir(ledger::instance_key(), dir);
    }

    /// The path under the data folder an attachment is kept at.
    pub fn attachment_name(bytes: Vec<u8>, extension: String) -> String {
        files::attachment_name(&bytes, &extension)
    }

    /// A file in the data folder `dir`, `null` when it does not exist.
    pub fn file_read(dir: String, path: String) -> Result<Option<Vec<u8>>, String> {
        files::read(&dir, &path)
    }

    /// Replaces a file in the data folder `dir` whole, creating its folders.
    pub fn file_write(dir: String, path: String, bytes: Vec<u8>) -> Result<(), String> {
        files::write(&dir, &path, &bytes)
    }

    /// The names of the files in the folder `path` of the data folder `dir`;
    /// none when it does not exist.
    pub fn file_list(dir: String, path: String) -> Result<Vec<String>, String> {
        files::list(&dir, &path)
    }

    /// Deletes a file in the data folder `dir`, if it exists.
    pub fn file_remove(dir: String, path: String) -> Result<(), String> {
        files::remove(&dir, &path)
    }

    /// Empties the in-memory documents. `load` then starts from Storage, or
    /// seeds a clean local ledger.
    pub fn reset() {
        ledger::reset();
    }

    /// Sets the local calendar day used by derived views. The UI supplies its
    /// device-local day so date-based summaries do not lag behind at midnight.
    pub fn set_today(day: String) {
        ledger::set_app_day(&day);
    }

    /// Sets the UI's language (`zh` or `en`), which a new book and its first
    /// account are named in.
    pub fn set_language(language: String) {
        ledger::set_app_language(&language);
    }

    /// Renames the first book and its cash account to the UI's language, for
    /// the first-run guide, where the language is picked after the book was
    /// made. `None` when there is nothing to rename.
    pub fn localize_starter_names() -> Result<Option<Snapshot>, String> {
        ledger::localize_starter_names()
    }

    /// Opens the ledger saved by `export_update`, or seeds a fresh one when
    /// Storage is empty or holds the old portfolio demo.
    pub fn load(saved: String) -> Result<Snapshot, String> {
        ledger::load(&saved)
    }

    /// Opens the ledger from its files, given in any order.
    pub fn load_files(files: Vec<Vec<u8>>) -> Result<Snapshot, String> {
        ledger::load_files(&files)
    }

    /// The current derived snapshot.
    pub fn current() -> Result<Snapshot, String> {
        ledger::current()
    }

    /// The currencies the app offers, each with its symbol and decimal places;
    /// `add_currency` adds one of them to the book.
    pub fn currency_catalog() -> Vec<Currency> {
        ledger::currency_catalog()
    }

    /// Whether the account can keep separate balances in multiple currencies.
    pub fn supports_multi_currency(kind: String, subtype: String) -> bool {
        ledger::supports_multi_currency(&kind, &subtype)
    }

    /// Daily net worth and its attribution between two local days. Valuations
    /// use the same prices and FX history as investment performance; missing
    /// data is flagged rather than guessed.
    pub fn net_worth_report(from: String, to: String) -> Result<NetWorthReport, String> {
        ledger::net_worth_report(&from, &to)
    }

    /// Checks the active book for dangling references, unbalanced postings,
    /// missing FX rates and prices, and ACL states that block signing or sync.
    /// Each issue carries a suggested repair; nothing is changed.
    pub fn data_health() -> Result<HealthReport, String> {
        ledger::data_health()
    }

    /// Runs Risk Lab for the assumptions in `request_json`. This is a pure
    /// calculation: it reads no Book container, writes no command, and the
    /// caller decides whether to cache the result on this install.
    pub fn risk_lab(request_json: String) -> Result<RiskLabReport, String> {
        risk::run_json(&request_json)
    }

    /// A fresh 32-byte key for encrypted widget snapshots, base64. It stays on
    /// this install and never enters the ledger or the recovery code.
    pub fn widget_new_key() -> Result<String, String> {
        widget::new_key()
    }

    /// Seals a widget snapshot with AES-256-GCM under `key`. A widget renderer
    /// only opens the envelope; this function reads no ledger and no network.
    pub fn widget_seal(key: String, snapshot_json: String) -> Result<String, String> {
        widget::seal(&key, &snapshot_json)
    }

    /// Opens an envelope `widget_seal` wrote. A wrong key or a tampered
    /// envelope fails, so the caller shows a placeholder instead of guessing.
    pub fn widget_open(key: String, sealed: String) -> Result<String, String> {
        widget::open(&key, &sealed)
    }

    /// Hands the home-screen widgets the stored widget values, a JSON object
    /// of `Storage` keys, as they are: still sealed.
    pub fn widget_publish(values_json: String) -> Result<(), String> {
        widget::publish(&values_json)
    }

    /// Sets up a 6-digit app-lock PIN. Returns the salt, verifier and wrapped
    /// local data key that `Storage` keeps; the PIN itself is never stored.
    pub fn security_setup(pin: String) -> Result<PinSetup, String> {
        let (salt, verifier, wrapped_key) = security::setup(&pin)?;
        Ok(PinSetup {
            salt,
            verifier,
            wrapped_key,
        })
    }

    /// Whether `pin` opens the verifier. Wrong PINs fail inside AES-GCM after
    /// a full Argon2id derivation, so this is not a cheap hash comparison.
    pub fn security_verify(pin: String, salt: String, verifier: String) -> bool {
        security::verify(&pin, &salt, &verifier)
    }

    /// Opens the wrapped local data key after unlocking. A wrong PIN fails.
    pub fn security_unwrap_key(
        pin: String,
        salt: String,
        wrapped_key: String,
    ) -> Result<String, String> {
        security::unwrap_key(&pin, &salt, &wrapped_key)
    }

    /// Re-wraps an unlocked data key under a new PIN, without rewriting the
    /// locally encrypted data.
    pub fn security_wrap_key(key: String, pin: String, salt: String) -> Result<String, String> {
        security::wrap_key(&key, &pin, &salt)
    }

    /// A fresh 32-byte key for at-rest encryption, base64. It is separate from
    /// E2EE and never enters the ledger or the recovery code.
    pub fn security_new_key() -> Result<String, String> {
        security::new_key()
    }

    /// Seals one local Storage value with AES-256-GCM (`l1` envelope).
    pub fn security_seal(key: String, plaintext: String) -> Result<String, String> {
        security::seal(&key, &plaintext)
    }

    /// Opens an `l1` envelope. A wrong key or a tampered value fails.
    pub fn security_open(key: String, sealed: String) -> Result<String, String> {
        security::open(&key, &sealed)
    }

    /// Seals the ledger file under the local data key.
    pub fn security_seal_bytes(key: String, plaintext: Vec<u8>) -> Result<Vec<u8>, String> {
        security::seal_bytes(&key, &plaintext)
    }

    /// Whether `security_seal_bytes` made these bytes.
    pub fn security_is_sealed(bytes: Vec<u8>) -> bool {
        security::is_sealed(&bytes)
    }

    /// Opens what `security_seal_bytes` made.
    pub fn security_open_bytes(key: String, sealed: Vec<u8>) -> Result<Vec<u8>, String> {
        security::open_bytes(&key, &sealed)
    }

    /// Whether the system keeps a key for this app (Keychain, Keystore).
    pub fn has_device_key() -> bool {
        device_key::AVAILABLE
    }

    /// Seals a key to another service under the system's key (`d1` envelope).
    pub async fn device_seal(plaintext: String) -> Result<String, String> {
        device_key::seal(plaintext).await
    }

    /// Opens a `d1` envelope. One from another device fails.
    pub async fn device_open(sealed: String) -> Result<String, String> {
        device_key::open(sealed).await
    }

    /// Signs a text with an Ethereum key, as a wallet does (EIP-191).
    pub fn evm_sign(private_key: String, message: String) -> Result<String, String> {
        evm::sign_message(&private_key, &message)
    }

    /// Reads one accessibility snapshot of a payment page and returns a
    /// deterministic candidate record. It never writes the Book: the app keeps
    /// the result as a pending record until the user confirms it. Unknown
    /// sources are flagged for the user's own AI.
    pub fn capture_parse(snapshot_json: String) -> Result<CaptureParse, String> {
        capture::parse_json(&snapshot_json)
    }

    /// Builds a request for the user's own AI. It refuses pages the local rules
    /// already recognized, so the AI only handles unknown or low-confidence
    /// pages. A picture is added by the caller (`capture_image_url`).
    pub fn capture_cloud_request(snapshot_json: String) -> Result<CaptureCloudRequest, String> {
        capture::cloud_request_json(&snapshot_json)
    }

    /// Turns the AI's JSON answer into a pending candidate. It is only
    /// accepted for pages the local rules flagged, and it stays low-confidence
    /// so the user reviews it before writing.
    pub fn capture_apply_cloud(
        snapshot_json: String,
        result_json: String,
    ) -> Result<CaptureParse, String> {
        capture::apply_cloud_json(&snapshot_json, &result_json)
    }

    /// The name a screenshot is kept under and its snapshot gives as `image`.
    /// Fails for what is no picture or too large to send.
    pub fn capture_image_name(bytes: Vec<u8>) -> Result<String, String> {
        capture::image_name(&bytes)
    }

    /// A screenshot as the `data:` URL an AI request carries.
    pub fn capture_image_url(bytes: Vec<u8>) -> Result<String, String> {
        capture::image_url(&bytes)
    }

    /// Tells the iOS extension whether the app wants screenshots as pictures;
    /// otherwise it reads their text itself. Nothing happens elsewhere.
    pub fn capture_want_pictures(wanted: bool) -> Result<(), String> {
        app_group::want_pictures(wanted)
    }

    /// The screenshot the iOS extension left under `name`, `null` when there is
    /// none. It is gone afterwards.
    pub fn capture_take_picture(name: String) -> Result<Option<Vec<u8>>, String> {
        app_group::take_picture(&name)
    }

    /// Caches an automatic quote on this install only. It never enters the
    /// shared Book; only `set_manual_price` does.
    pub fn cache_quote(
        instrument_id: String,
        price_scaled: i64,
        currency: String,
        occurred_on: String,
    ) -> Result<Snapshot, String> {
        ledger::cache_quote(&instrument_id, price_scaled, &currency, &occurred_on)
    }

    /// Caches a batch of automatic quotes as JSON array of
    /// `{ instrumentId, priceScaled, currency, occurredOn }`.
    pub fn cache_quotes(quotes_json: String) -> Result<Snapshot, String> {
        ledger::cache_quotes(&quotes_json)
    }

    /// Caches daily closes as JSON array of `{ instrumentId, currency, days,
    /// pricesScaled }`, adjusted for splits as market sources give them. They
    /// feed the return and price charts only, never the current valuation.
    pub fn cache_price_history(history_json: String) -> Result<Snapshot, String> {
        ledger::cache_price_history(&history_json)
    }

    /// Every known price of one instrument, in today's units.
    pub fn price_history(instrument_id: String) -> Result<PriceHistory, String> {
        ledger::price_history(&instrument_id)
    }

    /// The daily return path of one investment account, of a portfolio's by its
    /// id, or of all of them as one when `account_id` is empty.
    pub fn return_history(account_id: String) -> Result<Vec<PerformancePoint>, String> {
        ledger::return_history(&account_id)
    }

    /// Caches one public exchange trading-pair quote (`base/quote`) on this
    /// install only. Never enters the shared Book; manual pair prices win on
    /// the same day.
    pub fn cache_pair_quote(
        base_ticker: String,
        quote_ticker: String,
        price_scaled: i64,
        occurred_on: String,
    ) -> Result<Snapshot, String> {
        ledger::cache_pair_quote(&base_ticker, &quote_ticker, price_scaled, &occurred_on)
    }

    /// Caches a batch of public exchange trading-pair quotes as JSON array of
    /// `{ baseTicker, quoteTicker, priceScaled, occurredOn, exchange }`.
    pub fn cache_pair_quotes(quotes_json: String) -> Result<Snapshot, String> {
        ledger::cache_pair_quotes(&quotes_json)
    }

    /// Signs an unsigned command with the active device key.
    pub fn sign(command: String) -> Result<String, String> {
        ledger::sign(&command)
    }

    /// Applies one signed command. This is the only Book write entry point; UI
    /// code never touches a Loro container directly.
    pub fn dispatch(command: String) -> Result<Snapshot, String> {
        ledger::dispatch(&command)
    }

    /// Signs and applies several commands, each `{ id, payload }`, and builds
    /// the snapshot once. One that is refused does not stop the rest.
    pub fn dispatch_all(commands_json: String, issued_at: String) -> Result<BatchResult, String> {
        ledger::dispatch_all(&commands_json, &issued_at)
    }

    /// Marks the 24-word recovery code as backed up.
    pub fn confirm_recovery() -> Result<Snapshot, String> {
        ledger::confirm_recovery()
    }

    /// Restores the user root from a 24-word code and registers a new device.
    pub fn recover_identity(phrase: String) -> Result<Snapshot, String> {
        ledger::recover_identity(&phrase)
    }

    /// Adds a local preview member and its device key. Owner only. Real
    /// members join through `sync_invite_member`; this path keeps the local
    /// role preview.
    pub fn add_local_member(name: String, role: String) -> Result<Snapshot, String> {
        ledger::add_local_member(&name, &role)
    }

    /// Makes one of this install's local device keys the signing device.
    pub fn switch_device(device_id: String) -> Result<Snapshot, String> {
        ledger::switch_device(&device_id)
    }

    /// Retires the current epoch key and creates the next one. Owner only.
    pub fn rotate_epoch() -> Result<Snapshot, String> {
        ledger::rotate_epoch()
    }

    /// Revokes a member and all of its devices, rotating the book key. Owner
    /// only. Open sync sessions with the revoked install are dropped.
    pub fn revoke_member(user_id: String) -> Result<Snapshot, String> {
        let snapshot = ledger::revoke_member(&user_id)?;
        sync::membership_changed();
        Ok(snapshot)
    }

    /// Revokes one device, rotating the book key. Owner only.
    pub fn revoke_device(device_id: String) -> Result<Snapshot, String> {
        let snapshot = ledger::revoke_device(&device_id)?;
        sync::membership_changed();
        Ok(snapshot)
    }

    /// Moves money from the active book to an account in another book this
    /// install holds. Both legs share a group id; the active book is the
    /// source. `to_amount_minor` may be zero for a same-currency transfer.
    #[allow(clippy::too_many_arguments)]
    pub fn post_cross_book_transfer(
        from_account_id: String,
        to_book_id: String,
        to_account_id: String,
        amount_minor: i64,
        currency: String,
        to_currency: String,
        to_amount_minor: i64,
        occurred_on: String,
        description: String,
    ) -> Result<Snapshot, String> {
        ledger::post_cross_book_transfer(
            &from_account_id,
            &to_book_id,
            &to_account_id,
            amount_minor,
            &currency,
            &to_currency,
            to_amount_minor,
            &occurred_on,
            &description,
        )
    }

    /// Reverses an orphaned cross-book leg in its own book.
    pub fn repair_cross_book_transfer(transaction_id: String) -> Result<Snapshot, String> {
        ledger::repair_cross_book_transfer(&transaction_id)
    }

    /// Opens another book this install holds. Direct sync invitations are
    /// tied to the book they were made for, so switching drops them.
    pub fn switch_book(book_id: String) -> Result<Snapshot, String> {
        ledger::switch_book(&book_id)
    }

    /// Creates an empty book owned by this profile and opens it.
    pub fn create_book(name: String) -> Result<Snapshot, String> {
        ledger::create_book(&name)
    }

    /// The relay/observer view: a signed ACL without local secrets, and the
    /// Book as ciphertext with its public header.
    pub fn sync_package() -> Result<String, String> {
        ledger::sync_package()
    }

    /// Whether this device can serve the local API: computers can. A phone
    /// suspends the app in the background, and a browser cannot listen.
    pub fn agent_supported() -> bool {
        cfg!(any(target_os = "macos", target_os = "windows", target_os = "linux"))
    }

    /// A fresh access token for the local API.
    pub fn agent_new_token() -> Result<String, String> {
        Ok(format!("pg_{}", ledger::hex(&crypto::random_bytes::<32>()?)))
    }

    /// Serves the local API on 127.0.0.1 in place of an earlier one. `port` 0
    /// takes any free port. `tools_json` holds the MCP tool definitions; calls
    /// of them come out of `agent_next`.
    pub fn agent_start(
        port: i64,
        token: String,
        tools_json: String,
        instructions: String,
    ) -> Result<AgentServer, String> {
        let port = u16::try_from(port).map_err(|_| "端口需在 1024 到 65535 之间".to_string())?;
        agent::start(port, &token, &tools_json, instructions)
    }

    /// Ends the local API and closes its connections.
    pub fn agent_stop() {
        agent::stop();
    }

    /// Waits for the next call to run; `null` once that server has ended.
    pub async fn agent_next(server: i64) -> Option<AgentCall> {
        agent::next(server).await
    }

    /// Answers a call with an HTTP status and a JSON body. False when the
    /// client no longer waits for it.
    pub fn agent_answer(server: i64, call: i64, status: i64, body: String) -> bool {
        agent::answer(server, call, status, body)
    }

    /// Makes this device reachable on the LAN and a one-time invitation for another
    /// install of this book.
    pub fn sync_start() -> Result<SyncStatus, String> {
        sync::start()
    }

    /// Invites a new member user with an Editor or Viewer role. Owner only.
    pub fn sync_invite_member(role: String) -> Result<SyncStatus, String> {
        sync::start_member(&role)
    }

    /// Invites another device of the current member user.
    pub fn sync_start_member_device() -> Result<SyncStatus, String> {
        sync::start_member_device()
    }

    /// Drops the current invitation before it is used.
    pub fn sync_revoke() -> Result<SyncStatus, String> {
        sync::revoke()
    }

    /// Shows an invitation's book, role and confirmation code without joining.
    pub fn sync_preview(invite: String) -> Result<InvitePreview, String> {
        sync::preview(&invite)
    }

    /// Joins the book an invitation names, replacing this empty install's
    /// documents with the peer's. A member keeps its own identity; an owner
    /// sibling adopts the owner's root.
    pub fn sync_join(invite: String) -> Result<Snapshot, String> {
        sync::join(&invite)
    }

    /// The current direct-sync status. `received` changes when remote data was
    /// applied, so a screen can refresh without polling every document.
    pub fn sync_status() -> SyncStatus {
        sync::status_now()
    }

    /// Enables or disables the optional relay and remembers its provider and
    /// address.
    pub fn relay_configure(
        provider: String,
        url: String,
        enabled: bool,
    ) -> Result<Snapshot, String> {
        relay::configure(&provider, &url, enabled)
    }

    /// Which relay is used, and whether it is on.
    pub fn relay_status() -> RelayStatus {
        relay::status_now()
    }

    /// Materializes due occurrences of recurring plans through `today`. Up to
    /// 100 auto-post occurrences are posted at once; more than that, and every
    /// occurrence of a confirm-mode plan, wait for review.
    pub fn plan_due(today: String) -> Result<PlanDue, String> {
        ledger::plan_due(&today)
    }

    /// What the plans of the active book do from `from` through `to`, oldest
    /// first, whether posted, skipped or still planned.
    pub fn plan_schedule(from: String, to: String) -> Result<Vec<PlanOccurrence>, String> {
        ledger::plan_schedule(&from, &to)
    }

    /// Posts or skips reviewed occurrences. `items_json` is a JSON array of
    /// `{ "planId": ..., "scheduledOn": ... }`; `action` is `post` or `skip`.
    pub fn plan_resolve(items_json: String, action: String) -> Result<Snapshot, String> {
        ledger::plan_resolve(&items_json, &action)
    }

    /// Parses a picked CSV/XLSX/JSON file and remembers it as an in-memory
    /// batch; nothing is written. `mapping_json` maps canonical fields to
    /// source headers; `amount_mode` is `net` or `gross`; `source_book_id`
    /// selects one Qianji book, empty the first.
    pub fn import_preview(
        file_name: String,
        bytes: Vec<u8>,
        mapping_json: String,
        amount_mode: String,
        target_book_id: String,
        source_book_id: String,
    ) -> Result<ImportPreview, String> {
        ledger::import_preview(
            &file_name,
            bytes,
            &mapping_json,
            &amount_mode,
            &target_book_id,
            &source_book_id,
        )
    }

    /// The saved column mapping templates on this device.
    pub fn import_templates() -> Vec<ImportTemplate> {
        ledger::import_templates()
    }

    /// Saves the batch's current column mapping under a name.
    pub fn import_save_template(batch_id: String, name: String) -> Result<ImportTemplate, String> {
        ledger::import_save_template(&batch_id, &name)
    }

    /// Applies a saved template to the batch and re-reads its file.
    pub fn import_apply_template(
        batch_id: String,
        template_id: String,
    ) -> Result<ImportPreview, String> {
        ledger::import_apply_template(&batch_id, &template_id)
    }

    /// Maps one canonical column to a source header (empty clears it).
    pub fn import_set_mapping(
        batch_id: String,
        field: String,
        header: String,
    ) -> Result<ImportPreview, String> {
        ledger::import_set_mapping(&batch_id, &field, &header)
    }

    /// Switches a batch between net and gross amount interpretation.
    pub fn import_set_amount_mode(
        batch_id: String,
        amount_mode: String,
    ) -> Result<ImportPreview, String> {
        ledger::import_set_amount_mode(&batch_id, &amount_mode)
    }

    /// Reads one page of the remembered batch's rows, those of one `status`
    /// or all when it is empty.
    pub fn import_rows(batch_id: String, status: String, offset: i64, limit: i64) -> Result<ImportPreview, String> {
        ledger::import_rows(&batch_id, &status, offset, limit)
    }

    /// Selects a source book when the export contains several.
    pub fn import_select_book(
        batch_id: String,
        source_book_id: String,
    ) -> Result<ImportPreview, String> {
        ledger::import_select_book(&batch_id, &source_book_id)
    }

    /// Decides where a source account goes. `target_json` has any of `mode`
    /// (`new`, `existing`, `merge`), `target` (an account id, or the source
    /// account to merge into), `name`, `kind`, `subtype`, `currency`, `coin`
    /// and `outside_net_worth`.
    pub fn import_set_account(
        batch_id: String,
        source_id: String,
        target_json: String,
    ) -> Result<ImportPreview, String> {
        ledger::import_set_account(&batch_id, &source_id, &target_json)
    }

    /// Gives the batch daily values in US dollars by code (`fiat:CNY`,
    /// `coin:BTC`), as `{code: [[day, value], …]}`.
    pub fn import_set_rates(batch_id: String, rates_json: String) -> Result<ImportPreview, String> {
        ledger::import_set_rates(&batch_id, &rates_json)
    }

    /// Says what accounts hold after the import on `day`, as whole minor units
    /// (a coin's quantity scaled by 1e8) by `accountId|CURRENCY`. Replaces
    /// what was said before; the next review has it.
    pub fn import_set_balances(batch_id: String, balances_json: String, day: String) -> Result<(), String> {
        ledger::import_set_balances(&batch_id, &balances_json, &day)
    }

    /// Maps one source category to an existing category, or to a new one when
    /// `target_category_id` is empty. `parent` is empty for a top-level one.
    pub fn import_map_category(
        batch_id: String,
        parent: String,
        name: String,
        kind: String,
        target_category_id: String,
    ) -> Result<ImportPreview, String> {
        ledger::import_map_category(&batch_id, &parent, &name, &kind, &target_category_id)
    }

    /// Includes or skips one preview row.
    pub fn import_set_row(
        batch_id: String,
        row_number: i64,
        included: bool,
    ) -> Result<ImportPreview, String> {
        ledger::import_set_row(&batch_id, row_number, included)
    }

    /// What committing with the same arguments would change, for the user to
    /// confirm. Nothing is written.
    pub fn import_review(
        batch_id: String,
        balances_json: String,
        cutoff_on: String,
    ) -> Result<ImportReview, String> {
        ledger::import_review(&batch_id, &balances_json, &cutoff_on)
    }

    /// Starts committing the batch; `import_step` writes it block by block.
    /// `balances_json` maps `sourceAccountId|CURRENCY` to the ending balance the
    /// source states for `cutoff_on`, as a decimal string: an account new to
    /// the book opens with what is missing, any other difference is reported.
    /// `confirmed` is the `digest` of the review the user agreed to.
    pub fn import_commit(
        batch_id: String,
        balances_json: String,
        cutoff_on: String,
        confirmed: String,
    ) -> Result<ImportProgress, String> {
        ledger::import_commit(&batch_id, &balances_json, &cutoff_on, &confirmed)
    }

    /// Writes the next block of a started import. `report` is set once all are.
    pub fn import_step(batch_id: String) -> Result<ImportProgress, String> {
        ledger::import_step(&batch_id)
    }

    /// Drops the in-memory batch.
    pub fn import_cancel(batch_id: String) -> Result<(), String> {
        ledger::import_cancel(&batch_id)
    }

    /// The next file to write: what the ledger files still lack, or everything
    /// when `whole` asks for it; `null` when they lack nothing. Call
    /// `file_written` once it is on the disk.
    pub fn next_file(whole: bool) -> Result<Option<LedgerFile>, String> {
        let id = ledger::hex(&crypto::random_bytes::<8>()?);
        Ok(ledger::next_file(whole)?.map(|file| LedgerFile {
            id,
            bytes: file.bytes,
            whole: file.whole,
            replaces: file.replaces,
        }))
    }

    /// The file `next_file` made is on the disk.
    pub fn file_written() {
        ledger::file_written();
    }

    /// Merges ledger files another window wrote.
    pub fn merge_files(files: Vec<Vec<u8>>) -> Result<Snapshot, String> {
        ledger::merge_files(&files)
    }

    /// Every document as one Storage value, for a host without files.
    pub fn export_update() -> Result<String, String> {
        ledger::export_update()
    }

    /// Merges a value made by `export_update`.
    pub fn import_update(saved: String) -> Result<Snapshot, String> {
        ledger::import_update(&saved)
    }

    /// Writes a passphrase-protected `.pennygrid` package. The payload contains
    /// Profile, Book and ACL plus their key material, encrypted under a random
    /// key wrapped by the recovery root (and the passphrase when given).
    pub fn export_wealth(passphrase: String) -> Result<String, String> {
        ledger::export_wealth(&passphrase)
    }

    /// Opens a `.pennygrid` package with a passphrase or the 24-word recovery
    /// code and replaces the local ledger with it.
    pub fn import_wealth(
        passphrase: String,
        recovery_phrase: String,
        package: String,
    ) -> Result<Snapshot, String> {
        ledger::import_wealth(&passphrase, &recovery_phrase, &package)
    }

    /// Hands ownership to an active editor with a signed ACL revision and a
    /// new epoch. The old owner becomes `editor`, `viewer`, or `leave`.
    pub fn transfer_owner(
        target_user_id: String,
        old_owner_role: String,
    ) -> Result<Snapshot, String> {
        ledger::transfer_owner(&target_user_id, &old_owner_role)
    }

    /// Deletes this device's copy of one book. Other devices and backups are
    /// untouched; the Profile and other books stay.
    pub fn delete_local_book(book_id: String) -> Result<Snapshot, String> {
        ledger::delete_local_book(&book_id)
    }

    /// Builds a signed leave request and removes this device's copy. The Owner
    /// accepts the request with `process_leave_request`.
    pub fn leave_book(book_id: String) -> Result<LeaveReceipt, String> {
        ledger::leave_book(&book_id)
    }

    /// The Owner verifies a member's signed leave request, removes the member
    /// and rotates the epoch.
    pub fn process_leave_request(request: String) -> Result<Snapshot, String> {
        ledger::process_leave_request(&request)
    }

    /// Owner deletes a book after typing its exact name. Returns the signed
    /// tombstone package for other devices; this install's copy is gone.
    pub fn delete_book(
        book_id: String,
        confirm_name: String,
    ) -> Result<DeleteBookReceipt, String> {
        ledger::delete_book(&book_id, &confirm_name)
    }

    /// Destroys the local profile after every book is personal and empty or
    /// has been left, then seeds a fresh identity and recovery code.
    pub fn destroy_profile() -> Result<Snapshot, String> {
        ledger::destroy_profile()
    }
}

/// One file of the ledger, as `next_file` makes it.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct LedgerFile {
    /// A random name for it.
    pub id: String,
    /// What to write.
    pub bytes: Vec<u8>,
    /// It holds everything, so the files before it can go.
    pub whole: bool,
    /// The files before it are of documents this ledger no longer has.
    pub replaces: bool,
}

/// One source book in a Qianji export.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportSourceBook {
    /// Qianji's book id, or an empty string when the export omits it.
    pub id: String,
    /// Qianji's book name.
    pub name: String,
    /// Bills in this source book.
    pub rows: i64,
    /// Whether this source book is the one the preview currently imports.
    pub selected: bool,
}

/// A source account and where its entries go.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportAccount {
    /// The source's id or name; `acc-none` for entries without an account.
    pub source_id: String,
    /// A readable name.
    pub label: String,
    /// Rows that use this account.
    pub rows: i64,
    /// The first and the last day of its rows.
    pub first_on: String,
    pub last_on: String,
    /// `new`, `existing` or `merge`.
    pub mode: String,
    /// The chosen account's id, or the source account it is merged into.
    pub target: String,
    /// The new account's name, kind and type.
    pub name: String,
    pub kind: String,
    pub subtype: String,
    /// The currency the source account is in.
    pub currency: String,
    /// The coin whose value it keeps, or empty.
    pub coin: String,
    /// Whether the account it goes to stays out of the total assets.
    pub outside_net_worth: bool,
    /// It goes where an earlier import sent it.
    pub remembered: bool,
    /// The account its entries post to, merges followed.
    pub account_id: String,
    pub account_name: String,
    /// Whether committing creates that account.
    pub create_new: bool,
    /// That account's balance in `currency` before the import.
    pub current_minor: i64,
    /// Decimal places for `current_minor`.
    pub scale: i64,
}

/// A source category and the category it maps to.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportCategory {
    /// The category name written in the export.
    pub name: String,
    /// The source category above it, or empty.
    pub parent: String,
    /// `expense` or `income`.
    pub kind: String,
    /// Rows that use it, its subcategories' not counted.
    pub rows: i64,
    /// Those of them that would be written.
    pub included_rows: i64,
    /// Whether anything goes to it or to a subcategory of it.
    pub used: bool,
    /// The category it goes to, there already or not; its color follows this.
    pub target_id: String,
    /// The target category id, or empty when a new category will be created.
    pub mapped_category_id: String,
    /// The target category's name.
    pub mapped_category_name: String,
    /// The category above the target, or empty.
    pub mapped_parent_id: String,
    pub mapped_parent_name: String,
    /// Whether committing creates this category.
    pub create_new: bool,
}

/// A currency or coin whose daily values the preview still lacks.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportRateNeed {
    /// `fiat:CNY` or `coin:BTC`.
    pub code: String,
    /// The first day it is needed on.
    pub first_on: String,
}

/// An account the import creates or changes.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportAccountChange {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub subtype: String,
    pub create_new: bool,
    /// Its main currency, and the others the import posts in.
    pub currency: String,
    pub currencies: Vec<String>,
    /// Currencies an existing account starts to hold.
    pub added_currencies: Vec<String>,
    /// The source accounts that go into it.
    pub sources: Vec<String>,
    /// The coins it holds from them.
    pub coins: Vec<String>,
    /// Entries that post to it.
    pub rows: i64,
    /// Whether it stays out of the total assets.
    pub outside_net_worth: bool,
    /// The balances the user gave it.
    pub balances: Vec<ImportBalance>,
}

/// What an account holds in one currency, or of one coin, after the import.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportBalance {
    pub account_id: String,
    /// ISO currency code, or the coin's ticker.
    pub currency: String,
    /// Decimal places; 8 for a coin's quantity.
    pub scale: i64,
    pub coin: bool,
    /// By what is in the book and the file alone.
    pub entries_minor: i64,
    /// With what the user said, if `entered`.
    pub after_minor: i64,
    pub entered: bool,
}

/// How many entries are imported as one kind.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportKindCount {
    /// `expense`, `income`, `to_reimburse`, `transfer`, `repayment`, `debt`,
    /// `refund`, `reimbursement` or `trade`.
    pub kind: String,
    pub rows: i64,
}

/// How far a confirmed import is.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportProgress {
    pub done: i64,
    pub total: i64,
    /// The result, once everything is written.
    pub report: Option<ImportReport>,
}

/// Everything committing a batch would change.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportReview {
    /// Identifies exactly this content; the commit takes it as confirmation.
    pub digest: String,
    pub accounts: Vec<ImportAccountChange>,
    /// Entries without an account.
    pub unassigned_rows: i64,
    pub categories: Vec<ImportCategory>,
    pub kinds: Vec<ImportKindCount>,
    /// Entries to be written, and their first and last day.
    pub rows: i64,
    pub first_on: String,
    pub last_on: String,
    /// Those converted at the day's rate or price.
    pub estimated_rows: i64,
    /// Refunds and reimbursements without their expense.
    pub unlinked_rows: i64,
    /// Holdings that must have been there before the file starts.
    pub opening_holdings: i64,
    pub skipped_rows: i64,
    pub duplicate_rows: i64,
}

/// An existing account a source account can map to.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportAccountOption {
    /// Stable id.
    pub id: String,
    /// Display name.
    pub name: String,
    /// `cash`, `bank`, `credit`, `investment`, ...
    pub kind: String,
    /// Its type, bank and website, for its icon.
    pub subtype: String,
    pub institution: String,
    pub website: String,
    /// Primary currency.
    pub currency: String,
}

/// An existing category a source category can map to.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportCategoryOption {
    /// Stable id.
    pub id: String,
    /// Display name.
    pub name: String,
    /// `expense`, `income`, or `adjustment`.
    pub kind: String,
    /// The category above it, or empty.
    pub parent_id: String,
    pub archived: bool,
}

/// One row of the preview.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportRow {
    /// The row's 1-based position in the source file.
    pub row_number: i64,
    /// Local calendar day.
    pub occurred_on: String,
    /// The Qianji type as written.
    pub source_type: String,
    /// A short description.
    pub description: String,
    /// Absolute amount in minor units.
    pub amount_minor: i64,
    /// ISO currency code.
    pub currency: String,
    /// Decimal places for `amount_minor`.
    pub scale: i64,
    /// The source account label.
    pub account_label: String,
    /// The target account name, or `新建：…`.
    pub target_account_name: String,
    /// The target category name, or empty.
    pub category_label: String,
    /// `ready`, `warning`, `duplicate`, `skipped`, or `error`.
    pub status: String,
    /// Why it is not ready, or what needs attention.
    pub message: String,
    /// Whether committing includes the row.
    pub included: bool,
}

/// One canonical column and the source header it maps to.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportMappingField {
    /// Canonical field (`date`, `amount`, ...).
    pub field: String,
    /// The field's Chinese label.
    pub label: String,
    /// The mapped header, or empty when the field is not imported.
    pub header: String,
    /// Whether the field must be mapped for the file to import.
    pub required: bool,
}

/// A saved column mapping for one source format's header row.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportTemplate {
    /// Identifies the template.
    pub id: String,
    /// The name the user gave it.
    pub name: String,
    /// `csv` or `xlsx`.
    pub format: String,
    /// Canonical field to header, as JSON.
    pub mapping_json: String,
    /// `net` or `gross`.
    pub amount_mode: String,
    /// When it was last saved.
    pub updated_at: String,
}

/// The preview of one Qianji export.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportPreview {
    /// Identifies the in-memory batch.
    pub batch_id: String,
    /// The picked file's name.
    pub file_name: String,
    /// The target book.
    pub book_id: String,
    /// The target book's name.
    pub book_name: String,
    /// The target book's base currency.
    pub base_currency: String,
    /// Decimal places of the base currency.
    pub base_scale: i64,
    /// Every source book in the file.
    pub source_books: Vec<ImportSourceBook>,
    /// The source book currently selected.
    pub source_book_id: String,
    /// Total rows in the selected source book.
    pub total_rows: i64,
    /// Rows ready to import (warnings included).
    pub ready_rows: i64,
    /// Rows already present from an earlier import.
    pub duplicate_rows: i64,
    /// Rows that looked like another source's duplicate (kept, not merged).
    pub candidate_rows: i64,
    /// Rows the user or the source itself skips.
    pub skipped_rows: i64,
    /// Rows that cannot be imported until a problem is fixed.
    pub error_rows: i64,
    /// Rows that import with a warning.
    pub warning_rows: i64,
    /// Source accounts and their mappings.
    pub accounts: Vec<ImportAccount>,
    /// What the accounts it posts to hold afterwards.
    pub balances: Vec<ImportBalance>,
    /// Source categories and their mappings.
    pub categories: Vec<ImportCategory>,
    /// Existing accounts in the target book.
    pub available_accounts: Vec<ImportAccountOption>,
    /// Existing categories in the target book.
    pub available_categories: Vec<ImportCategoryOption>,
    /// Rates and prices to look up; until then the book's rates are used.
    pub missing_rates: Vec<ImportRateNeed>,
    /// The requested page of rows.
    pub rows: Vec<ImportRow>,
    /// The page's first index.
    pub row_offset: i64,
    /// The page size.
    pub row_limit: i64,
    /// The next page's offset, or -1 at the end.
    pub next_offset: i64,
    /// Whether at least one included row can be committed and none has an error.
    pub can_commit: bool,
    /// A human-readable summary or error.
    pub message: String,
    /// `json`, `csv`, or `xlsx`.
    pub format: String,
    /// The source header row (empty for JSON).
    pub headers: Vec<String>,
    /// Every canonical column and its mapped header.
    pub mapping: Vec<ImportMappingField>,
    /// Headers no canonical field claims.
    pub unknown_columns: Vec<String>,
    /// `net` or `gross`.
    pub amount_mode: String,
}

/// One account + currency's reconciliation result.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportReconcile {
    /// The target account's name.
    pub account_name: String,
    /// ISO currency code.
    pub currency: String,
    /// Decimal places for the amounts.
    pub scale: i64,
    /// The opening adjustment posted from the source ending balance.
    pub opening_minor: i64,
    /// The flow imported by this batch.
    pub imported_flow_minor: i64,
    /// The ending balance the source states, or 0 when none.
    pub source_end_minor: i64,
    /// What still differs after the opening adjustment.
    pub difference_minor: i64,
    /// `matched`, `difference`, or `unreconciled`.
    pub status: String,
}

/// One row-level problem in the import report.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportIssue {
    /// The source row number.
    pub row_number: i64,
    /// `error`, `warning`, or `pending`.
    pub level: String,
    /// What happened.
    pub message: String,
}

/// The result of committing an import batch.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct ImportReport {
    /// The batch that was committed.
    pub batch_id: String,
    /// The picked file's name.
    pub file_name: String,
    /// The target book.
    pub book_id: String,
    /// The target book's name.
    pub book_name: String,
    /// Rows in the selected source book.
    pub total_rows: i64,
    /// Rows newly written.
    pub imported_rows: i64,
    /// Rows skipped by the user or the source.
    pub skipped_rows: i64,
    /// Rows already present from an earlier import.
    pub duplicate_rows: i64,
    /// Rows that looked like another source's duplicate (kept, not merged).
    pub candidate_rows: i64,
    /// Imported rows that still need an explanation (unlinked recoveries).
    pub pending_rows: i64,
    /// Rows that could not be written.
    pub failed_rows: i64,
    /// Per account + currency reconciliation.
    pub reconcile: Vec<ImportReconcile>,
    /// Row-level errors, warnings and pending explanations (first 200).
    pub issues: Vec<ImportIssue>,
    /// A human-readable summary.
    pub message: String,
    /// Unix seconds when the commit finished.
    pub finished_at: String,
}

/// A recurring plan and what it has materialized so far.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Plan {
    /// Identifies the plan.
    pub id: String,
    /// What the user calls it.
    pub name: String,
    /// `expense`, `income` or `transfer`.
    pub kind: String,
    /// The account money leaves (expense/transfer) or enters (income).
    pub account_id: String,
    /// That account's name.
    pub account_name: String,
    /// A transfer's destination, or empty.
    pub to_account_id: String,
    /// The destination's name, or empty.
    pub to_account_name: String,
    /// The category of an expense or income, or empty.
    pub category_id: String,
    /// The category's name, or empty.
    pub category_name: String,
    /// Amount in minor units.
    pub amount_minor: i64,
    /// ISO currency code.
    pub currency: String,
    /// Decimal places for `amount_minor`.
    pub scale: i64,
    /// The description each transaction gets.
    pub description: String,
    /// The payee each transaction gets, or empty.
    pub payee: String,
    /// `daily`, `weekly`, `monthly` or `yearly`.
    pub frequency: String,
    /// Every this many periods.
    pub interval: i64,
    /// The first occurrence day.
    pub start_on: String,
    /// The last day occurrences may fall on, or empty.
    pub end_on: String,
    /// Post due occurrences automatically; false: each waits for review.
    pub auto_post: bool,
    /// The day the plan was paused, or empty while it runs.
    pub paused_on: String,
    /// The plan's revision; occurrences name the revision they used.
    pub rev: i64,
    /// Occurrences posted as transactions.
    pub posted_count: i64,
    /// Occurrences skipped.
    pub skipped_count: i64,
    /// Occurrences two devices materialized differently (posted won).
    pub conflict_count: i64,
    /// The latest materialized occurrence day, or empty.
    pub last_on: String,
    /// `recurring` or `installment`.
    pub plan_type: String,
    /// `merchant` or `bill` for an installment, otherwise empty.
    pub installment_kind: String,
    /// Installment periods; 0 for a recurring plan.
    pub periods: i64,
    /// Total installment fee in minor units; 0 otherwise.
    pub fee_minor: i64,
    /// `spread` over the periods or `first` (charged up front).
    pub fee_mode: String,
    /// The merchant-installment purchase day, or empty.
    pub purchase_on: String,
    /// `annuity` or `equal_principal` for a loan, otherwise empty.
    pub loan_method: String,
    /// The loan's base annual interest rate in basis points (490 = 4.9%).
    pub annual_rate_bps: i64,
    /// Rate revisions, earliest first.
    pub rate_revisions: Vec<LoanRateRevision>,
    /// The loan's amortization schedule, earliest first.
    pub loan_schedule: Vec<LoanPayment>,
    /// The day an early repayment settled the loan, or empty.
    pub settled_on: String,
    /// A saving plan's target amount, or 0.
    pub target_minor: i64,
    /// A saving plan's target day, or empty.
    pub target_on: String,
    /// The saving account's current balance in the plan currency.
    pub saved_minor: i64,
    /// The goal a saving plan belongs to, or empty.
    pub goal_id: String,
}

/// One change to a loan's annual rate.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct LoanRateRevision {
    /// The first period (1-based) the new rate applies to.
    pub from_period: i64,
    /// Annual interest rate in basis points (490 = 4.9%).
    pub annual_rate_bps: i64,
}

/// One row of a loan's amortization schedule.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct LoanPayment {
    /// The period, 0-based.
    pub sequence: i64,
    /// The day the payment is due.
    pub scheduled_on: String,
    /// Principal plus interest.
    pub payment_minor: i64,
    /// The part that reduces the loan.
    pub principal_minor: i64,
    /// The part that is interest expense.
    pub interest_minor: i64,
    /// The remaining principal after this payment.
    pub balance_minor: i64,
    /// The annual rate in basis points used for this period.
    pub annual_rate_bps: i64,
    /// `posted`, `skipped` or `planned`.
    pub status: String,
}

/// One due occurrence waiting for review.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PlanOccurrence {
    /// The deterministic occurrence id.
    pub id: String,
    /// The plan it belongs to.
    pub plan_id: String,
    /// The plan's name.
    pub plan_name: String,
    /// The occurrence's day.
    pub scheduled_on: String,
    /// `expense`, `income` or `transfer`.
    pub kind: String,
    /// Amount in minor units.
    pub amount_minor: i64,
    /// ISO currency code.
    pub currency: String,
    /// Decimal places for `amount_minor`.
    pub scale: i64,
    /// `planned`, `posted` or `skipped`.
    pub status: String,
}

/// What catching up on due plans did, and what still needs review.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PlanDue {
    /// Occurrences posted automatically by this call.
    pub auto_posted: i64,
    /// Due occurrences in total that wait for review.
    pub review_count: i64,
    /// The first ones waiting for review, oldest first.
    pub review: Vec<PlanOccurrence>,
    /// A human-readable summary.
    pub message: String,
    /// The ledger after any automatic posting.
    pub snapshot: Snapshot,
}

/// A credit card's current statement, derived from its account postings.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CreditCardBill {
    /// The credit card account.
    pub account_id: String,
    /// The account's name.
    pub account_name: String,
    /// ISO currency code.
    pub currency: String,
    /// Decimal places for the amounts.
    pub scale: i64,
    /// The latest statement day on or before today.
    pub statement_on: String,
    /// When the billed amount is due.
    pub due_on: String,
    /// The last day of the grace period.
    pub grace_until: String,
    /// Spending in the statement cycle, as a positive amount due.
    pub billed_minor: i64,
    /// Spending after the statement day, as a positive amount.
    pub unbilled_minor: i64,
    /// Repayments made after the statement day.
    pub paid_minor: i64,
    /// Billed minus paid, never below zero.
    pub remaining_minor: i64,
    /// The card's current signed balance (negative while owed).
    pub balance_minor: i64,
    /// `无账单`, `待还`, `已到期`, `已过宽限期`, or `已还`.
    pub status: String,
}

/// One budget target and its actual spending for the period.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct BudgetTarget {
    /// `total`, `category` or `group`.
    pub scope: String,
    /// The category or account group id; empty for `total`.
    pub target_id: String,
    /// The category or group name, or `全部支出`.
    pub name: String,
    /// The target in the book's base currency.
    pub amount_minor: i64,
    /// Unused budget carried in from the previous period.
    pub carry_minor: i64,
    /// Spending derived from the period's postings.
    pub actual_minor: i64,
    /// Effective budget minus actual, clamped at zero.
    pub remaining_minor: i64,
    /// Actual as a rounded percentage of the effective budget.
    pub used_percent: i64,
    /// `normal`, `warning` (a threshold crossed) or `over`.
    pub state: String,
    /// The book's base currency.
    pub currency: String,
    /// Decimal places for the amounts.
    pub scale: i64,
    /// Whether a posting in this target had no FX rate and was excluded.
    pub missing_fx: bool,
}

/// A budget for one concrete period. Actuals are derived, never stored.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Budget {
    /// Stable id.
    pub id: String,
    /// What the user calls it.
    pub name: String,
    /// `month`, `quarter` or `year`.
    pub period: String,
    /// `2026-01`, `2026-Q1` or `2026`.
    pub period_key: String,
    /// The period's first day.
    pub period_start: String,
    /// The day after the period's last day.
    pub period_end: String,
    /// Whether unused amounts carry into the next period's matching budget.
    pub rollover: bool,
    /// Percentages at which the budget changes state.
    pub alert_thresholds: Vec<i64>,
    /// Targets and their derived actuals.
    pub targets: Vec<BudgetTarget>,
    /// Sum of effective targets.
    pub total_budget_minor: i64,
    /// Sum of actual spending.
    pub total_actual_minor: i64,
    /// Sum of remaining amounts.
    pub total_remaining_minor: i64,
    /// Whether any target has an unconverted amount.
    pub missing_fx: bool,
    /// The book's base currency.
    pub currency: String,
    /// Decimal places for the amounts.
    pub scale: i64,
}

/// A tradable instrument. Identity is ticker + MIC + type.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Instrument {
    /// Stable id.
    pub id: String,
    /// The exchange ticker.
    pub ticker: String,
    /// The unit the account actually owns. For crypto this is the ticker
    /// itself, independent of any quote or cost currency.
    pub asset_unit: String,
    /// ISO 10383 market identifier code, or empty.
    pub mic: String,
    /// What the user calls it.
    pub name: String,
    /// The industry the user put it in, or empty.
    pub sector: String,
    /// The region the user put it in, or empty.
    pub region: String,
    /// `stock`, `etf`, `fund`, `crypto`, `option` or `bond`.
    pub instrument_type: String,
    /// Units of the underlying represented by one unit, e.g. 100 for an
    /// option contract. Non-derivatives use 1.
    pub multiplier: i64,
    /// The underlying instrument of an option, or empty.
    pub underlying_instrument_id: String,
    /// `call` or `put` for an option, or empty.
    pub option_kind: String,
    /// Option strike per underlying unit, or 0.
    pub strike_minor: i64,
    /// Option expiry day, or empty.
    pub expiry_on: String,
    /// Face value per bond unit, or 0.
    pub face_value_minor: i64,
    /// Annual coupon in basis points, or 0.
    pub coupon_rate_bps: i64,
    /// Coupon payments per year, or 0.
    pub coupon_frequency: i64,
    /// Bond maturity day, or empty.
    pub maturity_on: String,
    /// The stock a convertible bond converts into, or empty.
    pub conversion_instrument_id: String,
    /// Conversion units of stock per bond unit.
    pub conversion_ratio_num: i64,
    /// Conversion denominator.
    pub conversion_ratio_den: i64,
    /// The price currency.
    pub currency: String,
    /// Decimal places of the price currency.
    pub scale: i64,
    pub previous_price_scaled: i64,
    /// The latest unit price scaled by 1e8, or 0 when none is known.
    pub price_scaled: i64,
    /// The latest price's currency, or empty.
    pub price_currency: String,
    /// The latest price's decimal places.
    pub price_scale: i64,
    /// The day of the latest price, or empty.
    pub price_on: String,
    /// `manual` (in the book), `local` (device quote cache), `trade` (the
    /// latest buy or sell price, until a market price exists) or empty.
    pub price_source: String,
    /// Whether no usable price is known for this instrument.
    pub missing_price: bool,
}

/// A long position in one account and instrument, with WAC cost.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Holding {
    /// The investment account.
    pub account_id: String,
    /// That account's name.
    pub account_name: String,
    /// The instrument.
    pub instrument_id: String,
    /// The exchange ticker.
    pub ticker: String,
    /// The unit of quantity held, normally the ticker itself.
    pub asset_unit: String,
    /// The instrument's name.
    pub name: String,
    /// `stock`, `etf`, `fund`, `crypto`, `option` or `bond`.
    pub instrument_type: String,
    /// The instrument's price currency.
    pub currency: String,
    /// Decimal places of the price currency.
    pub scale: i64,
    /// Signed units scaled by 1e8; negative for a short position.
    pub quantity_scaled: i64,
    /// Whether the position is short.
    pub short: bool,
    /// Units of the underlying represented by one unit, e.g. 100 for options.
    pub multiplier: i64,
    /// Weighted-average cost per unit scaled by 1e8, or 0.
    pub wac_scaled: i64,
    /// Remaining cost basis in minor units.
    pub cost_minor: i64,
    /// Currency used by the acquisition lots after valuation normalization.
    /// It is independent from the asset unit and the current quote currency.
    pub cost_currency: String,
    pub cost_scale: i64,
    /// The settlement currency of the latest acquisition lot when it is
    /// unambiguous. `MULTI` means the position has lots acquired with more
    /// than one settlement currency.
    pub settlement_currency: String,
    /// `wac`, `fifo`, `lifo` or `hifo`; the account's cost-basis method.
    pub cost_basis: String,
    /// The valuation price scaled by 1e8, or 0.
    pub price_scaled: i64,
    /// The price's currency, or empty.
    pub price_currency: String,
    /// The price's decimal places.
    pub price_scale: i64,
    /// The day of the price, or empty.
    pub price_on: String,
    /// `manual`, `local`, `trade` or empty.
    pub price_source: String,
    /// Quantity times price, in the instrument currency.
    pub market_value_minor: i64,
    /// Market value converted to the book's base currency.
    pub market_value_base_minor: i64,
    /// Market value minus remaining cost, in the instrument currency.
    pub unrealized_minor: i64,
    /// Whether the position has no usable price.
    pub missing_price: bool,
    /// Whether the market value has no FX rate to the base currency.
    pub missing_fx: bool,
    /// The account's chosen display/quote cryptocurrency ticker, or empty.
    pub quote_crypto: String,
    /// Unit price in `quote_crypto` scaled by 1e8, or 0.
    pub quote_price_scaled: i64,
    /// Holding value in `quote_crypto` scaled by 1e8, or 0.
    pub quote_value_scaled: i64,
}

/// Book-wide fiat conversion ratio for one cryptocurrency ticker (e.g. `1 USDT = 1 USD`).
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CryptoFiatRate {
    /// Uppercase cryptocurrency ticker, e.g. `USDT`, `USDC`, `BTC`.
    pub ticker: String,
    /// Fiat currency code, e.g. `USD`, `CNY`.
    pub currency: String,
    /// Decimal places of `currency`.
    pub scale: i64,
    /// Fiat units per 1 unit of `ticker`, scaled by 1e8.
    pub rate_scaled: i64,
    /// Calendar day this ratio was updated (`YYYY-MM-DD`).
    pub updated_on: String,
}

/// Latest trading-pair quote (`base_ticker / quote_ticker`) from manual input,
/// exchange public ticker cache, or trades.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PairPrice {
    /// Base cryptocurrency ticker, e.g. `BTC`.
    pub base_ticker: String,
    /// Quote cryptocurrency ticker, e.g. `USDT` or `BTC`.
    pub quote_ticker: String,
    /// Public exchange source for a device-local quote. Empty for manual and trade prices.
    pub exchange: String,
    /// Quote units per 1 unit of base, scaled by 1e8.
    pub price_scaled: i64,
    /// Calendar day of the quote (`YYYY-MM-DD`).
    pub occurred_on: String,
    /// `manual`, `local`, or `trade`.
    pub source: String,
}

/// One remaining acquisition lot. A sell consumes lots according to the
/// account's cost-basis method; `transaction_id` points at the buy (or
/// reinvestment) that created the lot.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Lot {
    /// The investment account.
    pub account_id: String,
    /// The instrument.
    pub instrument_id: String,
    /// The buy or reinvestment transaction that opened this lot, or a
    /// corporate action for a bonus/rights lot.
    pub transaction_id: String,
    /// The day the lot was acquired.
    pub acquired_on: String,
    /// Units the lot originally held, scaled by 1e8.
    pub quantity_scaled: i64,
    /// Units still held, scaled by 1e8.
    pub remaining_scaled: i64,
    /// Cost of the original units in minor units.
    pub cost_minor: i64,
    /// Cost still attached to the remaining units.
    pub remaining_cost_minor: i64,
    /// Acquisition price per unit scaled by 1e8.
    pub price_scaled: i64,
    /// The instrument's currency.
    pub currency: String,
    /// Currency used to settle the acquisition that opened this lot.
    pub settlement_currency: String,
    /// Currency used to store the lot's normalized cost.
    pub cost_currency: String,
}

/// Performance of one investment account over its daily valuation window.
/// Missing prices or FX rates produce partial results with explicit flags;
/// foreign values are never converted at 1:1.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct AccountPerformance {
    /// The investment account.
    pub account_id: String,
    /// That account's name.
    pub account_name: String,
    /// The base currency the ratios and values use.
    pub currency: String,
    /// Decimal places of the base currency.
    pub scale: i64,
    /// First valuation day.
    pub start_on: String,
    /// Last valuation day.
    pub end_on: String,
    /// Calendar days in the window.
    pub days: i64,
    /// Days with enough data to form a return.
    pub observations: i64,
    /// Base-currency value on the first day.
    pub start_value_minor: i64,
    /// Base-currency value on the last day.
    pub end_value_minor: i64,
    /// External contributions minus withdrawals over the window. Holdings that
    /// came or went without cash count at their market value.
    pub net_flow_minor: i64,
    /// Time-weighted return.
    pub twr: f64,
    /// TWR annualized over the window.
    pub annualized_return: f64,
    /// Money-weighted annual return.
    pub irr: f64,
    /// Largest peak-to-trough fall of the TWR index.
    pub max_drawdown: f64,
    /// Annualized standard deviation of daily returns.
    pub volatility: f64,
    /// Return from asset prices with FX held at the window start.
    pub asset_return: f64,
    /// The FX contribution: total / asset - 1.
    pub fx_return: f64,
    /// The selected benchmark instrument, or empty.
    pub benchmark_instrument_id: String,
    /// The benchmark's ticker and name, or empty.
    pub benchmark_name: String,
    /// Benchmark price return in the base currency.
    pub benchmark_return: f64,
    /// TWR minus benchmark return.
    pub excess_return: f64,
    /// Whether an IRR could be solved.
    pub has_irr: bool,
    /// Whether a benchmark return could be computed.
    pub has_benchmark: bool,
    /// Whether any valuation used incomplete data.
    pub partial: bool,
    /// Whether a held position had no price on some day.
    pub missing_prices: bool,
    /// Whether a currency had no FX rate on some day.
    pub missing_fx: bool,
    /// Whether a rate before the first recorded history point was estimated
    /// from the latest rate.
    pub estimated_fx: bool,
    /// The cumulative return path, sampled to at most 180 days with the first
    /// and last day always kept.
    pub series: Vec<PerformancePoint>,
}

/// One sampled day of an account's cumulative return.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PerformancePoint {
    /// Local calendar day, `YYYY-MM-DD`.
    pub day: String,
    /// Whether every position had a price (market or trade) this day; an
    /// unpriced day is a gap in the return path.
    pub priced: bool,
    /// Time-weighted return from the window start to this day.
    pub twr: f64,
    /// Base-currency account value that day.
    pub value_minor: i64,
    /// What was paid in minus what was taken out up to this day, in the base
    /// currency, with holdings that came without cash at their cost. A window
    /// that starts later counts its first value as paid in.
    pub net_invested_minor: i64,
    /// Benchmark price return from the window start to this day.
    pub benchmark_return: f64,
    /// Whether the benchmark had a price and FX rate on this day.
    pub has_benchmark: bool,
}

/// The prices one instrument had over time.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PriceHistory {
    /// The currency of every point.
    pub currency: String,
    /// Oldest first; days without a price are absent.
    pub points: Vec<PriceHistoryPoint>,
}

/// One day's price, adjusted for the splits recorded after it.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PriceHistoryPoint {
    /// Local calendar day, `YYYY-MM-DD`.
    pub day: String,
    /// Unit price scaled by 1e8.
    pub price_scaled: i64,
    /// `manual`, `local`, `trade` or `history` (a cached daily close).
    pub source: String,
}

/// The target weights of the whole investment portfolio, cash included.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct AllocationTargets {
    /// `type` (instrument types) or `instrument`.
    pub dimension: String,
    /// How far a weight may drift before it is out of range, in basis points.
    pub tolerance_bps: i64,
    /// The weights, adding up to 10000; empty when no target is set.
    pub targets: Vec<AllocationTarget>,
}

/// One target weight.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct AllocationTarget {
    /// An instrument type or instrument id, or `cash`.
    pub id: String,
    /// The weight in basis points.
    pub weight_bps: i64,
}

/// One day's closing balance-sheet totals in the book's base currency.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct NetWorthPoint {
    /// Local calendar day, `YYYY-MM-DD`.
    pub day: String,
    /// Positive balances plus positive holdings.
    pub assets_minor: i64,
    /// Negative balances and short holdings, as a positive number.
    pub liabilities_minor: i64,
    /// Assets minus liabilities.
    pub net_worth_minor: i64,
}

/// How the net worth changed over a report window. `investment_pnl`,
/// `fx_minor`, `net_flow_minor` and `other_minor` add up to `change_minor`;
/// `asset_change_minor` and `liability_change_minor` break out the two sides
/// of the balance sheet for context.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct NetWorthAttribution {
    /// The base currency all amounts use.
    pub currency: String,
    /// Decimal places for the amounts.
    pub scale: i64,
    /// Net worth at the day before the window started.
    pub start_minor: i64,
    /// Net worth at the window's last day.
    pub end_minor: i64,
    /// `end_minor - start_minor`.
    pub change_minor: i64,
    /// Assets at the end minus assets at the start.
    pub asset_change_minor: i64,
    /// Liabilities at the end minus liabilities at the start.
    pub liability_change_minor: i64,
    /// Investment value change not explained by external flows or FX.
    pub investment_pnl_minor: i64,
    /// The FX effect on end-of-window cash and holdings.
    pub fx_minor: i64,
    /// Opening balances, cross-book legs, synced holdings at their market value
    /// and other external cash in/out.
    pub net_flow_minor: i64,
    /// The rest: operating income/expense, valuations and adjustments.
    pub other_minor: i64,
    /// Whether a holding had no price on a valued day.
    pub missing_prices: bool,
    /// Whether a currency had no FX rate on a valued day.
    pub missing_fx: bool,
    /// Whether a rate before the first history point was estimated from the
    /// latest rate.
    pub estimated_fx: bool,
}

/// A net-worth series and its attribution over one window.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct NetWorthReport {
    /// The base currency all amounts use.
    pub currency: String,
    /// Decimal places for the amounts.
    pub scale: i64,
    /// First day with data in the series, or empty.
    pub start_on: String,
    /// Last valued day.
    pub end_on: String,
    /// Daily closing points, at most 3650 days.
    pub points: Vec<NetWorthPoint>,
    /// How net worth moved over the requested window.
    pub attribution: NetWorthAttribution,
    /// Whether any point lacked a price.
    pub missing_prices: bool,
    /// Whether any point lacked an FX rate.
    pub missing_fx: bool,
    /// Whether any point estimated an FX rate from the latest one.
    pub estimated_fx: bool,
}

/// A savings goal and its derived progress. Goals never post transactions or
/// change account ownership; every number is derived from linked balances.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Goal {
    /// Stable id.
    pub id: String,
    /// `retirement`, `education`, `wedding`, `home`, `car` or `custom`.
    pub goal_type: String,
    /// What the user calls it.
    pub name: String,
    /// Free-form note, or empty.
    pub note: String,
    /// The goal's currency.
    pub currency: String,
    /// Decimal places for the goal's amounts.
    pub scale: i64,
    /// The target in today's purchasing power, in the goal's currency.
    pub target_minor: i64,
    /// `real` (today's purchasing power) or `nominal` (the target date's money).
    pub amount_mode: String,
    /// The day the goal should be reached.
    pub target_on: String,
    /// Linked asset accounts in this book.
    pub linked_account_ids: Vec<String>,
    /// Linked account groups ("portfolios") in this book.
    pub linked_group_ids: Vec<String>,
    /// Linked saving plans; their saving account counts once.
    pub linked_saving_plan_ids: Vec<String>,
    /// A manual monthly contribution in the goal's currency.
    pub monthly_contribution_minor: i64,
    /// Annual expected return in basis points (600 = 6%).
    pub expected_return_bps: i64,
    /// Annual inflation in basis points (250 = 2.5%).
    pub inflation_bps: i64,
    /// `active`, `completed` or `archived`.
    pub status: String,
    /// The day the user completed it, or empty.
    pub completed_on: String,
    /// Current linked value in today's purchasing power.
    pub current_minor: i64,
    /// The target expressed in today's purchasing power.
    pub target_real_minor: i64,
    /// Current value expressed in the target date's money.
    pub current_nominal_minor: i64,
    /// The target expressed in the target date's money.
    pub target_nominal_minor: i64,
    /// Current divided by target, as a rounded percentage.
    pub progress_percent: i64,
    /// Planned monthly contributions from linked plans and the manual amount.
    pub planned_monthly_minor: i64,
    /// Monthly contribution needed to reach the target, in today's money.
    pub required_monthly_minor: i64,
    /// The part of the required contribution that is not planned.
    pub monthly_gap_minor: i64,
    /// The monthly gap expressed in the target date's money.
    pub monthly_gap_nominal_minor: i64,
    /// Whole months left until the target date; 0 once it has passed.
    pub months_left: i64,
    /// `on_track`, `at_risk`, `off_track`, `completed` or `archived`.
    pub state: String,
    /// Whether a linked balance or contribution had no FX rate.
    pub missing_fx: bool,
    /// Whether a linked holding had no price.
    pub missing_prices: bool,
}

/// One recurring retirement income, in today's purchasing power.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct FireIncomeStream {
    /// Stable id inside the plan.
    pub id: String,
    /// What the user calls it.
    pub name: String,
    /// `pension`, `rental`, `part_time`, `annuity` or `other`.
    pub stream_type: String,
    /// Annual amount in the book's base currency.
    pub annual_amount_minor: i64,
    /// The age it starts.
    pub start_age: i64,
    /// The last age it pays, or 0 for life.
    pub end_age: i64,
    /// Whether the amount grows with inflation.
    pub inflation_adjusted: bool,
    /// Whether the effective tax rate applies to it.
    pub taxable: bool,
}

/// One point on the way to the FI target.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct FireMilestone {
    /// 25, 50, 75 or 100.
    pub percent: i64,
    /// The milestone amount in today's purchasing power.
    pub target_minor: i64,
    /// The milestone amount at retirement.
    pub target_nominal_minor: i64,
    /// Whether the current liquid portfolio already covers it.
    pub reached: bool,
    /// The day it was reached, or empty.
    pub reached_on: String,
    /// The projected day at the planned contribution rate, or empty when the
    /// milestone is not reached before retirement.
    pub projected_on: String,
}

/// Lean, Standard or Fat retirement spending scenario.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct FireScenario {
    /// `lean`, `standard` or `fat`.
    pub id: String,
    /// What the user sees.
    pub name: String,
    /// Share of the standard retirement spending.
    pub percent: i64,
    /// Annual retirement spending in today's purchasing power.
    pub annual_spending_minor: i64,
    /// The same spending at retirement.
    pub annual_spending_nominal_minor: i64,
    /// Spending divided by the withdrawal rate.
    pub fi_target_minor: i64,
    /// The same target at retirement.
    pub fi_target_nominal_minor: i64,
    /// Projected withdrawal plus income over the scenario spending.
    pub coverage_percent: i64,
    /// Whether coverage reaches 100%.
    pub on_track: bool,
}

/// A FIRE plan embedded in a retirement goal. All inputs are in today's
/// purchasing power; the nominal fields only convert them to retirement money.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct FirePlan {
    /// The retirement goal it belongs to.
    pub goal_id: String,
    /// That goal's name.
    pub goal_name: String,
    /// The book's base currency; FIRE always reports in it.
    pub currency: String,
    /// Decimal places for the plan's amounts.
    pub scale: i64,
    /// The user's birth year.
    pub birth_year: i64,
    /// The age contributions stop.
    pub retirement_age: i64,
    /// The age the plan stops.
    pub end_age: i64,
    /// Whole years since the birth year.
    pub current_age: i64,
    /// Standard annual retirement spending in today's purchasing power.
    pub retirement_spending_minor: i64,
    /// Current annual spending, or 0.
    pub current_spending_minor: i64,
    /// Annual expected nominal return in basis points.
    pub expected_return_bps: i64,
    /// Annual inflation in basis points.
    pub inflation_bps: i64,
    /// Annual return volatility in basis points, used by Risk Lab.
    pub volatility_bps: i64,
    /// Annual fee in basis points, deducted from the return.
    pub fee_bps: i64,
    /// Effective tax rate on taxable income and withdrawals.
    pub effective_tax_bps: i64,
    /// Safe withdrawal rate in basis points.
    pub withdrawal_bps: i64,
    /// Lean spending as a percentage of standard.
    pub lean_percent: i64,
    /// Fat spending as a percentage of standard.
    pub fat_percent: i64,
    /// Retirement income streams.
    pub income_streams: Vec<FireIncomeStream>,
    /// Liquid linked value: investments, savings, cash and bank accounts.
    pub current_liquid_minor: i64,
    /// Linked property, vehicles and collectibles, excluded from FIRE.
    pub current_illiquid_minor: i64,
    /// Standard spending divided by the withdrawal rate.
    pub fi_target_minor: i64,
    /// The FI target in retirement money.
    pub fi_target_nominal_minor: i64,
    /// FI target after guaranteed retirement income, in today's money.
    pub net_fi_target_minor: i64,
    /// Today's amount that grows to the FI target by retirement.
    pub coast_fi_minor: i64,
    /// Coast FI in retirement money.
    pub coast_fi_nominal_minor: i64,
    /// After-tax annual income at retirement, in today's money.
    pub guaranteed_income_minor: i64,
    /// The same income at retirement.
    pub guaranteed_income_nominal_minor: i64,
    /// Linked liquid portfolio projected to retirement, in today's money.
    pub projected_portfolio_minor: i64,
    /// The same portfolio at retirement.
    pub projected_portfolio_nominal_minor: i64,
    /// Projected withdrawal plus guaranteed income over standard spending.
    pub coverage_percent: i64,
    /// Monthly contribution needed for the FI target, in today's money.
    pub required_monthly_minor: i64,
    /// Contributions already planned through the goal, in today's money.
    pub planned_monthly_minor: i64,
    /// The part of the required contribution that is not planned.
    pub monthly_gap_minor: i64,
    /// The monthly gap at retirement.
    pub monthly_gap_nominal_minor: i64,
    /// `on_track`, `at_risk` or `off_track`, by retirement coverage.
    pub state: String,
    /// Lean, Standard and Fat scenarios.
    pub scenarios: Vec<FireScenario>,
    /// 25%, 50%, 75% and 100% of the FI target.
    pub milestones: Vec<FireMilestone>,
    /// Whether a linked balance or contribution had no FX rate.
    pub missing_fx: bool,
    /// Whether a linked holding had no price.
    pub missing_prices: bool,
}

/// Terminal and yearly portfolio percentiles from a Monte Carlo run.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct RiskPercentiles {
    /// 10th percentile.
    pub p10: i64,
    /// 25th percentile.
    pub p25: i64,
    /// 50th percentile (median).
    pub p50: i64,
    /// 75th percentile.
    pub p75: i64,
    /// 90th percentile.
    pub p90: i64,
}

/// One age's portfolio percentile band.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct RiskBand {
    /// The age at the end of this year.
    pub age: i64,
    /// Whether withdrawals have started.
    pub retirement: bool,
    /// 10th percentile in nominal money.
    pub p10: i64,
    /// 25th percentile in nominal money.
    pub p25: i64,
    /// Median in nominal money.
    pub p50: i64,
    /// 75th percentile in nominal money.
    pub p75: i64,
    /// 90th percentile in nominal money.
    pub p90: i64,
}

/// One deterministic stress scenario.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct RiskStressScenario {
    /// `base`, `crash_year_1`, `crash_year_5`, `double_crash`,
    /// `lost_decade` or `after_fee`.
    pub id: String,
    /// What the user sees.
    pub name: String,
    /// Whether the portfolio survived to the end age.
    pub success: bool,
    /// Terminal portfolio in nominal money; 0 after depletion.
    pub terminal_minor: i64,
    /// The age the portfolio ran out, or 0 when it survived.
    pub depletion_age: i64,
}

/// One side of the sequence-of-returns comparison.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct RiskSorrSide {
    /// Share of paths that survived, as a rounded percentage.
    pub success_percent: i64,
    /// Median terminal portfolio in nominal money.
    pub median_terminal_minor: i64,
    /// The median portfolio of each year, for the same ages as the report's
    /// `bands`.
    pub path: Vec<i64>,
}

/// Early versus late crash sequence risk.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct RiskSorr {
    /// A -30% return in the first retirement year.
    pub early: RiskSorrSide,
    /// A -30% return in the fifth retirement year.
    pub late: RiskSorrSide,
    /// Early minus late success, in percentage points.
    pub delta_success: i64,
    /// Early minus late median terminal portfolio.
    pub delta_median_minor: i64,
}

/// One cell of the sensitivity grid.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct RiskSensitivityCell {
    /// Zero-based column in the grid.
    pub column: i64,
    /// The column's value, as a short label.
    pub label: String,
    /// Share of paths that survived, as a rounded percentage.
    pub success_percent: i64,
    /// Whether this is the user's baseline cell.
    pub baseline: bool,
}

/// One row of the sensitivity grid.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct RiskSensitivityRow {
    /// Zero-based row in the grid.
    pub index: i64,
    /// The row's value, as a short label.
    pub label: String,
    /// Five cells, one per column.
    pub cells: Vec<RiskSensitivityCell>,
}

/// A 5x5 success-rate grid around the plan's assumptions.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct RiskSensitivity {
    /// `return_spending` or `inflation_withdrawal`.
    pub mode: String,
    /// The five column values, as short labels.
    pub column_labels: Vec<String>,
    /// Five rows, each with five cells.
    pub rows: Vec<RiskSensitivityRow>,
}

/// A reproducible Risk Lab result. It is a pure calculation: nothing here is
/// written to the Book, and the UI may cache it on this install only.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct RiskLabReport {
    /// A hash of every assumption except the nonce.
    pub input_hash: String,
    /// The exact seed derived from the hash and nonce.
    pub seed: String,
    /// The local nonce used for this run.
    pub nonce: i64,
    /// Monte Carlo paths, normally 10,000.
    pub paths: i64,
    /// Wall-clock time of the whole run.
    pub elapsed_ms: i64,
    /// The age at the start of the projection.
    pub current_age: i64,
    /// The age contributions stop.
    pub retirement_age: i64,
    /// The age the projection stops.
    pub end_age: i64,
    /// The FI target shown on the fan chart, in nominal money.
    pub fi_target_minor: i64,
    /// Share of Monte Carlo paths that survived, as a rounded percentage.
    pub success_percent: i64,
    /// Terminal portfolio percentiles in nominal money.
    pub terminal: RiskPercentiles,
    /// Yearly percentile bands from the start age to the end age.
    pub bands: Vec<RiskBand>,
    /// Base, crash, lost-decade and after-fee scenarios.
    pub stress: Vec<RiskStressScenario>,
    /// Early versus late crash comparison.
    pub sorr: RiskSorr,
    /// 5x5 success-rate grid.
    pub sensitivity: RiskSensitivity,
    /// Missing-data and assumption hints.
    pub warnings: Vec<String>,
}

/// A record read from one payment page, before the user confirms it.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CaptureCandidate {
    /// `expense` or `income`.
    pub kind: String,
    /// The amount in minor units.
    pub amount_minor: i64,
    /// The currency the page shows, normally CNY.
    pub currency: String,
    /// The merchant or payee the page names, empty when it names none.
    pub merchant: String,
    /// The local day of the snapshot, empty when it has none.
    pub occurred_on: String,
    /// A local category hint, empty when no keyword matched.
    pub category_hint: String,
    /// A payment-method hint such as 零钱 or 信用卡, not a ledger account.
    pub payment_hint: String,
    /// The receipt or order number the page shows, when it does.
    pub order_id: String,
    /// A description pre-filled for the confirmation form.
    pub description: String,
}

/// What an app-lock PIN leaves on this install: a salt, a verifier and the
/// local data key wrapped under the PIN. None of it reveals the PIN.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PinSetup {
    /// The per-install Argon2id salt, base64.
    pub salt: String,
    /// An AES-GCM envelope a correct PIN opens.
    pub verifier: String,
    /// The 32-byte local data key, base64, wrapped under the PIN.
    pub wrapped_key: String,
}

/// The deterministic result of reading one accessibility snapshot. It is local
/// data: nothing here is written to the Book or sent anywhere automatically.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CaptureParse {
    /// The candidate, or none when the page is not a payment or is a refund.
    pub candidate: Option<CaptureCandidate>,
    /// Local-rule confidence, from 0 to 99.
    pub confidence: i64,
    /// Whether the user's own AI may read this page.
    pub needs_cloud: bool,
    /// Why the AI is needed, empty when it is not.
    pub cloud_reason: String,
    /// A stable key for de-duplicating repeated reads of one page.
    pub fingerprint: String,
    /// The source package the snapshot came from.
    pub source_package: String,
    /// The source app's display name, empty for unknown packages.
    pub source_name: String,
    /// The local template that matched, or `ai.read`.
    pub template: String,
    /// The lines that supported the result, for the confirmation card.
    pub evidence: Vec<String>,
    /// What the user should check or what the rules could not read.
    pub warnings: Vec<String>,
}

/// A request for the user's own AI, built only for unknown or
/// low-confidence pages.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CaptureCloudRequest {
    /// Whether the request may be sent; always true when it is returned.
    pub allowed: bool,
    /// Why the local rules asked for help.
    pub reason: String,
    /// Instructions for the helper.
    pub system_prompt: String,
    /// The page text and the JSON schema, as a JSON string.
    pub payload_json: String,
    /// The output schema alone, as a JSON string.
    pub schema_json: String,
}

/// One problem the data health check found, with a suggested repair.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct HealthIssue {
    /// Stable id derived from the category and subject.
    pub id: String,
    /// `reference`, `balance`, `fx`, `price` or `acl`.
    pub category: String,
    /// `error` or `warning`.
    pub severity: String,
    /// What is wrong, in one line.
    pub title: String,
    /// The affected ids, amounts and dates.
    pub detail: String,
    /// What the user can do about it.
    pub suggestion: String,
    /// The book the issue belongs to.
    pub book_id: String,
}

/// The result of one data health check over the active book.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct HealthReport {
    /// The day the check ran, `YYYY-MM-DD`.
    pub checked_at: String,
    /// The book that was checked.
    pub book_id: String,
    /// Every issue, errors first.
    pub issues: Vec<HealthIssue>,
    /// Number of `error` issues.
    pub errors: i64,
    /// Number of `warning` issues.
    pub warnings: i64,
    /// Whether no issue was found.
    pub healthy: bool,
}

/// What a member gets after asking to leave a shared book.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct LeaveReceipt {
    /// A signed request the Owner can paste into their install.
    pub request: String,
    /// The ledger after this device's copy has been removed.
    pub snapshot: Snapshot,
}

/// What the Owner gets back after deleting a book: the signed tombstone
/// package and the remaining ledger.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct DeleteBookReceipt {
    /// Sync package containing the ACL revision that signs the deletion.
    pub tombstone: String,
    /// The ledger after the local copy has been removed.
    pub snapshot: Snapshot,
}

#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Snapshot {
    /// The active book.
    pub book_id: String,
    /// The book's display name.
    pub book_name: String,
    /// Every book this install holds, active first.
    pub books: Vec<BookSummary>,
    /// The local device that opens this snapshot.
    pub device_id: String,
    /// The book's base currency.
    pub base_currency: String,
    /// Decimal places of the base currency.
    pub base_scale: i64,
    /// Currencies the book knows.
    pub currencies: Vec<Currency>,
    /// Accounts with their derived currency buckets.
    pub accounts: Vec<Account>,
    /// Account groups, in display order.
    pub groups: Vec<AccountGroup>,
    /// Events entries can belong to, latest first.
    pub events: Vec<Event>,
    /// Investment accounts looked at together, by name.
    pub portfolios: Vec<Portfolio>,
    /// The latest rate of each currency pair.
    pub fx_rates: Vec<FxRate>,
    /// Book-wide fiat conversion ratios for benchmark cryptocurrencies.
    pub crypto_fiat_rates: Vec<CryptoFiatRate>,
    /// Latest trading-pair prices (`base/quote`) across manual, exchange and trade sources.
    pub pair_prices: Vec<PairPrice>,
    /// Categories with the totals derived from their postings.
    pub categories: Vec<Category>,
    /// Transactions, newest first.
    pub transactions: Vec<Transaction>,
    /// Recurring plans, by name.
    pub plans: Vec<Plan>,
    /// Configured credit cards and their current statements.
    pub credit_cards: Vec<CreditCardBill>,
    /// Budgets with derived actual spending.
    pub budgets: Vec<Budget>,
    /// Savings goals with derived progress.
    pub goals: Vec<Goal>,
    /// FIRE plans, one per configured retirement goal.
    pub fire_plans: Vec<FirePlan>,
    /// Instruments the book can hold.
    pub instruments: Vec<Instrument>,
    /// Long positions derived from security postings.
    pub holdings: Vec<Holding>,
    /// Remaining acquisition lots behind the holdings.
    pub lots: Vec<Lot>,
    /// Per-account investment performance.
    pub performance: Vec<AccountPerformance>,
    /// The instrument compared against, or empty.
    pub benchmark_instrument_id: String,
    /// The investment portfolio's target weights.
    pub allocation_targets: AllocationTargets,
    /// Totals in the base currency.
    pub totals: Totals,
    /// The local profile and its device keys.
    pub identity: Identity,
    /// The signed access-control document and this device's role.
    pub acl: AclSummary,
    /// Owner actions recorded in the signed ACL, newest first.
    pub audit: Vec<AuditEntry>,
    /// Cross-book legs whose other book or other leg is missing.
    pub orphans: Vec<CrossBookOrphan>,
    /// Accounts of the other books, for the cross-book transfer form.
    pub other_accounts: Vec<BookAccounts>,
    /// Accepted signed commands, newest first.
    pub commands: Vec<CommandRecord>,
    /// Every change to the Book document, newest first.
    pub history: Vec<Version>,
    /// The optional relay's settings.
    pub relay: RelayStatus,
    /// `latest` in M0.
    pub version: String,
}

/// One book this install holds, for the switcher. The active book's role is
/// resolved from its ACL; the others use the Profile's cached summary.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct BookSummary {
    /// Stable book id.
    pub id: String,
    /// The book's display name.
    pub name: String,
    /// Base currency code.
    pub base_currency: String,
    /// This install's role in the book.
    pub role: String,
    /// Whether this is the book screens currently show.
    pub active: bool,
    /// When the book was last opened, `YYYY-MM-DD`.
    pub last_opened_at: String,
}

/// The local, account-free identity. The 24-word phrase is shown only until
/// the user confirms it has been backed up.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Identity {
    /// Stable id derived from the user root key.
    pub user_id: String,
    /// The device signing this install's commands.
    pub device_id: String,
    /// A human-readable name for the current device.
    pub device_name: String,
    /// The 24-word recovery code, or empty after backup confirmation.
    pub recovery_phrase: String,
    /// Whether the user has confirmed the recovery code.
    pub recovery_confirmed: bool,
    /// Every device this profile knows, active first.
    pub devices: Vec<Device>,
}

/// One device key known to the profile.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Device {
    /// Stable device id.
    pub id: String,
    /// The user this device belongs to.
    pub user_id: String,
    /// A human-readable name.
    pub name: String,
    /// `active` or `replaced`.
    pub status: String,
    /// Base64 SEC1 public key. Never the secret.
    pub public_key: String,
    /// Whether this install holds the secret and can sign with it.
    pub local: bool,
    /// When the device was registered.
    pub created_at: String,
    /// The time of its most recent accepted command, or empty.
    pub last_command_at: String,
    /// When a recovery retired it, or empty.
    pub replaced_at: String,
}

/// The signed ACL, flattened for screens: the current revision, this device's
/// role, and the members with their local device keys.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct AclSummary {
    /// The current signed ACL revision.
    pub rev: i64,
    /// This device's role: `owner`, `editor`, `viewer`, or `none`.
    pub role: String,
    /// The active encryption epoch.
    pub epoch: i64,
    /// The id of the active epoch key. Safe to show; the key itself never is.
    pub key_id: String,
    /// The user that owns the book.
    pub owner_user_id: String,
    /// Active members, owner first.
    pub members: Vec<AclMember>,
}

/// A cross-book transfer leg that cannot find its other half: the peer book
/// is gone, the peer leg was reversed, or the peer leg never arrived.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CrossBookOrphan {
    /// The local transaction that needs repair.
    pub transaction_id: String,
    /// The id both legs share.
    pub group_id: String,
    /// The other book's id.
    pub peer_book_id: String,
    /// What the user sees in the list.
    pub description: String,
    /// The local leg's amount in `currency` minor units.
    pub amount_minor: i64,
    /// The local leg's display currency.
    pub currency: String,
    /// Decimal places for `amount_minor`.
    pub scale: i64,
    /// The book the local leg lives in.
    pub book_id: String,
}

/// The accounts of a non-active book, so a cross-book transfer can name its
/// destination without opening that book first.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct BookAccounts {
    /// The book's id.
    pub book_id: String,
    /// The book's display name.
    pub book_name: String,
    /// Its visible accounts.
    pub accounts: Vec<BookAccount>,
}

/// One account of another book.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct BookAccount {
    /// Stable account id.
    pub id: String,
    /// Display name.
    pub name: String,
    /// Primary currency code.
    pub currency: String,
    /// Decimal places for amounts in that currency.
    pub scale: i64,
}

/// One signed record of a member, device, invite, role or epoch change.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct AuditEntry {
    /// The ACL revision that recorded it.
    pub rev: i64,
    /// `member_added`, `member_role_changed`, `member_revoked`,
    /// `device_added`, `device_revoked`, `invite_created`, `invite_revoked`,
    /// or `epoch_rotated`.
    pub action: String,
    /// The user that acted.
    pub actor_user_id: String,
    /// A display name for the actor, when the ACL knows one.
    pub actor_name: String,
    /// The device that signed the revision.
    pub actor_device_id: String,
    /// The affected member or device id, when there is one.
    pub target: String,
    /// A short human-readable detail, such as the role.
    pub detail: String,
    /// When the change was recorded.
    pub at: String,
}

/// One member of the book's ACL.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct AclMember {
    /// The member's stable user id.
    pub user_id: String,
    /// A display name.
    pub name: String,
    /// `owner`, `editor`, or `viewer`.
    pub role: String,
    /// `active` while the member can act.
    pub status: String,
    /// Devices the ACL accepts for this member.
    pub devices: Vec<AclMemberDevice>,
}

/// The direct-sync card's state: whether the node runs, the current
/// invitation and the other devices.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct SyncStatus {
    /// Whether this device can be reached on the LAN.
    pub running: bool,
    /// Whether a book here has other devices to sync with.
    pub paired: bool,
    /// The code to type on the device that joins, or empty.
    pub invite: String,
    /// Where that device finds this one if the code alone does not lead there.
    pub invite_address: String,
    /// `device`, `member`, `member-device`, or empty.
    pub invite_kind: String,
    /// The role the invitation grants, or empty.
    pub invite_role: String,
    /// The other devices of the books here, connected or not.
    pub peers: Vec<SyncPeer>,
    /// A human-readable state or error.
    pub message: String,
    /// What the relay is doing, or why it cannot be reached; empty while it is
    /// off or not needed.
    pub relay_message: String,
    /// Counts remote changes applied; the UI refreshes when it grows.
    pub received: i64,
    /// The transport in use, such as `LAN · libp2p`.
    pub transport: String,
}

/// The running local API.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct AgentServer {
    /// Names this server for `agent_next` and `agent_answer`.
    pub id: i64,
    /// The port it listens on.
    pub port: i64,
}

/// A tool an agent asks for through the local API.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct AgentCall {
    /// Names the call for `agent_answer`.
    pub id: i64,
    /// The tool's name.
    pub tool: String,
    /// Its arguments as JSON. They come from outside the app.
    pub arguments: String,
    /// What the client calls itself, or empty.
    pub client: String,
}

/// Which relay is used. What it is doing is in `SyncStatus`.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct RelayStatus {
    /// Whether the user turned the relay on.
    pub enabled: bool,
    /// `official`, `self-hosted`, or `custom`.
    pub provider: String,
    pub url: String,
}

/// What an invitation is for, read before joining anything.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct InvitePreview {
    /// `device`, `member`, or `member-device`.
    pub kind: String,
    /// The role the invitation grants: `owner`, `editor`, or `viewer`.
    pub role: String,
    /// The shared book's display name.
    pub book_name: String,
    /// When the invitation stops working, Unix seconds.
    pub expires_at: i64,
    /// Whether this install can join: its book is empty and matches.
    pub can_join: bool,
    /// A human-readable reason when `can_join` is false.
    pub message: String,
}

/// One peer of the direct-sync session.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct SyncPeer {
    /// The peer's device id.
    pub device_id: String,
    /// Its display name.
    pub name: String,
    /// Its network address, or empty while it is away.
    pub address: String,
    /// `incoming` when it connected here, `outgoing` when this device did, or
    /// empty while it is away.
    pub direction: String,
    /// Whether it is connected now.
    pub connected: bool,
}

/// One device certificate inside an ACL member.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct AclMemberDevice {
    /// Stable device id.
    pub id: String,
    /// The local profile's name for the device, when known.
    pub name: String,
    /// `active` or `replaced`.
    pub status: String,
    /// Whether this install holds the secret and can switch to it.
    pub local: bool,
}

/// One accepted command in the audit log.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct CommandRecord {
    /// The command id.
    pub id: String,
    /// The payload type, such as `post_expense`.
    pub kind: String,
    /// The device that signed it.
    pub device_id: String,
    /// The ACL revision the sender signed against.
    pub acl_rev: i64,
    /// The time the sender put in the envelope.
    pub issued_at: String,
}

/// An account and its derived balances. There is no stored balance field.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Account {
    /// Stable id.
    pub id: String,
    /// What the user calls it.
    pub name: String,
    /// `cash`, `bank`, `credit`, `loan`, `investment`, ...
    pub kind: String,
    /// Account type such as `wechat`, `phone` or `mortgage`.
    pub subtype: String,
    pub tax_treatment: String,
    /// The account's primary currency.
    pub primary_currency: String,
    /// Decimal places of the primary currency.
    pub primary_scale: i64,
    /// One bucket per currency that has postings.
    pub balances: Vec<Balance>,
    /// It keeps balances in several currencies (`currencies`); else only in
    /// its primary one.
    pub multi_currency: bool,
    /// The currencies it holds, its primary first.
    pub currencies: Vec<String>,
    /// `fixed`: entries are paid in the primary currency; `spend`: in the
    /// spend's currency when it holds it, the primary as the fallback.
    pub settle_mode: String,
    /// The currency a multi-currency account's total shows in; empty: the
    /// app's default.
    pub display_currency: String,
    /// Chosen display/quote cryptocurrency ticker for crypto valuation, or empty.
    pub display_crypto: String,
    /// A credit card's one limit, in the primary currency; 0: none.
    pub credit_limit_minor: i64,
    /// The group this account belongs to, or empty.
    pub group_id: String,
    /// The bank or card issuer it is held at, or empty.
    pub institution: String,
    /// The institution's website host, whose icon the account shows, or empty.
    pub website: String,
    /// Whether the account is archived.
    pub archived: bool,
    /// Whether the account is hidden from the home summary.
    pub hidden: bool,
    /// Whether assets, liabilities and net worth leave the account out.
    pub outside_net_worth: bool,
    /// A credit card's statement day (1-31), or 0 when not configured.
    pub statement_day: i64,
    /// A credit card's due day (1-31), or 0 when not configured.
    pub due_day: i64,
    /// Days after the due day before the bill is late, or 0.
    pub grace_days: i64,
    /// `wac` (default), `fifo`, `lifo` or `hifo` for investment accounts.
    pub cost_basis: String,
}

/// A currency the book can hold.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Currency {
    /// ISO code.
    pub code: String,
    /// Decimal places for amounts in this currency.
    pub scale: i64,
    /// The symbol to show before an amount.
    pub symbol: String,
}

/// A user-defined account group.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct AccountGroup {
    /// Stable id.
    pub id: String,
    /// What the user calls it.
    pub name: String,
}

/// What entries were spent on across categories, such as a trip.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Event {
    /// Stable id.
    pub id: String,
    /// What the user calls it.
    pub name: String,
    /// Its first day, `YYYY-MM-DD`, or empty.
    pub start_on: String,
    /// Its last day, or empty.
    pub end_on: String,
    /// No longer offered; its entries keep it.
    pub archived: bool,
}

/// Investment accounts looked at together.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Portfolio {
    /// Stable id.
    pub id: String,
    /// What the user calls it.
    pub name: String,
    /// The accounts in it.
    pub account_ids: Vec<String>,
}

/// One conversion rate, scaled by 100,000,000.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct FxRate {
    /// The currency being converted.
    pub from_currency: String,
    /// The currency it converts to.
    pub to_currency: String,
    /// `to` units per `from` unit, multiplied by 100,000,000.
    pub rate_scaled: i64,
    /// Decimal places for `rate_scaled`.
    pub scale: i64,
}

/// A category and the amount attributed to it by postings.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Category {
    /// Stable id.
    pub id: String,
    /// What the user calls it.
    pub name: String,
    /// `expense`, `income`, or `adjustment`.
    pub kind: String,
    /// The top-level category a subcategory belongs to; empty for a top-level one.
    pub parent_id: String,
    /// Whether it is no longer offered for new entries.
    pub archived: bool,
    /// The icon the user chose (a key of the app's set), or empty: by name.
    pub icon: String,
    /// The color the user chose, `#rrggbb`, or empty: its parent's, or the app's.
    pub color: String,
    /// Positive in the category's direction: spent for expense, earned for
    /// income. In `currency` minor units.
    pub total_minor: i64,
    /// The book's base currency.
    pub currency: String,
    /// Decimal places for `total_minor`.
    pub scale: i64,
    /// Whether a posting in this category has no FX rate and was excluded.
    pub missing_fx: bool,
}

/// One currency bucket of an account.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Balance {
    /// ISO currency code.
    pub currency: String,
    /// Signed integer minor units.
    pub amount_minor: i64,
    /// Decimal places for `amount_minor`.
    pub scale: i64,
}

/// A transaction row, with the amount derived from its account postings.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Transaction {
    /// Stable id.
    pub id: String,
    /// `expense`, `income`, `transfer`, `trade`, or `adjustment`.
    pub primitive: String,
    pub instrument_id: String,
    pub security_quantity: i64,
    /// The units a transfer of a holding sent, its fee included.
    pub sent_quantity: i64,
    pub trade_side: String,
    pub trade_fee_minor: i64,
    /// Asset unit used to settle a trade, or the cash currency for a cash trade.
    pub settlement_currency: String,
    /// Normalized currency used by the cost-basis engine.
    pub cost_currency: String,
    pub settlement_id: String,
    pub settlement_quantity: i64,
    pub realized_minor: i64,
    pub income_minor: i64,
    pub tax_minor: i64,
    /// Local calendar day, `YYYY-MM-DD`.
    pub occurred_on: String,
    /// Local time of day, `HH:MM`; empty when only the day is known.
    pub occurred_time: String,
    /// What the user sees in the list.
    pub description: String,
    /// Absolute amount in `currency` minor units.
    pub amount_minor: i64,
    /// The transaction's display currency.
    pub currency: String,
    /// Decimal places for `amount_minor`.
    pub scale: i64,
    /// The account leg's id.
    pub account_id: String,
    /// The account leg's display name.
    pub account_name: String,
    /// The destination account's id, for transfers.
    pub to_account_id: String,
    /// The destination account's display name, for transfers.
    pub to_account_name: String,
    /// The amount that entered the destination, for transfers.
    pub to_amount_minor: i64,
    /// The destination currency, for transfers.
    pub to_currency: String,
    /// Decimal places for `to_amount_minor`.
    pub to_scale: i64,
    /// The category leg's id, if any.
    pub category_id: String,
    /// The category leg's display name, if any.
    pub category_name: String,
    /// The category leg's kind, if any.
    pub category_kind: String,
    /// `refund` or `reimbursement` for a recovery, otherwise empty.
    pub recovery_kind: String,
    /// The expense a recovery points at, or empty when it is unexplained.
    pub recovers: String,
    /// The transaction this one reverses, or empty.
    pub reverses: String,
    /// The reversal that canceled this transaction, or empty.
    pub reversed_by: String,
    /// How much of an expense was refunded by active linked refunds.
    pub refunded_minor: i64,
    /// How much of an expense was reimbursed by active linked reimbursements.
    pub reimbursed_minor: i64,
    /// `none`, `partial` or `full` for an expense; empty otherwise.
    pub reimbursement_status: String,
    /// `posted` or `voided`.
    pub status: String,
    /// The book on the other leg of a cross-book transfer, or empty.
    pub peer_book_id: String,
    /// The peer book's transaction id, or empty.
    pub peer_tx_id: String,
    /// The id both legs of a cross-book transfer share, or empty.
    pub cross_book_group_id: String,
    /// Whether the other book or the other leg is missing or reversed.
    pub orphan: bool,
    /// Whether reports leave this transaction out of income/expense totals.
    pub exclude_from_income_expense: bool,
    /// Whether budgets leave this transaction out of actual spending.
    pub exclude_from_budget: bool,
    /// The import source, such as `qianji-json`, or empty.
    pub import_source: String,
    /// The source system's stable row key, or empty.
    pub import_source_key: String,
    /// The local import batch that wrote the row, or empty.
    pub import_batch: String,
    /// The recurring plan that materialized it, or empty.
    pub plan_id: String,
    /// The plan occurrence it materialized, or empty.
    pub occurrence_id: String,
    /// What a discount took off an expense's price, in `discount_currency`;
    /// `amount_minor` is what was paid.
    pub discount_minor: i64,
    /// The discount's currency.
    pub discount_currency: String,
    /// The price as the receipt shows it, when not in the currency paid (in
    /// `price_currency`); 0 when the price is the amount paid plus the discount.
    pub price_minor: i64,
    /// The price's currency, or empty.
    pub price_currency: String,
    /// Whether the expense is to be reimbursed later.
    pub reimbursable: bool,
    /// Whether no more is expected for what was not reimbursed.
    pub reimbursement_closed: bool,
    /// What the reimbursements received as one payment share, or empty.
    pub reimbursement_id: String,
    /// Files kept with it, such as receipts.
    pub attachments: Vec<Attachment>,
    /// Who was paid, or who paid; empty when not said.
    pub payee: String,
    /// The event it belongs to, or empty.
    pub event_id: String,
    /// What venues call the movements it records.
    pub refs: Vec<String>,
}

/// What became of a batch of commands.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct BatchResult {
    pub snapshot: Snapshot,
    /// Why each command was refused, in order; empty for one that was applied.
    pub errors: Vec<String>,
}

/// A file kept with a transaction, in the app's data directory.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Attachment {
    /// The file's name as the user picked it.
    pub name: String,
    /// Its path under the data directory, `attachments/…`.
    pub file: String,
}

/// The balance-sheet totals in the book's base currency.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Totals {
    /// Base currency code.
    pub currency: String,
    /// Decimal places of the base currency.
    pub scale: i64,
    /// Sum of positive account balances.
    pub assets_minor: i64,
    /// Sum of negative account balances, as a positive number.
    pub liabilities_minor: i64,
    /// Assets minus liabilities.
    pub net_worth_minor: i64,
    /// Whether at least one balance has no FX rate and was excluded.
    pub missing_fx: bool,
    /// Whether at least one holding has no price and was excluded.
    pub missing_prices: bool,
}

/// One change of the Book document's history.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Version {
    /// The change's Loro id (`peer@counter`).
    pub id: String,
    /// What the change did.
    pub message: String,
    /// When it was made, Unix milliseconds.
    pub timestamp: f64,
    /// Whether this is the document's current state.
    pub current: bool,
}
