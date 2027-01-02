//! The ledger behind the app: three Loro documents (Profile, Book, ACL) and a
//! single signed-command entry point. The Profile owns the local identity and
//! per-device P-256 keys. The ACL is an independently signed revision chain;
//! every Book write names the ACL revision it was signed against and must come
//! from an active device whose user has a write-capable role. The Book is
//! stored and exported as AES-256-GCM ciphertext under an epoch key wrapped in
//! the ACL.
//!
//! Money is stored in integer minor units. A posting's `book_value_minor` is
//! signed: positive enters the target (account balance or category total),
//! negative leaves it. Balances and net worth are derived from postings; no
//! balance field is stored.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::ops::{Deref, DerefMut};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock};

use bip39::Mnemonic;
use loro::{
    CommitOptions, ExportMode, LoroDoc, LoroMap, LoroMapValue, LoroValue, VersionVector,
};
use nsh_core::element::{EngineId, engine_id};
use p256::ecdsa::{
    Signature, SigningKey, VerifyingKey,
    signature::{Signer, Verifier},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

mod accounts;
mod acl;
mod allocation;
mod apply;
mod batch;
mod books;
mod budgets;
mod categories;
mod commands;
mod corporate_actions;
mod credit_cards;
mod currencies;
mod events;
mod goals;
mod health;
mod holdings;
mod identity;
mod import_plan;
mod imports;
mod income;
mod instruments;
mod loans;
mod lots;
mod net_worth;
mod pairing;
mod payload;
mod plans;
mod portfolios;
mod prices;
mod replica;
mod returns;
mod store;
mod trades;
mod transactions;
mod values;

pub(crate) use accounts::*;
use acl::*;
use allocation::*;
use batch::*;
pub(crate) use books::*;
use budgets::*;
use categories::*;
use commands::*;
use corporate_actions::*;
use credit_cards::*;
pub(crate) use currencies::*;
use events::*;
use goals::*;
use health::*;
use holdings::*;
pub(crate) use identity::*;
use import_plan::*;
pub(crate) use imports::*;
use income::*;
pub(crate) use instruments::*;
use loans::*;
use lots::*;
use net_worth::*;
pub(crate) use pairing::*;
use payload::*;
pub(crate) use plans::*;
use portfolios::*;
use prices::*;
pub(crate) use replica::*;
use returns::*;
use trades::*;
use transactions::*;
pub(crate) use values::*;

use crate::history::Signatures;
use crate::import;
use crate::ledger_file::{self, SavedBook, SavedLedger};
use crate::performance::{self, DailyPoint};
use crate::plan;
use crate::{
    Account, AllocationTarget, AllocationTargets, Attachment, AccountGroup, AccountPerformance, AclMember, AclMemberDevice, AclSummary, AuditEntry,
    Balance, BookAccount, BookAccounts, BookSummary, Budget, BudgetTarget, Category, CommandRecord,
    CreditCardBill, CrossBookOrphan, CryptoFiatRate, Currency, DeleteBookReceipt, Device, Event, FireIncomeStream,
    FireMilestone, FirePlan, FireScenario, FxRate, Goal, HealthIssue, HealthReport, Holding,
    Identity, ImportAccount,
    ImportAccountChange, ImportAccountOption, ImportBalance, ImportKindCount, ImportProgress, ImportRateNeed, ImportReview, ImportCategory, ImportCategoryOption, ImportIssue,
    ImportMappingField, ImportPreview, ImportReconcile, ImportReport, ImportRow, ImportSourceBook,
    ImportTemplate, Instrument, LeaveReceipt, LoanPayment, LoanRateRevision, Lot, PairPrice,
    NetWorthAttribution, NetWorthPoint, NetWorthReport, PerformancePoint, PriceHistory, PriceHistoryPoint, Plan, PlanDue,
    PlanOccurrence, Portfolio, RelayStatus,
    Snapshot, Totals, Transaction, Version, crypto, import::ParsedFile,
};

const PROFILE_ROOT: &str = "profile";
const BOOK_ROOT: &str = "book";
const ACL_ROOT: &str = "acl";

const PROFILE_ID: &str = "local-profile";
pub(crate) const BOOK_ID: &str = "book-main";
const DEVICE_ID: &str = "local-device";
const OWNER_ID: &str = "local-user";
const BASE_CURRENCY: &str = "CNY";
const BASE_SCALE: i64 = 2;
/// Quantities and unit prices retain eight decimals until cash settlement.
const QUANTITY_SCALE: i64 = 100_000_000;
const PRICE_DECIMALS: i64 = 8;
const PRICE_SCALE: i64 = 100_000_000;
const CAT_INVESTMENT_FEE: &str = "cat-investment-fee";
const CAT_INVESTMENT_GAIN: &str = "cat-investment-gain";
const CAT_INVESTMENT_LOSS: &str = "cat-investment-loss";
const CAT_DIVIDEND_INCOME: &str = "cat-dividend-income";
const CAT_INVESTMENT_TAX: &str = "cat-investment-tax";
const CAT_INTEREST_INCOME: &str = "cat-interest";
const FX_SCALE: i64 = 100_000_000;
const DEFAULT_RELAY_URL: &str = "https://pennygrid-relay.mslxl.com";
const FX_SCALE_DIGITS: i64 = 8;
const CREATED_AT: &str = "2026-12-07";
const DEVICE_ACTIVE: &str = "active";
const DEVICE_REPLACED: &str = "replaced";
const DEVICE_REVOKED: &str = "revoked";
const MEMBER_ACTIVE: &str = "active";
const MEMBER_REVOKED: &str = "revoked";
const ROLE_OWNER: &str = "owner";
const ROLE_EDITOR: &str = "editor";
const ROLE_VIEWER: &str = "viewer";
const ACL_REVISION_LABEL: &str = "wealth-acl-revision-v1:";
const EXPORT_FORMAT: &str = "wealth-export-v1";
const EXPORT_SCHEMA: i64 = 1;
const EXPORT_LABEL: &str = "wealth-export";
const EXPORT_AAD: &[u8] = b"wealth-export-payload-v1";
const LEAVE_LABEL: &str = "wealth-leave-v1:";

// The UI owns the device's calendar day. Keeping it here makes derived views
// use the same local day as dates entered by the user, including around local
// midnight when UTC is still on the previous day.
static APP_DAY: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn app_day() -> String {
    APP_DAY
        .get_or_init(|| Mutex::new(None))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
        .unwrap_or_else(|| plan::day_from_unix_ms(nsh_core::time::unix_ms()))
}

pub(crate) fn set_app_day(day: &str) {
    if plan::parse_day(day).is_none() {
        return;
    }
    *APP_DAY
        .get_or_init(|| Mutex::new(None))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(day.trim().to_owned());
}

/// The names a new book starts with, in Chinese and in English: its cash
/// account's, the first book's own, and that of the book that replaces the last
/// one deleted.
const CASH_NAMES: [&str; 2] = ["现金", "Cash"];
const FIRST_BOOK_NAMES: [&str; 2] = ["我的账本", "My book"];
const REPLACEMENT_BOOK_NAMES: [&str; 2] = ["新的账本", "New book"];

static APP_IN_ENGLISH: AtomicBool = AtomicBool::new(false);

pub(crate) fn set_app_language(language: &str) {
    APP_IN_ENGLISH.store(language == "en", Ordering::Relaxed);
}

/// The one of `names` in the app's language.
fn starter_name(names: [&'static str; 2]) -> &'static str {
    names[usize::from(APP_IN_ENGLISH.load(Ordering::Relaxed))]
}

/// Changes `map`'s name to the one of `names` in the app's language, when it is
/// the other one. Returns whether it changed.
fn localize_name(map: &LoroMap, names: [&'static str; 2]) -> Result<bool, String> {
    let current = map_string(map, "name").unwrap_or_default();
    let name = starter_name(names);
    if current == name || !names.contains(&current.as_str()) {
        return Ok(false);
    }
    map.insert("name", name).map_err(|error| error.to_string())?;
    Ok(true)
}

#[cfg(test)]
const SNAPSHOT_SCHEMA: i64 = 2;

/// The three documents the app keeps. One book is one document; the Profile
/// only indexes books, and the ACL is a separate signed document.
pub(crate) struct Store {
    profile: LoroDoc,
    book: LoroDoc,
    acl: LoroDoc,
    /// Who wrote which part of `book`'s history.
    signatures: Signatures,
    book_id: String,
    quotes: PriceHistories,
    pair_quotes: PairPriceHistories,
}

/// Every instance has its own ledger: two windows of the app, or two headless
/// test instances, must not reset each other's documents.
fn store_slot(instance: InstanceKey) -> &'static Mutex<Ledger> {
    static STORES: OnceLock<Mutex<HashMap<InstanceKey, &'static Mutex<Ledger>>>> = OnceLock::new();
    let mut stores = STORES
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    stores
        .entry(instance)
        .or_insert_with(|| Box::leak(Box::new(Mutex::new(Ledger::new()))))
}

fn store() -> MutexGuard<'static, Ledger> {
    store_slot(instance_key())
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Runs `act` on the active book of `instance`. Sync workers capture the key
/// before leaving the app's thread, where [`instance_key`] is no longer
/// available.
pub(crate) fn with_store<R>(
    instance: InstanceKey,
    act: impl FnOnce(&mut Store) -> Result<R, String>,
) -> Result<R, String> {
    let mut store = store_slot(instance)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    act(&mut store)
}

pub(crate) fn reset() {
    *store() = Ledger::new();
    clear_import_batches();
    crate::sync::reset_current();
    crate::agent::stop();
}

pub(crate) fn load(saved: &str) -> Result<Snapshot, String> {
    let mut store = store();
    if saved.trim().is_empty() {
        *store = Ledger::new();
        store.seed()?;
    } else if let Err(error) = store.import(saved) {
        // The old demo stored a different document. A value that looks like
        // this app's ledger but fails verification is not discarded.
        let is_ledger = saved.contains("\"profile\"") && saved.contains("\"acl\"");
        if is_ledger {
            return Err(error);
        }
        *store = Ledger::new();
        store.seed()?;
    }
    complete(&mut store)
}

fn decode_files(files: &[Vec<u8>]) -> Result<Vec<SavedLedger>, String> {
    files.iter().map(|file| ledger_file::decode(file)).collect()
}

/// Opens the ledger files. If they fail verification that is an error, never a
/// fresh ledger.
pub(crate) fn load_files(files: &[Vec<u8>]) -> Result<Snapshot, String> {
    let mut store = store();
    store.restore(None, &decode_files(files)?)?;
    store.stored = Some(store.versions());
    complete(&mut store)
}

/// Merges ledger files another window wrote.
pub(crate) fn merge_files(files: &[Vec<u8>]) -> Result<Snapshot, String> {
    let mut store = store();
    store.merge(&decode_files(files)?)?;
    store.snapshot()
}

pub(crate) fn localize_starter_names() -> Result<Option<Snapshot>, String> {
    let mut store = store();
    if !store.localize_starter_names()? {
        return Ok(None);
    }
    store.snapshot().map(Some)
}

pub(crate) fn next_file(whole: bool) -> Result<Option<NextFile>, String> {
    store().next_file(whole)
}

pub(crate) fn file_written() {
    store().file_written();
}

/// Adds what every ledger has and an older one may lack.
fn complete(ledger: &mut Ledger) -> Result<Snapshot, String> {
    ledger.complete_book()?;
    ledger.snapshot()
}

pub(crate) fn current() -> Result<Snapshot, String> {
    store().snapshot()
}

/// Daily net worth and attribution for the active book.
pub(crate) fn net_worth_report(from: &str, to: &str) -> Result<NetWorthReport, String> {
    store().net_worth_report(from, to)
}

/// Checks the active book without changing it.
pub(crate) fn data_health() -> Result<HealthReport, String> {
    Ok(store().data_health())
}

/// Caches an automatic quote on this install only.
pub(crate) fn cache_quote(
    instrument_id: &str,
    price_scaled: i64,
    currency: &str,
    occurred_on: &str,
) -> Result<Snapshot, String> {
    store().set_local_quote(instrument_id, price_scaled, currency, occurred_on)
}

/// Caches a batch of automatic quotes on this install only.
pub(crate) fn cache_quotes(quotes_json: &str) -> Result<Snapshot, String> {
    store().set_local_quotes(quotes_json)
}

/// Caches daily closes for the charts on this install only.
pub(crate) fn cache_price_history(history_json: &str) -> Result<Snapshot, String> {
    store().set_local_price_history(history_json)
}

pub(crate) fn price_history(instrument_id: &str) -> Result<PriceHistory, String> {
    store().price_history(instrument_id)
}

pub(crate) fn return_history(account_id: &str) -> Result<Vec<PerformancePoint>, String> {
    store().return_history(account_id)
}

/// Caches one public exchange trading-pair quote on this install only.
pub(crate) fn cache_pair_quote(
    base_ticker: &str,
    quote_ticker: &str,
    price_scaled: i64,
    occurred_on: &str,
) -> Result<Snapshot, String> {
    store().set_local_pair_quote(base_ticker, quote_ticker, price_scaled, occurred_on)
}

/// Caches a batch of public exchange trading-pair quotes on this install only.
pub(crate) fn cache_pair_quotes(quotes_json: &str) -> Result<Snapshot, String> {
    store().set_local_pair_quotes(quotes_json)
}

pub(crate) fn sign(raw: &str) -> Result<String, String> {
    store().sign(raw)
}

pub(crate) fn dispatch(raw: &str) -> Result<Snapshot, String> {
    let mut store = store();
    store.execute_signed_inner(raw)?;
    store.snapshot()
}

#[derive(Deserialize)]
struct BatchCommand {
    id: String,
    payload: Value,
}

fn run_batch(store: &mut Ledger, commands_json: &str, issued_at: &str) -> Result<Vec<(String, Result<(), String>)>, String> {
    let commands: Vec<BatchCommand> =
        serde_json::from_str(commands_json).map_err(|error| format!("invalid commands: {error}"))?;
    let book_id = store.active.book_id.clone();
    let envelopes: Vec<_> = commands
        .iter()
        .map(|command| {
            let raw = json!({
                "command_id": command.id,
                "book_id": book_id,
                "device_id": "",
                "acl_rev": 0,
                "issued_at": issued_at,
                "payload": command.payload,
            });
            (command.payload["type"].as_str().unwrap_or_default().to_string(), raw.to_string())
        })
        .collect();
    let results = store.dispatch_batch(&envelopes)?;
    Ok(commands.into_iter().map(|command| command.id).zip(results).collect())
}

/// Signs and applies many commands, building the snapshot once at the end.
pub(crate) fn seed_commands(commands_json: &str, issued_at: &str) -> Result<Snapshot, String> {
    let mut store = store();
    for (id, result) in run_batch(&mut store, commands_json, issued_at)? {
        result.map_err(|error| format!("{id}: {error}"))?;
    }
    store.snapshot()
}

/// As `seed_commands`, going on past the commands that are refused.
pub(crate) fn dispatch_all(commands_json: &str, issued_at: &str) -> Result<crate::BatchResult, String> {
    let mut store = store();
    let results = run_batch(&mut store, commands_json, issued_at)?;
    Ok(crate::BatchResult {
        errors: results.into_iter().map(|(_, result)| result.err().unwrap_or_default()).collect(),
        snapshot: store.snapshot()?,
    })
}

pub(crate) fn confirm_recovery() -> Result<Snapshot, String> {
    store().confirm_recovery()
}

pub(crate) fn recover_identity(phrase: &str) -> Result<Snapshot, String> {
    store().recover_identity(phrase)
}

pub(crate) fn add_local_member(name: &str, role: &str) -> Result<Snapshot, String> {
    store().add_local_member(name, role)
}

pub(crate) fn switch_device(device_id: &str) -> Result<Snapshot, String> {
    store().switch_device(device_id)
}

pub(crate) fn rotate_epoch() -> Result<Snapshot, String> {
    store().rotate_epoch()
}

pub(crate) fn sync_package() -> Result<String, String> {
    store().sync_package()
}

pub(crate) fn revoke_member(user_id: &str) -> Result<Snapshot, String> {
    store().revoke_member(user_id)
}

pub(crate) fn revoke_device(device_id: &str) -> Result<Snapshot, String> {
    store().revoke_device(device_id)
}

pub(crate) fn record_invite_audit_for(
    instance: InstanceKey,
    action: &str,
    detail: &str,
) -> Result<(), String> {
    with_store(instance, |store| store.record_invite_audit(action, detail))
}

pub(crate) fn switch_book(book_id: &str) -> Result<Snapshot, String> {
    store().switch_book(book_id)
}

pub(crate) fn create_book(name: &str) -> Result<Snapshot, String> {
    store().create_book(name)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn post_cross_book_transfer(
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
    store().post_cross_book_transfer(
        from_account_id,
        to_book_id,
        to_account_id,
        amount_minor,
        currency,
        to_currency,
        to_amount_minor,
        occurred_on,
        description,
    )
}

pub(crate) fn repair_cross_book_transfer(transaction_id: &str) -> Result<Snapshot, String> {
    store().repair_cross_book_transfer(transaction_id)
}

pub(crate) fn export_update() -> Result<String, String> {
    store().export()
}

pub(crate) fn import_update(raw: &str) -> Result<Snapshot, String> {
    let mut store = store();
    store.merge_export(raw)?;
    complete(&mut store)
}

pub(crate) fn export_wealth(passphrase: &str) -> Result<String, String> {
    store().export_wealth(passphrase)
}

pub(crate) fn import_wealth(
    passphrase: &str,
    recovery_phrase: &str,
    raw: &str,
) -> Result<Snapshot, String> {
    store().import_wealth(passphrase, recovery_phrase, raw)
}

pub(crate) fn transfer_owner(
    target_user_id: &str,
    old_owner_role: &str,
) -> Result<Snapshot, String> {
    store().transfer_owner(target_user_id, old_owner_role)
}

pub(crate) fn delete_local_book(book_id: &str) -> Result<Snapshot, String> {
    store().delete_local_book(book_id)
}

pub(crate) fn leave_book(book_id: &str) -> Result<LeaveReceipt, String> {
    store().leave_book(book_id)
}

pub(crate) fn process_leave_request(raw: &str) -> Result<Snapshot, String> {
    store().process_leave_request(raw)
}

pub(crate) fn delete_book(book_id: &str, confirm_name: &str) -> Result<DeleteBookReceipt, String> {
    store().delete_book(book_id, confirm_name)
}

pub(crate) fn destroy_profile() -> Result<Snapshot, String> {
    store().destroy_profile()
}

/// Joining an invite replaces the whole ledger: the seeded empty local book
/// must not linger on the shelf as a phantom.
pub(crate) fn collapse_to_active_for(instance: InstanceKey) -> Result<(), String> {
    store_slot(instance)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .collapse_to_active()
}

pub(crate) fn snapshot_for(instance: InstanceKey) -> Result<Snapshot, String> {
    with_store(instance, |store| store.snapshot())
}

pub(crate) fn book_has_data_for(instance: InstanceKey) -> Result<bool, String> {
    with_store(instance, |store| Ok(store.book_has_data()))
}

pub(crate) fn member_device_ready_for(instance: InstanceKey) -> Result<bool, String> {
    with_store(instance, |store| store.latest_acl_state_is_defined())
}

pub(crate) fn relay_configure_for(
    instance: InstanceKey,
    provider: &str,
    url: &str,
    enabled: bool,
) -> Result<Snapshot, String> {
    with_store(instance, |store| store.relay_configure(provider, url, enabled))
}

pub(crate) fn relay_status_for(instance: InstanceKey) -> Result<RelayStatus, String> {
    with_store(instance, |store| Ok(store.relay_status()))
}

/// The address of the relay, if it is on.
pub(crate) fn relay_address_for(instance: InstanceKey) -> Result<Option<String>, String> {
    let status = relay_status_for(instance)?;
    Ok(status.enabled.then_some(status.url))
}

pub(crate) fn install_bootstrap_for(
    instance: InstanceKey,
    data: &Bootstrap,
) -> Result<Snapshot, String> {
    with_store(instance, |store| store.install_bootstrap(data))
}

pub(crate) fn install_member_bootstrap_for(
    instance: InstanceKey,
    data: &Bootstrap,
) -> Result<Snapshot, String> {
    with_store(instance, |store| store.install_member_bootstrap(data))
}

#[cfg(test)]
mod tests;
