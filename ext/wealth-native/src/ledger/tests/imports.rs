use super::*;

fn qianji_batch(raw: &str) -> ImportBatchState {
    let parsed = import::parse_qianji_json(raw, "CNY").unwrap();
    let source_book_id = parsed.books[0].id.clone();
    ImportBatchState {
        batch_id: "test-import-batch".into(),
        file_name: "qianji.json".into(),
        raw: raw.as_bytes().to_vec(),
        mapping_json: "{}".into(),
        amount_mode: "net".into(),
        target_book_id: BOOK_ID.into(),
        source_book_id,
        parsed,
        account_targets: BTreeMap::new(),
        category_targets: BTreeMap::new(),
        row_include: BTreeMap::new(),
        committed: None,
    }
}


fn broker_batch(raw: &[u8], file_name: &str, batch_id: &str) -> ImportBatchState {
    let parsed = import::parse_qianji_file(file_name, raw, "CNY", "{}", "net").unwrap();
    let source_book_id = parsed.books[0].id.clone();
    ImportBatchState {
        batch_id: batch_id.into(),
        file_name: file_name.into(),
        raw: raw.to_vec(),
        mapping_json: "{}".into(),
        amount_mode: "net".into(),
        target_book_id: BOOK_ID.into(),
        source_book_id,
        parsed,
        account_targets: BTreeMap::new(),
        category_targets: BTreeMap::new(),
        row_include: BTreeMap::new(),
        committed: None,
    }
}

const IMPORT_FIXTURE: &str = r#"[
      {"key":"1","type":"支出","date":"2026-01-02 10:00:00","money":100,"currency":"CNY","category":"餐饮","asset":"A","bookid":"source","bookname":"源账本"},
      {"key":"2","type":"收入","date":"2026-01-03 10:00:00","money":500,"currency":"CNY","category":"收入","asset":"A","bookid":"source","bookname":"源账本"},
      {"key":"3","type":"退款","date":"2026-01-04 10:00:00","money":20,"currency":"CNY","category":"餐饮","asset":"A","sourceid":"1","bookid":"source","bookname":"源账本"}
    ]"#;

#[test]
fn broker_import_keeps_security_and_crypto_units_and_precise_prices() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let csv = concat!(
        "成交日期,业务类型,证券代码,证券类型,市场,成交数量,成交价格,成交金额,币种,成交编号\n",
        "2026-01-02,买入,NVDA,stock,XNAS,1.5,123.4567,185.19,USD,a\n",
        "2026-01-03,买入,BTC,crypto,,0.00012345,80000.12345678,9.88,USD,b\n",
    );
    let mut batch = broker_batch(csv.as_bytes(), "trades.csv", "mixed-assets");
    for row in &batch.parsed.rows {
        assert!(row.error.is_empty(), "{}", row.error);
        assert!(row.warning.is_empty(), "{}", row.warning);
    }
    let report =
        commit_import_to_store(&mut store, &mut batch, "{}", "2026-01-31", "leave").unwrap();
    assert_eq!(report.imported_rows, 2);
    let snapshot = store.snapshot().unwrap();
    let find = |ticker: &str| {
        snapshot
            .holdings
            .iter()
            .find(|item| item.ticker == ticker)
            .unwrap()
    };
    let stock = find("NVDA");
    let coin = find("BTC");
    assert_eq!(stock.account_id, coin.account_id);
    assert_eq!(stock.instrument_type, "stock");
    assert_eq!(stock.quantity_scaled, 150_000_000);
    assert_eq!(stock.price_scaled, 12_345_670_000);
    assert_eq!(stock.cost_minor, 18_519);
    assert_eq!(coin.instrument_type, "crypto");
    assert_eq!(coin.quantity_scaled, 12_345);
    assert_eq!(coin.price_scaled, 8_000_012_345_678);
    assert_eq!(coin.cost_minor, 988);
    assert_eq!(account_balance(&snapshot, &coin.account_id), -19_507);
}

#[test]
fn import_derives_opening_from_the_source_end_and_links_recoveries() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let mut batch = qianji_batch(IMPORT_FIXTURE);
    let report = commit_import_to_store(
        &mut store,
        &mut batch,
        r#"{"A|CNY":"500"}"#,
        "2026-01-31",
        "leave",
    )
    .unwrap();
    assert_eq!(report.imported_rows, 3);
    assert_eq!(report.failed_rows, 0);
    assert_eq!(report.reconcile.len(), 1);
    assert_eq!(report.reconcile[0].opening_minor, 8_000);
    assert_eq!(report.reconcile[0].difference_minor, 0);
    assert_eq!(report.reconcile[0].status, "matched");

    let snapshot = store.snapshot().unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 50_000);
    let food = snapshot
        .categories
        .iter()
        .find(|category| category.name == "餐饮" && category.kind == "expense")
        .unwrap();
    assert_eq!(food.total_minor, 8_000);
    let income = snapshot
        .categories
        .iter()
        .find(|category| category.name == "收入" && category.kind == "income")
        .unwrap();
    assert_eq!(income.total_minor, 50_000);
    let refund = snapshot
        .transactions
        .iter()
        .find(|transaction| transaction.recovery_kind == "refund")
        .unwrap();
    assert!(!refund.recovers.is_empty());
    assert_eq!(refund.amount_minor, 2_000);
}

#[test]
fn a_skipped_row_shows_up_as_a_reconciliation_difference() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let mut batch = qianji_batch(IMPORT_FIXTURE);
    // Skip the income row: the source still says the account ends at 500.
    batch.row_include.insert(2, false);
    let report = commit_import_to_store(
        &mut store,
        &mut batch,
        r#"{"A|CNY":"500"}"#,
        "2026-01-31",
        "leave",
    )
    .unwrap();
    assert_eq!(report.imported_rows, 2);
    assert_eq!(report.skipped_rows, 1);
    assert_eq!(report.reconcile[0].difference_minor, 50_000);
    assert_eq!(report.reconcile[0].status, "difference");
    // Nothing is silently balanced: the skipped income is still missing.
    assert_eq!(store.snapshot().unwrap().totals.net_worth_minor, 0);
}

#[test]
fn a_csv_batch_uses_the_same_commit_and_reconcile_path() {
    let raw = "ID,时间,账本名称,分类,类型,金额,币种,账户1,账户2,备注,账单标记\n\
k1,2026-01-02 10:00:00,日常账本,餐饮,支出,100.00,CNY,现金,,午饭,\n\
k2,2026-01-03 10:00:00,日常账本,收入,收入,500.00,CNY,现金,,工资,\n\
k3,2026-01-04 10:00:00,日常账本,,转账,200.00,CNY,现金,支付宝,充值,\n";
    let parsed =
        import::parse_qianji_file("qianji.csv", raw.as_bytes(), "CNY", "{}", "net").unwrap();
    assert_eq!(parsed.rows.len(), 3);
    let source_book_id = parsed.books[0].id.clone();
    let mut batch = ImportBatchState {
        batch_id: "test-csv-batch".into(),
        file_name: "qianji.csv".into(),
        raw: raw.as_bytes().to_vec(),
        mapping_json: "{}".into(),
        amount_mode: "net".into(),
        target_book_id: BOOK_ID.into(),
        source_book_id,
        parsed,
        account_targets: BTreeMap::new(),
        category_targets: BTreeMap::new(),
        row_include: BTreeMap::new(),
        committed: None,
    };
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let report = commit_import_to_store(
        &mut store,
        &mut batch,
        r#"{"现金|CNY":"400"}"#,
        "2026-01-31",
        "leave",
    )
    .unwrap();
    assert_eq!(report.imported_rows, 3);
    assert_eq!(report.reconcile[0].difference_minor, 0);
    let snapshot = store.snapshot().unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 60_000);
    let food = snapshot
        .categories
        .iter()
        .find(|category| category.name == "餐饮" && category.kind == "expense")
        .unwrap();
    assert_eq!(food.total_minor, 10_000);
}

#[test]
fn committing_the_same_batch_twice_is_idempotent() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let mut batch = qianji_batch(IMPORT_FIXTURE);
    let first = commit_import_to_store(
        &mut store,
        &mut batch,
        r#"{"A|CNY":"500"}"#,
        "2026-01-31",
        "leave",
    )
    .unwrap();
    let net_worth = store.snapshot().unwrap().totals.net_worth_minor;
    let second = commit_import_to_store(
        &mut store,
        &mut batch,
        r#"{"A|CNY":"500"}"#,
        "2026-01-31",
        "leave",
    )
    .unwrap();
    assert_eq!(first, second);
    assert_eq!(store.snapshot().unwrap().totals.net_worth_minor, net_worth);
}

#[test]
fn import_rows_keep_flags_and_skip_duplicate_ids() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let payload = json!({
        "type": "import_batch",
        "batch_id": "batch-flags",
        "rows": [{
            "id": "row-flags",
            "kind": "expense",
            "account_id": "acc-cash",
            "category_id": "cat-food",
            "amount_minor": 10_000,
            "currency": "CNY",
            "occurred_on": "2026-01-02",
            "source_key": "qianji-1",
            "source_row": 1,
            "exclude_from_income_expense": true,
            "exclude_from_budget": true
        }]
    });
    let snapshot = store
        .dispatch(&command("cmd-import-flags", payload.clone()))
        .unwrap();
    let transaction = transaction_of(&snapshot, "tx-row-flags");
    assert!(transaction.exclude_from_income_expense);
    assert!(transaction.exclude_from_budget);
    assert_eq!(transaction.import_source, "qianji-json");
    assert_eq!(transaction.import_source_key, "qianji-1");
    assert_eq!(transaction.import_batch, "batch-flags");

    let again = store
        .dispatch(&command("cmd-import-flags-2", payload))
        .unwrap();
    assert_eq!(again.transactions.len(), snapshot.transactions.len());
    assert_eq!(
        again.totals.net_worth_minor,
        snapshot.totals.net_worth_minor
    );
}
