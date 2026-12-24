use super::*;

#[test]
fn cash_dividend_and_withholding_tax_leave_cost_basis_alone() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    buy_for_income(&mut store, &instrument_id);
    let snapshot = store
        .dispatch(&command(
            "cmd-dividend-1",
            json!({
                "type": "record_investment_income",
                "account_id": "acc-cmd-inv-account",
                "instrument_id": instrument_id,
                "kind": "dividend",
                "gross_minor": 5_000,
                "tax_minor": 1_000,
                "currency": "CNY",
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    let holding = &snapshot.holdings[0];
    assert_eq!(holding.quantity_scaled, QUANTITY_SCALE * 10);
    assert_eq!(holding.cost_minor, 100_000);
    let account = snapshot
        .accounts
        .iter()
        .find(|account| account.id == "acc-cmd-inv-account")
        .unwrap();
    assert_eq!(account.balances[0].amount_minor, -96_000);
    assert_eq!(category_total(&snapshot, CAT_DIVIDEND_INCOME), 5_000);
    assert_eq!(category_total(&snapshot, CAT_INVESTMENT_TAX), 1_000);
    // Unpriced, the 10 units count at their buy price (100.00).
    assert_eq!(snapshot.totals.net_worth_minor, -96_000 + 100_000);
    let transaction = transaction_of(&snapshot, "tx-cmd-dividend-1");
    assert_eq!(transaction.primitive, "income");
    assert_eq!(transaction.category_id, CAT_DIVIDEND_INCOME);
}

/// Map order depends on the ids, so one id proves nothing: several do.
#[test]
fn extra_postings_do_not_stand_in_for_the_main_ones() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    buy_for_income(&mut store, &instrument_id);
    for index in 0..8 {
        store
            .dispatch(&command(
                &format!("cmd-taxed-{index}"),
                json!({
                    "type": "record_investment_income",
                    "account_id": "acc-cmd-inv-account",
                    "instrument_id": instrument_id,
                    "kind": "dividend",
                    "gross_minor": 5_000,
                    "tax_minor": 1_000,
                    "currency": "CNY",
                    "occurred_on": "2026-01-02",
                }),
            ))
            .unwrap();
        store
            .dispatch(&command(
                &format!("cmd-moved-{index}"),
                json!({
                    "type": "post_transfer",
                    "from_account_id": "acc-cash",
                    "to_account_id": "acc-cmd-inv-account",
                    "amount_minor": 2_000,
                    "currency": "CNY",
                    "fee_minor": 100,
                    "occurred_on": "2026-01-02",
                }),
            ))
            .unwrap();
    }
    let snapshot = store.snapshot().unwrap();
    for index in 0..8 {
        let dividend = transaction_of(&snapshot, &format!("tx-cmd-taxed-{index}"));
        assert_eq!(dividend.category_id, CAT_DIVIDEND_INCOME);
        assert_eq!(dividend.category_kind, "income");
        let transfer = transaction_of(&snapshot, &format!("tx-cmd-moved-{index}"));
        assert_eq!(transfer.amount_minor, 2_000);
    }

    // Editing changes the dividend and leaves its tax alone.
    for index in 0..8 {
        store
            .dispatch(&command(
                &format!("cmd-edit-taxed-{index}"),
                json!({
                    "type": "update_transaction",
                    "transaction_id": format!("tx-cmd-taxed-{index}"),
                    "amount_minor": 6_000,
                    "category_id": CAT_DIVIDEND_INCOME,
                }),
            ))
            .unwrap();
    }
    let snapshot = store.snapshot().unwrap();
    assert_eq!(category_total(&snapshot, CAT_DIVIDEND_INCOME), 48_000);
    assert_eq!(category_total(&snapshot, CAT_INVESTMENT_TAX), 8_000);
}

#[test]
fn reinvestment_adds_units_and_net_cost_not_tax() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    buy_for_income(&mut store, &instrument_id);
    let snapshot = store
        .dispatch(&command(
            "cmd-reinvest-1",
            json!({
                "type": "record_investment_income",
                "account_id": "acc-cmd-inv-account",
                "instrument_id": instrument_id,
                "kind": "reinvest",
                "gross_minor": 10_000,
                "tax_minor": 1_000,
                "price_scaled": 11_000 * 1_000_000i64,
                "currency": "CNY",
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    let holding = &snapshot.holdings[0];
    assert_eq!(holding.quantity_scaled, 1_081_818_182);
    assert_eq!(holding.cost_minor, 109_000);
    let account = snapshot
        .accounts
        .iter()
        .find(|account| account.id == "acc-cmd-inv-account")
        .unwrap();
    assert_eq!(account.balances[0].amount_minor, -100_000);
    assert_eq!(category_total(&snapshot, CAT_DIVIDEND_INCOME), 10_000);
    assert_eq!(category_total(&snapshot, CAT_INVESTMENT_TAX), 1_000);

    let priced = store
        .dispatch(&command(
            "cmd-reinvest-price",
            json!({
                "type": "set_manual_price",
                "instrument_id": instrument_id,
                "price_scaled": 11_000 * 1_000_000i64,
                "currency": "CNY",
                "occurred_on": "2026-01-03",
            }),
        ))
        .unwrap();
    assert_eq!(priced.holdings[0].market_value_minor, 119_000);
    assert_eq!(priced.holdings[0].unrealized_minor, 10_000);
    assert_eq!(priced.totals.net_worth_minor, 19_000);
}

#[test]
fn interest_and_fees_do_not_touch_the_holding() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    buy_for_income(&mut store, &instrument_id);
    store
        .dispatch(&command(
            "cmd-interest-1",
            json!({
                "type": "record_investment_income",
                "account_id": "acc-cmd-inv-account",
                "kind": "interest",
                "gross_minor": 200,
                "currency": "CNY",
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-fee-1",
            json!({
                "type": "record_investment_fee",
                "account_id": "acc-cmd-inv-account",
                "amount_minor": 300,
                "currency": "CNY",
                "occurred_on": "2026-01-03",
            }),
        ))
        .unwrap();
    let holding = &snapshot.holdings[0];
    assert_eq!(holding.quantity_scaled, QUANTITY_SCALE * 10);
    assert_eq!(holding.cost_minor, 100_000);
    let account = snapshot
        .accounts
        .iter()
        .find(|account| account.id == "acc-cmd-inv-account")
        .unwrap();
    assert_eq!(account.balances[0].amount_minor, -100_100);
    assert_eq!(category_total(&snapshot, CAT_INTEREST_INCOME), 200);
    assert_eq!(category_total(&snapshot, CAT_INVESTMENT_FEE), 300);
    assert_eq!(transaction_of(&snapshot, "tx-cmd-fee-1").primitive, "fee");
}

#[test]
fn foreign_dividend_stays_in_cash_currency_and_reports_in_base() {
    let mut store = investment_store();
    store
        .dispatch(&command(
            "cmd-income-usd-account",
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
            "cmd-income-usd-instrument",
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
            "cmd-income-usd-buy",
            json!({
                "type": "record_trade",
                "account_id": "acc-cmd-income-usd-account",
                "instrument_id": instrument_id,
                "side": "buy",
                "quantity_scaled": QUANTITY_SCALE * 10,
                "price_scaled": 10_000 * 1_000_000i64,
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-income-usd-fx",
            json!({
                "type": "set_fx_rate",
                "from_currency": "USD",
                "to_currency": "CNY",
                "rate_scaled": 720_000_000i64,
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-income-usd-dividend",
            json!({
                "type": "record_investment_income",
                "account_id": "acc-cmd-income-usd-account",
                "instrument_id": instrument_id,
                "kind": "dividend",
                "gross_minor": 10_000,
                "tax_minor": 1_500,
                "currency": "USD",
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    assert_eq!(category_total(&snapshot, CAT_DIVIDEND_INCOME), 72_000);
    assert_eq!(category_total(&snapshot, CAT_INVESTMENT_TAX), 10_800);
    let account = snapshot
        .accounts
        .iter()
        .find(|account| account.id == "acc-cmd-income-usd-account")
        .unwrap();
    assert_eq!(account.balances[0].amount_minor, -91_500);
    assert_eq!(account.balances[0].currency, "USD");
    let transaction = transaction_of(&snapshot, "tx-cmd-income-usd-dividend");
    assert_eq!(transaction.currency, "USD");

    let priced = store
        .dispatch(&command(
            "cmd-income-usd-price",
            json!({
                "type": "set_manual_price",
                "instrument_id": instrument_id,
                "price_scaled": 12_000 * 1_000_000i64,
                "currency": "USD",
                "occurred_on": "2026-01-03",
            }),
        ))
        .unwrap();
    assert_eq!(priced.holdings[0].market_value_base_minor, 864_000);
    assert_eq!(priced.totals.liabilities_minor, 658_800);
    assert_eq!(priced.totals.net_worth_minor, 205_200);
    assert!(!priced.totals.missing_fx);
}

#[test]
fn investment_income_validates_kind_instrument_and_tax() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    let no_instrument = store
        .dispatch(&command(
            "cmd-dividend-no-instrument",
            json!({
                "type": "record_investment_income",
                "account_id": "acc-cmd-inv-account",
                "kind": "dividend",
                "gross_minor": 1_000,
                "currency": "CNY",
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    assert_eq!(
        transaction_of(&no_instrument, "tx-cmd-dividend-no-instrument").amount_minor,
        1_000
    );
    let reinvest_without_instrument = store.dispatch(&command(
        "cmd-reinvest-no-instrument",
        json!({
            "type": "record_investment_income",
            "account_id": "acc-cmd-inv-account",
            "kind": "reinvest",
            "gross_minor": 1_000,
            "currency": "CNY",
            "occurred_on": "2026-01-02",
        }),
    ));
    assert!(reinvest_without_instrument.is_err());
    let too_much_tax = store.dispatch(&command(
        "cmd-dividend-tax",
        json!({
            "type": "record_investment_income",
            "account_id": "acc-cmd-inv-account",
            "instrument_id": instrument_id,
            "kind": "dividend",
            "gross_minor": 1_000,
            "tax_minor": 1_001,
            "currency": "CNY",
            "occurred_on": "2026-01-02",
        }),
    ));
    assert!(too_much_tax.is_err());
    let no_price = store.dispatch(&command(
        "cmd-reinvest-no-price",
        json!({
            "type": "record_investment_income",
            "account_id": "acc-cmd-inv-account",
            "instrument_id": instrument_id,
            "kind": "reinvest",
            "gross_minor": 1_000,
            "currency": "CNY",
            "occurred_on": "2026-01-02",
        }),
    ));
    assert!(no_price.is_err());
    let cash_fee = store.dispatch(&command(
        "cmd-fee-cash",
        json!({
            "type": "record_investment_fee",
            "account_id": "acc-cash",
            "amount_minor": 100,
            "currency": "CNY",
            "occurred_on": "2026-01-02",
        }),
    ));
    assert!(cash_fee.is_err());
}
