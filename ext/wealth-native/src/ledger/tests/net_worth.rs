use super::*;

#[test]
fn net_worth_report_tracks_the_balance_sheet_and_attributes_change() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    set_price(&mut store, &instrument_id, 10_000, "2026-01-01");
    store
        .dispatch(&command(
            "nw-opening",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "nw-expense",
            json!({
                "type": "post_expense",
                "account_id": "acc-cash",
                "category_id": "cat-food",
                "amount_minor": 10_000,
                "currency": "CNY",
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "nw-transfer",
            json!({
                "type": "post_transfer",
                "from_account_id": "acc-cash",
                "to_account_id": "acc-cmd-inv-account",
                "amount_minor": 50_000,
                "currency": "CNY",
                "occurred_on": "2026-01-03",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "nw-buy",
            trade_payload(
                &instrument_id,
                "buy",
                QUANTITY_SCALE * 4,
                10_000,
                0,
                "2026-01-03",
            ),
        ))
        .unwrap();
    set_price(&mut store, &instrument_id, 12_000, "2026-01-04");
    let report = store.net_worth_report("2026-01-01", "2026-01-04").unwrap();
    assert_eq!(report.start_on, "2026-01-01");
    assert_eq!(report.end_on, "2026-01-04");
    assert_eq!(report.points.len(), 4);
    assert_eq!(report.points[0].net_worth_minor, 100_000);
    assert_eq!(report.points[1].net_worth_minor, 90_000);
    let last = report.points.last().unwrap();
    assert_eq!(last.assets_minor, 98_000);
    assert_eq!(last.liabilities_minor, 0);
    assert_eq!(last.net_worth_minor, 98_000);
    let attribution = &report.attribution;
    assert_eq!(attribution.start_minor, 0);
    assert_eq!(attribution.end_minor, 98_000);
    assert_eq!(attribution.change_minor, 98_000);
    assert_eq!(attribution.asset_change_minor, 98_000);
    assert_eq!(attribution.liability_change_minor, 0);
    // The initial opening is the only external flow; the transfer from
    // cash is internal to the book but a contribution to the investment
    // account, so it is removed from investment P&L, not from net flow.
    assert_eq!(attribution.net_flow_minor, 100_000);
    assert_eq!(attribution.investment_pnl_minor, 8_000);
    assert_eq!(attribution.fx_minor, 0);
    assert_eq!(attribution.other_minor, -10_000);
    assert!(!report.missing_prices);
    assert!(!report.missing_fx);
}

#[test]
fn net_worth_report_attributes_fx_on_foreign_cash() {
    let mut store = investment_store();
    let snapshot = store
        .dispatch(&command(
            "nw-fx-account",
            json!({
                "type": "create_account",
                "name": "美元现金",
                "kind": "cash",
                "subtype": "cash",
                "currency": "USD",
            }),
        ))
        .unwrap();
    let account_id = snapshot
        .accounts
        .iter()
        .find(|account| account.name == "美元现金")
        .unwrap()
        .id
        .clone();
    store
        .dispatch(&command(
            "nw-fx-opening",
            json!({
                "type": "post_opening",
                "account_id": account_id,
                "amount_minor": 100_000,
                "currency": "USD",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    for (day, rate) in [("2026-01-01", 700_000_000i64), ("2026-01-02", 770_000_000)] {
        store
            .dispatch(&command(
                &format!("nw-fx-rate-{day}"),
                json!({
                    "type": "set_fx_rate",
                    "from_currency": "USD",
                    "to_currency": "CNY",
                    "rate_scaled": rate,
                    "occurred_on": day,
                }),
            ))
            .unwrap();
    }
    let report = store.net_worth_report("2026-01-01", "2026-01-02").unwrap();
    assert_eq!(report.points.len(), 2);
    assert_eq!(report.points[0].net_worth_minor, 700_000);
    assert_eq!(report.points[1].net_worth_minor, 770_000);
    let attribution = &report.attribution;
    assert_eq!(attribution.start_minor, 0);
    assert_eq!(attribution.end_minor, 770_000);
    assert_eq!(attribution.change_minor, 770_000);
    assert_eq!(attribution.asset_change_minor, 770_000);
    assert_eq!(attribution.liability_change_minor, 0);
    assert_eq!(attribution.net_flow_minor, 700_000);
    assert_eq!(attribution.fx_minor, 70_000);
    assert_eq!(attribution.investment_pnl_minor, 0);
    assert_eq!(attribution.other_minor, 0);
    assert!(!report.missing_prices);
    assert!(!report.missing_fx);
    assert!(!report.estimated_fx);
}
