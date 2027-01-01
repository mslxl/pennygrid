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

#[test]
fn an_account_outside_the_net_worth_counts_only_as_money_coming_and_going() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    set_price(&mut store, &instrument_id, 10_000, "2026-01-01");
    let mut post = |id: &str, payload: Value| store.dispatch(&command(id, payload)).unwrap();
    post("out-opening", json!({
        "type": "post_opening", "account_id": "acc-cash", "amount_minor": 100_000, "currency": "CNY", "occurred_on": "2026-01-01",
    }));
    post("out-transfer", json!({
        "type": "post_transfer", "from_account_id": "acc-cash", "to_account_id": "acc-cmd-inv-account",
        "amount_minor": 50_000, "currency": "CNY", "occurred_on": "2026-01-03",
    }));
    post("out-buy", trade_payload(&instrument_id, "buy", QUANTITY_SCALE * 4, 10_000, 0, "2026-01-03"));
    let before = post("out-spend", json!({
        "type": "post_expense", "account_id": "acc-cmd-inv-account", "category_id": "cat-food", "amount_minor": 1_000,
        "currency": "CNY", "occurred_on": "2026-01-04",
    }));
    assert_eq!(before.totals.net_worth_minor, 99_000);

    let set = |outside: bool| json!({"type": "update_account", "account_id": "acc-cmd-inv-account", "outside_net_worth": outside});
    let after = post("out-on", set(true));
    assert_eq!((after.totals.net_worth_minor, after.totals.assets_minor, after.totals.liabilities_minor), (50_000, 50_000, 0));
    // The account and what was spent from it are as they were.
    assert_eq!(account_balance(&after, "acc-cmd-inv-account"), account_balance(&before, "acc-cmd-inv-account"));
    assert_eq!(after.holdings, before.holdings);
    let food = |snapshot: &Snapshot| snapshot.categories.iter().find(|item| item.id == "cat-food").unwrap().total_minor;
    assert_eq!(food(&after), 1_000);

    let report = store.net_worth_report("2026-01-02", "2026-01-04").unwrap();
    assert_eq!(report.points.iter().map(|point| point.net_worth_minor).collect::<Vec<_>>(), [100_000, 50_000, 50_000]);
    let change = &report.attribution;
    assert_eq!((change.change_minor, change.net_flow_minor, change.investment_pnl_minor, change.other_minor), (-50_000, -50_000, 0, 0));

    let back = store.dispatch(&command("out-off", set(false))).unwrap();
    assert_eq!(back.totals.net_worth_minor, 99_000);
}

#[test]
fn a_reversed_entry_leaves_no_trace_in_the_days_before_its_reversal() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    set_price(&mut store, &instrument_id, 12_000, "2026-01-01");
    let mut post = |id: &str, payload: Value| store.dispatch(&command(id, payload)).unwrap();
    for (id, account) in [("undo-cash", "acc-cash"), ("undo-broker", "acc-cmd-inv-account")] {
        post(id, json!({
            "type": "post_opening", "account_id": account, "amount_minor": 100_000, "currency": "CNY", "occurred_on": "2026-01-01",
        }));
    }
    post("undo-spend", json!({
        "type": "post_expense", "account_id": "acc-cash", "category_id": "cat-food", "amount_minor": 10_000,
        "currency": "CNY", "occurred_on": "2026-01-02",
    }));
    post("undo-buy", trade_payload(&instrument_id, "buy", QUANTITY_SCALE * 4, 10_000, 0, "2026-01-02"));
    for id in ["undo-spend", "undo-buy"] {
        post(&format!("{id}-back"), json!({
            "type": "reverse_transaction", "transaction_id": format!("tx-{id}"), "occurred_on": "2026-01-04",
        }));
    }

    let report = store.net_worth_report("2026-01-01", "2026-01-05").unwrap();
    assert_eq!(report.points.iter().map(|point| point.net_worth_minor).collect::<Vec<_>>(), [200_000; 5]);
    assert_eq!(report.attribution.net_flow_minor, 200_000);
    assert_eq!(store.snapshot().unwrap().totals.net_worth_minor, 200_000);

    // A period that starts between the two starts from the same value.
    let change = store.net_worth_report("2026-01-03", "2026-01-05").unwrap().attribution;
    assert_eq!((change.start_minor, change.change_minor, change.investment_pnl_minor, change.other_minor), (200_000, 0, 0, 0));
}
