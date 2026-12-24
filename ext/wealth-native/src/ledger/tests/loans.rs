use super::*;

fn loan_ledger(principal_minor: i64, method: &str, rate_bps: i64, periods: i64) -> Ledger {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    ledger
        .dispatch(&command("open-cash", opening_payload(200_000)))
        .unwrap();
    ledger
        .dispatch(&command(
            "loan-account",
            json!({
                "type": "create_account",
                "name": "房贷",
                "kind": "loan",
                "subtype": "loan",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "loan-opening",
            json!({
                "type": "post_opening",
                "account_id": "acc-loan-account",
                "amount_minor": -principal_minor,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "loan-plan",
            json!({
                "type": "create_loan",
                "name": "房贷",
                "account_id": "acc-loan-account",
                "from_account_id": "acc-cash",
                "category_id": "cat-other-expense",
                "principal_minor": principal_minor,
                "currency": "CNY",
                "annual_rate_bps": rate_bps,
                "periods": periods,
                "method": method,
                "start_on": "2026-02-01",
                "auto_post": true,
            }),
        ))
        .unwrap();
    ledger
}

#[test]
fn equal_principal_loans_amortize_exactly() {
    let mut ledger = loan_ledger(120_000, "equal_principal", 1_200, 12);
    plan_due_on(&mut ledger, "2027-02-01").unwrap();
    let snapshot = ledger.snapshot().unwrap();
    let plan = &snapshot.plans[0];
    assert_eq!(plan.loan_method, "equal_principal");
    assert_eq!(plan.loan_schedule.len(), 12);
    assert_eq!(plan.loan_schedule[0].interest_minor, 1_200);
    assert_eq!(plan.loan_schedule[0].principal_minor, 10_000);
    assert_eq!(plan.loan_schedule[0].payment_minor, 11_200);
    assert_eq!(plan.loan_schedule[11].interest_minor, 100);
    assert_eq!(plan.loan_schedule[11].balance_minor, 0);
    assert_eq!(
        plan.loan_schedule
            .iter()
            .map(|row| row.principal_minor)
            .sum::<i64>(),
        120_000
    );
    assert_eq!(account_balance(&snapshot, "acc-loan-account"), 0);
    assert_eq!(category_total(&snapshot, "cat-other-expense"), 7_800);
    assert_eq!(plan.posted_count, 12);
}

#[test]
fn annuity_loan_schedule_is_golden_and_clears_the_balance() {
    let mut ledger = loan_ledger(120_000, "annuity", 1_200, 12);
    let before = ledger.snapshot().unwrap();
    let plan = &before.plans[0];
    assert_eq!(plan.loan_schedule.len(), 12);
    assert_eq!(plan.loan_schedule[0].interest_minor, 1_200);
    assert_eq!(plan.loan_schedule[0].payment_minor, 10_662);
    assert_eq!(plan.loan_schedule[11].balance_minor, 0);
    assert_eq!(
        plan.loan_schedule
            .iter()
            .map(|row| row.principal_minor)
            .sum::<i64>(),
        120_000
    );
    assert_eq!(plan.loan_schedule[0].annual_rate_bps, 1_200);

    plan_due_on(&mut ledger, "2027-02-01").unwrap();
    let after = ledger.snapshot().unwrap();
    assert_eq!(account_balance(&after, "acc-loan-account"), 0);
    assert_eq!(after.plans[0].posted_count, 12);

    // A second catch-up finds nothing new: occurrence ids are deterministic.
    let transactions = after.transactions.len();
    plan_due_on(&mut ledger, "2027-02-01").unwrap();
    assert_eq!(ledger.snapshot().unwrap().transactions.len(), transactions);
}

#[test]
fn loan_rate_revisions_change_only_future_periods() {
    let mut ledger = loan_ledger(120_000, "annuity", 1_200, 12);
    let before = ledger.snapshot().unwrap();
    let old = before.plans[0].loan_schedule.clone();
    ledger
        .dispatch(&command(
            "revise",
            json!({
                "type": "revise_loan_rate",
                "plan_id": "plan-loan-plan",
                "from_period": 7,
                "annual_rate_bps": 600,
            }),
        ))
        .unwrap();
    let after = ledger.snapshot().unwrap();
    let plan = &after.plans[0];
    assert_eq!(plan.rev, 2);
    assert_eq!(plan.rate_revisions.len(), 1);
    assert_eq!(plan.rate_revisions[0].from_period, 7);
    assert_eq!(plan.loan_schedule[..6], old[..6]);
    assert!(plan.loan_schedule[6].interest_minor < old[6].interest_minor);
    assert_eq!(plan.loan_schedule[11].balance_minor, 0);
    assert_eq!(
        plan.loan_schedule
            .iter()
            .map(|row| row.principal_minor)
            .sum::<i64>(),
        120_000
    );
}

#[test]
fn early_settlement_repays_the_rest_and_stops_the_plan() {
    let mut ledger = loan_ledger(120_000, "equal_principal", 1_200, 12);
    ledger
        .dispatch(&command(
            "mat-three",
            json!({
                "type": "materialize_occurrences",
                "plan_id": "plan-loan-plan",
                "plan_rev": 1,
                "items": [
                    {"scheduled_on": "2026-02-01", "action": "post"},
                    {"scheduled_on": "2026-03-01", "action": "post"},
                    {"scheduled_on": "2026-04-01", "action": "post"},
                ],
            }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "settle",
            json!({
                "type": "settle_loan",
                "plan_id": "plan-loan-plan",
                "occurred_on": "2026-04-15",
                "fee_minor": 500,
            }),
        ))
        .unwrap();
    let snapshot = ledger.snapshot().unwrap();
    // Three 10,000 principal payments, then the 90,000 remaining.
    assert_eq!(account_balance(&snapshot, "acc-loan-account"), 0);
    assert_eq!(snapshot.plans[0].settled_on, "2026-04-15");
    assert!(due_occurrences(&ledger.book.get_map(BOOK_ROOT), "2027-02-01").is_empty());
    assert_eq!(category_total(&snapshot, "cat-other-expense"), 3_300 + 500);
}
