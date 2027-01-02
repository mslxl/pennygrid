//! Coins that move between accounts, in from nowhere, and out as fees.

use super::*;

const COIN: i64 = QUANTITY_SCALE;

/// Two accounts, and 2 BTC bought for ¥1,000.00 in the first.
fn coin_store() -> (Store, String) {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    for (id, name) in [("a", "A"), ("b", "B")] {
        run(&mut store, id, json!({
            "type": "create_account", "name": name, "kind": "investment", "subtype": "crypto", "currency": "CNY",
        }));
    }
    run(&mut store, "coin", json!({
        "type": "create_instrument", "ticker": "BTC", "mic": "", "name": "BTC", "instrument_type": "crypto", "currency": "",
    }));
    let coin = only_instrument(&store).id;
    run(&mut store, "buy", json!({
        "type": "record_trade", "account_id": "acc-a", "instrument_id": coin, "side": "buy",
        "quantity_scaled": 2 * COIN, "price_scaled": 0, "paid_minor": 100_000, "occurred_on": "2026-01-02",
    }));
    (store, coin)
}

fn held(store: &Store, account: &str) -> (i64, i64) {
    store
        .snapshot()
        .unwrap()
        .holdings
        .iter()
        .find(|holding| holding.account_id == account)
        .map_or((0, 0), |holding| (holding.quantity_scaled, holding.cost_minor))
}

fn row(store: &Store, id: &str) -> Transaction {
    store.snapshot().unwrap().transactions.into_iter().find(|row| row.id == id).unwrap()
}

fn healthy(store: &Store) {
    let errors: Vec<_> =
        store.health_report().issues.into_iter().filter(|issue| issue.severity == "error").collect();
    assert!(errors.is_empty(), "{errors:?}");
}

fn transfer(coin: &str, from: &str, to: &str, quantity: i64, cost: i64, day: &str) -> Value {
    json!({
        "type": "transfer_holding", "from_account_id": from, "to_account_id": to, "instrument_id": coin,
        "quantity_scaled": quantity, "cost_minor": cost, "occurred_on": day, "refs": ["venue:1", "venue:2"], "at_time": "08:30",
    })
}

#[test]
fn a_transfer_takes_its_cost_along_even_when_the_past_changes() {
    let (mut store, coin) = coin_store();
    run(&mut store, "move", transfer(&coin, "acc-a", "acc-b", COIN, 0, "2026-02-01"));
    assert_eq!(held(&store, "acc-a"), (COIN, 50_000));
    assert_eq!(held(&store, "acc-b"), (COIN, 50_000));
    let moved = row(&store, "tx-move");
    assert_eq!((moved.realized_minor, moved.occurred_time.as_str()), (0, "08:30"));
    assert_eq!(moved.refs, ["venue:1", "venue:2"]);
    // 2 more at ¥1,500.00 each, found out later: ¥1,000.00 each on average.
    run(&mut store, "earlier", json!({
        "type": "record_trade", "account_id": "acc-a", "instrument_id": coin, "side": "buy",
        "quantity_scaled": 2 * COIN, "price_scaled": 0, "paid_minor": 300_000, "occurred_on": "2026-01-10",
    }));
    assert_eq!(held(&store, "acc-a"), (3 * COIN, 300_000));
    assert_eq!(held(&store, "acc-b"), (COIN, 100_000));
    healthy(&store);
}

#[test]
fn units_come_from_and_go_to_no_account() {
    let (mut store, coin) = coin_store();
    run(&mut store, "in", transfer(&coin, "acc-none", "acc-a", COIN, 20_000, "2026-02-01"));
    assert_eq!(held(&store, "acc-a"), (3 * COIN, 120_000));
    run(&mut store, "out", transfer(&coin, "acc-a", "acc-none", COIN, 0, "2026-02-02"));
    assert_eq!(held(&store, "acc-a"), (2 * COIN, 80_000));
    assert_eq!(row(&store, "tx-out").realized_minor, 0);
    let snapshot = store.snapshot().unwrap();
    assert!(snapshot.holdings.iter().all(|holding| holding.account_id == "acc-a"));
    healthy(&store);
}

#[test]
fn a_fee_in_coins_is_an_expense_and_a_sale_and_a_reward_is_income() {
    let (mut store, coin) = coin_store();
    run(&mut store, "fee", json!({
        "type": "record_investment_fee", "account_id": "acc-a", "amount_minor": 800, "currency": "CNY",
        "instrument_id": coin, "quantity_scaled": COIN / 100, "occurred_on": "2026-02-01",
    }));
    // ¥8.00 of a coin that cost ¥5.00.
    let fee = row(&store, "tx-fee");
    assert_eq!((fee.amount_minor, fee.realized_minor, fee.account_id.as_str()), (800, 300, "acc-a"));
    assert_eq!(fee.category_id, "cat-investment-fee");
    assert_eq!(held(&store, "acc-a"), (2 * COIN - COIN / 100, 99_500));
    run(&mut store, "reward", json!({
        "type": "record_investment_income", "account_id": "acc-a", "kind": "reward", "instrument_id": coin,
        "gross_minor": 700, "quantity_scaled": COIN / 100, "currency": "CNY", "occurred_on": "2026-02-02",
    }));
    assert_eq!(held(&store, "acc-a"), (2 * COIN, 100_200));
    assert_eq!(row(&store, "tx-reward").income_minor, 700);
    // Worth less than a cent.
    run(&mut store, "dust", json!({
        "type": "record_investment_income", "account_id": "acc-a", "kind": "reward", "instrument_id": coin,
        "gross_minor": 0, "quantity_scaled": 1, "currency": "CNY", "occurred_on": "2026-02-03",
    }));
    healthy(&store);
}

#[test]
fn a_lower_count_is_no_sale() {
    let (mut store, coin) = coin_store();
    run(&mut store, "count", json!({
        "type": "sync_position", "account_id": "acc-a", "instrument_id": coin,
        "target_quantity_scaled": COIN, "cost_price_scaled": 900 * PRICE_SCALE, "occurred_on": "2026-02-01",
    }));
    assert_eq!(held(&store, "acc-a"), (COIN, 50_000));
    assert_eq!(row(&store, "tx-count").realized_minor, 0);
    healthy(&store);
}

#[test]
fn a_batch_makes_the_same_book_as_its_commands_one_by_one() {
    let trade = |coin: &str, side: &str, quantity: i64, paid: i64, day: &str| json!({
        "type": "record_trade", "account_id": "acc-a", "instrument_id": coin, "side": side,
        "quantity_scaled": quantity, "price_scaled": 0, "paid_minor": paid, "occurred_on": day,
    });
    let results: Vec<_> = [true, false]
        .into_iter()
        .map(|together| {
            let (mut store, coin) = coin_store();
            let commands = [
                ("sell", trade(&coin, "sell", COIN, 70_000, "2026-01-20")),
                // Found out later, and changes what the sale made.
                ("earlier", trade(&coin, "buy", COIN, 20_000, "2026-01-10")),
                // There is not as much of it.
                ("refused", transfer(&coin, "acc-a", "acc-b", 9 * COIN, 0, "2026-02-01")),
                ("move", transfer(&coin, "acc-a", "acc-b", COIN, 0, "2026-02-01")),
                ("last", trade(&coin, "sell", COIN / 2, 30_000, "2026-02-02")),
            ];
            let errors: Vec<_> = if together {
                let envelopes: Vec<_> = commands
                    .iter()
                    .map(|(id, payload)| (payload["type"].as_str().unwrap().to_string(), command(id, payload.clone())))
                    .collect();
                store.dispatch_batch(&envelopes).unwrap()
            } else {
                commands.iter().map(|(id, payload)| store.dispatch_quiet(&command(id, payload.clone()))).collect()
            };
            healthy(&store);
            let rows: Vec<_> = ["tx-sell", "tx-earlier", "tx-move", "tx-last"]
                .map(|id| row(&store, id))
                .iter()
                .map(|row| (row.realized_minor, row.amount_minor, row.security_quantity))
                .collect();
            (errors, rows, held(&store, "acc-a"), held(&store, "acc-b"))
        })
        .collect();
    assert_eq!(results[0], results[1]);
    assert_eq!(results[0].0.iter().filter(|result| result.is_err()).count(), 1);
    // ¥1,200.00 for 3: each cost ¥400.00.
    assert_eq!(results[0].1[0].0, 30_000);
}
