use std::time::{Duration, Instant};

use super::*;

mod accounts;
mod coins;
mod acl;
mod allocation;
mod benchmarks;
mod books;
mod budgets;
mod cost_basis;
mod credit_cards;
mod derivatives;
mod events;
mod goals;
mod health;
mod identity;
mod imports;
mod income;
mod loans;
mod net_worth;
mod plans;
mod portfolios;
mod replica;
mod returns;
mod store;
mod trades;
mod transactions;

fn command(id: &str, payload: Value) -> String {
    command_with(BOOK_ID, DEVICE_ID, id, payload)
}

fn command_with(book_id: &str, device_id: &str, id: &str, payload: Value) -> String {
    json!({
        "command_id": id,
        "book_id": book_id,
        "device_id": device_id,
        "issued_at": "2026-12-07T00:00:00Z",
        "acl_rev": 1,
        "payload": payload,
    })
    .to_string()
}

fn opening_payload(amount_minor: i64) -> Value {
    json!({
        "type": "post_opening",
        "account_id": "acc-cash",
        "amount_minor": amount_minor,
        "currency": "CNY",
        "occurred_on": "2026-12-07",
    })
}

/// One of the three everyday writes the convergence test mixes: income on
/// even steps, a transfer on every fifth odd step, and an expense on the
/// remaining odd steps.
fn mixed_payload(index: usize, income_minor: i64, savings_id: &str) -> Value {
    if index % 2 == 0 {
        json!({
            "type": "post_income",
            "account_id": "acc-cash",
            "category_id": "cat-salary",
            "amount_minor": income_minor,
            "currency": "CNY",
            "occurred_on": "2026-12-07",
        })
    } else if index % 5 == 0 {
        json!({
            "type": "post_transfer",
            "from_account_id": "acc-cash",
            "to_account_id": savings_id,
            "amount_minor": 1,
            "currency": "CNY",
            "occurred_on": "2026-12-07",
        })
    } else {
        json!({
            "type": "post_expense",
            "account_id": "acc-cash",
            "category_id": "cat-food",
            "amount_minor": 1,
            "currency": "CNY",
            "occurred_on": "2026-12-07",
        })
    }
}

fn fx_rate(store: &mut Store, command_id: &str, from: &str, to: &str, rate: i64) {
    store
        .dispatch(&command(
            command_id,
            json!({
                "type": "set_fx_rate",
                "from_currency": from,
                "to_currency": to,
                "rate_scaled": rate,
            }),
        ))
        .unwrap();
}

fn opening(store: &mut Store, command_id: &str, account_id: &str, amount: i64, currency: &str) {
    store
        .dispatch(&command(
            command_id,
            json!({
                "type": "post_opening",
                "account_id": account_id,
                "amount_minor": amount,
                "currency": currency,
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
}

fn category_total(snapshot: &Snapshot, id: &str) -> i64 {
    snapshot
        .categories
        .iter()
        .find(|category| category.id == id)
        .map(|category| category.total_minor)
        .unwrap_or(0)
}

fn account_balance(snapshot: &Snapshot, id: &str) -> i64 {
    snapshot
        .accounts
        .iter()
        .find(|account| account.id == id)
        .map(|account| {
            account
                .balances
                .iter()
                .map(|balance| balance.amount_minor)
                .sum()
        })
        .unwrap_or(0)
}

fn transaction_of<'a>(snapshot: &'a Snapshot, id: &str) -> &'a Transaction {
    snapshot
        .transactions
        .iter()
        .find(|transaction| transaction.id == id)
        .unwrap()
}

/// Two stores paired the way the LAN protocol pairs them: A owns the
/// book, B is a fresh sibling that receives the root, ACL and Book.
fn paired_stores() -> (Store, Store) {
    let mut owner = Store::new();
    owner.seed_for_test().unwrap();
    let mut sibling = Store::new();
    sibling.seed_with_device("device-b", "第二台").unwrap();
    let sibling_device = sibling
        .snapshot()
        .unwrap()
        .identity
        .devices
        .into_iter()
        .find(|device| device.id == "device-b")
        .unwrap();
    owner
        .pair_device(&PeerDevice::from(sibling_device))
        .unwrap();
    let bootstrap = owner.bootstrap_data().unwrap();
    sibling.install_bootstrap(&bootstrap).unwrap();
    (owner, sibling)
}

/// Exchanges until both hold the same; returns how many commands arrived.
fn sync_both(left: &mut Store, right: &mut Store) -> usize {
    let before = left.command_count() + right.command_count();
    pull(right, left).unwrap();
    pull(left, right).unwrap();
    // What `left` settled, if anything.
    pull(right, left).unwrap();
    left.command_count() + right.command_count() - before
}

fn join_member(role: &str) -> (Store, Store) {
    let mut owner = Store::new();
    owner.seed_for_test().unwrap();
    let mut member = Store::new();
    member.seed_with_device("device-member", "成员机").unwrap();
    let device = member
        .snapshot()
        .unwrap()
        .identity
        .devices
        .into_iter()
        .find(|device| device.id == "device-member")
        .unwrap();
    let device = PeerDevice::from(device);
    owner.pair_member(&device, role).unwrap();
    let bootstrap = owner.member_bootstrap_data(role).unwrap();
    member.install_member_bootstrap(&bootstrap).unwrap();
    (owner, member)
}

fn expense(amount: i64) -> Value {
    json!({
        "type": "post_expense",
        "account_id": "acc-cash",
        "category_id": "cat-food",
        "amount_minor": amount,
        "currency": "CNY",
        "occurred_on": "2026-12-08",
    })
}

fn run(store: &mut Store, id: &str, payload: Value) {
    store.dispatch_quiet(&command(id, payload)).unwrap();
}

/// Both replicas hold one history, not two that look alike.
fn assert_same_book(left: &Store, right: &Store) {
    assert_eq!(left.book.oplog_vv(), right.book.oplog_vv());
    assert_eq!(left.book.get_deep_value(), right.book.get_deep_value());
    assert_eq!(left.signatures, right.signatures);
    let errors: Vec<_> = left
        .health_report()
        .issues
        .into_iter()
        .filter(|issue| issue.severity == "error")
        .collect();
    assert!(errors.is_empty(), "{errors:?}");
}

fn plan_payload(start_on: &str, frequency: &str, auto_post: bool) -> Value {
    json!({
        "type": "create_plan",
        "name": "工资",
        "kind": "income",
        "account_id": "acc-cash",
        "category_id": "cat-salary",
        "amount_minor": 100,
        "currency": "CNY",
        "frequency": frequency,
        "interval": 1,
        "start_on": start_on,
        "auto_post": auto_post,
    })
}

fn investment_store() -> Store {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-inv-account",
            json!({
                "type": "create_account",
                "name": "券商账户",
                "kind": "investment",
                "subtype": "investment",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-inv-instrument",
            json!({
                "type": "create_instrument",
                "ticker": "AAPL",
                "mic": "XNAS",
                "name": "Apple",
                "instrument_type": "stock",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    store
}

fn only_instrument(store: &Store) -> Instrument {
    store
        .snapshot()
        .unwrap()
        .instruments
        .into_iter()
        .next()
        .unwrap()
}

fn trade_payload(
    instrument_id: &str,
    side: &str,
    quantity_scaled: i64,
    price_cents: i64,
    fee_minor: i64,
    occurred_on: &str,
) -> Value {
    json!({
        "type": "record_trade",
        "account_id": "acc-cmd-inv-account",
        "instrument_id": instrument_id,
        "side": side,
        "quantity_scaled": quantity_scaled,
        "price_scaled": price_cents * 1_000_000i64,
        "fee_minor": fee_minor,
        "occurred_on": occurred_on,
    })
}

fn buy_for_income(store: &mut Store, instrument_id: &str) {
    store
        .dispatch(&command(
            "cmd-income-buy",
            trade_payload(
                instrument_id,
                "buy",
                QUANTITY_SCALE * 10,
                10_000,
                0,
                "2026-01-01",
            ),
        ))
        .unwrap();
}

fn performance_of<'a>(snapshot: &'a Snapshot, account_id: &str) -> &'a AccountPerformance {
    snapshot
        .performance
        .iter()
        .find(|row| row.account_id == account_id)
        .unwrap()
}

fn set_price(store: &mut Store, instrument_id: &str, price_cents: i64, day: &str) {
    store
        .dispatch(&command(
            &format!("cmd-price-{instrument_id}-{day}"),
            json!({
                "type": "set_manual_price",
                "instrument_id": instrument_id,
                "price_scaled": price_cents * 1_000_000i64,
                "currency": "CNY",
                "occurred_on": day,
            }),
        ))
        .unwrap();
}

fn corporate_action_payload(
    instrument_id: &str,
    kind: &str,
    to_instrument_id: &str,
    ratio_num: i64,
    ratio_den: i64,
    quantity_scaled: i64,
    price_cents: i64,
    occurred_on: &str,
) -> Value {
    json!({
        "type": "record_corporate_action",
        "account_id": "acc-cmd-inv-account",
        "instrument_id": instrument_id,
        "kind": kind,
        "to_instrument_id": to_instrument_id,
        "ratio_num": ratio_num,
        "ratio_den": ratio_den,
        "quantity_scaled": quantity_scaled,
        "price_scaled": price_cents * 1_000_000i64,
        "occurred_on": occurred_on,
    })
}

fn holding_of<'a>(snapshot: &'a Snapshot, instrument_id: &str) -> &'a Holding {
    snapshot
        .holdings
        .iter()
        .find(|holding| holding.instrument_id == instrument_id)
        .unwrap()
}

/// `store` asks `from` for what it lacks, as the sync node does.
fn pull(store: &mut Store, from: &Store) -> Result<bool, String> {
    let (reply, _) = from.book_reply(&store.book_pull()?)?;
    store.apply_book_reply(&reply)
}
