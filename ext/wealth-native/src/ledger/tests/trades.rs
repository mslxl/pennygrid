use super::*;

#[test]
fn crypto_pair_settlement_display_crypto_and_fiat_ratios() {
    let mut store = investment_store();
    let mut add = |ticker: &str| {
        store
            .dispatch(&command(
                ticker,
                json!({
                    "type": "create_instrument", "ticker": ticker, "name": ticker,
                    "instrument_type": "crypto", "currency": "CNY", "mic": "",
                }),
            ))
            .unwrap()
            .instruments
            .into_iter()
            .find(|item| item.ticker == ticker)
            .unwrap()
            .id
    };
    let usdt = add("USDT");
    let btc = add("BTC");
    let eth = add("ETH");
    assert_eq!(
        store
            .snapshot()
            .unwrap()
            .instruments
            .iter()
            .find(|item| item.id == btc)
            .unwrap()
            .currency,
        ""
    );
    let unit = QUANTITY_SCALE;
    let account_id = store
        .snapshot()
        .unwrap()
        .accounts
        .into_iter()
        .find(|a| a.kind == "investment")
        .unwrap()
        .id;

    // Book-wide shared crypto-to-fiat ratio: 1 USDT = 7.00 CNY.
    store
        .dispatch(&command(
            "usdt-ratio",
            json!({
                "type": "set_crypto_fiat_rate",
                "ticker": "USDT",
                "currency": "CNY",
                "rate_scaled": 7 * PRICE_SCALE,
                "occurred_on": "2026-01-01"
            }),
        ))
        .unwrap();
    // Choose USDT as this account's display cryptocurrency.
    store
        .dispatch(&command(
            "pick-display",
            json!({
                "type": "update_account",
                "account_id": account_id,
                "display_crypto": "USDT"
            }),
        ))
        .unwrap();

    // Buy 100 USDT with CNY cash (700 CNY).
    store
        .dispatch(&command(
            "deposit",
            trade_payload(&usdt, "buy", unit * 100, 700, 0, "2026-01-01"),
        ))
        .unwrap();

    // Trying to spend 101 USDT fails without mutating anything.
    let mut trade = trade_payload(&btc, "buy", unit / 1000, 0, 300, "2026-01-02");
    trade["pair_price_scaled"] = json!(48_571_428_5714i64 / 10); // ~48571.43 BTC/USDT
    trade["settlement"] = json!({ "instrument_id": usdt, "quantity_scaled": 101 * unit });
    assert!(store.dispatch(&command("excess", trade.clone())).is_err());
    assert_eq!(store.snapshot().unwrap().transactions.len(), 1);

    // Buy 0.001 BTC settled with 49 USDT (48,571.42857143 USDT/BTC -> 340.00 CNY gross + 3.00 CNY fee).
    let mut buy_btc = trade_payload(&btc, "buy", unit / 1000, 34_000_000, 300, "2026-01-02");
    buy_btc["pair_price_scaled"] = json!(48_571_42857143i64 / 1000 * 1000);
    buy_btc["settlement"] = json!({ "instrument_id": usdt, "quantity_scaled": 49 * unit });
    let snapshot = store.dispatch(&command("buy-btc", buy_btc)).unwrap();
    assert_eq!(holding_of(&snapshot, &usdt).quantity_scaled, 51 * unit);
    assert_eq!(holding_of(&snapshot, &btc).cost_minor, 34_300);
    assert_eq!(holding_of(&snapshot, &btc).quote_crypto, "USDT");
    assert_eq!(transaction_of(&snapshot, "tx-buy-btc").settlement_currency, "USDT");
    assert_eq!(transaction_of(&snapshot, "tx-buy-btc").cost_currency, "CNY");

    // Exchange public ticker quote for BTC/USDT = 50,000 updates BTC to 50 USDT (350 CNY) and +7 CNY unrealized.
    let quoted = store
        .set_local_pair_quote("BTC", "USDT", 50_000 * PRICE_SCALE, "2026-01-02")
        .unwrap();
    assert_eq!(holding_of(&quoted, &btc).quote_value_scaled, 50 * unit);
    assert_eq!(holding_of(&quoted, &btc).market_value_minor, 35_000);
    assert_eq!(holding_of(&quoted, &btc).price_source, "local");
    assert_eq!(holding_of(&quoted, &btc).unrealized_minor, 700);

    // Manual pair price on the same day overrides the live exchange quote.
    let manual = store
        .dispatch(&command(
            "manual-pair",
            json!({
                "type": "set_pair_price",
                "base_ticker": "BTC",
                "quote_ticker": "USDT",
                "price_scaled": 60_000 * PRICE_SCALE,
                "occurred_on": "2026-01-02"
            }),
        ))
        .unwrap();
    assert_eq!(holding_of(&manual, &btc).quote_value_scaled, 60 * unit);
    assert_eq!(holding_of(&manual, &btc).market_value_minor, 42_000);
    assert_eq!(holding_of(&manual, &btc).price_source, "manual");

    // Equal status: buy 0.01 ETH using 0.0004 BTC (ETH/BTC = 0.04) -> 2-hop ETH->BTC->USDT = 2,400 USDT!
    let mut buy_eth = trade_payload(&eth, "buy", unit / 100, 0, 0, "2026-01-02");
    buy_eth["pair_price_scaled"] = json!(PRICE_SCALE / 25); // 0.04 BTC per ETH
    buy_eth["settlement"] = json!({ "instrument_id": btc, "quantity_scaled": unit / 2500 });
    let with_eth = store.dispatch(&command("buy-eth", buy_eth)).unwrap();
    assert_eq!(holding_of(&with_eth, &btc).quantity_scaled, 6 * unit / 10_000);
    assert_eq!(holding_of(&with_eth, &eth).quote_crypto, "USDT");
    assert_eq!(holding_of(&with_eth, &eth).quote_price_scaled, 2_400 * PRICE_SCALE);
    assert_eq!(holding_of(&with_eth, &eth).quote_value_scaled, 24 * unit);

    // Switch display crypto to BTC (and add a second book-wide ratio 1 BTC = 420,000 CNY).
    store
        .dispatch(&command(
            "btc-ratio",
            json!({
                "type": "set_crypto_fiat_rate",
                "ticker": "BTC",
                "currency": "CNY",
                "rate_scaled": 420_000 * PRICE_SCALE,
                "occurred_on": "2026-01-02"
            }),
        ))
        .unwrap();
    let btc_view = store
        .dispatch(&command(
            "pick-btc",
            json!({
                "type": "update_account",
                "account_id": account_id,
                "display_crypto": "BTC"
            }),
        ))
        .unwrap();
    assert_eq!(holding_of(&btc_view, &eth).quote_crypto, "BTC");
    assert_eq!(holding_of(&btc_view, &eth).quote_price_scaled, PRICE_SCALE / 25);
    assert_eq!(holding_of(&btc_view, &usdt).quote_crypto, "BTC");
    assert_eq!(holding_of(&btc_view, &usdt).market_value_minor, 35_700); // 51 USDT * 7 CNY = 357 CNY

    // Undo ETH/BTC from settlement leg, then test sell BTC->USDT and bidirectional undo + balance guard.
    store
        .dispatch(&command(
            "undo-eth",
            json!({
                "type": "reverse_transaction", "transaction_id": "tx-buy-eth-settlement",
                "occurred_on": "2026-01-02"
            }),
        ))
        .unwrap();
    let mut sale = trade_payload(&btc, "sell", unit / 1000, 35_000_000, 0, "2026-01-03");
    sale["settlement"] = json!({ "instrument_id": usdt, "quantity_scaled": 50 * unit });
    let snapshot = store.dispatch(&command("sell-btc", sale)).unwrap();
    assert_eq!(holding_of(&snapshot, &usdt).quantity_scaled, 101 * unit);
    assert_eq!(transaction_of(&snapshot, "tx-sell-btc").realized_minor, 700);
    // With no pair price given, the quantities make it: 50 USDT for 0.001 BTC.
    let book = store.book.get_map(BOOK_ROOT);
    let sold = transaction_map(&book, "tx-sell-btc").unwrap();
    assert_eq!(map_int(&sold, "pair_price_scaled"), 50_000 * PRICE_SCALE);
    let account = snapshot
        .accounts
        .iter()
        .find(|a| a.kind == "investment")
        .unwrap();
    assert_eq!(account.balances[0].amount_minor, -70_000);

    // Spending the received USDT blocks reversing the BTC sale until that spend is undone.
    let spend = trade_payload(&usdt, "sell", 80 * unit, 700, 0, "2026-01-04");
    store.dispatch(&command("spend-token", spend)).unwrap();
    assert!(
        store
            .dispatch(&command(
                "blocked-undo",
                json!({
                    "type": "reverse_transaction", "transaction_id": "tx-sell-btc",
                    "occurred_on": "2026-01-05"
                }),
            ))
            .is_err()
    );
    let after_blocked = store.snapshot().unwrap();
    assert!(transaction_of(&after_blocked, "tx-sell-btc").reversed_by.is_empty());
    assert!(transaction_of(&after_blocked, "tx-sell-btc-settlement").reversed_by.is_empty());
    store
        .dispatch(&command(
            "undo-spend",
            json!({
                "type": "reverse_transaction", "transaction_id": "tx-spend-token",
                "occurred_on": "2026-01-05"
            }),
        ))
        .unwrap();

    // Reversing from the settlement leg restores both BTC and USDT.
    let reversed = store
        .dispatch(&command(
            "undo",
            json!({
                "type": "reverse_transaction", "transaction_id": "tx-sell-btc-settlement",
                "occurred_on": "2026-01-06"
            }),
        ))
        .unwrap();
    assert_eq!(holding_of(&reversed, &usdt).quantity_scaled, 51 * unit);
    assert_eq!(holding_of(&reversed, &btc).cost_minor, 34_300);
    assert!(!transaction_of(&reversed, "tx-sell-btc").reversed_by.is_empty());

    // Reversing from the primary leg also mirrors the settlement leg and restores both holdings.
    let undone_buy = store
        .dispatch(&command(
            "undo-buy",
            json!({
                "type": "reverse_transaction", "transaction_id": "tx-buy-btc",
                "occurred_on": "2026-01-07"
            }),
        ))
        .unwrap();
    assert_eq!(holding_of(&undone_buy, &usdt).quantity_scaled, 100 * unit);
    assert!(!undone_buy.holdings.iter().any(|h| h.instrument_id == btc));
    assert!(!transaction_of(&undone_buy, "tx-buy-btc-settlement").reversed_by.is_empty());
}

#[test]
fn buy_builds_holding_and_manual_price_values_it() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    let snapshot = store
        .dispatch(&command(
            "cmd-buy-1",
            trade_payload(
                &instrument_id,
                "buy",
                QUANTITY_SCALE * 10,
                10_000,
                500,
                "2026-01-01",
            ),
        ))
        .unwrap();
    assert_eq!(snapshot.holdings.len(), 1);
    let holding = &snapshot.holdings[0];
    assert_eq!(holding.quantity_scaled, QUANTITY_SCALE * 10);
    assert_eq!(holding.cost_minor, 100_500);
    assert_eq!(holding.wac_scaled, 10_050_000_000);
    // Before any market price the buy's own price values it; the totals
    // still report the missing market price.
    assert_eq!(holding.price_source, "trade");
    assert_eq!(holding.market_value_minor, 100_000);
    assert!(!holding.missing_price);
    assert!(snapshot.totals.missing_prices);
    assert_eq!(snapshot.totals.net_worth_minor, -500);
    assert_eq!(
        snapshot
            .transactions
            .iter()
            .find(|tx| tx.id == "tx-cmd-buy-1")
            .unwrap()
            .trade_fee_minor,
        500
    );
    let account = snapshot
        .accounts
        .iter()
        .find(|account| account.id == "acc-cmd-inv-account")
        .unwrap();
    assert_eq!(account.balances[0].amount_minor, -100_500);

    let priced = store
        .dispatch(&command(
            "cmd-price-1",
            json!({
                "type": "set_manual_price",
                "instrument_id": instrument_id,
                "price_scaled": 12_000 * 1_000_000i64,
                "currency": "CNY",
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    let holding = &priced.holdings[0];
    assert_eq!(holding.price_source, "manual");
    assert_eq!(holding.market_value_minor, 120_000);
    assert_eq!(holding.market_value_base_minor, 120_000);
    assert_eq!(holding.unrealized_minor, 19_500);
    assert!(!holding.missing_price);
    assert!(!priced.totals.missing_prices);
    assert_eq!(priced.totals.assets_minor, 120_000);
    assert_eq!(priced.totals.liabilities_minor, 100_500);
    assert_eq!(priced.totals.net_worth_minor, 19_500);
}

#[test]
fn local_quote_stays_out_of_book_and_manual_price_wins() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    store
        .dispatch(&command(
            "cmd-buy-local",
            trade_payload(
                &instrument_id,
                "buy",
                QUANTITY_SCALE * 10,
                10_000,
                0,
                "2026-01-01",
            ),
        ))
        .unwrap();
    let cached = store
        .set_local_quote(&instrument_id, 11_000_000_000, "CNY", "2026-01-02")
        .unwrap();
    assert_eq!(cached.instruments[0].price_source, "local");
    assert_eq!(cached.holdings[0].market_value_minor, 110_000);
    let book = store.book.get_map(BOOK_ROOT);
    let prices = book
        .get("prices")
        .and_then(ValueExt::map)
        .unwrap()
        .get_deep_value();
    assert!(prices.as_map().is_some_and(|map| map.is_empty()));

    let manual = store
        .dispatch(&command(
            "cmd-price-local",
            json!({
                "type": "set_manual_price",
                "instrument_id": instrument_id,
                "price_scaled": 12_000 * 1_000_000i64,
                "currency": "CNY",
                "occurred_on": "2026-01-03",
            }),
        ))
        .unwrap();
    assert_eq!(manual.instruments[0].price_source, "manual");
    assert_eq!(manual.holdings[0].market_value_minor, 120_000);
    assert_eq!(manual.totals.net_worth_minor, 20_000);
    let same_day = store
        .set_local_quote(&instrument_id, 13_000_000_000, "CNY", "2026-01-03")
        .unwrap();
    assert_eq!(same_day.instruments[0].price_source, "manual");
    store
        .set_local_quote(&instrument_id, 14_000_000_000, "CNY", "2026-01-04")
        .unwrap();
    let late = store
        .set_local_quote(&instrument_id, 11_500_000_000, "CNY", "2026-01-02")
        .unwrap();
    assert_eq!(late.instruments[0].price_source, "local");
    assert_eq!(late.holdings[0].market_value_minor, 140_000);
    let report = store.net_worth_report("2026-01-02", "2026-01-04").unwrap();
    let values: Vec<_> = report
        .points
        .iter()
        .map(|point| point.net_worth_minor)
        .collect();
    assert_eq!(values, [15_000, 20_000, 40_000]);
}

#[test]
fn fractional_trade_prices_round_only_at_cash_settlement() {
    let mut store = investment_store();
    let id = only_instrument(&store).id;
    let mut buy = trade_payload(&id, "buy", QUANTITY_SCALE * 1_000_000, 0, 0, "2026-01-02");
    buy["price_scaled"] = json!(1_234);
    let result = store.dispatch(&command("tiny-price", buy)).unwrap();
    let holding = &result.holdings[0];
    assert_eq!(holding.cost_minor, 1_234);
    assert_eq!(holding.price_scale, 8);
    assert_eq!(holding.price_scaled, 1_234);
    assert_eq!(holding.wac_scaled, 1_234);
    assert_eq!(result.lots[0].price_scaled, 1_234);
    assert_eq!(result.totals.net_worth_minor, 0);
    let quote = store
        .set_local_quote(&id, 1_235, "CNY", "2026-01-03")
        .unwrap();
    assert_eq!(quote.holdings[0].unrealized_minor, 1);
    assert_eq!(
        trade_value(QUANTITY_SCALE / 2, 123_000_000, 1, 0).unwrap(),
        1
    );
    assert_eq!(
        trade_value(-QUANTITY_SCALE, 123_450_000, 1, 3).unwrap(),
        -1_235
    );
    assert!(trade_value(i64::MAX, i64::MAX, 100, 2).is_err());
}

#[test]
fn backfill_turns_short_cover_into_long_trade_and_clears_old_gain() {
    let mut store = investment_store();
    let id = only_instrument(&store).id;
    for (tx, side, cents, day) in [
        ("sale", "sell", 15_000, "2026-01-02"),
        ("cover", "buy", 10_000, "2026-01-03"),
    ] {
        store
            .dispatch(&command(
                tx,
                trade_payload(&id, side, QUANTITY_SCALE, cents, 0, day),
            ))
            .unwrap();
    }
    assert_eq!(
        category_total(&store.snapshot().unwrap(), CAT_INVESTMENT_GAIN),
        5_000
    );
    let updated = store
        .dispatch(&command(
            "early",
            trade_payload(&id, "buy", QUANTITY_SCALE, 18_000, 0, "2026-01-01"),
        ))
        .unwrap();
    assert_eq!(category_total(&updated, CAT_INVESTMENT_GAIN), 0);
    assert_eq!(category_total(&updated, CAT_INVESTMENT_LOSS), 3_000);
    assert_eq!(updated.holdings[0].cost_minor, 10_000);
    assert_eq!(updated.totals.net_worth_minor, -3_000);
}

#[test]
fn sell_removes_weighted_average_cost_and_books_gain() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    store
        .dispatch(&command(
            "cmd-buy-wac-1",
            trade_payload(
                &instrument_id,
                "buy",
                QUANTITY_SCALE * 10,
                10_000,
                0,
                "2026-01-01",
            ),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-buy-wac-2",
            trade_payload(
                &instrument_id,
                "buy",
                QUANTITY_SCALE * 10,
                20_000,
                0,
                "2026-01-02",
            ),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-sell-wac",
            trade_payload(
                &instrument_id,
                "sell",
                QUANTITY_SCALE * 5,
                25_000,
                1_000,
                "2026-01-03",
            ),
        ))
        .unwrap();
    let holding = &snapshot.holdings[0];
    assert_eq!(holding.quantity_scaled, QUANTITY_SCALE * 15);
    assert_eq!(holding.cost_minor, 225_000);
    assert_eq!(holding.wac_scaled, 15_000_000_000);
    assert_eq!(category_total(&snapshot, CAT_INVESTMENT_GAIN), 50_000);
    assert_eq!(category_total(&snapshot, CAT_INVESTMENT_FEE), 1_000);
    let account = snapshot
        .accounts
        .iter()
        .find(|account| account.id == "acc-cmd-inv-account")
        .unwrap();
    assert_eq!(account.balances[0].amount_minor, -176_000);
    // Unpriced, the 15 units count at the last trade price (250.00).
    assert_eq!(snapshot.totals.net_worth_minor, -176_000 + 375_000);

    let priced = store
        .dispatch(&command(
            "cmd-price-wac",
            json!({
                "type": "set_manual_price",
                "instrument_id": instrument_id,
                "price_scaled": 25_000 * 1_000_000i64,
                "currency": "CNY",
                "occurred_on": "2026-01-04",
            }),
        ))
        .unwrap();
    assert_eq!(priced.holdings[0].market_value_minor, 375_000);
    assert_eq!(priced.holdings[0].unrealized_minor, 150_000);
    assert_eq!(priced.totals.net_worth_minor, 199_000);

    // Selling more than the long position is now a short sale.
    let shorted = store
        .dispatch(&command(
            "cmd-sell-too-many",
            trade_payload(
                &instrument_id,
                "sell",
                QUANTITY_SCALE * 16,
                25_000,
                0,
                "2026-01-05",
            ),
        ))
        .unwrap();
    let short = holding_of(&shorted, &instrument_id);
    assert_eq!(short.quantity_scaled, -QUANTITY_SCALE);
    assert!(short.short);
    assert_eq!(short.cost_minor, -25_000);
    let backdated = store.dispatch(&command(
        "cmd-buy-backdated",
        trade_payload(
            &instrument_id,
            "buy",
            QUANTITY_SCALE,
            10_000,
            0,
            "2025-12-31",
        ),
    ));
    let backdated = backdated.unwrap();
    assert!(backdated.holdings.is_empty());
    // 21 sold at 250 against 11 bought at 100 and 10 at 200.
    assert_eq!(category_total(&backdated, CAT_INVESTMENT_GAIN), 215_000);
    assert_eq!(backdated.totals.net_worth_minor, 214_000);
    let book = store.book.get_map(BOOK_ROOT);
    assert!(!map_bool(
        &transaction_map(&book, "tx-cmd-sell-too-many").unwrap(),
        "short"
    ));
    for tx in ["tx-cmd-sell-wac", "tx-cmd-sell-too-many"] {
        let total: i64 = transaction_postings(&book, tx)
            .unwrap()
            .iter()
            .map(|(_, row)| map_int(row, "book_value_minor"))
            .sum();
        assert_eq!(total, 0);
    }
}

#[test]
fn foreign_holding_waits_for_an_fx_rate() {
    let mut store = investment_store();
    store
        .dispatch(&command(
            "cmd-usd-account",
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
            "cmd-usd-instrument",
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
            "cmd-buy-usd",
            json!({
                "type": "record_trade",
                "account_id": "acc-cmd-usd-account",
                "instrument_id": instrument_id,
                "side": "buy",
                "quantity_scaled": QUANTITY_SCALE * 10,
                "price_scaled": 10_000 * 1_000_000i64,
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-price-usd",
            json!({
                "type": "set_manual_price",
                "instrument_id": instrument_id,
                "price_scaled": 12_000 * 1_000_000i64,
                "currency": "USD",
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    let holding = snapshot
        .holdings
        .iter()
        .find(|holding| holding.instrument_id == instrument_id)
        .unwrap();
    assert!(!holding.missing_price);
    assert!(holding.missing_fx);
    assert_eq!(holding.market_value_minor, 120_000);
    assert_eq!(holding.market_value_base_minor, 0);
    assert!(snapshot.totals.missing_fx);
    assert_eq!(snapshot.totals.net_worth_minor, 0);

    let converted = store
        .dispatch(&command(
            "cmd-usd-fx",
            json!({
                "type": "set_fx_rate",
                "from_currency": "USD",
                "to_currency": "CNY",
                "rate_scaled": 720_000_000i64,
            }),
        ))
        .unwrap();
    let holding = converted
        .holdings
        .iter()
        .find(|holding| holding.instrument_id == instrument_id)
        .unwrap();
    assert!(!holding.missing_fx);
    assert_eq!(holding.market_value_base_minor, 864_000);
    assert!(!converted.totals.missing_fx);
    assert_eq!(converted.totals.assets_minor, 864_000);
    assert_eq!(converted.totals.liabilities_minor, 720_000);
    assert_eq!(converted.totals.net_worth_minor, 144_000);
}

#[test]
fn instrument_identity_is_ticker_mic_and_type() {
    let mut store = investment_store();
    let duplicate = store.dispatch(&command(
        "cmd-inv-duplicate",
        json!({
            "type": "create_instrument",
            "ticker": "aapl",
            "mic": "xnas",
            "instrument_type": "stock",
            "currency": "CNY",
        }),
    ));
    assert!(duplicate.is_err());
    let other_mic = store
        .dispatch(&command(
            "cmd-inv-other-mic",
            json!({
                "type": "create_instrument",
                "ticker": "AAPL",
                "mic": "XETR",
                "instrument_type": "stock",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    assert_eq!(other_mic.instruments.len(), 2);

    let rejected = store.dispatch(&command(
        "cmd-trade-cash",
        json!({
            "type": "record_trade",
            "account_id": "acc-cash",
            "instrument_id": only_instrument(&store).id,
            "side": "buy",
            "quantity_scaled": QUANTITY_SCALE,
            "price_scaled": 10_000 * 1_000_000i64,
            "occurred_on": "2026-01-01",
        }),
    ));
    assert!(rejected.is_err());
}

#[test]
fn trade_custom_final_total_and_wealth_multi_currency() {
    assert!(supports_multi_currency("saving", "saving"));
    assert!(supports_multi_currency("investment", "gold"));

    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();

    ledger
        .dispatch(&command(
            "t-acc",
            json!({
                "type": "create_account",
                "name": "IBKR",
                "kind": "investment",
                "subtype": "investment",
                "currency": "USD",
            }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "t-open",
            json!({
                "type": "post_opening",
                "account_id": "acc-t-acc",
                "amount_minor": 1_000_000,
                "currency": "USD",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    let snap = ledger
        .dispatch(&command(
            "t-inst",
            json!({
                "type": "create_instrument",
                "ticker": "AAPL",
                "mic": "XNAS",
                "name": "Apple",
                "instrument_type": "stock",
                "currency": "USD",
                "multiplier": 1,
            }),
        ))
        .unwrap();
    let aapl = snap
        .instruments
        .iter()
        .find(|i| i.ticker == "AAPL")
        .unwrap()
        .id
        .clone();

    // Buy 10 @ 100.00 + 1.50 fee, overridden total = 1002.00 (broker rounding +0.50).
    let snap = ledger
        .dispatch(&command(
            "t-buy",
            json!({
                "type": "record_trade",
                "account_id": "acc-t-acc",
                "instrument_id": aapl,
                "side": "buy",
                "quantity_scaled": 1_000_000_000i64,
                "price_scaled": 10_000_000_000i64,
                "fee_minor": 150,
                "paid_minor": 100_200,
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    let cash = snap
        .accounts
        .iter()
        .find(|a| a.id == "acc-t-acc")
        .unwrap()
        .balances
        .iter()
        .find(|b| b.currency == "USD")
        .unwrap()
        .amount_minor;
    assert_eq!(cash, 1_000_000 - 100_200);
    let holding = snap
        .holdings
        .iter()
        .find(|h| h.instrument_id == aapl)
        .unwrap();
    assert_eq!(holding.cost_minor, 100_200);

    // Sell 5 @ 110.00 - 1.00 fee, overridden net received = 548.50.
    let snap = ledger
        .dispatch(&command(
            "t-sell",
            json!({
                "type": "record_trade",
                "account_id": "acc-t-acc",
                "instrument_id": aapl,
                "side": "sell",
                "quantity_scaled": 500_000_000i64,
                "price_scaled": 11_000_000_000i64,
                "fee_minor": 100,
                "paid_minor": 54_850,
                "occurred_on": "2026-01-03",
            }),
        ))
        .unwrap();
    let cash = snap
        .accounts
        .iter()
        .find(|a| a.id == "acc-t-acc")
        .unwrap()
        .balances
        .iter()
        .find(|b| b.currency == "USD")
        .unwrap()
        .amount_minor;
    assert_eq!(cash, 1_000_000 - 100_200 + 54_850);

    // Zero-cost gifted shares (paid_minor = 0, fee = 0).
    let snap = ledger
        .dispatch(&command(
            "t-gift",
            json!({
                "type": "record_trade",
                "account_id": "acc-t-acc",
                "instrument_id": aapl,
                "side": "buy",
                "quantity_scaled": 100_000_000i64,
                "price_scaled": 0,
                "fee_minor": 0,
                "paid_minor": 0,
                "occurred_on": "2026-01-04",
            }),
        ))
        .unwrap();
    let holding = snap
        .holdings
        .iter()
        .find(|h| h.instrument_id == aapl)
        .unwrap();
    assert_eq!(holding.quantity_scaled, 600_000_000i64);
}

#[test]
fn cross_account_trade_and_holding_transfer() {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    ledger
        .dispatch(&command(
            "x-usd",
            json!({ "type": "add_currency", "code": "USD", "name": "USD", "scale": 2 }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "x-bank",
            json!({ "type": "create_account", "name": "招行", "kind": "bank", "subtype": "bank", "currency": "CNY" }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "x-open",
            json!({ "type": "post_opening", "account_id": "acc-x-bank", "amount_minor": 1_000_000, "currency": "CNY", "occurred_on": "2026-01-01" }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "x-binance",
            json!({ "type": "create_account", "name": "Binance", "kind": "investment", "subtype": "crypto", "currency": "CNY" }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "x-ledger",
            json!({ "type": "create_account", "name": "Ledger", "kind": "investment", "subtype": "crypto", "currency": "CNY" }),
        ))
        .unwrap();
    let snap = ledger
        .dispatch(&command(
            "x-usdt",
            json!({ "type": "create_instrument", "ticker": "USDT", "mic": "", "name": "Tether", "instrument_type": "crypto", "currency": "CNY" }),
        ))
        .unwrap();
    let usdt = snap.instruments.iter().find(|i| i.ticker == "USDT").unwrap().id.clone();

    // Direct cross-account buy: bank CNY -7200 -> Binance USDT +1000.
    let snap = ledger
        .dispatch(&command(
            "x-buy-u",
            json!({
                "type": "record_trade",
                "account_id": "acc-x-binance",
                "cash_account_id": "acc-x-bank",
                "cash_currency": "CNY",
                "cash_amount_minor": 720_000,
                "instrument_id": usdt,
                "side": "buy",
                "quantity_scaled": 100_000_000_000i64,
                "price_scaled": 0,
                "fee_minor": 0,
                "paid_minor": 720_000,
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    let bank_cny = snap
        .accounts
        .iter()
        .find(|a| a.id == "acc-x-bank")
        .unwrap()
        .balances
        .iter()
        .find(|b| b.currency == "CNY")
        .unwrap()
        .amount_minor;
    assert_eq!(bank_cny, 280_000);
    // Binance has zero cash balance (no bogus negative cash) and 1000 USDT holding with 7200 CNY cost.
    let binance_cny = snap
        .accounts
        .iter()
        .find(|a| a.id == "acc-x-binance")
        .unwrap()
        .balances
        .iter()
        .find(|b| b.currency == "CNY")
        .map(|b| b.amount_minor)
        .unwrap_or(0);
    assert_eq!(binance_cny, 0);
    let h_bin = snap
        .holdings
        .iter()
        .find(|h| h.account_id == "acc-x-binance" && h.instrument_id == usdt)
        .unwrap();
    assert_eq!(h_bin.quantity_scaled, 100_000_000_000i64);
    assert_eq!(h_bin.cost_minor, 720_000);

    // Transfer 500 USDT from Binance to Ledger with 1 USDT network fee -> 499 USDT arrives, half cost basis (3600 CNY) moves.
    let snap = ledger
        .dispatch(&command(
            "x-withdraw",
            json!({
                "type": "transfer_holding",
                "from_account_id": "acc-x-binance",
                "to_account_id": "acc-x-ledger",
                "instrument_id": usdt,
                "quantity_scaled": 50_000_000_000i64,
                "fee_quantity_scaled": 100_000_000i64,
                "occurred_on": "2026-01-03",
            }),
        ))
        .unwrap();
    let h_bin2 = snap
        .holdings
        .iter()
        .find(|h| h.account_id == "acc-x-binance" && h.instrument_id == usdt)
        .unwrap();
    let h_led = snap
        .holdings
        .iter()
        .find(|h| h.account_id == "acc-x-ledger" && h.instrument_id == usdt)
        .unwrap();
    assert_eq!(h_bin2.quantity_scaled, 50_000_000_000i64);
    assert_eq!(h_bin2.cost_minor, 360_000);
    assert_eq!(h_led.quantity_scaled, 49_900_000_000i64);
    assert_eq!(h_led.cost_minor, 360_000);

    // Moving half away is a withdrawal from one and a deposit to the other.
    let sent = performance_of(&snap, "acc-x-binance");
    assert!(sent.twr.abs() < 1e-9, "{}", sent.twr);
    assert_eq!(sent.net_flow_minor, 720_000 - 360_000);
    assert_eq!(performance_of(&snap, "acc-x-ledger").net_flow_minor, 359_280);

    // Health check reports zero balance errors.
    let health = ledger.data_health();
    assert!(health.issues.iter().all(|i| i.severity != "error"));
}
