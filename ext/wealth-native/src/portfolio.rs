//! The Loro document behind [`Wealth`]: one `LoroDoc` holds the portfolio as
//! JSON, and the document's history is the app's version history. The
//! operations are applied to the same containers every time (root map →
//! `accounts` map, `transactions` list), so concurrent edits from another
//! device merge instead of overwriting.
//!
//! The document lives in memory here; the app's TSX layer keeps its snapshot
//! in `Storage` (`state.ts`) and hands it back at launch. That keeps this
//! module free of the platform's storage API, so it runs on every host the
//! same way, and a test engine starts from the storage it is given.

use std::sync::{Mutex, MutexGuard, OnceLock};

use loro::{
    CommitOptions, ExportMode, Frontiers, LoroDoc, LoroMap, LoroMapValue, LoroValue, ToJson,
};
use serde_json::json;

use crate::{Account, Holding, Snapshot, Totals, Transaction, Version};

const ACCOUNTS: &str = "accounts";
const TRANSACTIONS: &str = "transactions";

/// The operations TSX asks for, applied to the document in one change.
pub(crate) enum Op {
    AddAccount {
        name: String,
        kind: String,
        currency: String,
    },
    RenameAccount {
        id: String,
        name: String,
    },
    RemoveAccount {
        id: String,
    },
    AddHolding {
        account: String,
        symbol: String,
        name: String,
        quantity: f64,
        cost: f64,
        currency: String,
        price: f64,
    },
    AddTransaction {
        account: String,
        kind: String,
        symbol: String,
        quantity: f64,
        price: f64,
        fee: f64,
        date: String,
    },
    SetPrice {
        symbol: String,
        price: f64,
    },
}

/// Sets the message of the next change. The timestamp comes from NSH's clock,
/// which reads the page's time on wasm32 (Loro's own `SystemTime` there is
/// always the epoch, so every change would share one time).
fn commit_message(doc: &LoroDoc, message: &str) {
    let seconds = (nsh_core::time::unix_ms() / 1000.0) as i64;
    doc.set_next_commit_options(
        CommitOptions::new()
            .commit_msg(message)
            .timestamp(seconds),
    );
}

/// Empties the document: the app's launch reads its saved snapshot into it,
/// and a test engine starts clean whatever an earlier engine left behind.
pub(crate) fn reset() {
    *doc() = LoroDoc::new();
}

/// Seeds the portfolio the first time the app runs.
pub(crate) fn seed() -> Result<Snapshot, String> {
    let doc = doc();
    let doc = &*doc;
    if doc.oplog_vv().is_empty() {
        seed_document(doc);
    }
    snapshot(doc, None)
}

/// The current portfolio.
pub(crate) fn current() -> Result<Snapshot, String> {
    let doc = doc();
    snapshot(&doc, None)
}

/// Applies one operation.
pub(crate) fn mutate(op: Op) -> Result<Snapshot, String> {
    let doc = doc();
    let doc = &*doc;
    if doc.is_detached() {
        return Err("the document shows an earlier version; restore it before editing".into());
    }
    apply(doc, op)?;
    snapshot(doc, None)
}

/// The portfolio at `version`, without editing.
pub(crate) fn preview(version: &str) -> Result<Snapshot, String> {
    let doc = doc();
    let doc = &*doc;
    let frontiers = frontiers_of(doc, version)?;
    let view = LoroDoc::new();
    view.import(
        doc.export(ExportMode::Snapshot)
            .map_err(|error| error.to_string())?
            .as_slice(),
    )
    .map_err(|error| error.to_string())?;
    view.checkout(&frontiers)
        .map_err(|error| error.to_string())?;
    snapshot(&view, Some(version))
}

/// Makes `version` the document's state again, as a new change: an undo that
/// keeps the history and replicates like any other edit.
pub(crate) fn restore(version: &str) -> Result<Snapshot, String> {
    let doc = doc();
    let doc = &*doc;
    let frontiers = frontiers_of(doc, version)?;
    if doc.is_detached() {
        doc.try_checkout_to_latest()
            .map_err(|error| error.to_string())?;
    }
    let target = doc
        .fork_at(&frontiers)
        .map_err(|error| error.to_string())?
        .get_deep_value();
    let message = format!("Restore to {}", pretty_version(version));
    commit_message(doc, &message);
    replace_state(doc, &target)?;
    doc.commit();
    snapshot(doc, None)
}

/// The portfolio as JSON.
pub(crate) fn export_snapshot() -> Result<String, String> {
    let doc = doc();
    Ok(doc.get_deep_value().to_json().to_string())
}

/// Merges a JSON snapshot into the document.
pub(crate) fn import_snapshot(json: &str) -> Result<Snapshot, String> {
    let value: LoroValue =
        serde_json::from_str(json).map_err(|error| format!("not JSON: {error}"))?;
    let doc = doc();
    let doc = &*doc;
    commit_message(doc, "Import a portfolio");
    replace_state(doc, &value)?;
    doc.commit();
    snapshot(doc, None)
}

/// The document as a Loro snapshot (base64), which TSX keeps in `Storage`.
pub(crate) fn export_update() -> Result<String, String> {
    let doc = doc();
    let bytes = doc
        .export(ExportMode::Snapshot)
        .map_err(|error| error.to_string())?;
    Ok(base64_encode(&bytes))
}

/// Merges a Loro snapshot made by `exportUpdate` into the document.
pub(crate) fn import_update(base64: &str) -> Result<Snapshot, String> {
    let bytes = base64_decode(base64).ok_or("not a Loro snapshot")?;
    let doc = doc();
    let doc = &*doc;
    doc.import(&bytes).map_err(|error| error.to_string())?;
    snapshot(doc, None)
}

/// The one document. A panic in a module call poisons the lock; the document
/// is still consistent (Loro commits atomically), so the next call takes it
/// back rather than failing the app for the rest of its run.
fn doc() -> MutexGuard<'static, LoroDoc> {
    static DOC: OnceLock<Mutex<LoroDoc>> = OnceLock::new();
    DOC.get_or_init(|| Mutex::new(LoroDoc::new()))
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The first portfolio, so the app has something to show the first time.
fn seed_document(doc: &LoroDoc) {
    commit_message(doc, "Create the portfolio");
    let accounts = doc.get_map(ACCOUNTS);
    let brokerage = accounts
        .ensure_mergeable_map("acc-brokerage")
        .expect("a new root map takes a child");
    brokerage.insert("name", "Brokerage").ok();
    brokerage.insert("kind", "brokerage").ok();
    brokerage.insert("currency", "USD").ok();
    let retirement = accounts
        .ensure_mergeable_map("acc-retirement")
        .expect("a new root map takes a child");
    retirement.insert("name", "Retirement").ok();
    retirement.insert("kind", "retirement").ok();
    retirement.insert("currency", "USD").ok();
    let cash = accounts
        .ensure_mergeable_map("acc-cash")
        .expect("a new root map takes a child");
    cash.insert("name", "Cash").ok();
    cash.insert("kind", "cash").ok();
    cash.insert("currency", "USD").ok();

    let holdings = brokerage
        .ensure_mergeable_map("holdings")
        .expect("a new map takes a child");
    let _ = holdings.insert(
        "VTI",
        json!({ "name": "Total Stock Market ETF", "quantity": 120.0, "cost": 214.5, "price": 268.3, "currency": "USD" }),
    );
    let _ = holdings.insert(
        "VXUS",
        json!({ "name": "Total International ETF", "quantity": 80.0, "cost": 52.1, "price": 61.4, "currency": "USD" }),
    );
    let _ = holdings.insert(
        "BND",
        json!({ "name": "Total Bond Market ETF", "quantity": 60.0, "cost": 71.0, "price": 72.8, "currency": "USD" }),
    );

    let retirement_holdings = retirement
        .ensure_mergeable_map("holdings")
        .expect("a new map takes a child");
    let _ = retirement_holdings.insert(
        "FXAIX",
        json!({ "name": "S&P 500 Index Fund", "quantity": 210.0, "cost": 148.2, "price": 196.7, "currency": "USD" }),
    );
    let _ = retirement_holdings.insert(
        "VBTLX",
        json!({ "name": "Total Bond Market Index", "quantity": 150.0, "cost": 10.2, "price": 9.74, "currency": "USD" }),
    );

    let cash_holdings = cash
        .ensure_mergeable_map("holdings")
        .expect("a new map takes a child");
    let _ = cash_holdings.insert(
        "USD",
        json!({ "name": "Cash balance", "quantity": 18500.0, "cost": 1.0, "price": 1.0, "currency": "USD" }),
    );

    let transactions = doc.get_list(TRANSACTIONS);
    let _ = transactions.insert(
        0,
        json!({ "id": "tx-1", "account": "acc-brokerage", "kind": "buy", "symbol": "VTI", "quantity": 10.0, "price": 245.1, "fee": 0.0, "date": "2026-11-03", "amount": 2451.0 }),
    );
    let _ = transactions.insert(
        1,
        json!({ "id": "tx-2", "account": "acc-retirement", "kind": "dividend", "symbol": "FXAIX", "quantity": 0.0, "price": 0.0, "fee": 0.0, "date": "2026-10-28", "amount": 0.0 }),
    );

    doc.commit();
}

/// Applies one UI operation to the document's map/list containers.
fn apply(doc: &LoroDoc, op: Op) -> Result<(), String> {
    let accounts = doc.get_map(ACCOUNTS);
    let transactions = doc.get_list(TRANSACTIONS);
    match op {
        Op::AddAccount {
            name,
            kind,
            currency,
        } => {
            let id = new_id("acc", doc.peer_id());
            let message = format!("Add account {name}");
            commit_message(doc, &message);
            let account = accounts
                .ensure_mergeable_map(&id)
                .map_err(|error| error.to_string())?;
            account
                .insert("name", name)
                .map_err(|error| error.to_string())?;
            account
                .insert("kind", kind)
                .map_err(|error| error.to_string())?;
            account
                .insert("currency", currency)
                .map_err(|error| error.to_string())?;
            account
                .ensure_mergeable_map("holdings")
                .map_err(|error| error.to_string())?;
        }
        Op::RenameAccount { id, name } => {
            let message = format!("Rename account to {name}");
            commit_message(doc, &message);
            let account = open_account(&accounts, &id)?;
            account
                .insert("name", name)
                .map_err(|error| error.to_string())?;
        }
        Op::RemoveAccount { id } => {
            commit_message(doc, "Remove account");
            accounts.delete(&id).map_err(|error| error.to_string())?;
        }
        Op::AddHolding {
            account,
            symbol,
            name,
            quantity,
            cost,
            currency,
            price,
        } => {
            let symbol = symbol.trim().to_uppercase();
            if symbol.is_empty() {
                return Err("a holding needs a ticker".into());
            }
            let message = format!("Add {symbol}");
            commit_message(doc, &message);
            let account = open_account(&accounts, &account)?;
            let holdings = account
                .ensure_mergeable_map("holdings")
                .map_err(|error| error.to_string())?;
            holdings
                .insert(
                    &symbol,
                    json!({
                        "name": if name.trim().is_empty() { symbol.clone() } else { name },
                        "quantity": quantity,
                        "cost": cost,
                        "price": price,
                        "currency": currency,
                    }),
                )
                .map_err(|error| error.to_string())?;
        }
        Op::AddTransaction {
            account,
            kind,
            symbol,
            quantity,
            price,
            fee,
            date,
        } => {
            let message = format!("Record a {kind}");
            commit_message(doc, &message);
            transactions
                .insert(
                    0,
                    json!({
                        "id": new_id("tx", doc.peer_id()),
                        "account": account,
                        "kind": kind,
                        "symbol": symbol.trim().to_uppercase(),
                        "quantity": quantity,
                        "price": price,
                        "fee": fee,
                        "date": date,
                        "amount": quantity * price,
                    }),
                )
                .map_err(|error| error.to_string())?;
        }
        Op::SetPrice { symbol, price } => {
            let symbol = symbol.trim().to_uppercase();
            let message = format!("Price {symbol} at {price}");
            commit_message(doc, &message);
            let mut found = false;
            for id in accounts.keys() {
                let Some(account) = accounts.get(&id).and_then(ValueExt::map) else {
                    continue;
                };
                let Some(holdings) = account.get("holdings").and_then(ValueExt::map) else {
                    continue;
                };
                if let Some(holding) = holdings.get(&symbol).and_then(ValueExt::map) {
                    holding
                        .insert("price", price)
                        .map_err(|error| error.to_string())?;
                    found = true;
                }
            }
            if !found {
                return Err(format!("no holding called {symbol}"));
            }
        }
    }
    doc.commit();
    Ok(())
}

fn open_account(accounts: &LoroMap, id: &str) -> Result<LoroMap, String> {
    accounts
        .get(id)
        .and_then(ValueExt::map)
        .ok_or_else(|| format!("no account {id}"))
}

/// Replaces the whole document state with `value` inside one change.
fn replace_state(doc: &LoroDoc, value: &LoroValue) -> Result<(), String> {
    let Some(root) = value.as_map() else {
        return Err("a portfolio is a JSON object".into());
    };
    let accounts = doc.get_map(ACCOUNTS);
    accounts.clear().map_err(|error| error.to_string())?;
    if let Some(new_accounts) = root.get(ACCOUNTS).and_then(LoroValue::as_map) {
        for (id, account) in new_accounts.iter() {
            accounts
                .insert(id.as_str(), account.clone())
                .map_err(|error| error.to_string())?;
        }
    }
    let transactions = doc.get_list(TRANSACTIONS);
    transactions.clear().map_err(|error| error.to_string())?;
    if let Some(new_transactions) = root.get(TRANSACTIONS).and_then(LoroValue::as_list) {
        for (index, transaction) in new_transactions.iter().enumerate() {
            transactions
                .insert(index, transaction.clone())
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// The screen's view of a document at `version`.
fn snapshot(doc: &LoroDoc, version: Option<&str>) -> Result<Snapshot, String> {
    let state = doc.get_deep_value();
    let root = state.as_map();
    let accounts_value = root
        .and_then(|root| root.get(ACCOUNTS))
        .and_then(LoroValue::as_map);
    let transactions_value = root
        .and_then(|root| root.get(TRANSACTIONS))
        .and_then(LoroValue::as_list);

    let mut accounts: Vec<Account> = accounts_value
        .map(|map| {
            map.iter()
                .map(|(id, value)| read_account(id, value))
                .collect()
        })
        .unwrap_or_default();
    accounts.sort_by(|a, b| b.value.total_cmp(&a.value));

    let mut transactions: Vec<Transaction> = transactions_value
        .map(|list| list.iter().filter_map(read_transaction).collect())
        .unwrap_or_default();
    transactions.sort_by(|a, b| b.date.cmp(&a.date));

    let history = read_history(doc, version);
    let totals = totals_of(&accounts, version.is_some());
    Ok(Snapshot {
        accounts,
        transactions,
        history,
        version: version.unwrap_or("latest").to_owned(),
        totals,
    })
}

fn read_account(id: &str, value: &LoroValue) -> Account {
    let map = value.as_map();
    let mut holdings: Vec<Holding> = map
        .and_then(|map| map.get("holdings"))
        .and_then(LoroValue::as_map)
        .map(|holdings| {
            holdings
                .iter()
                .map(|(symbol, value)| read_holding(symbol, value))
                .collect()
        })
        .unwrap_or_default();
    holdings.sort_by(|a, b| b.value.total_cmp(&a.value));
    let value_total: f64 = holdings.iter().map(|holding| holding.value).sum();
    let cost_total: f64 = holdings
        .iter()
        .map(|holding| holding.cost * holding.quantity)
        .sum();
    Account {
        id: id.to_owned(),
        name: string_of(map, "name").unwrap_or_else(|| id.to_owned()),
        kind: string_of(map, "kind").unwrap_or_else(|| "brokerage".into()),
        currency: string_of(map, "currency").unwrap_or_else(|| "USD".into()),
        holdings,
        value: value_total,
        cost: cost_total,
    }
}

fn read_holding(symbol: &str, value: &LoroValue) -> Holding {
    let map = value.as_map();
    let quantity = number_of(map, "quantity");
    let cost = number_of(map, "cost");
    let price = number_of(map, "price");
    Holding {
        symbol: symbol.to_owned(),
        name: string_of(map, "name").unwrap_or_else(|| symbol.to_owned()),
        quantity,
        cost,
        price,
        currency: string_of(map, "currency").unwrap_or_else(|| "USD".into()),
        value: quantity * price,
        pnl: quantity * (price - cost),
    }
}

fn read_transaction(value: &LoroValue) -> Option<Transaction> {
    let map = value.as_map();
    Some(Transaction {
        id: string_of(map, "id")?,
        account: string_of(map, "account")?,
        kind: string_of(map, "kind")?,
        symbol: string_of(map, "symbol").unwrap_or_default(),
        quantity: number_of(map, "quantity"),
        price: number_of(map, "price"),
        fee: number_of(map, "fee"),
        date: string_of(map, "date").unwrap_or_default(),
        amount: number_of(map, "amount"),
    })
}

/// The changes in the document, newest first, and which one the document shows.
///
/// Changes are ordered by Lamport time: a device upstream of another can share
/// its clock's second, so the wall clock alone would tie them. The list is
/// reversed from the oplog, which writes them in causal order.
fn read_history(doc: &LoroDoc, version: Option<&str>) -> Vec<Version> {
    let head = version.map(str::to_owned).or_else(|| {
        doc.oplog_frontiers()
            .iter()
            .next()
            .map(|id| id.to_string())
    });
    let empty = loro::VersionVector::default();
    let Ok(schema) = doc.export_json_updates_without_peer_compression(&empty, &doc.oplog_vv()) else {
        return Vec::new();
    };
    let mut versions: Vec<Version> = schema
        .changes
        .iter()
        .map(|change| {
            let id = change.id.to_string();
            Version {
                id: id.clone(),
                message: change.msg.clone().unwrap_or_else(|| "Edit".to_owned()),
                timestamp: change.timestamp as f64 * 1000.0,
                current: head.as_deref() == Some(id.as_str()),
            }
        })
        .collect();
    versions.reverse();
    versions
}

fn totals_of(accounts: &[Account], preview: bool) -> Totals {
    let value: f64 = accounts.iter().map(|account| account.value).sum();
    let cost: f64 = accounts.iter().map(|account| account.cost).sum();
    let top = accounts
        .iter()
        .max_by(|a, b| a.value.total_cmp(&b.value))
        .map(|account| account.name.clone());
    Totals {
        currency: "USD".into(),
        value,
        cost,
        pnl: value - cost,
        top_account: top,
        account_count: accounts
            .iter()
            .filter(|account| !account.holdings.is_empty())
            .count(),
        holding_count: accounts.iter().map(|account| account.holdings.len()).sum(),
        preview,
    }
}

fn frontiers_of(doc: &LoroDoc, version: &str) -> Result<Frontiers, String> {
    if version == "latest" || version.is_empty() {
        return Ok(doc.oplog_frontiers());
    }
    // A version id is the first id of its change (`peer@counter`); the
    // frontier is that change's last op, which its length gives.
    let needle = version.to_owned();
    let empty = loro::VersionVector::default();
    let schema = doc
        .export_json_updates_without_peer_compression(&empty, &doc.oplog_vv())
        .map_err(|error| error.to_string())?;
    let change = schema
        .changes
        .iter()
        .find(|change| change.id.to_string() == needle)
        .ok_or_else(|| format!("no version {version}"))?;
    let length = change.op_len();
    if length == 0 {
        return Err(format!("version {version} has no operations"));
    }
    let last = change.id.counter + length as i32 - 1;
    Ok(Frontiers::from(loro::ID::new(change.id.peer, last)))
}

fn pretty_version(version: &str) -> String {
    version.split('@').next().unwrap_or(version).to_owned()
}

fn string_of(map: Option<&LoroMapValue>, key: &str) -> Option<String> {
    map.and_then(|map| map.get(key))
        .and_then(LoroValue::as_string)
        .map(|value| value.to_string())
}

fn number_of(map: Option<&LoroMapValue>, key: &str) -> f64 {
    map.and_then(|map| map.get(key))
        .and_then(|value| match value {
            LoroValue::Double(number) => Some(*number),
            LoroValue::I64(number) => Some(*number as f64),
            _ => None,
        })
        .unwrap_or(0.0)
}

/// A stable id for a new account or transaction: the document's peer id, so
/// two devices never make the same one, and a counter. It deliberately avoids
/// the clock: `SystemTime::now` panics on wasm32, which would abort the web
/// runtime. The peer id is passed in because the document's lock is held.
fn new_id(prefix: &str, peer: u64) -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    format!("{prefix}-{peer:x}-{}", NEXT.fetch_add(1, Ordering::Relaxed))
}

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        out.push(TABLE[(b[0] >> 2) as usize] as char);
        out.push(TABLE[(((b[0] & 0b11) << 4) | (b[1] >> 4)) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(((b[1] & 0b1111) << 2) | (b[2] >> 6)) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(b[2] & 0b111111) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn base64_decode(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let mut buffer = 0u32;
    let mut bits = 0;
    for byte in text.bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            b'\n' | b'\r' | b' ' => continue,
            _ => return None,
        };
        buffer = (buffer << 6) | value as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
        }
    }
    Some(out)
}

/// `ValueOrContainer` has no accessor of its own for its map; an account or a
/// holding is always a map container in this document.
trait ValueExt {
    fn map(self) -> Option<LoroMap>;
}

impl ValueExt for loro::ValueOrContainer {
    fn map(self) -> Option<LoroMap> {
        match self {
            loro::ValueOrContainer::Container(loro::Container::Map(map)) => Some(map),
            _ => None,
        }
    }
}
