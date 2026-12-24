use super::*;

fn plan_ledger(payload: Value) -> Ledger {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    ledger.dispatch(&command("salary", payload)).unwrap();
    ledger
}

fn occurrence_status(ledger: &Ledger, day: &str) -> (String, bool) {
    let book = ledger.book.get_map(BOOK_ROOT);
    let sequence = plan::sequence_of("2026-01-01", "", "monthly", 1, day).unwrap();
    let id = plan::occurrence_id("plan-salary", sequence, day);
    let occurrence = book
        .get("occurrences")
        .and_then(ValueExt::map)
        .and_then(|map| map.get(&id))
        .and_then(ValueExt::map)
        .unwrap();
    (
        map_string(&occurrence, "status").unwrap_or_default(),
        map_bool(&occurrence, "conflict"),
    )
}

#[test]
fn auto_plans_catch_up_once_with_deterministic_transactions() {
    let mut ledger = plan_ledger(plan_payload("2026-01-01", "monthly", true));
    let due = plan_due_on(&mut ledger, "2026-03-15").unwrap();
    assert_eq!(due.auto_posted, 3);
    assert_eq!(due.review_count, 0);
    assert_eq!(due.snapshot.totals.net_worth_minor, 300);
    let posted: Vec<&Transaction> = due
        .snapshot
        .transactions
        .iter()
        .filter(|transaction| transaction.plan_id == "plan-salary")
        .collect();
    assert_eq!(posted.len(), 3);
    let first = plan::occurrence_id("plan-salary", 0, "2026-01-01");
    assert!(
        posted
            .iter()
            .any(|transaction| transaction.id == format!("tx-{first}")
                && transaction.occurrence_id == first)
    );
    // A second pass, or a later one before the next day, posts nothing.
    let again = plan_due_on(&mut ledger, "2026-03-31").unwrap();
    assert_eq!(again.auto_posted, 0);
    assert_eq!(again.snapshot.totals.net_worth_minor, 300);
    assert_eq!(again.snapshot.plans[0].posted_count, 3);
}

#[test]
fn confirm_plans_and_long_gaps_wait_for_review() {
    let mut ledger = plan_ledger(plan_payload("2026-01-01", "monthly", false));
    let due = plan_due_on(&mut ledger, "2026-03-15").unwrap();
    assert_eq!(due.auto_posted, 0);
    assert_eq!(due.review_count, 3);
    let snapshot = plan_resolve_on(
        &mut ledger,
        r#"[{"planId":"plan-salary","scheduledOn":"2026-01-01"},{"planId":"plan-salary","scheduledOn":"2026-02-01"}]"#,
        "post",
    )
    .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 200);
    plan_resolve_on(
        &mut ledger,
        r#"[{"planId":"plan-salary","scheduledOn":"2026-03-01"}]"#,
        "skip",
    )
    .unwrap();
    assert_eq!(
        plan_due_on(&mut ledger, "2026-03-15").unwrap().review_count,
        0
    );

    // A daily plan offline for half a year exceeds the catch-up limit.
    let mut daily = plan_ledger(plan_payload("2026-01-01", "daily", true));
    let due = plan_due_on(&mut daily, "2026-06-30").unwrap();
    assert_eq!(due.auto_posted, 0);
    assert_eq!(due.review_count, 181);
    assert_eq!(due.snapshot.totals.net_worth_minor, 0);
}

#[test]
fn a_paused_plan_skips_the_paused_days_after_resuming() {
    let mut ledger = plan_ledger(plan_payload("2026-01-01", "monthly", true));
    plan_due_on(&mut ledger, "2026-01-15").unwrap();
    ledger
        .dispatch(&command(
            "pause",
            json!({"type": "set_plan_paused", "plan_id": "plan-salary", "paused": true, "on": "2026-01-20"}),
        ))
        .unwrap();
    let paused = plan_due_on(&mut ledger, "2026-03-15").unwrap();
    assert_eq!(paused.auto_posted, 0);
    assert_eq!(paused.snapshot.plans[0].paused_on, "2026-01-20");
    ledger
        .dispatch(&command(
            "resume",
            json!({"type": "set_plan_paused", "plan_id": "plan-salary", "paused": false, "on": "2026-03-20"}),
        ))
        .unwrap();
    let resumed = plan_due_on(&mut ledger, "2026-04-15").unwrap();
    // February and March fell in the pause; only April comes due.
    assert_eq!(resumed.auto_posted, 1);
    assert_eq!(resumed.snapshot.totals.net_worth_minor, 200);
    assert_eq!(occurrence_status(&ledger, "2026-04-01").0, "posted");
}

#[test]
fn concurrent_materializations_converge_whatever_the_order() {
    let post = json!({
        "type": "materialize_occurrences",
        "plan_id": "plan-salary",
        "plan_rev": 1,
        "items": [{"scheduled_on": "2026-01-01", "action": "post"}],
    });
    let skip = json!({
        "type": "materialize_occurrences",
        "plan_id": "plan-salary",
        "plan_rev": 1,
        "items": [{"scheduled_on": "2026-01-01", "action": "skip"}],
    });
    let mut results = Vec::new();
    for order in [[("a", &post), ("b", &skip)], [("b", &skip), ("a", &post)]] {
        let mut ledger = plan_ledger(plan_payload("2026-01-01", "monthly", false));
        for (id, payload) in order {
            ledger.dispatch(&command(id, (*payload).clone())).unwrap();
        }
        // The same post from another device is a no-op.
        ledger.dispatch(&command("a-again", post.clone())).unwrap();
        let snapshot = ledger.snapshot().unwrap();
        let planned = snapshot
            .transactions
            .iter()
            .filter(|transaction| transaction.plan_id == "plan-salary")
            .count();
        results.push((
            planned,
            snapshot.totals.net_worth_minor,
            occurrence_status(&ledger, "2026-01-01"),
        ));
    }
    assert_eq!(results[0], results[1]);
    assert_eq!(results[0], (1, 100, ("posted".to_string(), true)));
}

#[test]
fn the_validator_rejects_days_off_the_schedule() {
    let mut ledger = plan_ledger(plan_payload("2026-01-01", "monthly", false));
    let error = ledger
        .dispatch(&command(
            "bad-day",
            json!({
                "type": "materialize_occurrences",
                "plan_id": "plan-salary",
                "plan_rev": 1,
                "items": [{"scheduled_on": "2026-01-02", "action": "post"}],
            }),
        ))
        .unwrap_err();
    assert!(error.contains("not an occurrence"));
    let error = ledger
        .dispatch(&command(
            "future-rev",
            json!({
                "type": "materialize_occurrences",
                "plan_id": "plan-salary",
                "plan_rev": 2,
                "items": [{"scheduled_on": "2026-01-01", "action": "post"}],
            }),
        ))
        .unwrap_err();
    assert!(error.contains("revision"));
}

fn saving_ledger() -> Ledger {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    ledger
        .dispatch(&command("open-cash", opening_payload(10_000)))
        .unwrap();
    ledger
        .dispatch(&command(
            "saving-account",
            json!({
                "type": "create_account",
                "name": "应急金",
                "kind": "saving",
                "subtype": "saving",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    ledger
        .dispatch(&command(
            "saving-plan",
            json!({
                "type": "create_saving_plan",
                "name": "应急金计划",
                "from_account_id": "acc-cash",
                "saving_account_id": "acc-saving-account",
                "amount_minor": 1_000,
                "currency": "CNY",
                "frequency": "monthly",
                "interval": 1,
                "start_on": "2026-01-01",
                "target_minor": 10_000,
                "target_on": "2027-01-01",
                "goal_id": "goal-emergency",
                "auto_post": true,
            }),
        ))
        .unwrap();
    ledger
}

#[test]
fn saving_plans_move_money_without_changing_net_worth() {
    let mut ledger = saving_ledger();
    plan_due_on(&mut ledger, "2026-03-31").unwrap();
    let snapshot = ledger.snapshot().unwrap();
    let plan = &snapshot.plans[0];
    assert_eq!(plan.plan_type, "saving");
    assert_eq!(plan.account_id, "acc-cash");
    assert_eq!(plan.to_account_id, "acc-saving-account");
    assert_eq!(plan.posted_count, 3);
    assert_eq!(plan.saved_minor, 3_000);
    assert_eq!(plan.target_minor, 10_000);
    assert_eq!(plan.goal_id, "goal-emergency");
    assert_eq!(account_balance(&snapshot, "acc-cash"), 7_000);
    assert_eq!(account_balance(&snapshot, "acc-saving-account"), 3_000);
    assert_eq!(snapshot.totals.net_worth_minor, 10_000);

    // A second catch-up must not post the same occurrences again.
    let transactions = snapshot.transactions.len();
    plan_due_on(&mut ledger, "2026-03-31").unwrap();
    assert_eq!(ledger.snapshot().unwrap().transactions.len(), transactions);
}
