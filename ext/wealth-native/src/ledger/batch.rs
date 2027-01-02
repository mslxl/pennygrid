//! Many commands in a row, as years of trades from an exchange: the position
//! changes are read from the book once, and the gains derived once at the end.

use super::*;
use std::cell::RefCell;

/// What the checks before a trade need of a security posting.
struct Change {
    occurred_on: String,
    tx_id: String,
    key: String,
    account_id: String,
    instrument_id: String,
    quantity_scaled: i64,
    action: String,
}

impl Change {
    fn order(&self) -> (&str, &str, &str) {
        (&self.occurred_on, &self.tx_id, &self.key)
    }
}

#[derive(Default)]
struct Batch {
    /// In replay order; `None` until something asks for them.
    changes: Option<Vec<Change>>,
    /// Security postings of the command that is running.
    written: Vec<String>,
    unsettled: bool,
}

thread_local! {
    /// The ledger stays locked by this thread while a batch runs.
    static BATCH: RefCell<Option<Batch>> = const { RefCell::new(None) };
}

fn in_batch<T>(act: impl FnOnce(&mut Batch) -> T) -> Option<T> {
    BATCH.with_borrow_mut(|batch| batch.as_mut().map(act))
}

/// Commands that add security postings at most, and change no earlier ones.
fn only_adds(kind: &str) -> bool {
    matches!(
        kind,
        "record_trade" | "transfer_holding" | "record_investment_income" | "record_investment_fee" | "post_transfer"
    )
}

/// Ends the batch however it is left, so that no later command finds it.
struct Running;

impl Drop for Running {
    fn drop(&mut self) {
        BATCH.set(None);
    }
}

impl Store {
    /// Runs each of `commands`, a kind and a signed envelope's text, and
    /// says what the ledger had against it.
    pub(super) fn dispatch_batch(&mut self, commands: &[(String, String)]) -> Result<Vec<Result<(), String>>, String> {
        BATCH.set(Some(Batch::default()));
        let _running = Running;
        let mut results = Vec::with_capacity(commands.len());
        for (kind, raw) in commands {
            let adds = only_adds(kind);
            if !adds {
                self.settle_batch()?;
            }
            let result = self.dispatch_quiet(raw);
            let written = in_batch(|batch| std::mem::take(&mut batch.written)).unwrap_or_default();
            if !adds {
                in_batch(|batch| batch.changes = None);
            } else if result.is_ok() {
                note_changes(&self.book.get_map(BOOK_ROOT), written)?;
            }
            results.push(result);
        }
        self.settle_batch()?;
        Ok(results)
    }

    fn settle_batch(&mut self) -> Result<(), String> {
        if in_batch(|batch| std::mem::take(&mut batch.unsettled)) != Some(true) {
            return Ok(());
        }
        commit_message(&self.book, "Settle gains");
        derive_gains(&self.book.get_map(BOOK_ROOT))?;
        self.sign_rest()
    }
}

/// Derives the gains again, in a batch only once it ends.
pub(super) fn recompute_realized(book: &LoroMap) -> Result<(), String> {
    match in_batch(|batch| batch.unsettled = true) {
        Some(()) => Ok(()),
        None => derive_gains(book),
    }
}

pub(super) fn note_written(key: &str) {
    in_batch(|batch| batch.written.push(key.into()));
}

fn note_changes(book: &LoroMap, written: Vec<String>) -> Result<(), String> {
    if written.is_empty() {
        return Ok(());
    }
    let postings = book.ensure_mergeable_map("postings").map_err(|error| error.to_string())?;
    for key in written {
        let posting = postings.get(&key).and_then(ValueExt::map).ok_or("证券动作的交易记录不存在")?;
        let text = |field| map_string(&posting, field).unwrap_or_default();
        let tx_id = text("transaction_id");
        let change = Change {
            occurred_on: map_string(&transaction_map(book, &tx_id)?, "occurred_on").unwrap_or_default(),
            account_id: text("account_id"),
            instrument_id: text("target_id"),
            quantity_scaled: map_int(&posting, "quantity_scaled"),
            action: text("action"),
            tx_id,
            key,
        };
        in_batch(|batch| {
            if let Some(changes) = &mut batch.changes {
                let at = changes.partition_point(|other| other.order() < change.order());
                changes.insert(at, change);
            }
        });
    }
    Ok(())
}

fn read_changes(book: &LoroMap) -> Result<Vec<Change>, String> {
    let deep = book.get_deep_value();
    Ok(security_events(deep.as_map().ok_or("the book is not a map")?)
        .into_iter()
        .map(|event| Change {
            occurred_on: event.occurred_on,
            tx_id: event.tx_id,
            key: event.key,
            account_id: event.account_id,
            instrument_id: event.instrument_id,
            quantity_scaled: event.quantity_scaled,
            action: event.action,
        })
        .collect())
}

/// Every change of a position, in replay order.
fn with_changes<T>(book: &LoroMap, act: impl FnOnce(&[Change]) -> T) -> Result<T, String> {
    match in_batch(|batch| batch.changes.take()) {
        None => Ok(act(&read_changes(book)?)),
        Some(known) => {
            let changes = match known {
                Some(changes) => changes,
                None => read_changes(book)?,
            };
            let result = act(&changes);
            in_batch(|batch| batch.changes = Some(changes));
            Ok(result)
        }
    }
}

/// A split, conversion or settlement fixes quantities from the position on
/// that day. Replaying trades alone cannot reconstruct those instructions.
pub(super) fn check_trade_date(
    book: &LoroMap,
    account_id: &str,
    instrument_id: &str,
    occurred_on: &str,
    tx_id: &str,
) -> Result<(), String> {
    let fixed = with_changes(book, |changes| {
        changes.iter().any(|change| {
            change.account_id == account_id
                && change.instrument_id == instrument_id
                && (change.occurred_on.as_str(), change.tx_id.as_str()) > (occurred_on, tx_id)
                && !matches!(
                    change.action.as_str(),
                    "buy" | "sell" | "bonus" | "rights" | "transfer_in" | "transfer_out"
                )
        })
    })?;
    if fixed {
        return Err("补录日期之后有拆股、转换或合约结算，请先核对持仓变动".into());
    }
    Ok(())
}

/// A token spent in settlement must be available on that day and remain
/// available for later trades if this was a backfill.
pub(super) fn check_token_balance(
    book: &LoroMap,
    account_id: &str,
    instrument_id: &str,
    date: &str,
    tx_id: &str,
    change: i64,
) -> Result<(), String> {
    let enough = with_changes(book, |changes| {
        let mut balance = change as i128;
        for other in changes {
            if other.account_id != account_id || other.instrument_id != instrument_id {
                continue;
            }
            if (other.occurred_on.as_str(), other.tx_id.as_str()) > (date, tx_id) && balance < 0 {
                return false;
            }
            balance += other.quantity_scaled as i128;
        }
        balance >= 0
    })?;
    if enough { Ok(()) } else { Err("加密货币余额不足".into()) }
}
