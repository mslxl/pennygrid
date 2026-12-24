use super::*;

#[test]
fn performance_computes_twr_irr_drawdown_and_benchmark() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    store
        .dispatch(&command(
            "cmd-perf-fund-1",
            json!({
                "type": "post_opening",
                "account_id": "acc-cmd-inv-account",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    buy_for_income(&mut store, &instrument_id);
    set_price(&mut store, &instrument_id, 10_000, "2026-01-01");
    set_price(&mut store, &instrument_id, 11_000, "2026-01-02");
    set_price(&mut store, &instrument_id, 12_000, "2026-01-03");
    store
        .dispatch(&command(
            "cmd-benchmark-instrument",
            json!({
                "type": "create_instrument",
                "ticker": "BENCH",
                "mic": "XNAS",
                "instrument_type": "etf",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    let benchmark_id = store
        .snapshot()
        .unwrap()
        .instruments
        .into_iter()
        .find(|instrument| instrument.ticker == "BENCH")
        .unwrap()
        .id;
    set_price(&mut store, &benchmark_id, 10_000, "2026-01-01");
    set_price(&mut store, &benchmark_id, 11_000, "2026-01-03");
    let snapshot = store
        .dispatch(&command(
            "cmd-set-benchmark",
            json!({"type": "set_benchmark", "instrument_id": benchmark_id}),
        ))
        .unwrap();
    let row = performance_of(&snapshot, "acc-cmd-inv-account");
    assert_eq!(row.start_on, "2026-01-01");
    assert_eq!(row.end_on, "2026-01-03");
    assert_eq!(row.start_value_minor, 100_000);
    assert_eq!(row.end_value_minor, 120_000);
    assert!((row.twr - 0.2).abs() < 1e-9);
    assert!((row.asset_return - 0.2).abs() < 1e-9);
    assert!((row.fx_return - 0.0).abs() < 1e-9);
    assert!((row.max_drawdown - 0.0).abs() < 1e-9);
    assert!(row.volatility > 0.0);
    assert!(row.annualized_return > 0.2);
    assert!(row.has_irr && row.irr > 0.2);
    assert!(row.has_benchmark);
    assert!((row.benchmark_return - 0.1).abs() < 1e-9);
    assert!((row.excess_return - 0.1).abs() < 1e-9);
    assert!(!row.partial);
}

#[test]
fn price_history_feeds_returns_but_not_the_valuation() {
    let mut store = investment_store();
    let id = only_instrument(&store).id;
    store
        .dispatch(&command(
            "cmd-history-fund",
            json!({
                "type": "post_opening",
                "account_id": "acc-cmd-inv-account",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    buy_for_income(&mut store, &id);
    store
        .dispatch(&command(
            "cmd-history-split",
            corporate_action_payload(&id, "split", "", 2, 1, 0, 0, "2026-01-03"),
        ))
        .unwrap();
    let before = store.snapshot().unwrap();
    // Closes as a source gives them: already in post-split units.
    let after = store
        .set_local_price_history(
            &json!([{
                "instrumentId": id,
                "currency": "CNY",
                "days": ["2026-01-01", "2026-01-02", "2026-01-03"],
                "pricesScaled": [5_000_000_000i64, 5_500_000_000i64, 6_000_000_000i64],
            }])
            .to_string(),
        )
        .unwrap();
    assert_eq!(before.instruments, after.instruments);
    assert_eq!(before.holdings, after.holdings);

    let history = store.price_history(&id).unwrap();
    let prices: Vec<i64> = history.points.iter().map(|point| point.price_scaled).collect();
    assert_eq!(prices, [5_000_000_000, 5_500_000_000, 6_000_000_000]);

    // The split itself is no gain: 10% on the 2nd, then 60/55.
    for account in ["", "acc-cmd-inv-account"] {
        let series = store.return_history(account).unwrap();
        assert_eq!(series.len(), 3);
        assert!((series[1].twr - 0.1).abs() < 1e-9, "{series:?}");
        assert!((series[2].twr - 0.2).abs() < 1e-9, "{series:?}");
    }
}

#[test]
fn a_synced_position_counts_as_paid_in_at_its_cost() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    set_price(&mut store, &instrument_id, 12_000, "2026-01-02");
    let snapshot = store
        .dispatch(&command(
            "cmd-synced",
            json!({
                "type": "sync_position",
                "account_id": "acc-cmd-inv-account",
                "instrument_id": instrument_id,
                "target_quantity_scaled": 1_000_000_000i64,
                "cost_price_scaled": 10_000_000_000i64,
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    let cost = snapshot.holdings[0].cost_minor;
    let row = performance_of(&snapshot, "acc-cmd-inv-account");
    assert!(cost > 0);
    assert_eq!(row.series.last().unwrap().net_invested_minor, cost);
    assert_eq!(row.end_value_minor - cost, snapshot.holdings[0].unrealized_minor);
}

fn sync_units(store: &mut Store, instrument_id: &str, units: i64, cost_cents: i64, day: &str) {
    store
        .dispatch(&command(
            &format!("cmd-sync-{day}"),
            json!({
                "type": "sync_position",
                "account_id": "acc-cmd-inv-account",
                "instrument_id": instrument_id,
                "target_quantity_scaled": units * QUANTITY_SCALE,
                "cost_price_scaled": cost_cents * 1_000_000,
                "occurred_on": day,
            }),
        ))
        .unwrap();
}

#[test]
fn a_synced_position_is_no_return() {
    let mut store = investment_store();
    let id = only_instrument(&store).id;
    for (day, price) in [("2026-01-01", 10_000), ("2026-01-02", 12_000), ("2026-01-03", 13_200)] {
        set_price(&mut store, &id, price, day);
    }
    sync_units(&mut store, &id, 10, 10_000, "2026-01-01");
    // Ten more, bought long ago for half their price.
    sync_units(&mut store, &id, 20, 6_000, "2026-01-02");
    let snapshot = store.snapshot().unwrap();
    let row = performance_of(&snapshot, "acc-cmd-inv-account");
    assert!((row.series[1].twr - 0.2).abs() < 1e-9, "{:?}", row.series);
    assert!((row.twr - 0.32).abs() < 1e-9, "{}", row.twr);
    assert!((row.asset_return - 0.32).abs() < 1e-9);
    assert_eq!(row.net_flow_minor, 100_000 + 120_000);
    assert_eq!(row.series[2].net_invested_minor, 100_000 + 60_000);
    let change = store.net_worth_report("2026-01-02", "2026-01-03").unwrap().attribution;
    assert_eq!(change.net_flow_minor, 120_000);
    assert_eq!(change.investment_pnl_minor, 20_000 + 24_000);
    assert_eq!(change.other_minor, 0);
}

#[test]
fn the_step_from_a_synced_cost_to_the_first_quote_is_no_return() {
    let mut store = investment_store();
    let id = only_instrument(&store).id;
    sync_units(&mut store, &id, 10, 5_000, "2026-01-01");
    set_price(&mut store, &id, 10_000, "2026-01-03");
    set_price(&mut store, &id, 11_000, "2026-01-04");
    let snapshot = store.snapshot().unwrap();
    let row = performance_of(&snapshot, "acc-cmd-inv-account");
    assert!((row.twr - 0.1).abs() < 1e-9, "{}", row.twr);
    assert_eq!(row.series.last().unwrap().net_invested_minor, 50_000);
    let change = store.net_worth_report("2026-01-01", "2026-01-04").unwrap().attribution;
    assert_eq!((change.net_flow_minor, change.investment_pnl_minor), (100_000, 10_000));
}

#[test]
fn a_trade_paid_from_another_account_and_a_reversed_one_are_no_return() {
    let mut store = investment_store();
    let id = only_instrument(&store).id;
    sync_units(&mut store, &id, 10, 10_000, "2026-01-01");
    for (day, price) in [("2026-01-01", 10_000), ("2026-01-02", 11_000), ("2026-01-04", 11_000)] {
        set_price(&mut store, &id, price, day);
    }
    let buy = |command_id: &str, cash_account: &str, day: &str| {
        command(
            command_id,
            json!({
                "type": "record_trade",
                "account_id": "acc-cmd-inv-account",
                "cash_account_id": cash_account,
                "instrument_id": id,
                "side": "buy",
                "quantity_scaled": 10 * QUANTITY_SCALE,
                "price_scaled": 11_000_000_000i64,
                "fee_minor": 0,
                "occurred_on": day,
            }),
        )
    };
    store.dispatch(&buy("cmd-from-cash", "acc-cash", "2026-01-02")).unwrap();
    store.dispatch(&buy("cmd-mistake", "acc-cmd-inv-account", "2026-01-03")).unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-undo",
            json!({
                "type": "reverse_transaction",
                "transaction_id": "tx-cmd-mistake",
                "occurred_on": "2026-01-04",
            }),
        ))
        .unwrap();
    let row = performance_of(&snapshot, "acc-cmd-inv-account");
    assert_eq!(row.end_value_minor, 220_000);
    assert_eq!(row.net_flow_minor, 100_000 + 110_000);
    assert!((row.twr - 0.1).abs() < 1e-9, "{}", row.twr);
    let change = store.net_worth_report("2026-01-01", "2026-01-04").unwrap().attribution;
    assert_eq!((change.net_flow_minor, change.investment_pnl_minor), (100_000, 10_000));
}

#[test]
fn performance_removes_external_flows_on_their_day() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    store
        .dispatch(&command(
            "cmd-perf-fund-2",
            json!({
                "type": "post_opening",
                "account_id": "acc-cmd-inv-account",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    buy_for_income(&mut store, &instrument_id);
    set_price(&mut store, &instrument_id, 10_000, "2026-01-01");
    set_price(&mut store, &instrument_id, 11_000, "2026-01-02");
    set_price(&mut store, &instrument_id, 12_000, "2026-01-03");
    store
        .dispatch(&command(
            "cmd-perf-opening",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 200_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-perf-transfer",
            json!({
                "type": "post_transfer",
                "from_account_id": "acc-cash",
                "to_account_id": "acc-cmd-inv-account",
                "amount_minor": 120_000,
                "currency": "CNY",
                "occurred_on": "2026-01-04",
            }),
        ))
        .unwrap();
    let row = performance_of(&snapshot, "acc-cmd-inv-account");
    assert_eq!(row.end_on, "2026-01-04");
    assert_eq!(row.end_value_minor, 240_000);
    // The initial 1,000 funding and the later 1,200 transfer are both
    // external contributions; neither is treated as return.
    assert_eq!(row.net_flow_minor, 220_000);
    let invested: Vec<i64> = row.series.iter().map(|point| point.net_invested_minor).collect();
    assert_eq!(invested, [100_000, 100_000, 100_000, 220_000]);
    assert!((row.twr - 0.2).abs() < 1e-9);
}

#[test]
fn performance_splits_asset_and_fx_returns() {
    let mut store = investment_store();
    store
        .dispatch(&command(
            "cmd-perf-usd-account",
            json!({
                "type": "create_account",
                "name": "美元券商",
                "kind": "investment",
                "subtype": "investment",
                "currency": "USD",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-perf-usd-instrument",
            json!({
                "type": "create_instrument",
                "ticker": "VOO",
                "mic": "ARCX",
                "instrument_type": "etf",
                "currency": "USD",
            }),
        ))
        .unwrap();
    let instrument_id = store
        .snapshot()
        .unwrap()
        .instruments
        .into_iter()
        .find(|instrument| instrument.ticker == "VOO")
        .unwrap()
        .id;
    store
        .dispatch(&command(
            "cmd-perf-usd-open",
            json!({
                "type": "post_opening",
                "account_id": "acc-cmd-perf-usd-account",
                "amount_minor": 100_000,
                "currency": "USD",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-perf-usd-buy",
            json!({
                "type": "record_trade",
                "account_id": "acc-cmd-perf-usd-account",
                "instrument_id": instrument_id,
                "side": "buy",
                "quantity_scaled": QUANTITY_SCALE * 10,
                "price_scaled": 10_000 * 1_000_000i64,
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    let set_usd_price = |store: &mut Store, price: i64, day: &str| {
        store
            .dispatch(&command(
                &format!("cmd-perf-usd-price-{day}"),
                json!({
                    "type": "set_manual_price",
                    "instrument_id": instrument_id,
                    "price_scaled": price * 1_000_000i64,
                    "currency": "USD",
                    "occurred_on": day,
                }),
            ))
            .unwrap();
    };
    set_usd_price(&mut store, 10_000, "2026-01-01");
    set_usd_price(&mut store, 11_000, "2026-01-02");
    store
        .dispatch(&command(
            "cmd-perf-usd-fx-1",
            json!({
                "type": "set_fx_rate",
                "from_currency": "USD",
                "to_currency": "CNY",
                "rate_scaled": 700_000_000i64,
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-perf-usd-fx-2",
            json!({
                "type": "set_fx_rate",
                "from_currency": "USD",
                "to_currency": "CNY",
                "rate_scaled": 770_000_000i64,
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    let row = performance_of(&snapshot, "acc-cmd-perf-usd-account");
    assert_eq!(row.start_value_minor, 700_000);
    assert_eq!(row.end_value_minor, 847_000);
    assert!((row.twr - 0.21).abs() < 1e-9);
    assert!((row.asset_return - 0.1).abs() < 1e-9);
    assert!((row.fx_return - 0.1).abs() < 1e-9);
    assert!(!row.missing_fx);
    assert!(!row.estimated_fx);
    assert!(!row.partial);
}

#[test]
fn performance_warns_instead_of_using_one_to_one_rates() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    buy_for_income(&mut store, &instrument_id);
    let snapshot = store.snapshot().unwrap();
    let row = performance_of(&snapshot, "acc-cmd-inv-account");
    assert!(row.missing_prices);
    assert!(row.partial);
    assert!((row.twr - 0.0).abs() < 1e-9);

    store
        .dispatch(&command(
            "cmd-perf-usd-account-2",
            json!({
                "type": "create_account",
                "name": "美元券商",
                "kind": "investment",
                "subtype": "investment",
                "currency": "USD",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-perf-usd-instrument-2",
            json!({
                "type": "create_instrument",
                "ticker": "QQQ",
                "mic": "XNAS",
                "instrument_type": "etf",
                "currency": "USD",
            }),
        ))
        .unwrap();
    let usd_id = store
        .snapshot()
        .unwrap()
        .instruments
        .into_iter()
        .find(|instrument| instrument.ticker == "QQQ")
        .unwrap()
        .id;
    store
        .dispatch(&command(
            "cmd-perf-usd-buy-2",
            json!({
                "type": "record_trade",
                "account_id": "acc-cmd-perf-usd-account-2",
                "instrument_id": usd_id,
                "side": "buy",
                "quantity_scaled": QUANTITY_SCALE * 10,
                "price_scaled": 10_000 * 1_000_000i64,
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-perf-usd-price-2",
            json!({
                "type": "set_manual_price",
                "instrument_id": usd_id,
                "price_scaled": 11_000 * 1_000_000i64,
                "currency": "USD",
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    let row = performance_of(&snapshot, "acc-cmd-perf-usd-account-2");
    assert!(row.missing_fx);
    assert!(row.partial);
    assert_eq!(row.end_value_minor, 0);
}
