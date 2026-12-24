use super::*;

#[test]
fn single_currency_wallet_rejects_other_currencies() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let settings = json!({"multi_currency": true, "currencies": ["CNY", "USD"]});
    let create = command("wallet", json!({
        "type": "create_account", "name": "微信", "kind": "wallet", "subtype": "wechat",
        "currency": "CNY", "currency_settings": settings,
    }));
    assert!(store.dispatch(&create).is_err());
    assert!(account_map(&store.book.get_map(BOOK_ROOT), "acc-wallet").is_err());

    let signed = store.sign(&create).unwrap();
    assert!(store.execute_signed_inner(&signed).is_err());
    store.dispatch(&command("wallet", json!({
        "type": "create_account", "name": "微信", "kind": "wallet", "subtype": "wechat",
        "currency": "CNY",
    }))).unwrap();
    assert!(store.dispatch(&command("settings", json!({
        "type": "update_account", "account_id": "acc-wallet", "currency_settings": settings,
    }))).is_err());
    assert!(store.dispatch(&command("fee", json!({
        "type": "post_transfer", "from_account_id": "acc-wallet", "to_account_id": "acc-cash",
        "currency": "CNY", "amount_minor": 100, "fee_currency": "USD", "fee_minor": 1,
        "occurred_on": "2026-12-07",
    }))).is_err());
    assert!(store.dispatch(&command("adjust", json!({
        "type": "adjust_balance", "account_id": "acc-wallet", "currency": "USD",
        "amount_minor": 100, "occurred_on": "2026-12-07",
    }))).is_err());
}

#[test]
fn ordinary_schwab_account_rejects_multi_currency_settings() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "schwab-ordinary",
            json!({
                "type": "create_account",
                "name": "Charles Schwab",
                "kind": "investment",
                "subtype": "investment",
                "institution": "Charles Schwab",
                "currency": "USD",
            }),
        ))
        .unwrap();
    assert!(store
        .dispatch(&command(
            "schwab-ordinary-multi",
            json!({
                "type": "update_account",
                "account_id": "acc-schwab-ordinary",
                "currency_settings": {
                    "primary_currency": "USD",
                    "multi_currency": true,
                    "currencies": ["USD", "HKD"],
                    "settle_mode": "fixed",
                    "display_currency": "",
                    "credit_limit_minor": 0,
                },
            }),
        ))
        .is_err());
}

#[test]
fn manual_pair_price_has_priority_over_exchange_quote() {
    let pairs = vec![
        PairPrice {
            base_ticker: "BTC".into(),
            quote_ticker: "USDT".into(),
            exchange: "binance".into(),
            price_scaled: 90_000_000_000_000,
            occurred_on: "2026-12-21".into(),
            source: "local".into(),
        },
        PairPrice {
            base_ticker: "BTC".into(),
            quote_ticker: "USDT".into(),
            exchange: String::new(),
            price_scaled: 91_000_000_000_000,
            occurred_on: "2026-12-21".into(),
            source: "manual".into(),
        },
    ];
    let resolved = resolve_pair_rate(&pairs, "BTC", "USDT", "Binance").unwrap();
    assert_eq!(resolved.1, 91_000_000_000_000);
    assert_eq!(resolved.3, "manual");
}

#[test]
fn one_account_holds_multiple_currency_buckets() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    opening(&mut store, "cmd-opening-50", "acc-cash", 100_000, "CNY");
    fx_rate(&mut store, "cmd-rate-50", "USD", "CNY", 720_000_000);
    let snapshot = store
        .dispatch(&command(
            "cmd-expense-50",
            json!({
                "type": "post_expense",
                "account_id": "acc-cash",
                "category_id": "cat-food",
                "amount_minor": 1_000,
                "currency": "USD",
                "occurred_on": "2026-12-07",
                "description": "美元午餐",
            }),
        ))
        .unwrap();

    let cash = snapshot
        .accounts
        .iter()
        .find(|account| account.id == "acc-cash")
        .unwrap();
    assert_eq!(cash.balances.len(), 2);
    assert_eq!(cash.balances[0].currency, "CNY");
    assert_eq!(cash.balances[0].amount_minor, 100_000);
    assert_eq!(cash.balances[1].currency, "USD");
    assert_eq!(cash.balances[1].amount_minor, -1_000);
    assert_eq!(snapshot.totals.net_worth_minor, 92_800);
    assert!(!snapshot.totals.missing_fx);
    assert_eq!(category_total(&snapshot, "cat-food"), 7_200);
    let food = snapshot
        .categories
        .iter()
        .find(|category| category.id == "cat-food")
        .unwrap();
    assert_eq!(food.currency, "CNY");
    assert!(!food.missing_fx);
}

#[test]
fn cross_currency_transfer_books_fx_gain_and_loss() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    opening(&mut store, "cmd-opening-51", "acc-cash", 100_000, "CNY");
    fx_rate(&mut store, "cmd-rate-51", "USD", "CNY", 700_000_000);
    store
        .dispatch(&command(
            "cmd-account-51",
            json!({
                "type": "create_account",
                "name": "美元账户",
                "kind": "bank",
                "subtype": "bank",
                "currency": "USD",
            }),
        ))
        .unwrap();
    let usd_account = "acc-cmd-account-51";

    let snapshot = store
        .dispatch(&command(
            "cmd-buy-51",
            json!({
                "type": "post_transfer",
                "from_account_id": "acc-cash",
                "to_account_id": usd_account,
                "amount_minor": 72_000,
                "currency": "CNY",
                "to_currency": "USD",
                "to_amount_minor": 10_000,
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 98_000);
    assert_eq!(category_total(&snapshot, "cat-fx-loss"), 2_000);
    assert_eq!(category_total(&snapshot, "cat-food"), 0);
    let buy = transaction_of(&snapshot, "tx-cmd-buy-51");
    assert_eq!(buy.description, "购汇");
    assert_eq!(buy.amount_minor, 72_000);
    assert_eq!(buy.currency, "CNY");
    assert_eq!(buy.to_amount_minor, 10_000);
    assert_eq!(buy.to_currency, "USD");
    assert_eq!(buy.to_scale, 2);
    assert_eq!(buy.category_id, "cat-fx-loss");

    let snapshot = store
        .dispatch(&command(
            "cmd-sell-51",
            json!({
                "type": "post_transfer",
                "from_account_id": "acc-cash",
                "to_account_id": usd_account,
                "amount_minor": 28_000,
                "currency": "CNY",
                "to_currency": "USD",
                "to_amount_minor": 4_100,
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 98_700);
    assert_eq!(category_total(&snapshot, "cat-fx-gain"), 700);
    assert_eq!(account_balance(&snapshot, "acc-cash"), 0);
}

#[test]
fn missing_fx_rate_warns_instead_of_one_to_one() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    opening(&mut store, "cmd-opening-52", "acc-cash", 10_000, "USD");
    let snapshot = store.snapshot().unwrap();
    assert!(snapshot.totals.missing_fx);
    assert_eq!(snapshot.totals.net_worth_minor, 0);
    let opening_category = snapshot
        .categories
        .iter()
        .find(|category| category.id == "cat-opening")
        .unwrap();
    assert!(opening_category.missing_fx);

    fx_rate(&mut store, "cmd-rate-52", "USD", "CNY", 700_000_000);
    let snapshot = store.snapshot().unwrap();
    assert!(!snapshot.totals.missing_fx);
    assert_eq!(snapshot.totals.net_worth_minor, 70_000);
    assert!(
        !snapshot
            .categories
            .iter()
            .find(|category| category.id == "cat-opening")
            .unwrap()
            .missing_fx
    );
}

#[test]
fn groups_hiding_archiving_and_valuation() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-group-53",
            json!({ "type": "create_account_group", "name": "资产" }),
        ))
        .unwrap();
    let group_id = "grp-cmd-group-53";
    assert_eq!(snapshot.groups[0].id, group_id);
    assert_eq!(snapshot.groups[0].name, "资产");

    let snapshot = store
        .dispatch(&command(
            "cmd-property-53",
            json!({
                "type": "create_account",
                "name": "自住房",
                "kind": "property",
                "subtype": "property",
                "currency": "CNY",
                "group_id": group_id,
            }),
        ))
        .unwrap();
    let account_id = "acc-cmd-property-53";
    let account = snapshot
        .accounts
        .iter()
        .find(|account| account.id == account_id)
        .unwrap();
    assert_eq!(account.group_id, group_id);
    assert!(!account.hidden);
    assert!(!account.archived);

    let snapshot = store
        .dispatch(&command(
            "cmd-valuation-53",
            json!({
                "type": "post_valuation",
                "account_id": account_id,
                "amount_minor": 500_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 500_000);
    assert_eq!(category_total(&snapshot, "cat-valuation"), -500_000);
    assert_eq!(
        transaction_of(&snapshot, "tx-cmd-valuation-53").description,
        "手工估值"
    );

    let snapshot = store
        .dispatch(&command(
            "cmd-valuation-53b",
            json!({
                "type": "post_valuation",
                "account_id": account_id,
                "amount_minor": 600_000,
                "currency": "CNY",
                "occurred_on": "2026-12-08",
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 600_000);
    assert_eq!(category_total(&snapshot, "cat-valuation"), -600_000);

    let snapshot = store
        .dispatch(&command(
            "cmd-hide-53",
            json!({
                "type": "update_account",
                "account_id": account_id,
                "hidden": true,
            }),
        ))
        .unwrap();
    let account = snapshot
        .accounts
        .iter()
        .find(|account| account.id == account_id)
        .unwrap();
    assert!(account.hidden);
    assert_eq!(snapshot.totals.net_worth_minor, 600_000);

    assert!(
        store
            .dispatch(&command(
                "cmd-archive-53-bad",
                json!({
                    "type": "update_account",
                    "account_id": account_id,
                    "archived": true,
                }),
            ))
            .is_err()
    );

    let snapshot = store
        .dispatch(&command(
            "cmd-valuation-53c",
            json!({
                "type": "post_valuation",
                "account_id": account_id,
                "amount_minor": 0,
                "currency": "CNY",
                "occurred_on": "2026-12-09",
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 0);
    let snapshot = store
        .dispatch(&command(
            "cmd-archive-53",
            json!({
                "type": "update_account",
                "account_id": account_id,
                "archived": true,
                "group_id": "",
            }),
        ))
        .unwrap();
    let account = snapshot
        .accounts
        .iter()
        .find(|account| account.id == account_id)
        .unwrap();
    assert!(account.archived);
    assert_eq!(account.group_id, "");
    assert!(
        store
            .dispatch(&command(
                "cmd-valuation-53-archived",
                json!({
                    "type": "post_valuation",
                    "account_id": account_id,
                    "amount_minor": 100_000,
                    "currency": "CNY",
                    "occurred_on": "2026-12-10",
                }),
            ))
            .is_err()
    );
}
