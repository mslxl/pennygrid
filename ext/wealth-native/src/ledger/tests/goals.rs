use super::*;

#[test]
fn goal_progress_reads_linked_balances_without_posting() {
    let mut store = investment_store();
    store
        .dispatch(&command(
            "goal-open-cash",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 50_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    let before = store.snapshot().unwrap();
    let snapshot = store
        .dispatch(&command(
            "goal-create-cash",
            json!({
                "type": "create_goal",
                "goal_type": "education",
                "name": "教育金",
                "currency": "CNY",
                "target_minor": 100_000,
                "amount_mode": "real",
                "target_on": "2099-12-31",
                "linked_account_ids": ["acc-cash"],
                "expected_return_bps": 0,
                "inflation_bps": 0,
            }),
        ))
        .unwrap();
    let goal = snapshot
        .goals
        .iter()
        .find(|goal| goal.name == "教育金")
        .unwrap();
    assert_eq!(goal.goal_type, "education");
    assert_eq!(goal.current_minor, 50_000);
    assert_eq!(goal.target_real_minor, 100_000);
    assert_eq!(goal.progress_percent, 50);
    assert_eq!(goal.state, "off_track");
    assert!(goal.months_left > 0);
    assert!(goal.required_monthly_minor > 0);
    assert_eq!(goal.planned_monthly_minor, 0);
    assert_eq!(goal.monthly_gap_minor, goal.required_monthly_minor);
    assert!(!goal.missing_fx);
    assert!(!goal.missing_prices);
    // The goal command is planning metadata only: no transaction, balance
    // or account ownership changed.
    assert_eq!(snapshot.transactions.len(), before.transactions.len());
    assert_eq!(snapshot.accounts, before.accounts);
    assert_eq!(snapshot.totals, before.totals);
}

#[test]
fn goal_links_groups_plans_and_deduplicates_the_saving_account() {
    let mut store = investment_store();
    let snapshot = store
        .dispatch(&command(
            "goal-group",
            json!({"type": "create_account_group", "name": "教育组合"}),
        ))
        .unwrap();
    let group_id = snapshot
        .groups
        .iter()
        .find(|group| group.name == "教育组合")
        .unwrap()
        .id
        .clone();
    let snapshot = store
        .dispatch(&command(
            "goal-saving-account",
            json!({
                "type": "create_account",
                "name": "教育金账户",
                "kind": "saving",
                "subtype": "saving",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    let saving_id = snapshot
        .accounts
        .iter()
        .find(|account| account.name == "教育金账户")
        .unwrap()
        .id
        .clone();
    store
        .dispatch(&command(
            "goal-saving-group",
            json!({
                "type": "update_account",
                "account_id": saving_id,
                "group_id": group_id,
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "goal-saving-opening",
            json!({
                "type": "post_opening",
                "account_id": saving_id,
                "amount_minor": 20_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "goal-saving-plan",
            json!({
                "type": "create_saving_plan",
                "name": "每月教育金",
                "from_account_id": "acc-cash",
                "saving_account_id": saving_id,
                "amount_minor": 1_000,
                "currency": "CNY",
                "frequency": "monthly",
                "start_on": "2026-01-01",
                "auto_post": false,
            }),
        ))
        .unwrap();
    let before = store.snapshot().unwrap();
    let snapshot = store
        .dispatch(&command(
            "goal-create-links",
            json!({
                "type": "create_goal",
                "goal_type": "education",
                "name": "教育金组合",
                "currency": "CNY",
                "target_minor": 100_000,
                "target_on": "2099-12-31",
                "linked_account_ids": [saving_id],
                "linked_group_ids": [group_id],
                "linked_saving_plan_ids": ["plan-goal-saving-plan"],
                "monthly_contribution_minor": 500,
            }),
        ))
        .unwrap();
    let goal = snapshot
        .goals
        .iter()
        .find(|goal| goal.name == "教育金组合")
        .unwrap();
    // The direct account, its group and the plan's saving account are the
    // same balance and must count once.
    assert_eq!(goal.current_minor, 20_000);
    assert_eq!(goal.planned_monthly_minor, 1_500);
    assert_eq!(snapshot.transactions.len(), before.transactions.len());
    assert_eq!(snapshot.totals, before.totals);
}

#[test]
fn goal_reports_missing_fx_and_nominal_values() {
    let mut store = investment_store();
    let snapshot = store
        .dispatch(&command(
            "goal-usd-account",
            json!({
                "type": "create_account",
                "name": "美元账户",
                "kind": "cash",
                "subtype": "cash",
                "currency": "USD",
            }),
        ))
        .unwrap();
    let usd_id = snapshot
        .accounts
        .iter()
        .find(|account| account.name == "美元账户")
        .unwrap()
        .id
        .clone();
    store
        .dispatch(&command(
            "goal-usd-opening",
            json!({
                "type": "post_opening",
                "account_id": usd_id,
                "amount_minor": 10_000,
                "currency": "USD",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "goal-usd-goal",
            json!({
                "type": "create_goal",
                "goal_type": "custom",
                "name": "美元目标",
                "currency": "CNY",
                "target_minor": 100_000,
                "target_on": "2099-12-31",
                "linked_account_ids": [usd_id],
            }),
        ))
        .unwrap();
    let goal = snapshot
        .goals
        .iter()
        .find(|goal| goal.name == "美元目标")
        .unwrap();
    assert_eq!(goal.current_minor, 0);
    assert!(goal.missing_fx);

    store
        .dispatch(&command(
            "goal-nominal-opening",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 50_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "goal-nominal",
            json!({
                "type": "create_goal",
                "goal_type": "custom",
                "name": "名义目标",
                "currency": "CNY",
                "target_minor": 100_000,
                "amount_mode": "nominal",
                "target_on": "2099-12-31",
                "linked_account_ids": ["acc-cash"],
                "monthly_contribution_minor": 10_000,
            }),
        ))
        .unwrap();
    let goal = snapshot
        .goals
        .iter()
        .find(|goal| goal.name == "名义目标")
        .unwrap();
    assert!(goal.target_real_minor < 100_000);
    assert!(goal.target_nominal_minor >= 100_000);
    assert!(goal.current_nominal_minor > goal.current_minor);
    assert_eq!(goal.planned_monthly_minor, 10_000);
}

#[test]
fn goal_types_and_lifecycle_are_signed_commands() {
    let mut store = investment_store();
    for (index, goal_type) in [
        "retirement",
        "education",
        "wedding",
        "home",
        "car",
        "custom",
    ]
    .iter()
    .enumerate()
    {
        store
            .dispatch(&command(
                &format!("goal-type-{index}"),
                json!({
                    "type": "create_goal",
                    "goal_type": goal_type,
                    "name": format!("目标 {goal_type}"),
                    "currency": "CNY",
                    "target_minor": 100_000,
                    "target_on": "2099-12-31",
                }),
            ))
            .unwrap();
    }
    let snapshot = store.snapshot().unwrap();
    assert_eq!(snapshot.goals.len(), 6);
    for goal_type in [
        "retirement",
        "education",
        "wedding",
        "home",
        "car",
        "custom",
    ] {
        assert!(
            snapshot
                .goals
                .iter()
                .any(|goal| goal.goal_type == goal_type)
        );
    }
    assert!(snapshot.goals.iter().any(|goal| goal.status == "active"));
    // A liability cannot fund progress.
    let snapshot = store
        .dispatch(&command(
            "goal-credit-account",
            json!({
                "type": "create_account",
                "name": "目标信用卡",
                "kind": "credit",
                "subtype": "credit",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    let card_id = snapshot
        .accounts
        .iter()
        .find(|account| account.name == "目标信用卡")
        .unwrap()
        .id
        .clone();
    assert!(
        store
            .dispatch(&command(
                "goal-credit",
                json!({
                    "type": "create_goal",
                    "goal_type": "custom",
                    "name": "信用卡目标",
                    "currency": "CNY",
                    "target_minor": 100_000,
                    "target_on": "2099-12-31",
                    "linked_account_ids": [card_id],
                }),
            ))
            .is_err()
    );
    let completed = store
        .dispatch(&command(
            "goal-complete",
            json!({
                "type": "set_goal_status",
                "goal_id": "goal-goal-type-1",
                "status": "completed",
                "occurred_on": "2026-12-12",
            }),
        ))
        .unwrap();
    let goal = completed
        .goals
        .iter()
        .find(|goal| goal.id == "goal-goal-type-1")
        .unwrap();
    assert_eq!(goal.status, "completed");
    assert_eq!(goal.state, "completed");
    assert_eq!(goal.completed_on, "2026-12-12");
    let archived = store
        .dispatch(&command(
            "goal-archive",
            json!({
                "type": "set_goal_status",
                "goal_id": "goal-goal-type-2",
                "status": "archived",
            }),
        ))
        .unwrap();
    assert_eq!(
        archived
            .goals
            .iter()
            .find(|goal| goal.id == "goal-goal-type-2")
            .unwrap()
            .state,
        "archived"
    );
    let deleted = store
        .dispatch(&command(
            "goal-delete",
            json!({"type": "delete_goal", "goal_id": "goal-goal-type-3"}),
        ))
        .unwrap();
    assert_eq!(deleted.goals.len(), 5);
    assert!(
        !deleted
            .goals
            .iter()
            .any(|goal| goal.id == "goal-goal-type-3")
    );
}

#[test]
fn goal_state_follows_the_planned_share_of_required_contribution() {
    let mut store = investment_store();
    store
        .dispatch(&command(
            "goal-state-opening",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 50_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "goal-state-base",
            json!({
                "type": "create_goal",
                "goal_type": "custom",
                "name": "基准",
                "currency": "CNY",
                "target_minor": 100_000,
                "target_on": "2099-12-31",
                "linked_account_ids": ["acc-cash"],
                "expected_return_bps": 0,
                "inflation_bps": 0,
            }),
        ))
        .unwrap();
    let required = snapshot
        .goals
        .iter()
        .find(|goal| goal.name == "基准")
        .unwrap()
        .required_monthly_minor;
    assert!(required > 0);
    for (name, planned, expected_state) in [
        ("充足", required * 2, "on_track"),
        ("接近", (required as f64 * 0.9).round() as i64, "at_risk"),
        ("不足", 0, "off_track"),
    ] {
        let snapshot = store
            .dispatch(&command(
                &format!("goal-state-{name}"),
                json!({
                    "type": "create_goal",
                    "goal_type": "custom",
                    "name": name,
                    "currency": "CNY",
                    "target_minor": 100_000,
                    "target_on": "2099-12-31",
                    "linked_account_ids": ["acc-cash"],
                    "monthly_contribution_minor": planned,
                    "expected_return_bps": 0,
                    "inflation_bps": 0,
                }),
            ))
            .unwrap();
        let goal = snapshot
            .goals
            .iter()
            .find(|goal| goal.name == name)
            .unwrap();
        assert_eq!(
            goal.state, expected_state,
            "planned {planned} of {required}"
        );
    }
}

fn fire_birth_year() -> i64 {
    let today = plan::day_from_unix_ms(nsh_core::time::unix_ms());
    today[..4].parse().unwrap()
}

fn fire_goal(store: &mut Store, id: &str, monthly: i64) -> Snapshot {
    store
        .dispatch(&command(
            id,
            json!({
                "type": "create_goal",
                "goal_type": "retirement",
                "name": "退休计划",
                "currency": "CNY",
                "target_minor": 1,
                "target_on": "2099-12-31",
                "linked_account_ids": ["acc-cash"],
                "monthly_contribution_minor": monthly,
            }),
        ))
        .unwrap()
}

#[test]
fn fire_plan_computes_fi_coast_and_the_monthly_gap() {
    let mut store = investment_store();
    store
        .dispatch(&command(
            "fire-opening",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 10_000_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    fire_goal(&mut store, "fire-goal", 0);
    let before = store.snapshot().unwrap();
    let snapshot = store
        .dispatch(&command(
            "fire-save",
            json!({
                "type": "save_fire_plan",
                "goal_id": "goal-fire-goal",
                "birth_year": fire_birth_year() - 30,
                "retirement_age": 60,
                "end_age": 90,
                "retirement_spending_minor": 12_000_000,
                "current_spending_minor": 9_000_000,
                "expected_return_bps": 600,
                "inflation_bps": 250,
                "fee_bps": 30,
                "effective_tax_bps": 1_500,
                "withdrawal_bps": 400,
                "lean_percent": 70,
                "fat_percent": 200,
            }),
        ))
        .unwrap();
    let fire = snapshot.fire_plans.first().unwrap();
    assert_eq!(fire.goal_id, "goal-fire-goal");
    assert_eq!(fire.currency, "CNY");
    assert_eq!(fire.current_age, 30);
    assert_eq!(fire.current_liquid_minor, 10_000_000);
    assert_eq!(fire.current_illiquid_minor, 0);
    // 12,000,000 / 4%.
    assert_eq!(fire.fi_target_minor, 300_000_000);
    let inflation_factor = 1.025f64.powi(30);
    assert_eq!(
        fire.fi_target_nominal_minor,
        (300_000_000.0 * inflation_factor).round() as i64
    );
    let real = 1.057f64 / 1.025f64 - 1.0;
    let coast = (300_000_000.0 / (1.0 + real).powi(30)).round() as i64;
    assert!((fire.coast_fi_minor - coast).abs() <= 2);
    assert!(
        (fire.coast_fi_nominal_minor - (coast as f64 * inflation_factor).round() as i64).abs()
            <= 2
    );
    let projected = 10_000_000.0 * (1.0 + real).powi(30);
    let coverage = (projected * 0.04 / 12_000_000.0 * 100.0).round() as i64;
    assert!((fire.coverage_percent - coverage).abs() <= 1);
    assert_eq!(fire.state, "off_track");
    assert_eq!(fire.guaranteed_income_minor, 0);
    assert_eq!(fire.net_fi_target_minor, 300_000_000);
    assert_eq!(fire.planned_monthly_minor, 0);
    assert!(fire.required_monthly_minor > 0);
    assert_eq!(fire.monthly_gap_minor, fire.required_monthly_minor);
    assert!(fire.monthly_gap_nominal_minor > fire.monthly_gap_minor);
    assert_eq!(fire.milestones.len(), 4);
    assert_eq!(fire.milestones[0].percent, 25);
    assert_eq!(fire.milestones[0].target_minor, 75_000_000);
    assert_eq!(fire.milestones[3].target_minor, 300_000_000);
    assert!(fire.milestones.iter().all(|item| !item.reached));
    assert!(
        fire.milestones
            .iter()
            .all(|item| item.projected_on.is_empty())
    );
    assert!(!fire.missing_fx);
    assert!(!fire.missing_prices);
    assert_eq!(snapshot.transactions.len(), before.transactions.len());
    assert_eq!(snapshot.accounts, before.accounts);
}

#[test]
fn fire_plan_applies_taxed_income_and_reports_scenarios() {
    let mut store = investment_store();
    store
        .dispatch(&command(
            "fire-income-opening",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 10_000_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    fire_goal(&mut store, "fire-income-goal", 500_000);
    let snapshot = store
        .dispatch(&command(
            "fire-income-save",
            json!({
                "type": "save_fire_plan",
                "goal_id": "goal-fire-income-goal",
                "birth_year": fire_birth_year() - 30,
                "retirement_age": 60,
                "end_age": 90,
                "retirement_spending_minor": 12_000_000,
                "expected_return_bps": 600,
                "inflation_bps": 250,
                "fee_bps": 30,
                "effective_tax_bps": 1_500,
                "withdrawal_bps": 400,
                "lean_percent": 70,
                "fat_percent": 200,
                "income_streams": [{
                    "stream_type": "pension",
                    "annual_amount_minor": 3_000_000,
                    "start_age": 60,
                    "inflation_adjusted": true,
                    "taxable": true
                }]
            }),
        ))
        .unwrap();
    let fire = snapshot.fire_plans.first().unwrap();
    // 3,000,000 gross at a 15% effective rate.
    assert_eq!(fire.guaranteed_income_minor, 2_550_000);
    assert_eq!(fire.net_fi_target_minor, 236_250_000);
    assert_eq!(fire.income_streams.len(), 1);
    assert_eq!(fire.income_streams[0].id, "stream-1");
    assert_eq!(fire.income_streams[0].name, "养老金");
    assert_eq!(fire.scenarios.len(), 3);
    assert_eq!(fire.scenarios[0].id, "lean");
    assert_eq!(fire.scenarios[0].annual_spending_minor, 8_400_000);
    assert_eq!(fire.scenarios[0].fi_target_minor, 210_000_000);
    assert_eq!(fire.scenarios[1].fi_target_minor, 300_000_000);
    assert_eq!(fire.scenarios[2].annual_spending_minor, 24_000_000);
    assert_eq!(fire.scenarios[2].fi_target_minor, 600_000_000);
    assert_eq!(fire.coverage_percent, fire.scenarios[1].coverage_percent);
    assert!(fire.coverage_percent >= 100);
    assert_eq!(fire.state, "on_track");
    assert_eq!(fire.monthly_gap_minor, 0);
    assert_eq!(fire.planned_monthly_minor, 500_000);
    assert!(!fire.milestones[0].reached);
    assert!(!fire.milestones[0].projected_on.is_empty());
    assert!(!fire.milestones[3].projected_on.is_empty());
}

#[test]
fn fire_plan_excludes_illiquid_assets_and_reports_missing_fx() {
    let mut store = investment_store();
    let snapshot = store
        .dispatch(&command(
            "fire-property-account",
            json!({
                "type": "create_account",
                "name": "自住房",
                "kind": "property",
                "subtype": "property",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    let property_id = snapshot
        .accounts
        .iter()
        .find(|account| account.name == "自住房")
        .unwrap()
        .id
        .clone();
    store
        .dispatch(&command(
            "fire-property-opening",
            json!({
                "type": "post_opening",
                "account_id": property_id,
                "amount_minor": 5_000_000,
                "currency": "CNY",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "fire-usd-account",
            json!({
                "type": "create_account",
                "name": "美元现金",
                "kind": "cash",
                "subtype": "cash",
                "currency": "USD",
            }),
        ))
        .unwrap();
    let usd_id = snapshot
        .accounts
        .iter()
        .find(|account| account.name == "美元现金")
        .unwrap()
        .id
        .clone();
    store
        .dispatch(&command(
            "fire-usd-opening",
            json!({
                "type": "post_opening",
                "account_id": usd_id,
                "amount_minor": 10_000,
                "currency": "USD",
                "occurred_on": "2026-01-01",
            }),
        ))
        .unwrap();
    let snapshot = store
        .dispatch(&command(
            "fire-mixed-goal",
            json!({
                "type": "create_goal",
                "goal_type": "retirement",
                "name": "混合退休",
                "currency": "CNY",
                "target_minor": 1,
                "target_on": "2099-12-31",
                "linked_account_ids": [property_id, usd_id],
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.goals[0].current_minor, 5_000_000);
    let snapshot = store
        .dispatch(&command(
            "fire-mixed-save",
            json!({
                "type": "save_fire_plan",
                "goal_id": "goal-fire-mixed-goal",
                "birth_year": fire_birth_year() - 30,
                "retirement_age": 60,
                "end_age": 90,
                "retirement_spending_minor": 12_000_000,
                "withdrawal_bps": 400,
            }),
        ))
        .unwrap();
    let fire = snapshot.fire_plans.first().unwrap();
    // The property is linked but never funds withdrawals, and the USD
    // balance has no rate to the book's CNY base.
    assert_eq!(fire.current_liquid_minor, 0);
    assert_eq!(fire.current_illiquid_minor, 5_000_000);
    assert!(fire.missing_fx);
    assert!(!fire.missing_prices);
    assert_eq!(fire.coverage_percent, 0);
    assert_eq!(fire.state, "off_track");
}

#[test]
fn fire_plan_is_validated_and_only_belongs_to_retirement_goals() {
    let mut store = investment_store();
    store
        .dispatch(&command(
            "fire-education",
            json!({
                "type": "create_goal",
                "goal_type": "education",
                "name": "教育金",
                "currency": "CNY",
                "target_minor": 100_000,
                "target_on": "2099-12-31",
            }),
        ))
        .unwrap();
    let error = store
        .dispatch(&command(
            "fire-wrong-goal",
            json!({
                "type": "save_fire_plan",
                "goal_id": "goal-fire-education",
                "birth_year": 1990,
                "retirement_age": 60,
                "end_age": 90,
                "retirement_spending_minor": 12_000_000,
            }),
        ))
        .unwrap_err();
    assert!(error.contains("retirement goal"));
    fire_goal(&mut store, "fire-valid-goal", 0);
    let error = store
        .dispatch(&command(
            "fire-bad-withdrawal",
            json!({
                "type": "save_fire_plan",
                "goal_id": "goal-fire-valid-goal",
                "birth_year": 1990,
                "retirement_age": 60,
                "end_age": 90,
                "retirement_spending_minor": 12_000_000,
                "withdrawal_bps": 0,
            }),
        ))
        .unwrap_err();
    assert!(error.contains("withdrawal"));
    let error = store
        .dispatch(&command(
            "fire-bad-stream",
            json!({
                "type": "save_fire_plan",
                "goal_id": "goal-fire-valid-goal",
                "birth_year": 1990,
                "retirement_age": 60,
                "end_age": 90,
                "retirement_spending_minor": 12_000_000,
                "income_streams": [{
                    "stream_type": "pension",
                    "annual_amount_minor": 1_000_000,
                    "start_age": 60,
                    "end_age": 60
                }],
            }),
        ))
        .unwrap_err();
    assert!(error.contains("end age"));
    let snapshot = store
        .dispatch(&command(
            "fire-valid",
            json!({
                "type": "save_fire_plan",
                "goal_id": "goal-fire-valid-goal",
                "birth_year": 1990,
                "retirement_age": 65,
                "end_age": 95,
                "retirement_spending_minor": 10_000_000,
            }),
        ))
        .unwrap();
    assert_eq!(snapshot.fire_plans.len(), 1);
    let plan = &snapshot.fire_plans[0];
    assert_eq!(plan.retirement_age, 65);
    assert_eq!(plan.retirement_spending_minor, 10_000_000);
    assert_eq!(plan.withdrawal_bps, 400);
    assert_eq!(plan.volatility_bps, 1_500);
    assert_eq!(plan.fee_bps, 30);
    assert_eq!(plan.effective_tax_bps, 1_500);
    assert_eq!(plan.lean_percent, 70);
    assert_eq!(plan.fat_percent, 200);
    assert!(snapshot.goals.iter().any(|goal| goal.id == plan.goal_id));
}
