use super::*;

fn card_ledger() -> Ledger {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    ledger
        .dispatch(&command("open", opening_payload(10_000)))
        .unwrap();
    ledger
        .dispatch(&command(
            "card",
            json!({
                "type": "create_account",
                "name": "招行信用卡",
                "kind": "credit",
                "subtype": "credit",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    ledger
}

fn installment_payload(kind: &str, fee_minor: i64) -> Value {
    json!({
        "type": "create_installment",
        "name": "空调分期",
        "installment_kind": kind,
        "account_id": "acc-card",
        "from_account_id": "acc-cash",
        "category_id": if kind == "merchant" { "cat-shopping" } else { "" },
        "principal_minor": 3_000,
        "periods": 3,
        "fee_minor": fee_minor,
        "fee_mode": "spread",
        "currency": "CNY",
        "purchase_on": "2026-01-01",
        "start_on": "2026-01-10",
        "auto_post": false,
    })
}

fn materialize_three(ledger: &mut Ledger, plan_id: &str) {
    ledger
        .dispatch(&command(
            "mat",
            json!({
                "type": "materialize_occurrences",
                "plan_id": plan_id,
                "plan_rev": 1,
                "items": [
                    {"scheduled_on": "2026-01-10", "action": "post"},
                    {"scheduled_on": "2026-02-10", "action": "post"},
                    {"scheduled_on": "2026-03-10", "action": "post"},
                ],
            }),
        ))
        .unwrap();
}

fn bills_on(ledger: &Ledger, today: &str) -> Vec<CreditCardBill> {
    let value = ledger.book.get_deep_value();
    let root = value.as_map().unwrap();
    let book = root.get(BOOK_ROOT).and_then(LoroValue::as_map).unwrap();
    let currencies = book.get("currencies").and_then(LoroValue::as_map);
    credit_card_bills_on(book, currencies, today)
}

#[test]
fn merchant_installments_post_the_purchase_and_settle_the_card() {
    let mut ledger = card_ledger();
    ledger
        .dispatch(&command(
            "installment",
            installment_payload("merchant", 300),
        ))
        .unwrap();
    let after_purchase = ledger.snapshot().unwrap();
    assert_eq!(account_balance(&after_purchase, "acc-cash"), 10_000);
    assert_eq!(account_balance(&after_purchase, "acc-card"), -3_000);
    assert_eq!(after_purchase.totals.net_worth_minor, 7_000);
    assert_eq!(category_total(&after_purchase, "cat-shopping"), 3_000);
    assert_eq!(after_purchase.plans[0].plan_type, "installment");
    assert_eq!(after_purchase.plans[0].periods, 3);

    materialize_three(&mut ledger, "plan-installment");
    let settled = ledger.snapshot().unwrap();
    // Three payments of 1,100 (1,000 principal + 100 fee) leave cash at
    // 6,700, the card at zero and the fee as the only extra spending.
    assert_eq!(account_balance(&settled, "acc-cash"), 6_700);
    assert_eq!(account_balance(&settled, "acc-card"), 0);
    assert_eq!(settled.totals.net_worth_minor, 6_700);
    assert_eq!(category_total(&settled, "cat-shopping"), 3_000);
    assert_eq!(category_total(&settled, "cat-other-expense"), 300);
    assert_eq!(settled.plans[0].posted_count, 3);
    assert_eq!(
        settled
            .transactions
            .iter()
            .filter(|transaction| transaction.category_id == "cat-shopping")
            .count(),
        1
    );
}

#[test]
fn bill_installments_repay_principal_without_counting_it_twice() {
    let mut ledger = card_ledger();
    ledger
        .dispatch(&command(
            "purchase",
            json!({
                "type": "post_expense",
                "account_id": "acc-card",
                "category_id": "cat-shopping",
                "amount_minor": 3_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
                "description": "空调",
            }),
        ))
        .unwrap();
    ledger
        .dispatch(&command("installment", installment_payload("bill", 180)))
        .unwrap();
    // Creating the plan must not post another purchase.
    assert_eq!(
        ledger
            .snapshot()
            .unwrap()
            .transactions
            .iter()
            .filter(|transaction| transaction.category_id == "cat-shopping")
            .count(),
        1
    );
    assert_eq!(
        account_balance(&ledger.snapshot().unwrap(), "acc-card"),
        -3_000
    );

    materialize_three(&mut ledger, "plan-installment");
    let settled = ledger.snapshot().unwrap();
    // Three payments of 1,060 (1,000 principal + 60 fee) clear the card;
    // the original 3,000 purchase is still the only principal expense.
    assert_eq!(account_balance(&settled, "acc-cash"), 6_820);
    assert_eq!(account_balance(&settled, "acc-card"), 0);
    assert_eq!(settled.totals.net_worth_minor, 6_820);
    assert_eq!(category_total(&settled, "cat-shopping"), 3_000);
    assert_eq!(category_total(&settled, "cat-other-expense"), 180);
    assert_eq!(
        settled
            .transactions
            .iter()
            .filter(|transaction| transaction.category_id == "cat-shopping")
            .count(),
        1
    );
}

#[test]
fn credit_card_statements_derive_billed_unbilled_and_paid() {
    let mut ledger = card_ledger();
    ledger
        .dispatch(&command(
            "config",
            json!({
                "type": "configure_credit_card",
                "account_id": "acc-card",
                "statement_day": 5,
                "due_day": 25,
                "grace_days": 3,
            }),
        ))
        .unwrap();
    for (id, amount, day) in [
        ("first", 1_000, "2026-01-03"),
        ("second", 200, "2026-01-10"),
    ] {
        ledger
            .dispatch(&command(
                id,
                json!({
                    "type": "post_expense",
                    "account_id": "acc-card",
                    "category_id": "cat-food",
                    "amount_minor": amount,
                    "currency": "CNY",
                    "occurred_on": day,
                }),
            ))
            .unwrap();
    }
    ledger
        .dispatch(&command(
            "repay",
            json!({
                "type": "post_transfer",
                "from_account_id": "acc-cash",
                "to_account_id": "acc-card",
                "amount_minor": 300,
                "currency": "CNY",
                "occurred_on": "2026-01-20",
            }),
        ))
        .unwrap();

    let live = ledger.snapshot().unwrap();
    assert_eq!(live.credit_cards.len(), 1);
    assert_eq!(live.credit_cards[0].account_name, "招行信用卡");
    let bill = &bills_on(&ledger, "2026-01-20")[0];
    assert_eq!(bill.statement_on, "2026-01-05");
    assert_eq!(bill.due_on, "2026-01-25");
    assert_eq!(bill.grace_until, "2026-01-28");
    assert_eq!(bill.billed_minor, 1_000);
    assert_eq!(bill.unbilled_minor, 200);
    assert_eq!(bill.paid_minor, 300);
    assert_eq!(bill.remaining_minor, 700);
    assert_eq!(bill.balance_minor, -900);
    assert_eq!(bill.status, "待还");

    assert_eq!(bills_on(&ledger, "2026-01-29")[0].status, "已过宽限期");

    // The next statement folds the second purchase and the repayment in.
    let next = &bills_on(&ledger, "2026-02-10")[0];
    assert_eq!(next.statement_on, "2026-02-05");
    assert_eq!(next.billed_minor, 0);
    assert_eq!(next.status, "无账单");

    // Statement days clamp to the month end.
    ledger
        .dispatch(&command(
            "config-end",
            json!({
                "type": "configure_credit_card",
                "account_id": "acc-card",
                "statement_day": 31,
                "due_day": 25,
                "grace_days": 0,
            }),
        ))
        .unwrap();
    let clamped = &bills_on(&ledger, "2026-02-15")[0];
    assert_eq!(clamped.statement_on, "2026-01-31");
    assert_eq!(clamped.due_on, "2026-02-25");
    assert_eq!(clamped.grace_until, "2026-02-25");
}

#[test]
fn credit_card_settings_reject_non_cards_and_bad_days() {
    let mut ledger = card_ledger();
    let error = ledger
        .dispatch(&command(
            "bad-account",
            json!({
                "type": "configure_credit_card",
                "account_id": "acc-cash",
                "statement_day": 5,
                "due_day": 25,
                "grace_days": 3,
            }),
        ))
        .unwrap_err();
    assert!(error.contains("credit card"));
    let error = ledger
        .dispatch(&command(
            "bad-day",
            json!({
                "type": "configure_credit_card",
                "account_id": "acc-card",
                "statement_day": 0,
                "due_day": 25,
                "grace_days": 3,
            }),
        ))
        .unwrap_err();
    assert!(error.contains("statement day"));
}
