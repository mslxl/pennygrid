use super::*;

fn budget_ledger() -> Ledger {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    ledger
        .dispatch(&command("open-cash", opening_payload(100_000)))
        .unwrap();
    ledger
        .dispatch(&command(
            "jan-food",
            json!({
                "type": "post_expense",
                "account_id": "acc-cash",
                "category_id": "cat-food",
                "amount_minor": 3_000,
                "currency": "CNY",
                "occurred_on": "2026-01-05",
            }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "jan-transport",
            json!({
                "type": "post_expense",
                "account_id": "acc-cash",
                "category_id": "cat-transport",
                "amount_minor": 2_000,
                "currency": "CNY",
                "occurred_on": "2026-01-06",
            }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "jan-budget",
            json!({
                "type": "create_budget",
                "name": "一月预算",
                "period": "month",
                "period_key": "2026-01",
                "rollover": true,
                "alert_thresholds": [80, 100],
                "targets": [
                    {"scope": "total", "amount_minor": 6_000},
                    {"scope": "category", "target_id": "cat-food", "amount_minor": 4_000}
                ],
            }),
        ))
        .unwrap();
    ledger
}

#[test]
fn budgets_derive_actuals_states_and_rollover() {
    let mut ledger = budget_ledger();
    let january = ledger.snapshot().unwrap().budgets.pop().unwrap();
    assert_eq!(january.period_start, "2026-01-01");
    assert_eq!(january.period_end, "2026-02-01");
    assert_eq!(january.targets.len(), 2);
    assert_eq!(january.targets[0].actual_minor, 5_000);
    assert_eq!(january.targets[0].remaining_minor, 1_000);
    assert_eq!(january.targets[0].used_percent, 83);
    assert_eq!(january.targets[0].state, "warning");
    assert_eq!(january.targets[1].name, "餐饮");
    assert_eq!(january.targets[1].actual_minor, 3_000);
    assert_eq!(january.targets[1].used_percent, 75);
    assert_eq!(january.targets[1].state, "normal");

    ledger
        .dispatch(&command(
            "feb-food",
            json!({
                "type": "post_expense",
                "account_id": "acc-cash",
                "category_id": "cat-food",
                "amount_minor": 8_000,
                "currency": "CNY",
                "occurred_on": "2026-02-05",
            }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "feb-budget",
            json!({
                "type": "create_budget",
                "name": "二月预算",
                "period": "month",
                "period_key": "2026-02",
                "rollover": true,
                "alert_thresholds": [80, 100],
                "targets": [
                    {"scope": "total", "amount_minor": 6_000},
                    {"scope": "category", "target_id": "cat-food", "amount_minor": 4_000}
                ],
            }),
        ))
        .unwrap();
    let snapshot = ledger.snapshot().unwrap();
    let february = snapshot
        .budgets
        .iter()
        .find(|budget| budget.period_key == "2026-02")
        .unwrap();
    assert_eq!(february.targets[0].carry_minor, 1_000);
    assert_eq!(
        february.targets[0].amount_minor + february.targets[0].carry_minor,
        7_000
    );
    assert_eq!(february.targets[0].actual_minor, 8_000);
    assert_eq!(february.targets[0].state, "over");
    assert_eq!(february.targets[1].carry_minor, 1_000);
    assert_eq!(february.targets[1].state, "over");
}

#[test]
fn budget_groups_use_the_account_group() {
    let mut ledger = budget_ledger();
    ledger
        .dispatch(&command(
            "group",
            json!({"type": "create_account_group", "name": "生活"}),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "group-cash",
            json!({
                "type": "update_account",
                "account_id": "acc-cash",
                "group_id": "grp-group",
            }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "group-budget",
            json!({
                "type": "create_budget",
                "name": "生活预算",
                "period": "month",
                "period_key": "2026-01",
                "targets": [
                    {"scope": "group", "target_id": "grp-group", "amount_minor": 6_000}
                ],
            }),
        ))
        .unwrap();
    let snapshot = ledger.snapshot().unwrap();
    let budget = snapshot
        .budgets
        .iter()
        .find(|budget| budget.name == "生活预算")
        .unwrap();
    assert_eq!(budget.targets[0].name, "生活");
    assert_eq!(budget.targets[0].actual_minor, 5_000);
    assert_eq!(budget.targets[0].state, "warning");
}

#[test]
fn budget_ignores_a_recovery_of_an_excluded_expense() {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    ledger
        .dispatch(&command("excluded-opening", opening_payload(100_000)))
        .unwrap();
    ledger
        .dispatch(&command(
            "excluded-expense",
            json!({
                "type": "import_batch",
                "batch_id": "batch-excluded",
                "rows": [{
                    "id": "row-excluded",
                    "kind": "expense",
                    "account_id": "acc-cash",
                    "category_id": "cat-food",
                    "amount_minor": 10_000,
                    "currency": "CNY",
                    "occurred_on": "2026-01-02",
                    "source_key": "qianji-excluded",
                    "source_row": 1,
                    "exclude_from_budget": true
                }]
            }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "excluded-budget",
            json!({
                "type": "create_budget",
                "name": "排除预算",
                "period": "month",
                "period_key": "2026-01",
                "targets": [{"scope": "total", "amount_minor": 5_000}],
            }),
        ))
        .unwrap();
    let snapshot = ledger
        .dispatch(&command(
            "excluded-refund",
            json!({
                "type": "post_refund",
                "account_id": "acc-cash",
                "expense_id": "tx-row-excluded",
                "amount_minor": 4_000,
                "currency": "CNY",
                "occurred_on": "2026-01-03",
            }),
        ))
        .unwrap();
    let budget = snapshot
        .budgets
        .iter()
        .find(|budget| budget.name == "排除预算")
        .unwrap();
    // The expense is outside the budget convention, so its refund must not
    // push the actual below zero.
    assert_eq!(budget.targets[0].actual_minor, 0);
}
