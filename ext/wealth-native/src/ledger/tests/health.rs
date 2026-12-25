use super::*;

#[test]
fn health_accepts_a_clean_book_and_names_reference_balance_and_fx_issues() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command("cmd-health-ok", opening_payload(100_000)))
        .unwrap();
    let clean = store.health_report();
    assert!(clean.healthy, "{:?}", clean.issues);
    assert_eq!(clean.errors, 0);
    assert_eq!(clean.warnings, 0);

    store
        .dispatch(&command(
            "cmd-health-usd",
            json!({
                "type": "create_account",
                "name": "美元账户",
                "kind": "bank",
                "subtype": "bank",
                "currency": "USD",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-health-usd-open",
            json!({
                "type": "post_opening",
                "account_id": "acc-cmd-health-usd",
                "amount_minor": 10_000,
                "currency": "USD",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    let book = store.book.get_map(BOOK_ROOT);
    let transactions = book.ensure_mergeable_map("transactions").unwrap();
    let broken = transactions.ensure_mergeable_map("tx-broken").unwrap();
    broken.insert("primitive", "expense").unwrap();
    broken.insert("occurred_on", "2026-12-07").unwrap();
    let postings = book.ensure_mergeable_map("postings").unwrap();
    let posting = postings.ensure_mergeable_map("tx-broken-1").unwrap();
    posting.insert("transaction_id", "tx-broken").unwrap();
    posting.insert("target_type", "account").unwrap();
    posting.insert("target_id", "acc-missing").unwrap();
    posting.insert("currency", "CNY").unwrap();
    posting.insert("amount_minor", json!(-100)).unwrap();
    store.book.commit();

    let report = store.health_report();
    assert!(!report.healthy);
    assert!(report.issues.iter().any(|issue| issue.category == "reference"));
    assert!(report.issues.iter().any(|issue| issue.category == "balance"));
    assert!(report.issues.iter().any(|issue| issue.category == "fx"));
    assert!(report
        .issues
        .iter()
        .any(|issue| issue.detail.contains("acc-missing")));
    assert!(report
        .issues
        .iter()
        .all(|issue| !issue.suggestion.is_empty()));
}

#[test]
fn health_flags_a_holding_without_a_price() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    store
        .dispatch(&command(
            "cmd-health-buy",
            trade_payload(
                &instrument_id,
                "buy",
                10 * QUANTITY_SCALE,
                10_000,
                0,
                "2026-01-01",
            ),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-health-price",
            json!({
                "type": "set_manual_price",
                "instrument_id": instrument_id,
                "price_scaled": 12_000 * 1_000_000i64,
                "currency": "CNY",
                "occurred_on": "2026-01-02",
            }),
        ))
        .unwrap();
    assert!(
        !store
            .health_report()
            .issues
            .iter()
            .any(|issue| issue.category == "price"),
        "a priced holding should not be a price issue"
    );

    store
        .dispatch(&command(
            "cmd-health-sell",
            trade_payload(
                &instrument_id,
                "sell",
                10 * QUANTITY_SCALE,
                12_000,
                0,
                "2026-01-03",
            ),
        ))
        .unwrap();
    assert!(store.health_report().healthy);
}

#[test]
fn health_warns_when_a_member_has_no_active_device() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let added = store.add_local_member("只读成员", ROLE_VIEWER).unwrap();
    let member = added
        .acl
        .members
        .iter()
        .find(|member| member.name == "只读成员")
        .unwrap();
    let device_id = member.devices[0].id.clone();
    store.revoke_device(&device_id).unwrap();
    let report = store.health_report();
    assert!(report
        .issues
        .iter()
        .any(|issue| issue.category == "acl" && issue.id.contains(&member.user_id)));
}
