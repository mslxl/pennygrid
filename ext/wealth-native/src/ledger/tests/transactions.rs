use super::*;

#[test]
fn opening_balance_sets_exact_net_worth() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-opening-1",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 1_234_567,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
                "description": "期初余额",
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 1_234_567);
    assert_eq!(snapshot.totals.assets_minor, 1_234_567);
    assert_eq!(snapshot.totals.liabilities_minor, 0);
    assert_eq!(snapshot.accounts[0].balances[0].amount_minor, 1_234_567);
}

#[test]
fn duplicate_command_is_rejected() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let raw = command(
        "cmd-opening-2",
        json!({
            "type": "post_opening",
            "account_id": "acc-cash",
            "amount_minor": 100,
            "currency": "CNY",
            "occurred_on": "2026-12-07",
        }),
    );
    store.dispatch(&raw).unwrap();
    assert!(store.dispatch(&raw).is_err());
}

#[test]
fn export_import_keeps_net_worth() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-opening-3",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 987_65,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    let exported = store.export().unwrap();
    let mut restored = Store::new();
    restored.import(&exported).unwrap();
    assert_eq!(restored.snapshot().unwrap().totals.net_worth_minor, 987_65);
}

#[test]
fn expense_and_income_recompute_balances_and_categories() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-opening-20",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-expense-20",
            json!({
                "type": "post_expense",
                "account_id": "acc-cash",
                "category_id": "cat-food",
                "amount_minor": 2_350,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
                "description": "午饭",
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 97_650);
    assert_eq!(snapshot.accounts[0].balances[0].amount_minor, 97_650);
    assert_eq!(category_total(&snapshot, "cat-food"), 2_350);

    let snapshot = store
        .dispatch(&command(
            "cmd-income-20",
            json!({
                "type": "post_income",
                "account_id": "acc-cash",
                "category_id": "cat-salary",
                "amount_minor": 5_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
                "description": "工资",
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 102_650);
    assert_eq!(snapshot.accounts[0].balances[0].amount_minor, 102_650);
    assert_eq!(category_total(&snapshot, "cat-salary"), 5_000);
}

#[test]
fn update_transaction_recomputes_from_postings() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-opening-21",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-expense-21",
            json!({
                "type": "post_expense",
                "account_id": "acc-cash",
                "category_id": "cat-food",
                "amount_minor": 2_350,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-edit-21",
            json!({
                "type": "update_transaction",
                "transaction_id": "tx-cmd-expense-21",
                "amount_minor": 3_000,
                "category_id": "cat-transport",
                "description": "打车",
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 97_000);
    assert_eq!(snapshot.accounts[0].balances[0].amount_minor, 97_000);
    assert_eq!(category_total(&snapshot, "cat-food"), 0);
    assert_eq!(category_total(&snapshot, "cat-transport"), 3_000);
    let transaction = snapshot
        .transactions
        .iter()
        .find(|transaction| transaction.id == "tx-cmd-expense-21")
        .unwrap();
    assert_eq!(transaction.amount_minor, 3_000);
    assert_eq!(transaction.category_id, "cat-transport");
    assert_eq!(transaction.description, "打车");
}

#[test]
fn transfer_moves_value_between_accounts_without_a_category() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-opening-30",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-account-30",
            json!({
                "type": "create_account",
                "name": "银行卡",
                "kind": "bank",
                "subtype": "bank",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    let bank_id = "acc-cmd-account-30";
    let snapshot = store
        .dispatch(&command(
            "cmd-transfer-30",
            json!({
                "type": "post_transfer",
                "from_account_id": "acc-cash",
                "to_account_id": bank_id,
                "amount_minor": 30_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();

    assert_eq!(snapshot.totals.net_worth_minor, 100_000);
    assert_eq!(snapshot.totals.assets_minor, 100_000);
    assert_eq!(snapshot.totals.liabilities_minor, 0);
    assert_eq!(account_balance(&snapshot, "acc-cash"), 70_000);
    assert_eq!(account_balance(&snapshot, bank_id), 30_000);
    assert_eq!(category_total(&snapshot, "cat-food"), 0);
    assert_eq!(category_total(&snapshot, "cat-salary"), 0);

    let transfer = snapshot
        .transactions
        .iter()
        .find(|transaction| transaction.primitive == "transfer")
        .unwrap();
    assert_eq!(transfer.amount_minor, 30_000);
    assert_eq!(transfer.account_id, "acc-cash");
    assert_eq!(transfer.account_name, "现金");
    assert_eq!(transfer.to_account_id, bank_id);
    assert_eq!(transfer.to_account_name, "银行卡");
    assert!(transfer.category_id.is_empty());
    assert_eq!(transfer.description, "转账");
}

#[test]
fn transfer_discount_lowers_what_the_source_pays_and_keeps_attachments() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-card-d",
            json!({ "type": "create_account", "name": "Card", "kind": "credit", "subtype": "credit", "currency": "CNY" }),
        ))
        .unwrap();
    let transfer = |id: &str, discount: i64| {
        command(
            id,
            json!({
                "type": "post_transfer",
                "from_account_id": "acc-cash",
                "to_account_id": "acc-cmd-card-d",
                "amount_minor": 100_000,
                "currency": "CNY",
                "fee_minor": 200,
                "discount_minor": discount,
                "attachments": [{ "name": "receipt.pdf", "file": "attachments/a-0.pdf" }],
                "occurred_on": "2026-12-07",
            }),
        )
    };
    assert!(store.dispatch(&transfer("cmd-too-much", 100_000)).is_err());
    let snapshot = store.dispatch(&transfer("cmd-discount", 500)).unwrap();
    assert_eq!(account_balance(&snapshot, "acc-cash"), -99_700);
    assert_eq!(account_balance(&snapshot, "acc-cmd-card-d"), 100_000);
    assert_eq!(snapshot.totals.net_worth_minor, 300);
    let row = transaction_of(&snapshot, "tx-cmd-discount");
    assert_eq!((row.amount_minor, row.to_amount_minor, row.discount_minor), (99_500, 100_000, 500));
    assert_eq!(row.attachments.len(), 1);
    let snapshot = store
        .dispatch(&command(
            "cmd-undo-d",
            json!({ "type": "reverse_transaction", "transaction_id": "tx-cmd-discount", "occurred_on": "2026-12-08" }),
        ))
        .unwrap();
    assert_eq!(account_balance(&snapshot, "acc-cash"), 0);
    assert_eq!(snapshot.totals.net_worth_minor, 0);
}

#[test]
fn credit_card_repayment_reduces_assets_and_liabilities_evenly() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-account-31",
            json!({
                "type": "create_account",
                "name": "信用卡",
                "kind": "credit",
                "subtype": "credit",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    let card_id = "acc-cmd-account-31";
    store
        .dispatch(&command(
            "cmd-opening-31",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "cmd-expense-31",
            json!({
                "type": "post_expense",
                "account_id": card_id,
                "category_id": "cat-food",
                "amount_minor": 50_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 50_000);
    assert_eq!(snapshot.totals.assets_minor, 100_000);
    assert_eq!(snapshot.totals.liabilities_minor, 50_000);
    assert_eq!(account_balance(&snapshot, card_id), -50_000);

    let snapshot = store
        .dispatch(&command(
            "cmd-repay-31",
            json!({
                "type": "post_transfer",
                "from_account_id": "acc-cash",
                "to_account_id": card_id,
                "amount_minor": 20_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();

    assert_eq!(snapshot.totals.net_worth_minor, 50_000);
    assert_eq!(snapshot.totals.assets_minor, 80_000);
    assert_eq!(snapshot.totals.liabilities_minor, 30_000);
    assert_eq!(account_balance(&snapshot, "acc-cash"), 80_000);
    assert_eq!(account_balance(&snapshot, card_id), -30_000);
    assert_eq!(category_total(&snapshot, "cat-food"), 50_000);

    let repayment = snapshot
        .transactions
        .iter()
        .find(|transaction| transaction.id == "tx-cmd-repay-31")
        .unwrap();
    assert_eq!(repayment.primitive, "transfer");
    assert_eq!(repayment.description, "还款");
    assert_eq!(repayment.to_account_name, "信用卡");
    assert!(repayment.category_id.is_empty());
}

#[test]
fn loan_repayment_keeps_net_worth() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-account-32",
            json!({
                "type": "create_account",
                "name": "房贷",
                "kind": "loan",
                "subtype": "loan",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    let loan_id = "acc-cmd-account-32";
    for (id, account, amount) in [
        ("cmd-opening-32a", "acc-cash", 500_000),
        ("cmd-opening-32b", loan_id, -200_000),
    ] {
        store
            .dispatch(&command(
                id,
                json!({
                    "type": "post_opening",
                    "account_id": account,
                    "amount_minor": amount,
                    "currency": "CNY",
                    "occurred_on": "2026-12-07",
                }),
            ))
            .unwrap();
    }
    let before = store.snapshot().unwrap();
    assert_eq!(before.totals.net_worth_minor, 300_000);
    assert_eq!(before.totals.liabilities_minor, 200_000);
    assert_eq!(account_balance(&before, loan_id), -200_000);

    let snapshot = store
        .dispatch(&command(
            "cmd-repay-32",
            json!({
                "type": "post_transfer",
                "from_account_id": "acc-cash",
                "to_account_id": loan_id,
                "amount_minor": 50_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();

    assert_eq!(snapshot.totals.net_worth_minor, 300_000);
    assert_eq!(snapshot.totals.assets_minor, 450_000);
    assert_eq!(snapshot.totals.liabilities_minor, 150_000);
    assert_eq!(account_balance(&snapshot, "acc-cash"), 450_000);
    assert_eq!(account_balance(&snapshot, loan_id), -150_000);
    let repayment = snapshot
        .transactions
        .iter()
        .find(|transaction| transaction.id == "tx-cmd-repay-32")
        .unwrap();
    assert_eq!(repayment.description, "还款");
}

#[test]
fn transfer_rejects_invalid_legs() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-account-33",
            json!({
                "type": "create_account",
                "name": "美元账户",
                "kind": "bank",
                "subtype": "bank",
                "currency": "USD",
            }),
        ))
        .unwrap();
    let dispatch = |store: &mut Store, id: &str, from: &str, to: &str| {
        store.dispatch(&command(
            id,
            json!({
                "type": "post_transfer",
                "from_account_id": from,
                "to_account_id": to,
                "amount_minor": 100,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
    };
    assert!(dispatch(&mut store, "cmd-bad-33a", "acc-cash", "acc-cash").is_err());
    assert!(dispatch(&mut store, "cmd-bad-33b", "acc-cash", "acc-missing").is_err());
    // Without a rate the actual amounts on both sides are required.
    let mut transfer = json!({
        "type": "post_transfer",
        "from_account_id": "acc-cash",
        "to_account_id": "acc-cmd-account-33",
        "amount_minor": 720,
        "currency": "CNY",
        "to_currency": "USD",
        "occurred_on": "2026-12-07",
    });
    assert!(store.dispatch(&command("cmd-bad-33d", transfer.clone())).is_err());
    transfer["to_amount_minor"] = json!(100);
    let snapshot = store.dispatch(&command("cmd-transfer-33", transfer)).unwrap();
    assert_eq!(account_balance(&snapshot, "acc-cash"), -720);
    assert_eq!(account_balance(&snapshot, "acc-cmd-account-33"), 100);
}

fn expense_of(store: &mut Store, command_id: &str, amount: i64) -> String {
    store
        .dispatch(&command(
            command_id,
            json!({
                "type": "post_expense",
                "account_id": "acc-cash",
                "category_id": "cat-food",
                "amount_minor": amount,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
                "description": "午饭",
            }),
        ))
        .unwrap();
    format!("tx-{command_id}")
}

#[test]
fn linked_refund_reduces_the_original_category() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-opening-40",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    let expense_id = expense_of(&mut store, "cmd-expense-40", 20_000);
    let snapshot = store
        .dispatch(&command(
            "cmd-refund-40",
            json!({
                "type": "post_refund",
                "account_id": "acc-cash",
                "expense_id": expense_id.as_str(),
                "amount_minor": 5_000,
                "currency": "CNY",
                "occurred_on": "2026-12-08",
            }),
        ))
        .unwrap();

    assert_eq!(snapshot.totals.net_worth_minor, 85_000);
    assert_eq!(account_balance(&snapshot, "acc-cash"), 85_000);
    assert_eq!(category_total(&snapshot, "cat-food"), 15_000);
    assert_eq!(category_total(&snapshot, "cat-salary"), 0);
    assert_eq!(category_total(&snapshot, "cat-suspense"), 0);

    let refund = transaction_of(&snapshot, "tx-cmd-refund-40");
    assert_eq!(refund.primitive, "adjustment");
    assert_eq!(refund.recovery_kind, "refund");
    assert_eq!(refund.recovers, expense_id);
    assert_eq!(refund.category_id, "cat-food");
    assert_eq!(refund.description, "退款");
    let expense = transaction_of(&snapshot, &expense_id);
    assert_eq!(expense.refunded_minor, 5_000);
    assert_eq!(expense.reimbursed_minor, 0);
    assert_eq!(expense.reimbursement_status, "none");
}

#[test]
fn unlinked_refund_waits_in_suspense() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-opening-41",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    let expense_id = expense_of(&mut store, "cmd-expense-41", 20_000);
    let snapshot = store
        .dispatch(&command(
            "cmd-refund-41",
            json!({
                "type": "post_refund",
                "account_id": "acc-cash",
                "amount_minor": 5_000,
                "currency": "CNY",
                "occurred_on": "2026-12-08",
            }),
        ))
        .unwrap();

    assert_eq!(snapshot.totals.net_worth_minor, 85_000);
    assert_eq!(account_balance(&snapshot, "acc-cash"), 85_000);
    assert_eq!(category_total(&snapshot, "cat-food"), 20_000);
    assert_eq!(category_total(&snapshot, "cat-salary"), 0);
    assert_eq!(category_total(&snapshot, "cat-suspense"), -5_000);

    let refund = transaction_of(&snapshot, "tx-cmd-refund-41");
    assert_eq!(refund.recovery_kind, "refund");
    assert!(refund.recovers.is_empty());
    assert_eq!(refund.category_id, "cat-suspense");
    assert_eq!(refund.description, "退款（待解释）");
    assert_eq!(transaction_of(&snapshot, &expense_id).refunded_minor, 0);
}

#[test]
fn reimbursement_status_derives_from_linked_amounts() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-opening-42",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    let expense_id = expense_of(&mut store, "cmd-expense-42", 20_000);
    let snapshot = store
        .dispatch(&command(
            "cmd-reimburse-42a",
            json!({
                "type": "post_reimbursement",
                "account_id": "acc-cash",
                "expense_id": expense_id.as_str(),
                "amount_minor": 8_000,
                "currency": "CNY",
                "occurred_on": "2026-12-08",
            }),
        ))
        .unwrap();
    let expense = transaction_of(&snapshot, &expense_id);
    assert_eq!(expense.reimbursement_status, "partial");
    assert_eq!(expense.reimbursed_minor, 8_000);
    assert_eq!(expense.amount_minor - expense.reimbursed_minor, 12_000);
    assert_eq!(category_total(&snapshot, "cat-food"), 12_000);

    let snapshot = store
        .dispatch(&command(
            "cmd-reimburse-42b",
            json!({
                "type": "post_reimbursement",
                "account_id": "acc-cash",
                "expense_id": expense_id.as_str(),
                "amount_minor": 12_000,
                "currency": "CNY",
                "occurred_on": "2026-12-09",
            }),
        ))
        .unwrap();
    let expense = transaction_of(&snapshot, &expense_id);
    assert_eq!(expense.reimbursement_status, "full");
    assert_eq!(expense.amount_minor - expense.reimbursed_minor, 0);
    assert_eq!(category_total(&snapshot, "cat-food"), 0);
    assert_eq!(category_total(&snapshot, "cat-salary"), 0);

    assert!(
        store
            .dispatch(&command(
                "cmd-refund-42c",
                json!({
                    "type": "post_refund",
                    "account_id": "acc-cash",
                    "expense_id": expense_id.as_str(),
                    "amount_minor": 1,
                    "currency": "CNY",
                    "occurred_on": "2026-12-09",
                }),
            ))
            .is_err()
    );
    assert!(
        store
            .dispatch(&command(
                "cmd-edit-42a",
                json!({
                    "type": "update_transaction",
                    "transaction_id": expense_id.as_str(),
                    "amount_minor": 19_999,
                }),
            ))
            .is_err()
    );
    assert!(
        store
            .dispatch(&command(
                "cmd-edit-42b",
                json!({
                    "type": "update_transaction",
                    "transaction_id": expense_id.as_str(),
                    "category_id": "cat-transport",
                }),
            ))
            .is_err()
    );
}

#[test]
fn reversal_restores_balances_and_keeps_the_original() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-opening-43",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    let expense_id = expense_of(&mut store, "cmd-expense-43", 20_000);
    let snapshot = store
        .dispatch(&command(
            "cmd-reverse-43",
            json!({
                "type": "reverse_transaction",
                "transaction_id": expense_id.as_str(),
                "occurred_on": "2026-12-08",
            }),
        ))
        .unwrap();

    assert_eq!(snapshot.totals.net_worth_minor, 100_000);
    assert_eq!(account_balance(&snapshot, "acc-cash"), 100_000);
    assert_eq!(category_total(&snapshot, "cat-food"), 0);

    let original = transaction_of(&snapshot, &expense_id);
    assert_eq!(original.description, "午饭");
    assert_eq!(original.reversed_by, "tx-cmd-reverse-43");
    let reversal = transaction_of(&snapshot, "tx-cmd-reverse-43");
    assert_eq!(reversal.primitive, "adjustment");
    assert_eq!(reversal.reverses, expense_id);
    assert_eq!(reversal.description, "冲正 · 午饭");

    assert!(
        store
            .dispatch(&command(
                "cmd-reverse-43b",
                json!({
                    "type": "reverse_transaction",
                    "transaction_id": expense_id.as_str(),
                    "occurred_on": "2026-12-08",
                }),
            ))
            .is_err()
    );
    assert!(
        store
            .dispatch(&command(
                "cmd-reverse-43c",
                json!({
                    "type": "reverse_transaction",
                    "transaction_id": "tx-cmd-reverse-43",
                    "occurred_on": "2026-12-08",
                }),
            ))
            .is_err()
    );
}

#[test]
fn reversing_a_refund_restores_the_category_and_status() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-opening-44",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 100_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    let expense_id = expense_of(&mut store, "cmd-expense-44", 20_000);
    store
        .dispatch(&command(
            "cmd-refund-44",
            json!({
                "type": "post_refund",
                "account_id": "acc-cash",
                "expense_id": expense_id.as_str(),
                "amount_minor": 5_000,
                "currency": "CNY",
                "occurred_on": "2026-12-08",
            }),
        ))
        .unwrap();

    assert!(
        store
            .dispatch(&command(
                "cmd-reverse-44a",
                json!({
                    "type": "reverse_transaction",
                    "transaction_id": expense_id.as_str(),
                    "occurred_on": "2026-12-08",
                }),
            ))
            .is_err()
    );

    let snapshot = store
        .dispatch(&command(
            "cmd-reverse-44",
            json!({
                "type": "reverse_transaction",
                "transaction_id": "tx-cmd-refund-44",
                "occurred_on": "2026-12-09",
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 80_000);
    assert_eq!(account_balance(&snapshot, "acc-cash"), 80_000);
    assert_eq!(category_total(&snapshot, "cat-food"), 20_000);
    let expense = transaction_of(&snapshot, &expense_id);
    assert_eq!(expense.refunded_minor, 0);
    assert_eq!(
        transaction_of(&snapshot, "tx-cmd-refund-44").reversed_by,
        "tx-cmd-reverse-44"
    );
}

#[test]
fn expense_rejects_a_category_of_another_kind() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    assert!(
        store
            .dispatch(&command(
                "cmd-bad-21",
                json!({
                    "type": "post_expense",
                    "account_id": "acc-cash",
                    "category_id": "cat-salary",
                    "amount_minor": 100,
                    "currency": "CNY",
                    "occurred_on": "2026-12-07",
                }),
            ))
            .is_err()
    );
}

#[test]
fn bulk_edit_changes_the_same_field_on_many_rows_and_keeps_history() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command("cmd-bulk-open", opening_payload(100_000)))
        .unwrap();
    for (id, description) in [("cmd-bulk-1", "早餐"), ("cmd-bulk-2", "晚餐")] {
        store
            .dispatch(&command(
                id,
                json!({
                    "type": "post_expense",
                    "account_id": "acc-cash",
                    "category_id": "cat-food",
                    "amount_minor": 1_000,
                    "currency": "CNY",
                    "occurred_on": "2026-12-07",
                    "description": description,
                }),
            ))
            .unwrap();
    }
    let snapshot = store
        .dispatch(&command(
            "cmd-bulk-edit",
            json!({
                "type": "bulk_update_transactions",
                "transaction_ids": ["tx-cmd-bulk-1", "tx-cmd-bulk-2"],
                "category_id": "cat-shopping",
                "occurred_on": "2026-12-08",
                "description": "批量修改",
            }),
        ))
        .unwrap();
    for id in ["tx-cmd-bulk-1", "tx-cmd-bulk-2"] {
        let transaction = snapshot
            .transactions
            .iter()
            .find(|transaction| transaction.id == id)
            .unwrap();
        assert_eq!(transaction.category_id, "cat-shopping");
        assert_eq!(transaction.occurred_on, "2026-12-08");
        assert_eq!(transaction.description, "批量修改");
    }
    assert!(snapshot
        .commands
        .iter()
        .any(|record| record.kind == "bulk_update_transactions"));
    assert!(snapshot.transactions.len() >= 2);
}

#[test]
fn bulk_reverse_keeps_originals_and_links_each_reversal() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command("cmd-bulkr-open", opening_payload(100_000)))
        .unwrap();
    for (id, description) in [("cmd-bulkr-1", "早餐"), ("cmd-bulkr-2", "晚餐")] {
        store
            .dispatch(&command(
                id,
                json!({
                    "type": "post_expense",
                    "account_id": "acc-cash",
                    "category_id": "cat-food",
                    "amount_minor": 1_000,
                    "currency": "CNY",
                    "occurred_on": "2026-12-07",
                    "description": description,
                }),
            ))
            .unwrap();
    }
    let snapshot = store
        .dispatch(&command(
            "cmd-bulkr-reverse",
            json!({
                "type": "bulk_reverse_transactions",
                "transaction_ids": ["tx-cmd-bulkr-1", "tx-cmd-bulkr-2"],
                "occurred_on": "2026-12-08",
                "description": "批量冲正",
            }),
        ))
        .unwrap();
    for id in ["tx-cmd-bulkr-1", "tx-cmd-bulkr-2"] {
        let transaction = snapshot
            .transactions
            .iter()
            .find(|transaction| transaction.id == id)
            .unwrap();
        assert!(!transaction.reversed_by.is_empty());
        assert_eq!(transaction.description, if id.ends_with('1') { "早餐" } else { "晚餐" });
    }
    assert_eq!(snapshot.totals.net_worth_minor, 100_000);
    assert!(snapshot
        .commands
        .iter()
        .any(|record| record.kind == "bulk_reverse_transactions"));
    assert!(store
        .dispatch(&command(
            "cmd-bulkr-again",
            json!({
                "type": "bulk_reverse_transactions",
                "transaction_ids": ["tx-cmd-bulkr-1"],
                "occurred_on": "2026-12-09",
            }),
        ))
        .is_err());
}

#[test]
fn bulk_edit_refuses_a_mixed_selection_before_writing() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command("cmd-bulkx-open", opening_payload(100_000)))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-bulkx-expense",
            json!({
                "type": "post_expense",
                "account_id": "acc-cash",
                "category_id": "cat-food",
                "amount_minor": 1_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-bulkx-income",
            json!({
                "type": "post_income",
                "account_id": "acc-cash",
                "category_id": "cat-salary",
                "amount_minor": 2_000,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
            }),
        ))
        .unwrap();
    assert!(store
        .dispatch(&command(
            "cmd-bulkx-edit",
            json!({
                "type": "bulk_update_transactions",
                "transaction_ids": ["tx-cmd-bulkx-expense", "tx-cmd-bulkx-income"],
                "category_id": "cat-food",
            }),
        ))
        .is_err());
    let snapshot = store.snapshot().unwrap();
    assert!(snapshot
        .transactions
        .iter()
        .all(|transaction| transaction.category_id != "cat-shopping"));
}

fn reimburse(store: &mut Store, id: &str, currency: &str, items: serde_json::Value, close: bool) -> Result<Snapshot, String> {
    store.dispatch(&command(
        id,
        json!({
            "type": "reimburse_expenses",
            "account_id": "acc-cash",
            "currency": currency,
            "occurred_on": "2026-12-09",
            "occurred_time": "09:30",
            "items": items,
            "close_rest": close,
        }),
    ))
}

#[test]
fn reimburses_several_expenses_with_what_was_received() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let short = expense_of(&mut store, "cmd-expense-r1", 20_000);
    let over = expense_of(&mut store, "cmd-expense-r2", 10_000);

    // One bad row writes nothing.
    assert!(reimburse(
        &mut store,
        "cmd-r-bad",
        "CNY",
        json!([{ "expense_id": short, "amount_minor": 100 }, { "expense_id": over, "amount_minor": -1 }]),
        false,
    )
    .is_err());

    let snapshot = reimburse(
        &mut store,
        "cmd-r-1",
        "CNY",
        json!([{ "expense_id": short, "amount_minor": 15_000 }, { "expense_id": over, "amount_minor": 12_000 }]),
        false,
    )
    .unwrap();
    let row = transaction_of(&snapshot, &short);
    assert_eq!((row.reimbursed_minor, row.reimbursement_status.as_str(), row.reimbursable), (15_000, "partial", true));
    let row = transaction_of(&snapshot, &over);
    assert_eq!((row.reimbursed_minor, row.reimbursement_status.as_str()), (12_000, "full"));
    assert_eq!(transaction_of(&snapshot, "tx-cmd-r-1-2").occurred_time, "09:30");
    for id in ["tx-cmd-r-1-1", "tx-cmd-r-1-2"] {
        assert_eq!(transaction_of(&snapshot, id).reimbursement_id, "cmd-r-1");
    }
    assert_eq!(category_total(&snapshot, "cat-food"), 3_000);

    // The rest is given up: no longer awaited, still only partly reimbursed.
    let snapshot = reimburse(
        &mut store,
        "cmd-r-2",
        "CNY",
        json!([{ "expense_id": short, "amount_minor": 1_000 }]),
        true,
    )
    .unwrap();
    let row = transaction_of(&snapshot, &short);
    assert_eq!((row.reimbursement_status.as_str(), row.reimbursable, row.reimbursement_closed), ("partial", false, true));
    // Reversing a reimbursement puts its expense back on the list.
    let snapshot = store
        .dispatch(&command(
            "cmd-r-undo",
            json!({ "type": "reverse_transaction", "transaction_id": "tx-cmd-r-2-1", "occurred_on": "2026-12-10" }),
        ))
        .unwrap();
    let row = transaction_of(&snapshot, &short);
    assert_eq!((row.reimbursed_minor, row.reimbursable, row.reimbursement_closed), (15_000, true, false));
    let snapshot = store
        .dispatch(&command("cmd-r-self", json!({ "type": "close_reimbursements", "transaction_ids": [short] })))
        .unwrap();
    let row = transaction_of(&snapshot, &short);
    assert_eq!((row.reimbursable, row.reimbursement_closed), (false, true));
    // Money that does not reach an expense leaves it awaited.
    let first = expense_of(&mut store, "cmd-expense-r3", 1_000);
    let unreached = expense_of(&mut store, "cmd-expense-r4", 1_000);
    let items = json!([{ "expense_id": first, "amount_minor": 1_000 }, { "expense_id": unreached, "amount_minor": 0 }]);
    assert!(reimburse(&mut store, "cmd-r-4", "CNY", items.clone(), true).is_err());
    let snapshot = reimburse(&mut store, "cmd-r-5", "CNY", items, false).unwrap();
    let row = transaction_of(&snapshot, &unreached);
    assert_eq!((row.reimbursed_minor, row.reimbursable), (0, true));

    // Nothing is open on the other one.
    assert!(reimburse(&mut store, "cmd-r-3", "CNY", json!([{ "expense_id": over, "amount_minor": 1 }]), false).is_err());
}

#[test]
fn a_refund_and_a_reimbursement_together_settle_an_expense() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let expense = expense_of(&mut store, "cmd-expense-s1", 10_000);
    store
        .dispatch(&command(
            "cmd-s-refund",
            json!({
                "type": "post_refund", "account_id": "acc-cash", "expense_id": expense,
                "amount_minor": 4_000, "currency": "CNY", "occurred_on": "2026-12-08",
            }),
        ))
        .unwrap();
    let snapshot =
        reimburse(&mut store, "cmd-s-1", "CNY", json!([{ "expense_id": expense, "amount_minor": 6_000 }]), false).unwrap();
    assert_eq!(transaction_of(&snapshot, &expense).reimbursement_status, "full");
}

#[test]
fn reimburses_in_another_currency_and_account() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let expense = expense_of(&mut store, "cmd-expense-f1", 70_000);
    let snapshot = store
        .dispatch(&command(
            "cmd-usd",
            json!({ "type": "create_account", "name": "USD bank", "kind": "wallet", "subtype": "bank", "currency": "USD" }),
        ))
        .unwrap();
    let account = snapshot.accounts.iter().find(|item| item.name == "USD bank").unwrap().id.clone();
    let mut send = |id: &str, item: serde_json::Value| {
        store.dispatch(&command(
            id,
            json!({
                "type": "reimburse_expenses", "account_id": account, "currency": "USD",
                "occurred_on": "2026-12-09", "items": [item],
            }),
        ))
    };
    assert!(send("cmd-f-0", json!({ "expense_id": expense, "amount_minor": 9_900 })).is_err());
    let snapshot =
        send("cmd-f-2", json!({ "expense_id": expense, "amount_minor": 4_200, "covers_minor": 30_000 })).unwrap();
    let row = transaction_of(&snapshot, &expense);
    assert_eq!((row.reimbursed_minor, row.reimbursement_status.as_str(), row.reimbursable), (30_000, "partial", true));
    let snapshot =
        send("cmd-f-1", json!({ "expense_id": expense, "amount_minor": 9_900, "covers_minor": 40_000 })).unwrap();
    let row = transaction_of(&snapshot, &expense);
    assert_eq!((row.reimbursed_minor, row.reimbursement_status.as_str()), (70_000, "full"));
    let received = transaction_of(&snapshot, "tx-cmd-f-1-1");
    assert_eq!((received.amount_minor, received.currency.as_str()), (9_900, "USD"));
}
