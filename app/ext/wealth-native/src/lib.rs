//! The app's portfolio data, kept in a Loro document (`loro.dev`): a JSON
//! state that merges across devices and keeps every change as history.
//!
//! TSX (`App.tsx`, `src/`) imports the module as `wealth-native`; its
//! TypeScript declarations are generated from these types into
//! `.nsh/types/wealth-native.d.ts`.

mod portfolio;

use nsh_core::prelude::*;

/// The portfolio document, shared by every screen of the app.
#[native_module("wealth-native")]
fn native(registry: &mut Registry) {
    registry.module::<Wealth>();
}

/// The portfolio kept in Loro: accounts, holdings and transactions, with the
/// document's version history.
#[module]
pub struct Wealth;

#[module]
impl Wealth {
    /// Empties the document. `open` then starts from the saved data, if the
    /// app hands it any, or from the starter portfolio.
    pub fn reset() {
        portfolio::reset();
    }

    /// Reads a saved Loro snapshot (base64, from `exportUpdate`) into the
    /// document. Called at launch with what the app kept, if anything.
    pub fn load(saved: String) -> Result<Snapshot, String> {
        if saved.is_empty() {
            return portfolio::seed();
        }
        portfolio::import_update(&saved)
    }

    /// The current portfolio.
    pub fn current() -> Result<Snapshot, String> {
        portfolio::current()
    }

    /// Adds an account; resolves with the new portfolio.
    pub fn add_account(name: String, kind: String, currency: String) -> Result<Snapshot, String> {
        portfolio::mutate(portfolio::Op::AddAccount {
            name,
            kind,
            currency,
        })
    }

    /// Changes an account's name.
    pub fn rename_account(id: String, name: String) -> Result<Snapshot, String> {
        portfolio::mutate(portfolio::Op::RenameAccount { id, name })
    }

    /// Removes an account with everything it holds.
    pub fn remove_account(id: String) -> Result<Snapshot, String> {
        portfolio::mutate(portfolio::Op::RemoveAccount { id })
    }

    /// Adds a holding; resolves with the new portfolio.
    #[allow(clippy::too_many_arguments)]
    pub fn add_holding(
        account: String,
        symbol: String,
        name: String,
        quantity: f64,
        cost: f64,
        currency: String,
        price: f64,
    ) -> Result<Snapshot, String> {
        portfolio::mutate(portfolio::Op::AddHolding {
            account,
            symbol,
            name,
            quantity,
            cost,
            currency,
            price,
        })
    }

    /// Records a transaction; resolves with the new portfolio.
    #[allow(clippy::too_many_arguments)]
    pub fn add_transaction(
        account: String,
        kind: String,
        symbol: String,
        quantity: f64,
        price: f64,
        fee: f64,
        date: String,
    ) -> Result<Snapshot, String> {
        portfolio::mutate(portfolio::Op::AddTransaction {
            account,
            kind,
            symbol,
            quantity,
            price,
            fee,
            date,
        })
    }

    /// Sets a holding's latest price.
    pub fn set_price(symbol: String, price: f64) -> Result<Snapshot, String> {
        portfolio::mutate(portfolio::Op::SetPrice { symbol, price })
    }

    /// Shows the portfolio as it was at `version` (one of the history's
    /// versions), without changing it.
    pub fn preview(version: String) -> Result<Snapshot, String> {
        portfolio::preview(&version)
    }

    /// Makes `version` the document's state again, as a new change.
    pub fn restore(version: String) -> Result<Snapshot, String> {
        portfolio::restore(&version)
    }

    /// The portfolio as JSON, to keep or move to another device.
    pub fn export() -> Result<String, String> {
        portfolio::export_snapshot()
    }

    /// Merges a JSON snapshot made by `export` into the document. Loro merges
    /// the two histories; it does not replace what is here.
    pub fn import(json: String) -> Result<Snapshot, String> {
        portfolio::import_snapshot(&json)
    }

    /// The Loro document as a base64 snapshot, for the app to keep in
    /// `Storage` and merge back at launch.
    pub fn export_update() -> Result<String, String> {
        portfolio::export_update()
    }

    /// Merges a Loro snapshot made by `exportUpdate`.
    pub fn import_update(base64: String) -> Result<Snapshot, String> {
        portfolio::import_update(&base64)
    }
}

/// The portfolio a screen shows, with the document's history.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Snapshot {
    /// The accounts, each with its holdings.
    pub accounts: Vec<Account>,
    /// The transactions, newest first.
    pub transactions: Vec<Transaction>,
    /// Every change to the document, newest first.
    pub history: Vec<Version>,
    /// The version shown: the latest, or the one `preview` asked for.
    pub version: String,
    /// The totals derived from the accounts.
    pub totals: Totals,
}

/// An account.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Account {
    /// Stable id, made by the module.
    pub id: String,
    /// What the user calls it.
    pub name: String,
    /// `brokerage`, `retirement`, `cash` or `crypto`.
    pub kind: String,
    /// Its currency (`USD`, `CNY`, …).
    pub currency: String,
    /// What it holds, the newest first.
    pub holdings: Vec<Holding>,
    /// The holdings' market value.
    pub value: f64,
    /// The holdings' cost.
    pub cost: f64,
}

/// A position in an account.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Holding {
    /// The ticker.
    pub symbol: String,
    /// Its display name.
    pub name: String,
    /// The units held.
    pub quantity: f64,
    /// The price paid per unit.
    pub cost: f64,
    /// The latest price per unit.
    pub price: f64,
    /// Its currency.
    pub currency: String,
    /// `quantity × price`.
    pub value: f64,
    /// `value − quantity × cost`.
    pub pnl: f64,
}

/// A recorded trade or payment.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Transaction {
    /// Stable id.
    pub id: String,
    /// The account's id.
    pub account: String,
    /// `buy`, `sell`, `dividend` or `deposit`.
    pub kind: String,
    /// The ticker, empty for a deposit.
    pub symbol: String,
    /// The units traded.
    pub quantity: f64,
    /// The price per unit.
    pub price: f64,
    /// The fee paid.
    pub fee: f64,
    /// The day, `YYYY-MM-DD`.
    pub date: String,
    /// `quantity × price`.
    pub amount: f64,
}

/// One change of the document's history.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Version {
    /// The change's Loro id (`peer@counter`), to pass to `preview` or
    /// `restore`.
    pub id: String,
    /// What the change did.
    pub message: String,
    /// When it was made, Unix milliseconds.
    pub timestamp: f64,
    /// Whether this is the document's current state.
    pub current: bool,
}

/// The portfolio's totals, in US dollars.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct Totals {
    /// `USD`.
    pub currency: String,
    /// The value of every holding.
    pub value: f64,
    /// The cost of every holding.
    pub cost: f64,
    /// `value − cost`.
    pub pnl: f64,
    /// The account with the largest value.
    #[prop(skip_none)]
    pub top_account: Option<String>,
    /// How many accounts hold something.
    pub account_count: usize,
    /// Every holding, whatever its account.
    pub holding_count: usize,
    /// Whether these totals are of an earlier version (`preview`).
    pub preview: bool,
}
