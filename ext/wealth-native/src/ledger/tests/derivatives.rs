use super::*;

fn create_option_instrument(
    store: &mut Store,
    ticker: &str,
    underlying_id: &str,
    option_kind: &str,
    strike_minor: i64,
    multiplier: i64,
) -> String {
    store
        .dispatch(&command(
            &format!("cmd-create-{ticker}"),
            json!({
                "type": "create_instrument",
                "ticker": ticker,
                "mic": "OPRA",
                "name": ticker,
                "instrument_type": "option",
                "currency": "CNY",
                "underlying_instrument_id": underlying_id,
                "option_kind": option_kind,
                "strike_minor": strike_minor,
                "expiry_on": "2026-12-31",
                "multiplier": multiplier,
            }),
        ))
        .unwrap();
    store
        .snapshot()
        .unwrap()
        .instruments
        .into_iter()
        .find(|instrument| instrument.ticker == ticker)
        .unwrap()
        .id
}

fn create_bond_instrument(
    store: &mut Store,
    ticker: &str,
    face_value_minor: i64,
    coupon_rate_bps: i64,
    coupon_frequency: i64,
    conversion_instrument_id: &str,
    conversion_ratio_num: i64,
    conversion_ratio_den: i64,
) -> String {
    store
        .dispatch(&command(
            &format!("cmd-create-{ticker}"),
            json!({
                "type": "create_instrument",
                "ticker": ticker,
                "mic": "SSE",
                "name": ticker,
                "instrument_type": "bond",
                "currency": "CNY",
                "face_value_minor": face_value_minor,
                "coupon_rate_bps": coupon_rate_bps,
                "coupon_frequency": coupon_frequency,
                "maturity_on": "2028-01-01",
                "conversion_instrument_id": conversion_instrument_id,
                "conversion_ratio_num": conversion_ratio_num,
                "conversion_ratio_den": conversion_ratio_den,
            }),
        ))
        .unwrap();
    store
        .snapshot()
        .unwrap()
        .instruments
        .into_iter()
        .find(|instrument| instrument.ticker == ticker)
        .unwrap()
        .id
}

#[test]
fn short_sale_opens_negative_position_and_cover_realizes_gain() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    let opened = store
        .dispatch(&command(
            "cmd-short-open",
            trade_payload(
                &instrument_id,
                "sell",
                QUANTITY_SCALE * 10,
                10_000,
                0,
                "2026-01-01",
            ),
        ))
        .unwrap();
    let holding = holding_of(&opened, &instrument_id);
    assert_eq!(holding.quantity_scaled, -QUANTITY_SCALE * 10);
    assert!(holding.short);
    assert_eq!(holding.cost_minor, -100_000);
    assert_eq!(holding.wac_scaled, 10_000_000_000);

    set_price(&mut store, &instrument_id, 8_000, "2026-01-02");
    let marked = store.snapshot().unwrap();
    let holding = holding_of(&marked, &instrument_id);
    assert_eq!(holding.market_value_minor, -80_000);
    assert_eq!(holding.unrealized_minor, 20_000);

    let covered = store
        .dispatch(&command(
            "cmd-short-cover",
            trade_payload(
                &instrument_id,
                "buy",
                QUANTITY_SCALE * 10,
                8_000,
                0,
                "2026-01-03",
            ),
        ))
        .unwrap();
    assert!(covered.holdings.is_empty());
    assert_eq!(category_total(&covered, CAT_INVESTMENT_GAIN), 20_000);
    let account = covered
        .accounts
        .iter()
        .find(|account| account.id == "acc-cmd-inv-account")
        .unwrap();
    assert_eq!(account.balances[0].amount_minor, 20_000);
}

#[test]
fn options_use_multiplier_and_handle_expiry_and_exercise() {
    let mut store = investment_store();
    let underlying_id = only_instrument(&store).id;
    let option_id =
        create_option_instrument(&mut store, "AAPL-C100", &underlying_id, "call", 10_000, 100);
    let bought = store
        .dispatch(&command(
            "cmd-opt-buy",
            trade_payload(&option_id, "buy", QUANTITY_SCALE, 500, 0, "2026-01-01"),
        ))
        .unwrap();
    let holding = holding_of(&bought, &option_id);
    assert_eq!(holding.quantity_scaled, QUANTITY_SCALE);
    assert_eq!(holding.cost_minor, 50_000);
    assert_eq!(holding.multiplier, 100);

    set_price(&mut store, &option_id, 800, "2026-01-02");
    let marked = store.snapshot().unwrap();
    let holding = holding_of(&marked, &option_id);
    assert_eq!(holding.market_value_minor, 80_000);
    assert_eq!(holding.unrealized_minor, 30_000);

    let sold = store
        .dispatch(&command(
            "cmd-opt-sell",
            trade_payload(&option_id, "sell", QUANTITY_SCALE, 800, 0, "2026-01-03"),
        ))
        .unwrap();
    assert_eq!(category_total(&sold, CAT_INVESTMENT_GAIN), 30_000);
    assert!(
        sold.holdings
            .iter()
            .all(|holding| holding.instrument_id != option_id)
    );

    // A fresh contract expires worthless: its premium is the loss.
    store
        .dispatch(&command(
            "cmd-opt-buy-expire",
            trade_payload(&option_id, "buy", QUANTITY_SCALE, 500, 0, "2026-01-04"),
        ))
        .unwrap();
    let expired = store
        .dispatch(&command(
            "cmd-opt-expire",
            json!({
                "type": "record_option_action",
                "account_id": "acc-cmd-inv-account",
                "instrument_id": option_id,
                "kind": "expire",
                "occurred_on": "2026-01-05",
            }),
        ))
        .unwrap();
    assert!(
        expired
            .holdings
            .iter()
            .all(|holding| holding.instrument_id != option_id)
    );

    // Buy one more contract and exercise it into shares.
    store
        .dispatch(&command(
            "cmd-opt-buy-exercise",
            trade_payload(&option_id, "buy", QUANTITY_SCALE, 500, 0, "2026-01-06"),
        ))
        .unwrap();
    let exercised = store
        .dispatch(&command(
            "cmd-opt-exercise",
            json!({
                "type": "record_option_action",
                "account_id": "acc-cmd-inv-account",
                "instrument_id": option_id,
                "kind": "exercise",
                "occurred_on": "2026-01-07",
            }),
        ))
        .unwrap();
    assert!(
        exercised
            .holdings
            .iter()
            .all(|holding| holding.instrument_id != option_id)
    );
    let shares = holding_of(&exercised, &underlying_id);
    assert_eq!(shares.quantity_scaled, QUANTITY_SCALE * 100);
    assert_eq!(shares.cost_minor, 1_050_000);
    let account = exercised
        .accounts
        .iter()
        .find(|account| account.id == "acc-cmd-inv-account")
        .unwrap();
    // 3 bought contracts (1500) minus 800 sale plus 2 more (1000) and
    // 10,000 strike: cash is -11,700 before fees (none).
    assert_eq!(account.balances[0].amount_minor, -1_070_000);
}

#[test]
fn put_exercise_and_short_call_assignment_balance_cash_and_holdings() {
    let mut store = investment_store();
    let underlying_id = only_instrument(&store).id;
    store
        .dispatch(&command(
            "cmd-underlying-buy",
            trade_payload(
                &underlying_id,
                "buy",
                QUANTITY_SCALE * 100,
                8_000,
                0,
                "2026-01-01",
            ),
        ))
        .unwrap();
    let put_id =
        create_option_instrument(&mut store, "AAPL-P100", &underlying_id, "put", 10_000, 100);
    store
        .dispatch(&command(
            "cmd-put-buy",
            trade_payload(&put_id, "buy", QUANTITY_SCALE, 500, 0, "2026-01-02"),
        ))
        .unwrap();
    let exercised = store
        .dispatch(&command(
            "cmd-put-exercise",
            json!({
                "type": "record_option_action",
                "account_id": "acc-cmd-inv-account",
                "instrument_id": put_id,
                "kind": "exercise",
                "occurred_on": "2026-01-03",
            }),
        ))
        .unwrap();
    // Strike 10,000 - stock basis 8,000 - premium 500 = 1,500 gain.
    assert_eq!(category_total(&exercised, CAT_INVESTMENT_GAIN), 150_000);
    assert!(
        exercised
            .holdings
            .iter()
            .all(|holding| holding.instrument_id != underlying_id)
    );
    assert!(
        exercised
            .holdings
            .iter()
            .all(|holding| holding.instrument_id != put_id)
    );

    // Written call assigned without underlying shares opens a short.
    let call_id = create_option_instrument(
        &mut store,
        "AAPL-C100W",
        &underlying_id,
        "call",
        10_000,
        100,
    );
    store
        .dispatch(&command(
            "cmd-call-write",
            trade_payload(&call_id, "sell", QUANTITY_SCALE, 500, 0, "2026-01-04"),
        ))
        .unwrap();
    let assigned = store
        .dispatch(&command(
            "cmd-call-assign",
            json!({
                "type": "record_option_action",
                "account_id": "acc-cmd-inv-account",
                "instrument_id": call_id,
                "kind": "assign",
                "occurred_on": "2026-01-05",
            }),
        ))
        .unwrap();
    assert!(
        assigned
            .holdings
            .iter()
            .all(|holding| holding.instrument_id != call_id)
    );
    let short = holding_of(&assigned, &underlying_id);
    assert_eq!(short.quantity_scaled, -QUANTITY_SCALE * 100);
    assert!(short.short);
    assert_eq!(short.cost_minor, -1_000_000);
    // The writer keeps the 500 premium; the earlier put exercise's 1,500
    // gain is still in the same category.
    assert_eq!(category_total(&assigned, CAT_INVESTMENT_GAIN), 200_000);
}

#[test]
fn bond_coupon_maturity_and_conversion_post_income_and_zero_position() {
    let mut store = investment_store();
    let bond_id = create_bond_instrument(&mut store, "BOND-5", 10_000, 500, 2, "", 0, 0);
    store
        .dispatch(&command(
            "cmd-bond-buy",
            trade_payload(&bond_id, "buy", QUANTITY_SCALE * 10, 9_500, 0, "2026-01-01"),
        ))
        .unwrap();
    let coupon = store
        .dispatch(&command(
            "cmd-bond-coupon",
            json!({
                "type": "record_bond_action",
                "account_id": "acc-cmd-inv-account",
                "instrument_id": bond_id,
                "kind": "coupon",
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    // 10 bonds * face 100 * 5% / 2 = 25.
    assert_eq!(category_total(&coupon, CAT_INTEREST_INCOME), 2_500);
    assert_eq!(
        holding_of(&coupon, &bond_id).quantity_scaled,
        QUANTITY_SCALE * 10
    );

    let matured = store
        .dispatch(&command(
            "cmd-bond-maturity",
            json!({
                "type": "record_bond_action",
                "account_id": "acc-cmd-inv-account",
                "instrument_id": bond_id,
                "kind": "maturity",
                "occurred_on": "2026-01-03",
            }),
        ))
        .unwrap();
    assert!(
        matured
            .holdings
            .iter()
            .all(|holding| holding.instrument_id != bond_id)
    );
    assert_eq!(category_total(&matured, CAT_INVESTMENT_GAIN), 5_000);

    // A convertible bond moves its cost into the target stock.
    store
        .dispatch(&command(
            "cmd-conv-stock",
            json!({
                "type": "create_instrument",
                "ticker": "MSFT",
                "mic": "XNAS",
                "name": "Microsoft",
                "instrument_type": "stock",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    let target_id = store
        .snapshot()
        .unwrap()
        .instruments
        .into_iter()
        .find(|instrument| instrument.ticker == "MSFT")
        .unwrap()
        .id;
    let convertible_id =
        create_bond_instrument(&mut store, "CB-2", 10_000, 300, 1, &target_id, 2, 1);
    store
        .dispatch(&command(
            "cmd-cb-buy",
            trade_payload(
                &convertible_id,
                "buy",
                QUANTITY_SCALE * 10,
                10_000,
                0,
                "2026-01-04",
            ),
        ))
        .unwrap();
    let converted = store
        .dispatch(&command(
            "cmd-cb-convert",
            json!({
                "type": "record_bond_action",
                "account_id": "acc-cmd-inv-account",
                "instrument_id": convertible_id,
                "kind": "conversion",
                "occurred_on": "2026-01-05",
            }),
        ))
        .unwrap();
    assert!(
        converted
            .holdings
            .iter()
            .all(|holding| holding.instrument_id != convertible_id)
    );
    let stock = holding_of(&converted, &target_id);
    assert_eq!(stock.quantity_scaled, QUANTITY_SCALE * 20);
    assert_eq!(stock.cost_minor, 100_000);
}
