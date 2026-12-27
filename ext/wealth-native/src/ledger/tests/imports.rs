use super::*;

fn batch_of(parsed: ParsedFile, file_name: &str, raw: &[u8], batch_id: &str) -> ImportBatchState {
    ImportBatchState {
        batch_id: batch_id.into(),
        file_name: file_name.into(),
        raw: raw.to_vec(),
        mapping_json: "{}".into(),
        amount_mode: "net".into(),
        target_book_id: BOOK_ID.into(),
        source_book_id: parsed.books[0].id.clone(),
        parsed,
        account_targets: BTreeMap::new(),
        category_targets: BTreeMap::new(),
        row_include: BTreeMap::new(),
        rates: BTreeMap::new(),
        final_balances: BTreeMap::new(),
        final_day: String::new(),
        writing: None,
        committed: None,
    }
}

fn qianji_batch(raw: &str) -> ImportBatchState {
    let parsed = import::parse_qianji_json(raw, "CNY").unwrap();
    batch_of(parsed, "qianji.json", raw.as_bytes(), "test-import-batch")
}

fn broker_batch(raw: &[u8], file_name: &str, batch_id: &str) -> ImportBatchState {
    let parsed = import::parse_qianji_file(file_name, raw, "CNY", "{}", "net").unwrap();
    batch_of(parsed, file_name, raw, batch_id)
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
        commit_import_to_store(&mut store, &mut batch, "{}", "2026-01-31").unwrap();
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
    let mut batch = broker_batch(raw.as_bytes(), "qianji.csv", "test-csv-batch");
    assert_eq!(batch.parsed.rows.len(), 3);
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let report = commit_import_to_store(
        &mut store,
        &mut batch,
        r#"{"现金|CNY":"400"}"#,
        "2026-01-31",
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
    )
    .unwrap();
    let net_worth = store.snapshot().unwrap().totals.net_worth_minor;
    let second = commit_import_to_store(
        &mut store,
        &mut batch,
        r#"{"A|CNY":"500"}"#,
        "2026-01-31",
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

const EXPORT_HEADER: &str = "ID,时间,账本,分类,二级分类,类型,金额,币种,账户1,账户2,备注,已报销,手续费,关联账单\n";

/// A Qianji export, newest first as Qianji writes it, ready to commit.
fn export(rows: &[&str]) -> (Store, ImportBatchState) {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let raw = format!("{EXPORT_HEADER}{}\n", rows.join("\n"));
    let batch = broker_batch(raw.as_bytes(), "qianji.csv", "test-export");
    (store, batch)
}

fn with_rates(batch: &mut ImportBatchState, rates: &[(&str, &[(&str, f64)])]) {
    for (code, points) in rates {
        batch.rates.insert(
            (*code).into(),
            points.iter().map(|(day, value)| ((*day).to_string(), *value)).collect(),
        );
    }
}

/// Commits, expecting every row to be written, and returns what the book has.
fn import_all(store: &mut Store, batch: &mut ImportBatchState) -> (ImportReport, Snapshot) {
    let report = commit_import_to_store(store, batch, "{}", "2026-12-31").unwrap();
    assert_eq!(report.failed_rows, 0, "{:?}", report.issues);
    (report, store.snapshot().unwrap())
}

fn described<'a>(snapshot: &'a Snapshot, description: &str) -> &'a Transaction {
    snapshot
        .transactions
        .iter()
        .find(|transaction| transaction.description == description)
        .unwrap_or_else(|| panic!("no entry {description}"))
}

fn named_account<'a>(snapshot: &'a Snapshot, name: &str) -> &'a Account {
    snapshot.accounts.iter().find(|account| account.name == name).unwrap_or_else(|| panic!("no account {name}"))
}

/// Sends source accounts to the one `owner` goes to.
fn merge(store: &Store, batch: &mut ImportBatchState, owner: &str, others: &[&str]) {
    for source in others {
        choose(store, batch, source, json!({"mode": "merge", "target": owner}));
    }
}

/// Keeps source accounts by quantity: an investment account each, for its coin.
fn keep_coins(store: &Store, batch: &mut ImportBatchState, coins: &[(&str, &str)]) {
    for (source, coin) in coins {
        choose(store, batch, source, json!({"kind": "investment", "subtype": "crypto", "coin": coin}));
    }
}

fn choose(store: &Store, batch: &mut ImportBatchState, source: &str, target: Value) {
    let book = store.book.get_map(BOOK_ROOT);
    set_import_account(&book, batch, source, &target.to_string()).unwrap();
}

#[test]
fn a_file_from_new_to_old_still_links_refunds_and_reimbursements() {
    let (mut store, mut batch) = export(&[
        "r2,2026-02-03 09:00:00,日常,三餐,,报销记录,57,CNY,微信,,收回一半,,,e2",
        "f1,2026-02-02 12:00:01,日常,三餐,,退款,5,CNY,现金,,退款,,,e1",
        "e1,2026-02-02 12:00:00,日常,三餐,,支出,20,CNY,现金,,午饭,,,",
        "e3,2026-02-01 10:00:00,日常,数码,,报销,80,CNY,现金,,等报销,,,",
        "e2,2026-02-01 09:00:00,日常,三餐,,报销,114,CNY,现金,,垫付聚餐,是,,",
    ]);
    let (report, snapshot) = import_all(&mut store, &mut batch);
    assert_eq!((report.imported_rows, report.pending_rows), (5, 0));

    // Money paid for others leaves the account; it is no income.
    let advance = described(&snapshot, "垫付聚餐");
    assert_eq!((advance.primitive.as_str(), advance.amount_minor), ("expense", 11_400));
    assert_eq!((advance.reimbursed_minor, advance.reimbursable, advance.reimbursement_closed), (5_700, false, true));
    assert_eq!(advance.occurred_time, "09:00");
    let waiting = described(&snapshot, "等报销");
    assert_eq!((waiting.primitive.as_str(), waiting.reimbursable), ("expense", true));
    assert_eq!(described(&snapshot, "午饭").refunded_minor, 500);
    let cash = named_account(&snapshot, "现金");
    assert_eq!(cash.balances[0].amount_minor, 0, "the file's cash account is a new one beside the starter");
    assert_eq!(snapshot.totals.net_worth_minor, -11_400 - 8_000 - 2_000 + 500 + 5_700);
}

#[test]
fn an_entry_without_an_account_is_kept_out_of_the_accounts_and_the_net_worth() {
    let (mut store, mut batch) = export(&[
        "k2,2026-01-03 10:00:00,日常,收红包,,收入,50,CNY,,,没写账户的收入,,,",
        "k1,2026-01-02 10:00:00,日常,美妆,,支出,12,CNY,,,没写账户的支出,,,",
    ]);
    let (_, snapshot) = import_all(&mut store, &mut batch);
    assert_eq!(described(&snapshot, "没写账户的支出").account_id, ACC_NONE);
    assert!(snapshot.accounts.iter().all(|account| account.id != ACC_NONE));
    assert_eq!(snapshot.totals.net_worth_minor, 0);
    // It is an account like any other to record with, in any currency.
    let snapshot = store
        .dispatch(&command(
            "cmd-none",
            json!({"type": "post_expense", "account_id": ACC_NONE, "category_id": "cat-food", "amount_minor": 700,
                   "currency": "USD", "occurred_on": "2026-01-04", "description": "手动"}),
        ))
        .unwrap();
    assert_eq!(described(&snapshot, "手动").account_id, ACC_NONE);
    assert_eq!(snapshot.totals.net_worth_minor, 0);
}

#[test]
fn debts_go_to_the_person_even_when_only_one_account_is_named() {
    let (mut store, mut batch) = export(&[
        "d3,2026-03-03 10:00:00,日常,其它,,债务-收款,267,CNY,小王,零钱,收回,,,",
        "d2,2026-03-02 10:00:00,日常,其它,,债务-借出,100,CNY,零钱,小李,借给小李,,,",
        "d1,2026-03-01 10:00:00,日常,其它,,债务-借出,267,CNY,小王,,借给小王,,,",
    ]);
    let (_, snapshot) = import_all(&mut store, &mut batch);
    let first = described(&snapshot, "借给小王");
    assert_eq!((first.account_id.as_str(), first.to_account_name.as_str()), (ACC_NONE, "小王"));
    let person = named_account(&snapshot, "小李");
    assert_eq!((person.kind.as_str(), person.balances[0].amount_minor), ("receivable", 10_000));
    assert_eq!(named_account(&snapshot, "小王").balances[0].amount_minor, 0);
    assert_eq!(named_account(&snapshot, "零钱").balances[0].amount_minor, 16_700);
}

#[test]
fn subcategories_are_imported_under_their_category() {
    let (mut store, mut batch) = export(&[
        "k4,2026-01-04 10:00:00,日常,购物,衣服,支出,4,CNY,现金,,,,,",
        "k3,2026-01-03 10:00:00,日常,三餐,午餐,支出,3,CNY,现金,,,,,",
        "k2,2026-01-02 10:00:00,日常,三餐,,支出,2,CNY,现金,,,,,",
        "k1,2026-01-01 10:00:00,日常,零食,,支出,1,CNY,现金,,,,,",
    ]);
    let before = store.snapshot().unwrap().categories.len();
    let (_, snapshot) = import_all(&mut store, &mut batch);
    let category = |name: &str, parent: &str| {
        snapshot.categories.iter().find(|item| item.name == name && item.parent_id == parent).unwrap()
    };
    // One with subcategories of its own needs a top-level place; one without
    // is the app's own of that name, wherever it is.
    let meals = category("三餐", "");
    category("午餐", &meals.id);
    assert_eq!(snapshot.categories.len(), before + 2);
    let used = |description: &str| snapshot.transactions.iter().find(|item| item.amount_minor == description.parse::<i64>().unwrap() * 100).unwrap();
    assert_eq!(used("1").category_id, "cat-food-snacks");
    assert_eq!(used("4").category_id, "cat-shopping-clothes");
}

#[test]
fn accounts_put_together_are_one_and_the_next_import_remembers() {
    let rows = [
        "k6,2026-10-26 10:00:00,日常,其它,,支出,6,CNY,CMB - 普卡(7686),,,,,",
        "k5,2026-09-10 10:00:00,日常,其它,,支出,5,CNY,招商银行 - 普卡（7686）,,,,,",
        "k4,2026-08-10 10:00:00,日常,其它,,支出,4,CNY,招商银行 - 普卡,,,,,",
        "k3,2026-07-03 10:00:00,日常,其它,,转账,18.3,EUR,Wise/EUR,Wise/SGD,换汇,,,",
        "k2,2026-07-02 10:00:00,日常,其它,,收入,30,EUR,Wise/EUR,,,,,",
        "k1,2026-07-01 10:00:00,日常,其它,,收入,33,SGD,Wise/SGD,,,,,",
    ];
    let (mut store, mut batch) = export(&rows);
    with_rates(&mut batch, &[("fiat:EUR", &[("2026-07-01", 1.2)]), ("fiat:SGD", &[("2026-07-01", 0.8)])]);
    merge(&store, &mut batch, "CMB - 普卡(7686)", &["招商银行 - 普卡（7686）", "招商银行 - 普卡"]);
    choose(&store, &mut batch, "Wise/SGD", json!({"name": "Wise", "kind": "bank", "subtype": "bank"}));
    merge(&store, &mut batch, "Wise/SGD", &["Wise/EUR"]);
    let (_, snapshot) = import_all(&mut store, &mut batch);
    let card = named_account(&snapshot, "CMB - 普卡(7686)");
    assert_eq!((card.kind.as_str(), card.balances[0].amount_minor), ("cash", -1_500));
    assert!(!card.outside_net_worth);
    let wise = named_account(&snapshot, "Wise");
    assert!(wise.multi_currency);
    let balance = |code: &str| wise.balances.iter().find(|item| item.currency == code).unwrap().amount_minor;
    // 18.30 EUR at 1.2 / 0.8.
    assert_eq!((balance("EUR"), balance("SGD")), (1_170, 3_300 + 2_745));
    assert!(snapshot.accounts.iter().all(|account| !account.name.contains("招商银行") && !account.name.contains('/')));

    // The next export finds the same accounts, by whichever name it has.
    let next = [&["k7,2026-11-01 10:00:00,日常,其它,,支出,7,CNY,招商银行 - 普卡,,,,,"], &rows[..]].concat();
    let raw = format!("{EXPORT_HEADER}{}\n", next.join("\n"));
    let mut again = broker_batch(raw.as_bytes(), "qianji.csv", "test-export-2");
    let (report, snapshot) = import_all(&mut store, &mut again);
    assert_eq!((report.imported_rows, report.duplicate_rows), (1, 6));
    assert_eq!(named_account(&snapshot, "CMB - 普卡(7686)").balances[0].amount_minor, -2_200);
}

#[test]
fn several_accounts_can_go_to_one_existing_account_which_gains_their_currencies() {
    let (mut store, mut batch) = export(&[
        "k2,2026-01-02 10:00:00,日常,其它,,收入,20,USD,Wise/USD,,,,,",
        "k1,2026-01-01 10:00:00,日常,其它,,收入,10,CNY,旧现金,,,,,",
    ]);
    for source in ["Wise/USD", "旧现金"] {
        choose(&store, &mut batch, source, json!({"mode": "existing", "target": "acc-cash"}));
    }
    let book = store.book.get_map(BOOK_ROOT);
    let plan = plan_import(&book, &batch).unwrap();
    let review = plan.review(&book, String::new());
    assert_eq!(review.accounts.len(), 1);
    assert_eq!((review.accounts[0].create_new, &review.accounts[0].added_currencies), (false, &vec!["USD".to_string()]));
    assert_eq!(review.accounts[0].sources, ["Wise/USD", "旧现金"]);
    // Looking at it changed nothing.
    assert!(!store.snapshot().unwrap().accounts[0].multi_currency);
    let (_, snapshot) = import_all(&mut store, &mut batch);
    let cash = snapshot.accounts.iter().find(|account| account.id == "acc-cash").unwrap();
    assert_eq!(cash.currencies, ["CNY", "USD"]);
}

#[test]
fn a_foreign_price_is_settled_in_the_cards_currency_and_refunded_alike() {
    let (mut store, mut batch) = export(&[
        "k3,2026-06-10 10:00:00,日常,其它,,退款,5,USD,微信,,退一半,,,k2",
        "k2,2026-06-02 10:00:00,日常,其它,,支出,10,USD,微信,,订阅,,,",
        "k1,2026-06-01 10:00:00,日常,其它,,还款,1,CNY,微信,某白条,,,,",
    ]);
    // Dearer when it came back, but half the price is half of what was paid.
    with_rates(&mut batch, &[("fiat:CNY", &[("2026-06-01", 0.125), ("2026-06-10", 0.1)])]);
    let (_, snapshot) = import_all(&mut store, &mut batch);
    let paid = described(&snapshot, "订阅");
    assert_eq!((paid.currency.as_str(), paid.amount_minor), ("CNY", 8_000));
    assert_eq!((paid.price_currency.as_str(), paid.price_minor, paid.refunded_minor), ("USD", 1_000, 4_000));
}

#[test]
fn coins_kept_by_value_become_quantities() {
    let (mut store, mut batch) = export(&[
        "k7,2026-05-04 10:00:00,日常,话费网费,,支出,20,USD,Tether,,用币付款,,,",
        "k6,2026-05-03 10:00:00,日常,其它,,转账,60,USD,Tether,零钱,卖币,,,",
        "k5,2026-05-02 12:00:00,日常,股票基金,加密货币,收入,14.819999999999993,USD,Bitcoin,,平账(132.28 ~ 147.1),,,",
        "k4,2026-05-02 11:00:00,日常,其它,,转账,110,USD,Bitcoin,Tether,换回,,,",
        "k3,2026-05-01 12:00:00,日常,其它,,转账,100,USD,Tether,Bitcoin,换比特币,,,",
        "k2,2026-05-01 11:00:00,日常,其它,,转账,800,CNY,零钱,Tether,买币,,,",
    ]);
    with_rates(
        &mut batch,
        &[
            ("fiat:CNY", &[("2026-05-01", 0.125)]),
            ("coin:USDT", &[("2026-05-01", 1.0)]),
            ("coin:BTC", &[("2026-05-01", 50_000.0), ("2026-05-02", 55_000.0)]),
        ],
    );
    keep_coins(&store, &mut batch, &[("Tether", "USDT"), ("Bitcoin", "BTC")]);
    choose(&store, &mut batch, "Tether", json!({"name": "加密货币"}));
    merge(&store, &mut batch, "Tether", &["Bitcoin"]);
    let (report, snapshot) = import_all(&mut store, &mut batch);
    // The rise in value is the price's, not an income.
    assert_eq!((report.imported_rows, report.skipped_rows), (5, 1));
    let account = named_account(&snapshot, "加密货币");
    let held = |ticker: &str| {
        snapshot.holdings.iter().find(|item| item.ticker == ticker && item.account_id == account.id).map_or(0, |item| item.quantity_scaled)
    };
    assert_eq!(held("BTC"), 0);
    assert_eq!(held("USDT"), (100 - 100 + 110 - 60 - 20) * QUANTITY_SCALE);
    assert!(account.balances.iter().all(|balance| balance.amount_minor == 0), "{:?}", account.balances);
    assert_eq!(named_account(&snapshot, "零钱").balances[0].amount_minor, -80_000 + 48_000);
    assert_eq!(described(&snapshot, "用币付款").primitive, "expense");
    assert!(described(&snapshot, "卖币").trade_side == "sell");
    assert!(snapshot.transactions.iter().all(|item| item.primitive != "income"));
}

#[test]
fn a_later_file_sells_from_the_account_of_the_first_in_one_block() {
    let buy = "k1,2026-05-01 11:00:00,日常,其它,,转账,800,CNY,零钱,Tether,买币,,,";
    let (mut store, mut batch) = export(&[buy]);
    let rates: &[(&str, &[(&str, f64)])] = &[("fiat:CNY", &[("2026-05-01", 0.125)]), ("coin:USDT", &[("2026-05-01", 1.0)])];
    with_rates(&mut batch, rates);
    keep_coins(&store, &mut batch, &[("Tether", "USDT")]);
    import_all(&mut store, &mut batch);
    let raw = format!("{EXPORT_HEADER}k2,2026-05-02 11:00:00,日常,其它,,转账,100,USD,Tether,零钱,卖光,,,\n{buy}\n");
    let mut later = broker_batch(raw.as_bytes(), "qianji.csv", "test-later");
    with_rates(&mut later, rates);
    let (report, snapshot) = import_all(&mut store, &mut later);
    assert_eq!((report.imported_rows, report.duplicate_rows), (1, 1));
    assert!(report.issues.is_empty(), "{:?}", report.issues);
    assert!(snapshot.holdings.iter().all(|item| item.quantity_scaled == 0));
    assert_eq!(named_account(&snapshot, "零钱").balances[0].amount_minor, 0);
}

#[test]
fn a_source_whose_rows_are_all_left_out_is_remembered_with_the_others() {
    let rows = [
        "k2,2026-05-02 11:00:00,日常,其它,,支出,1.74,USD,Ethereum,,平账(2.0CNY ~ 0.26USD),,,",
        "k1,2026-05-01 11:00:00,日常,其它,,转账,800,CNY,零钱,Tether,买币,,,",
    ];
    let (mut store, mut batch) = export(&rows);
    let rates: &[(&str, &[(&str, f64)])] = &[("fiat:CNY", &[("2026-05-01", 0.125)]), ("coin:USDT", &[("2026-05-01", 1.0)])];
    with_rates(&mut batch, rates);
    keep_coins(&store, &mut batch, &[("Tether", "USDT"), ("Ethereum", "ETH")]);
    merge(&store, &mut batch, "Tether", &["Ethereum"]);
    let (report, _) = import_all(&mut store, &mut batch);
    assert_eq!((report.imported_rows, report.skipped_rows), (1, 1));

    let raw = format!("{EXPORT_HEADER}{}\n", rows.join("\n"));
    let mut again = broker_batch(raw.as_bytes(), "qianji.csv", "test-again");
    with_rates(&mut again, rates);
    let book = store.book.get_map(BOOK_ROOT);
    let plan = plan_import(&book, &again).unwrap();
    assert_eq!((plan.count("ready"), plan.count("skipped"), plan.count("duplicate")), (0, 1, 1));
}

#[test]
fn coins_sold_but_never_bought_were_held_before() {
    let (mut store, mut batch) = export(&["k1,2026-05-01 11:00:00,日常,其它,,转账,100,USD,Bitcoin,零钱,卖,,,"]);
    with_rates(
        &mut batch,
        &[("fiat:CNY", &[("2026-05-01", 0.125)]), ("coin:BTC", &[("2026-05-01", 50_000.0)])],
    );
    keep_coins(&store, &mut batch, &[("Bitcoin", "BTC")]);
    let (_, snapshot) = import_all(&mut store, &mut batch);
    // The holding starts with what is sold, and nothing is left of it.
    assert!(snapshot.holdings.iter().all(|item| item.ticker != "BTC" || item.quantity_scaled == 0));
    assert!(snapshot.transactions.iter().any(|item| item.description == "导入期初 · BTC"));
}

#[test]
fn a_missing_price_blocks_the_row_and_is_asked_for() {
    let (store, mut batch) = export(&["k1,2026-05-01 11:00:00,日常,其它,,转账,100,USD,Bitcoin,零钱,卖,,,"]);
    keep_coins(&store, &mut batch, &[("Bitcoin", "BTC")]);
    let book = store.book.get_map(BOOK_ROOT);
    let plan = plan_import(&book, &batch).unwrap();
    assert_eq!(plan.count("error"), 1);
    assert_eq!(plan.missing_rates.get("coin:BTC").map(String::as_str), Some("2026-05-01"));
}

#[test]
fn a_new_account_can_start_outside_the_total_assets() {
    let (mut store, mut batch) = export(&["k1,2026-05-01 11:00:00,日常,三餐,,支出,30,CNY,亲属卡,,午饭,,,"]);
    choose(&store, &mut batch, "亲属卡", json!({"mode": "new", "outside_net_worth": true}));
    let (_, snapshot) = import_all(&mut store, &mut batch);
    assert_eq!(named_account(&snapshot, "亲属卡").balances[0].amount_minor, -3_000);
    assert_eq!(snapshot.totals.net_worth_minor, 0);
}

#[test]
fn sending_one_source_elsewhere_leaves_the_others_together() {
    let (mut store, mut batch) = export(&[
        "k3,2026-10-26 10:00:00,日常,其它,,支出,6,CNY,CMB - 普卡(7686),,,,,",
        "k2,2026-09-10 10:00:00,日常,其它,,支出,5,CNY,招商银行 - 普卡（7686）,,,,,",
        "k1,2026-08-10 10:00:00,日常,其它,,支出,4,CNY,招商银行 - 普卡,,,,,",
    ]);
    merge(&store, &mut batch, "CMB - 普卡(7686)", &["招商银行 - 普卡（7686）", "招商银行 - 普卡"]);
    // The one the others were merged into goes elsewhere.
    choose(&store, &mut batch, "CMB - 普卡(7686)", json!({"mode": "new", "name": "工资卡"}));
    choose(&store, &mut batch, "CMB - 普卡(7686)", json!({"mode": "existing", "target": "acc-cash"}));
    let (_, snapshot) = import_all(&mut store, &mut batch);
    let cash = snapshot.accounts.iter().find(|account| account.id == "acc-cash").unwrap();
    assert_eq!(cash.balances[0].amount_minor, -600);
    assert_eq!(named_account(&snapshot, "工资卡").balances[0].amount_minor, -900);
    assert_eq!(snapshot.accounts.len(), 2);
}

#[test]
fn an_account_is_in_the_currency_it_sends_not_in_the_one_it_spends() {
    let (store, batch) = export(&[
        // Topped up in yuan, spent once in dollars.
        "k7,2026-01-07 10:00:00,日常,其它,,支出,26.1,USD,甲,,,,,",
        "k6,2026-01-06 10:00:00,日常,其它,,转账,180,CNY,丁,甲,,,,",
        // Spends abroad more often than it sends.
        "k5,2026-01-05 10:00:00,日常,其它,,支出,3,EUR,乙,,,,,",
        "k4,2026-01-04 10:00:00,日常,其它,,支出,3,EUR,乙,,,,,",
        "k3,2026-01-03 10:00:00,日常,其它,,转账,32,SGD,乙,丙,,,,",
        // Only ever received in one, spent in others.
        "k2,2026-01-02 10:00:00,日常,其它,,转账,31,SGD,乙,丙,,,,",
        "k1,2026-01-01 10:00:00,日常,其它,,支出,9,USD,丙,,,,,",
    ]);
    let targets = account_targets(&store.book.get_map(BOOK_ROOT), &batch);
    let currency = |name: &str| targets[name].currency.as_str();
    assert_eq!([currency("甲"), currency("乙"), currency("丙"), currency("丁")], ["CNY", "SGD", "SGD", "CNY"]);
}

#[test]
fn names_are_not_read_for_what_an_account_is() {
    let (mut store, mut batch) = export(&[
        "k5,2026-01-05 10:00:00,日常,其它,,支出,6,CNY,某银行(1234),,,,,",
        "k4,2026-01-04 10:00:00,日常,其它,,支出,6,CNY,某信用卡(1234),,,,,",
        "k3,2026-01-03 10:00:00,日常,其它,,支出,5,EUR,某账户/EUR,,,,,",
        "k2,2026-01-02 10:00:00,日常,其它,,支出,5,USD,某账户/USD,,,,,",
        "k1,2026-01-01 10:00:00,日常,其它,,支出,4,USD,Bitcoin,,,,,",
    ]);
    let (_, snapshot) = import_all(&mut store, &mut batch);
    for name in ["某银行(1234)", "某信用卡(1234)", "某账户/EUR", "某账户/USD", "Bitcoin"] {
        assert_eq!(named_account(&snapshot, name).kind, "cash", "{name}");
    }
    assert!(snapshot.holdings.is_empty());
}

fn ends_at(batch: &mut ImportBatchState, day: &str, balances: &[(&str, i64)]) {
    batch.final_day = day.into();
    batch.final_balances = balances.iter().map(|(key, minor)| (key.to_string(), *minor)).collect();
}

fn balance_of(account: &Account, code: &str) -> i64 {
    account.balances.iter().find(|balance| balance.currency == code).map_or(0, |balance| balance.amount_minor)
}

#[test]
fn accounts_end_at_the_balance_given_in_each_currency() {
    let rows = [
        "k3,2026-05-03 10:00:00,日常,三餐,,支出,5,EUR,Wise/EUR,,午饭,,,",
        "k2,2026-05-02 10:00:00,日常,其它,,转账,50,USD,Wise/USD,Wise/EUR,换汇,,,",
        "k1,2026-05-01 10:00:00,日常,三餐,,支出,30,CNY,零钱,,早饭,,,",
    ];
    let (mut store, mut batch) = export(&rows);
    with_rates(&mut batch, &[("fiat:CNY", &[("2026-05-01", 0.125)]), ("fiat:EUR", &[("2026-05-01", 1.25)])]);
    choose(&store, &mut batch, "Wise/EUR", json!({"currency": "EUR"}));
    merge(&store, &mut batch, "Wise/USD", &["Wise/EUR"]);
    let (wise, cash) = (import_account_id(BOOK_ID, "Wise/USD"), import_account_id(BOOK_ID, "零钱"));
    ends_at(&mut batch, "2026-06-01", &[(&format!("{wise}|USD"), 1_234), (&format!("{wise}|EUR"), 10_000)]);
    let book = store.book.get_map(BOOK_ROOT);
    let plan = plan_import(&book, &batch).unwrap();
    let of = |account: &str, code: &str| plan.balances.iter().find(|item| item.account_id == account && item.currency == code).unwrap().clone();
    assert_eq!((of(&wise, "USD").entries_minor, of(&wise, "USD").after_minor), (-5_000, 1_234));
    assert_eq!((of(&wise, "EUR").entries_minor, of(&wise, "EUR").after_minor), (4_000 - 500, 10_000));
    assert!(!of(&cash, "CNY").entered);
    drop(plan);

    let (report, snapshot) = import_all(&mut store, &mut batch);
    assert!(report.issues.is_empty(), "{:?}", report.issues);
    let account = named_account(&snapshot, "Wise/USD");
    assert_eq!((balance_of(account, "USD"), balance_of(account, "EUR")), (1_234, 10_000));
    // Left empty: what the entries come to.
    assert_eq!(balance_of(named_account(&snapshot, "零钱"), "CNY"), -3_000);
    // It was there before the first entry, and is no income.
    let openings: Vec<_> = snapshot.transactions.iter().filter(|item| item.description == "期初余额").collect();
    assert_eq!(openings.len(), 2);
    assert!(openings.iter().all(|item| item.primitive == "adjustment" && item.occurred_on == "2026-05-02"));

    // An account in use is corrected on the day of the balance.
    let raw = format!("{EXPORT_HEADER}k4,2026-05-20 10:00:00,日常,三餐,,支出,1,USD,Wise/USD,,零食,,,\n");
    let mut later = broker_batch(raw.as_bytes(), "qianji.csv", "test-later");
    ends_at(&mut later, "2026-06-01", &[(&format!("{wise}|USD"), 2_000), (&format!("{wise}|EUR"), 0)]);
    let (_, snapshot) = import_all(&mut store, &mut later);
    let account = named_account(&snapshot, "Wise/USD");
    assert_eq!((balance_of(account, "USD"), balance_of(account, "EUR")), (2_000, 0));
    let corrections: Vec<_> = snapshot.transactions.iter().filter(|item| item.description == "余额校正").collect();
    assert_eq!(corrections.len(), 2);
    assert!(corrections.iter().all(|item| item.occurred_on == "2026-06-01"));
}

#[test]
fn coins_end_at_the_quantity_given() {
    for (given, opened) in [(150, true), (40, false)] {
        let (mut store, mut batch) = export(&["k1,2026-05-01 11:00:00,日常,其它,,转账,800,CNY,零钱,Tether,买币,,,"]);
        with_rates(&mut batch, &[("fiat:CNY", &[("2026-05-01", 0.125)]), ("coin:USDT", &[("2026-05-01", 1.0)])]);
        keep_coins(&store, &mut batch, &[("Tether", "USDT")]);
        let id = import_account_id(BOOK_ID, "Tether");
        ends_at(&mut batch, "2026-06-01", &[(&format!("{id}|USDT"), given * QUANTITY_SCALE)]);
        let (report, snapshot) = import_all(&mut store, &mut batch);
        assert!(report.issues.is_empty(), "{:?}", report.issues);
        let held = snapshot.holdings.iter().find(|item| item.ticker == "USDT").unwrap();
        assert_eq!(held.quantity_scaled, given * QUANTITY_SCALE);
        assert_eq!(snapshot.transactions.iter().any(|item| item.description == "导入期初 · USDT"), opened);
        assert!(snapshot.transactions.iter().all(|item| item.primitive != "income" && item.primitive != "expense"));
    }
}
