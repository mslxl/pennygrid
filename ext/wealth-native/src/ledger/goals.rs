//! Goals and retirement plans.

use super::*;

pub(super) struct FirePlanFields {
    pub(super) goal_id: String,
    pub(super) birth_year: i64,
    pub(super) retirement_age: i64,
    pub(super) end_age: i64,
    pub(super) retirement_spending_minor: i64,
    pub(super) current_spending_minor: i64,
    pub(super) expected_return_bps: i64,
    pub(super) inflation_bps: i64,
    pub(super) volatility_bps: i64,
    pub(super) fee_bps: i64,
    pub(super) effective_tax_bps: i64,
    pub(super) withdrawal_bps: i64,
    pub(super) lean_percent: i64,
    pub(super) fat_percent: i64,
    pub(super) income_streams: Vec<FireStreamInput>,
}

fn fire_stream_type_label(stream_type: &str) -> &'static str {
    match stream_type {
        "pension" => "养老金",
        "rental" => "租金",
        "part_time" => "兼职",
        "annuity" => "年金",
        _ => "其他",
    }
}

/// Validates the submitted streams and gives every one a stable id and name.
fn normalize_fire_streams(input: Vec<FireStreamInput>) -> Result<Vec<FireStreamInput>, String> {
    let mut ids = BTreeSet::new();
    let mut out = Vec::new();
    for (index, mut stream) in input.into_iter().enumerate() {
        if !matches!(
            stream.stream_type.as_str(),
            "pension" | "rental" | "part_time" | "annuity" | "other"
        ) {
            return Err(format!("unknown income stream type {}", stream.stream_type));
        }
        if stream.annual_amount_minor < 0 {
            return Err("an income stream must not be negative".into());
        }
        if !(0..=120).contains(&stream.start_age) {
            return Err("an income stream start age must be between 0 and 120".into());
        }
        if stream.end_age != 0 && (stream.end_age <= stream.start_age || stream.end_age > 120) {
            return Err("an income stream end age must be after its start and at most 120".into());
        }
        let label = fire_stream_type_label(&stream.stream_type);
        stream.name = stream.name.trim().to_string();
        if stream.name.is_empty() {
            stream.name = label.into();
        }
        let mut id = stream.id.trim().to_string();
        if id.is_empty() {
            id = format!("stream-{}", index + 1);
        }
        let base = id.clone();
        let mut suffix = 2;
        while !ids.insert(id.clone()) {
            id = format!("{base}-{suffix}");
            suffix += 1;
        }
        stream.id = id;
        out.push(stream);
    }
    Ok(out)
}

pub(super) struct GoalFields<'a> {
    pub(super) goal_type: &'a str,
    pub(super) name: &'a str,
    pub(super) note: &'a str,
    pub(super) currency: &'a str,
    pub(super) target_minor: i64,
    pub(super) amount_mode: &'a str,
    pub(super) target_on: &'a str,
    pub(super) linked_account_ids: &'a [String],
    pub(super) linked_group_ids: &'a [String],
    pub(super) linked_saving_plan_ids: &'a [String],
    pub(super) monthly_contribution_minor: i64,
    pub(super) expected_return_bps: i64,
    pub(super) inflation_bps: i64,
}

fn unique_ids(ids: &[String]) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for id in ids {
        let id = id.trim();
        if !id.is_empty() && seen.insert(id.to_string()) {
            out.push(id.to_string());
        }
    }
    out
}

pub(super) fn create_goal(
    book: &LoroMap,
    goal_id: &str,
    created_by: &str,
    fields: GoalFields,
) -> Result<(), String> {
    let name = fields.name.trim();
    if name.is_empty() {
        return Err("a goal needs a name".into());
    }
    if !matches!(
        fields.goal_type,
        "retirement" | "education" | "wedding" | "home" | "car" | "custom"
    ) {
        return Err(format!("unknown goal type {}", fields.goal_type));
    }
    if !matches!(fields.amount_mode, "real" | "nominal") {
        return Err(format!("unknown goal amount mode {}", fields.amount_mode));
    }
    require_currency(book, fields.currency)?;
    if fields.target_minor <= 0 {
        return Err("the goal target must be greater than zero".into());
    }
    if plan::parse_day(fields.target_on).is_none() {
        return Err(format!("the goal day {} is not a date", fields.target_on));
    }
    if fields.monthly_contribution_minor < 0 {
        return Err("the monthly contribution must not be negative".into());
    }
    if !(-9_000..=100_000).contains(&fields.expected_return_bps) {
        return Err("the expected return must be between -90% and 1000%".into());
    }
    if !(-9_000..=50_000).contains(&fields.inflation_bps) {
        return Err("the inflation rate must be between -90% and 500%".into());
    }
    let accounts = unique_ids(fields.linked_account_ids);
    for id in &accounts {
        let account = account_map(book, id)?;
        let kind = map_string(&account, "kind").unwrap_or_default();
        if matches!(kind.as_str(), "credit" | "loan") {
            return Err("a goal can only link an asset account".into());
        }
        if is_internal_account(id) {
            return Err("an internal account cannot fund a goal".into());
        }
    }
    let groups = unique_ids(fields.linked_group_ids);
    for id in &groups {
        require_group(book, id)?;
    }
    let saving_plans = unique_ids(fields.linked_saving_plan_ids);
    for id in &saving_plans {
        let plan = plan_map(book, id)?;
        if map_string(&plan, "plan_type").as_deref() != Some("saving") {
            return Err("a goal can only link a saving plan".into());
        }
    }
    let goals = book
        .ensure_mergeable_map("goals")
        .map_err(|error| error.to_string())?;
    if goals.get(goal_id).is_some() {
        return Err("the goal already exists".into());
    }
    let goal = goals
        .ensure_mergeable_map(goal_id)
        .map_err(|error| error.to_string())?;
    let accounts_json = serde_json::to_string(&accounts).map_err(|error| error.to_string())?;
    let groups_json = serde_json::to_string(&groups).map_err(|error| error.to_string())?;
    let plans_json = serde_json::to_string(&saving_plans).map_err(|error| error.to_string())?;
    let text = [
        ("goal_type", fields.goal_type),
        ("name", name),
        ("note", fields.note.trim()),
        ("currency", fields.currency),
        ("amount_mode", fields.amount_mode),
        ("target_on", fields.target_on.trim()),
        ("status", "active"),
        ("completed_on", ""),
        ("created_by", created_by),
        ("linked_account_ids", accounts_json.as_str()),
        ("linked_group_ids", groups_json.as_str()),
        ("linked_saving_plan_ids", plans_json.as_str()),
    ];
    for (key, value) in text {
        goal.insert(key, value).map_err(|error| error.to_string())?;
    }
    for (key, value) in [
        ("target_minor", json!(fields.target_minor)),
        (
            "monthly_contribution_minor",
            json!(fields.monthly_contribution_minor),
        ),
        ("expected_return_bps", json!(fields.expected_return_bps)),
        ("inflation_bps", json!(fields.inflation_bps)),
        ("rev", json!(1)),
    ] {
        goal.insert(key, value).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn save_fire_plan(book: &LoroMap, created_by: &str, fields: FirePlanFields) -> Result<(), String> {
    let goal = goal_map(book, &fields.goal_id)?;
    if map_string(&goal, "goal_type").as_deref() != Some("retirement") {
        return Err("a FIRE plan belongs to a retirement goal".into());
    }
    if !(1900..=2100).contains(&fields.birth_year) {
        return Err("the birth year must be between 1900 and 2100".into());
    }
    if !(30..=100).contains(&fields.retirement_age) {
        return Err("the retirement age must be between 30 and 100".into());
    }
    if fields.end_age <= fields.retirement_age || fields.end_age > 120 {
        return Err("the plan end age must be after retirement and at most 120".into());
    }
    if fields.retirement_spending_minor <= 0 {
        return Err("retirement spending must be greater than zero".into());
    }
    if fields.current_spending_minor < 0 {
        return Err("current spending must not be negative".into());
    }
    if !(-9_000..=100_000).contains(&fields.expected_return_bps) {
        return Err("the expected return must be between -90% and 1000%".into());
    }
    if !(-9_000..=50_000).contains(&fields.inflation_bps) {
        return Err("the inflation rate must be between -90% and 500%".into());
    }
    if !(0..=10_000).contains(&fields.volatility_bps) {
        return Err("the volatility must be between 0% and 100%".into());
    }
    if !(0..=5_000).contains(&fields.fee_bps) {
        return Err("the fee must be between 0% and 50%".into());
    }
    if !(0..=6_000).contains(&fields.effective_tax_bps) {
        return Err("the effective tax rate must be between 0% and 60%".into());
    }
    if !(1..=2_000).contains(&fields.withdrawal_bps) {
        return Err("the withdrawal rate must be between 0.01% and 20%".into());
    }
    if !(1..=1_000).contains(&fields.lean_percent) {
        return Err("the lean spending share must be between 1% and 1000%".into());
    }
    if !(100..=1_000).contains(&fields.fat_percent) {
        return Err("the fat spending share must be between 100% and 1000%".into());
    }
    if fields.lean_percent > fields.fat_percent {
        return Err("the lean share must not exceed the fat share".into());
    }
    let streams = normalize_fire_streams(fields.income_streams)?;
    let fire_plans = book
        .ensure_mergeable_map("fire_plans")
        .map_err(|error| error.to_string())?;
    let plan = fire_plans
        .ensure_mergeable_map(&fields.goal_id)
        .map_err(|error| error.to_string())?;
    let rev = map_int(&plan, "rev") + 1;
    let streams_json = serde_json::to_string(&streams).map_err(|error| error.to_string())?;
    let text = [
        ("goal_id", fields.goal_id.as_str()),
        ("income_streams", streams_json.as_str()),
        ("created_by", created_by),
    ];
    for (key, value) in text {
        plan.insert(key, value).map_err(|error| error.to_string())?;
    }
    for (key, value) in [
        ("birth_year", json!(fields.birth_year)),
        ("retirement_age", json!(fields.retirement_age)),
        ("end_age", json!(fields.end_age)),
        (
            "retirement_spending_minor",
            json!(fields.retirement_spending_minor),
        ),
        (
            "current_spending_minor",
            json!(fields.current_spending_minor),
        ),
        ("expected_return_bps", json!(fields.expected_return_bps)),
        ("inflation_bps", json!(fields.inflation_bps)),
        ("volatility_bps", json!(fields.volatility_bps)),
        ("fee_bps", json!(fields.fee_bps)),
        ("effective_tax_bps", json!(fields.effective_tax_bps)),
        ("withdrawal_bps", json!(fields.withdrawal_bps)),
        ("lean_percent", json!(fields.lean_percent)),
        ("fat_percent", json!(fields.fat_percent)),
        ("rev", json!(rev)),
    ] {
        plan.insert(key, value).map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn goal_map(book: &LoroMap, goal_id: &str) -> Result<LoroMap, String> {
    book.get("goals")
        .and_then(ValueExt::map)
        .and_then(|goals| goals.get(goal_id))
        .and_then(ValueExt::map)
        .ok_or_else(|| format!("goal {goal_id} does not exist"))
}

pub(super) fn set_goal_status(
    book: &LoroMap,
    goal_id: &str,
    status: &str,
    occurred_on: &str,
) -> Result<(), String> {
    if !matches!(status, "active" | "completed" | "archived") {
        return Err(format!("unknown goal status {status}"));
    }
    let goal = goal_map(book, goal_id)?;
    let completed_on = if status == "completed" {
        require_date(occurred_on)?;
        occurred_on.trim().to_string()
    } else {
        String::new()
    };
    goal.insert("status", status)
        .map_err(|error| error.to_string())?;
    goal.insert("completed_on", completed_on)
        .map_err(|error| error.to_string())?;
    goal.insert("rev", json!(map_int(&goal, "rev") + 1))
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn delete_goal(book: &LoroMap, goal_id: &str) -> Result<(), String> {
    let goals = book
        .get("goals")
        .and_then(ValueExt::map)
        .ok_or("the book has no goals")?;
    if goals.get(goal_id).is_none() {
        return Err(format!("goal {goal_id} does not exist"));
    }
    goals.delete(goal_id).map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn goal_id_list(map: &LoroMapValue, key: &str) -> Vec<String> {
    string_of(Some(map), key)
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn goal_months_between(from: &str, to: &str) -> i64 {
    let (Some((from_year, from_month, from_day)), Some((to_year, to_month, to_day))) =
        (plan::parse_day(from), plan::parse_day(to))
    else {
        return 0;
    };
    let mut months = (to_year - from_year) * 12 + (to_month - from_month);
    if to_day < from_day {
        months -= 1;
    }
    months
}

fn goal_round(value: f64) -> i64 {
    if value.is_finite() {
        value.round() as i64
    } else {
        0
    }
}

/// The monthly amount a saving plan contributes, normalized to a month.
fn goal_plan_monthly(plan: &Plan) -> f64 {
    let interval = plan.interval.max(1) as f64;
    match plan.frequency.as_str() {
        "daily" => plan.amount_minor as f64 * 365.0 / 12.0,
        "weekly" => plan.amount_minor as f64 * 52.0 / 12.0,
        "yearly" => plan.amount_minor as f64 / (12.0 * interval),
        _ => plan.amount_minor as f64 / interval,
    }
}

fn goal_account_ids(
    linked_account_ids: &[String],
    linked_group_ids: &[String],
    linked_saving_plan_ids: &[String],
    accounts: &[Account],
    plans: &[Plan],
) -> BTreeSet<String> {
    let mut account_ids: BTreeSet<String> = linked_account_ids.iter().cloned().collect();
    for group_id in linked_group_ids {
        for account in accounts {
            if account.group_id == *group_id {
                account_ids.insert(account.id.clone());
            }
        }
    }
    for plan_id in linked_saving_plan_ids {
        if let Some(plan) = plans.iter().find(|plan| plan.id == *plan_id) {
            if !plan.to_account_id.is_empty() {
                account_ids.insert(plan.to_account_id.clone());
            }
        }
    }
    account_ids
}

/// Value linked accounts in `currency`. Liabilities are skipped; when
/// `include_illiquid` is false, property, vehicles and collectibles are too.
fn linked_asset_value(
    account_ids: &BTreeSet<String>,
    accounts: &[Account],
    holdings: &[Holding],
    currency: &str,
    base_currency: &str,
    fx_rates: Option<&LoroMapValue>,
    include_illiquid: bool,
) -> (i64, bool, bool) {
    let account_by_id: BTreeMap<&str, &Account> = accounts
        .iter()
        .map(|account| (account.id.as_str(), account))
        .collect();
    let mut value = 0i64;
    let mut missing_fx = false;
    let mut missing_prices = false;
    for account_id in account_ids {
        let Some(account) = account_by_id.get(account_id.as_str()) else {
            continue;
        };
        if matches!(account.kind.as_str(), "credit" | "loan") {
            continue;
        }
        if !include_illiquid
            && matches!(
                account.kind.as_str(),
                "property" | "vehicle" | "collectible"
            )
        {
            continue;
        }
        for balance in &account.balances {
            match convert_to_base(balance.amount_minor, &balance.currency, currency, fx_rates) {
                Some(amount) => value += amount,
                None => missing_fx = true,
            }
        }
        for holding in holdings
            .iter()
            .filter(|holding| holding.account_id == *account_id)
        {
            missing_prices |= holding.price_source == "trade";
            if holding.missing_price {
                missing_prices = true;
            } else if holding.missing_fx {
                missing_fx = true;
            } else {
                match convert_to_base(
                    holding.market_value_base_minor,
                    base_currency,
                    currency,
                    fx_rates,
                ) {
                    Some(amount) => value += amount,
                    None => missing_fx = true,
                }
            }
        }
    }
    (value, missing_fx, missing_prices)
}

fn fire_year_of(day: &str) -> i64 {
    plan::parse_day(day).map(|(year, _, _)| year).unwrap_or(0)
}

/// After-tax annual income at `age`, in today's purchasing power. A stream
/// that does not grow with inflation is worth less by retirement.
fn fire_income_at(streams: &[FireIncomeStream], age: i64, tax: f64, inflation_factor: f64) -> f64 {
    streams
        .iter()
        .filter(|stream| age >= stream.start_age && (stream.end_age == 0 || age <= stream.end_age))
        .map(|stream| {
            let mut amount = stream.annual_amount_minor as f64;
            if !stream.inflation_adjusted && inflation_factor > 0.0 {
                amount /= inflation_factor;
            }
            if stream.taxable {
                amount * (1.0 - tax)
            } else {
                amount
            }
        })
        .sum()
}

/// A portfolio with monthly contributions, compounded at `annual_real`.
fn fire_future_value(current: f64, monthly: f64, annual_real: f64, months: i64) -> f64 {
    if months <= 0 {
        return current;
    }
    let monthly_rate = (1.0 + annual_real).powf(1.0 / 12.0) - 1.0;
    if monthly_rate.abs() < 1e-12 {
        return current + monthly * months as f64;
    }
    let growth = (1.0 + monthly_rate).powi(months as i32);
    current * growth + monthly * (growth - 1.0) / monthly_rate
}

/// The contribution needed for `target` from `current`, or 0 when covered.
fn fire_required_monthly(current: f64, target: f64, annual_real: f64, months: i64) -> f64 {
    if target <= current || months <= 0 {
        return 0.0;
    }
    let monthly_rate = (1.0 + annual_real).powf(1.0 / 12.0) - 1.0;
    if monthly_rate.abs() < 1e-12 {
        return (target - current) / months as f64;
    }
    let growth = (1.0 + monthly_rate).powi(months as i32);
    let required = (target - current * growth) * monthly_rate / (growth - 1.0);
    required.max(0.0)
}

/// The first month the planned contributions reach `target`, capped at
/// retirement. `None` means the milestone is not reached by then.
fn fire_months_to_target(
    current: f64,
    monthly: f64,
    annual_real: f64,
    target: f64,
    months: i64,
) -> Option<i64> {
    if target <= current {
        return Some(0);
    }
    let monthly_rate = (1.0 + annual_real).powf(1.0 / 12.0) - 1.0;
    let mut value = current;
    for month in 1..=months {
        value = value * (1.0 + monthly_rate) + monthly;
        if value >= target {
            return Some(month);
        }
    }
    None
}

fn fire_scenario(
    id: &str,
    name: &str,
    percent: i64,
    spending: f64,
    projected: f64,
    income: f64,
    withdrawal: f64,
    inflation_factor: f64,
) -> FireScenario {
    let annual = spending * percent as f64 / 100.0;
    let fi = if withdrawal > 0.0 {
        annual / withdrawal
    } else {
        0.0
    };
    let coverage = if annual > 0.0 {
        (projected * withdrawal + income) / annual * 100.0
    } else {
        0.0
    };
    FireScenario {
        id: id.into(),
        name: name.into(),
        percent,
        annual_spending_minor: goal_round(annual),
        annual_spending_nominal_minor: goal_round(annual * inflation_factor),
        fi_target_minor: goal_round(fi),
        fi_target_nominal_minor: goal_round(fi * inflation_factor),
        coverage_percent: goal_round(coverage),
        on_track: coverage >= 100.0,
    }
}

pub(super) fn read_fire_plans(
    book: &LoroMapValue,
    currencies: Option<&LoroMapValue>,
    accounts: &[Account],
    holdings: &[Holding],
    plans: &[Plan],
    goals: &[Goal],
    base_currency: &str,
    base_scale: i64,
    today: &str,
) -> Vec<FirePlan> {
    let Some(fire_plans) = book.get("fire_plans").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let fx_rates = book.get("fx_rates").and_then(LoroValue::as_map);
    let mut out = Vec::new();
    for (goal_id, value) in fire_plans.iter() {
        let Some(map) = value.as_map() else {
            continue;
        };
        let Some(goal) = goals.iter().find(|goal| goal.id == *goal_id) else {
            continue;
        };
        let birth_year = int_of(Some(map), "birth_year");
        let retirement_age = int_of(Some(map), "retirement_age");
        let end_age = int_of(Some(map), "end_age");
        let spending = int_of(Some(map), "retirement_spending_minor") as f64;
        if spending <= 0.0 {
            continue;
        }
        let expected_bps = int_of(Some(map), "expected_return_bps");
        let inflation_bps = int_of(Some(map), "inflation_bps");
        let volatility_bps = int_of(Some(map), "volatility_bps");
        let fee_bps = int_of(Some(map), "fee_bps");
        let tax_bps = int_of(Some(map), "effective_tax_bps");
        let withdrawal_bps = int_of(Some(map), "withdrawal_bps").max(1);
        let lean_percent = int_of(Some(map), "lean_percent").max(1);
        let fat_percent = int_of(Some(map), "fat_percent").max(lean_percent);
        let streams: Vec<FireStreamInput> = string_of(Some(map), "income_streams")
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        let income_streams: Vec<FireIncomeStream> = streams
            .into_iter()
            .map(|stream| FireIncomeStream {
                id: stream.id,
                name: stream.name,
                stream_type: stream.stream_type,
                annual_amount_minor: stream.annual_amount_minor,
                start_age: stream.start_age,
                end_age: stream.end_age,
                inflation_adjusted: stream.inflation_adjusted,
                taxable: stream.taxable,
            })
            .collect();

        let current_year = fire_year_of(today);
        let current_age = (current_year - birth_year).max(0);
        let years = (retirement_age - current_age).max(0);
        let months = years * 12;
        let inflation = inflation_bps as f64 / 10_000.0;
        let nominal_return = (expected_bps - fee_bps) as f64 / 10_000.0;
        let real_return = if 1.0 + inflation > 0.0 {
            (1.0 + nominal_return) / (1.0 + inflation) - 1.0
        } else {
            0.0
        };
        let inflation_factor = if 1.0 + inflation > 0.0 && years > 0 {
            (1.0 + inflation).powf(years as f64)
        } else {
            1.0
        };
        let withdrawal = withdrawal_bps as f64 / 10_000.0;
        let tax = tax_bps as f64 / 10_000.0;

        let account_ids = goal_account_ids(
            &goal.linked_account_ids,
            &goal.linked_group_ids,
            &goal.linked_saving_plan_ids,
            accounts,
            plans,
        );
        let (liquid, mut missing_fx, missing_prices) = linked_asset_value(
            &account_ids,
            accounts,
            holdings,
            base_currency,
            base_currency,
            fx_rates,
            false,
        );
        let (total, total_missing_fx, _) = linked_asset_value(
            &account_ids,
            accounts,
            holdings,
            base_currency,
            base_currency,
            fx_rates,
            true,
        );
        missing_fx |= total_missing_fx;
        let (planned, planned_missing_fx) = match convert_to_base(
            goal.planned_monthly_minor,
            &goal.currency,
            base_currency,
            fx_rates,
        ) {
            Some(amount) => (amount as f64, false),
            None => (0.0, true),
        };
        missing_fx |= planned_missing_fx;

        let income = fire_income_at(&income_streams, retirement_age, tax, inflation_factor);
        let fi_target = spending / withdrawal;
        let net_fi_target = ((spending - income) / withdrawal).max(0.0);
        let coast_fi = if years > 0 && 1.0 + real_return > 0.0 {
            fi_target / (1.0 + real_return).powf(years as f64)
        } else {
            fi_target
        };
        let projected = fire_future_value(liquid as f64, planned, real_return, months);
        let coverage = if spending > 0.0 {
            (projected * withdrawal + income) / spending * 100.0
        } else {
            0.0
        };
        let required = fire_required_monthly(liquid as f64, fi_target, real_return, months);
        let gap = (required - planned).max(0.0);
        let state = if coverage >= 100.0 {
            "on_track"
        } else if coverage >= 80.0 {
            "at_risk"
        } else {
            "off_track"
        };

        let scenarios = vec![
            fire_scenario(
                "lean",
                "Lean",
                lean_percent,
                spending,
                projected,
                income,
                withdrawal,
                inflation_factor,
            ),
            fire_scenario(
                "standard",
                "Standard",
                100,
                spending,
                projected,
                income,
                withdrawal,
                inflation_factor,
            ),
            fire_scenario(
                "fat",
                "Fat",
                fat_percent,
                spending,
                projected,
                income,
                withdrawal,
                inflation_factor,
            ),
        ];

        let milestone_dates = plan::installment_dates(today, months + 1);
        let milestones = [25i64, 50, 75, 100]
            .into_iter()
            .map(|percent| {
                let target = fi_target * percent as f64 / 100.0;
                let reached = liquid as f64 >= target;
                let reached_month = if reached {
                    Some(0)
                } else {
                    fire_months_to_target(liquid as f64, planned, real_return, target, months)
                };
                let projected_on = match reached_month {
                    Some(0) => today.to_string(),
                    Some(month) => milestone_dates
                        .get(month as usize)
                        .map(|(_, day)| day.clone())
                        .unwrap_or_default(),
                    None => String::new(),
                };
                FireMilestone {
                    percent,
                    target_minor: goal_round(target),
                    target_nominal_minor: goal_round(target * inflation_factor),
                    reached,
                    reached_on: if reached {
                        today.to_string()
                    } else {
                        String::new()
                    },
                    projected_on,
                }
            })
            .collect();

        out.push(FirePlan {
            goal_id: goal.id.clone(),
            goal_name: goal.name.clone(),
            currency: base_currency.into(),
            scale: currency_scale(currencies, base_currency).unwrap_or(base_scale),
            birth_year,
            retirement_age,
            end_age,
            current_age,
            retirement_spending_minor: goal_round(spending),
            current_spending_minor: int_of(Some(map), "current_spending_minor"),
            expected_return_bps: expected_bps,
            inflation_bps,
            volatility_bps,
            fee_bps,
            effective_tax_bps: tax_bps,
            withdrawal_bps,
            lean_percent,
            fat_percent,
            income_streams,
            current_liquid_minor: liquid,
            current_illiquid_minor: (total - liquid).max(0),
            fi_target_minor: goal_round(fi_target),
            fi_target_nominal_minor: goal_round(fi_target * inflation_factor),
            net_fi_target_minor: goal_round(net_fi_target),
            coast_fi_minor: goal_round(coast_fi),
            coast_fi_nominal_minor: goal_round(coast_fi * inflation_factor),
            guaranteed_income_minor: goal_round(income),
            guaranteed_income_nominal_minor: goal_round(income * inflation_factor),
            projected_portfolio_minor: goal_round(projected),
            projected_portfolio_nominal_minor: goal_round(projected * inflation_factor),
            coverage_percent: goal_round(coverage),
            required_monthly_minor: goal_round(required),
            planned_monthly_minor: goal_round(planned),
            monthly_gap_minor: goal_round(gap),
            monthly_gap_nominal_minor: goal_round(gap * inflation_factor),
            state: state.into(),
            scenarios,
            milestones,
            missing_fx,
            missing_prices,
        });
    }
    out.sort_by(|a, b| a.goal_id.cmp(&b.goal_id));
    out
}

pub(super) fn read_goals(
    book: &LoroMapValue,
    currencies: Option<&LoroMapValue>,
    accounts: &[Account],
    holdings: &[Holding],
    plans: &[Plan],
    base_currency: &str,
    base_scale: i64,
    today: &str,
) -> Vec<Goal> {
    let Some(goals) = book.get("goals").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let fx_rates = book.get("fx_rates").and_then(LoroValue::as_map);
    let plan_by_id: BTreeMap<&str, &Plan> =
        plans.iter().map(|plan| (plan.id.as_str(), plan)).collect();
    let mut out = Vec::new();
    for (id, value) in goals.iter() {
        let Some(map) = value.as_map() else {
            continue;
        };
        let currency = string_of(Some(map), "currency").unwrap_or_else(|| base_currency.into());
        let scale = currency_scale(currencies, &currency).unwrap_or(base_scale);
        let target_on = string_of(Some(map), "target_on").unwrap_or_default();
        let amount_mode = string_of(Some(map), "amount_mode").unwrap_or_else(|| "real".into());
        let stored_target = int_of(Some(map), "target_minor");
        let expected_bps = int_of(Some(map), "expected_return_bps");
        let inflation_bps = int_of(Some(map), "inflation_bps");
        let linked_account_ids = goal_id_list(map, "linked_account_ids");
        let linked_group_ids = goal_id_list(map, "linked_group_ids");
        let linked_saving_plan_ids = goal_id_list(map, "linked_saving_plan_ids");

        let account_ids = goal_account_ids(
            &linked_account_ids,
            &linked_group_ids,
            &linked_saving_plan_ids,
            accounts,
            plans,
        );
        let (current, mut missing_fx, missing_prices) = linked_asset_value(
            &account_ids,
            accounts,
            holdings,
            &currency,
            base_currency,
            fx_rates,
            true,
        );

        let mut planned_monthly = 0.0f64;
        for plan_id in &linked_saving_plan_ids {
            let Some(plan) = plan_by_id.get(plan_id.as_str()) else {
                continue;
            };
            if !plan.paused_on.is_empty()
                || (!plan.end_on.is_empty() && plan.end_on.as_str() < today)
            {
                continue;
            }
            match convert_to_base(
                goal_round(goal_plan_monthly(plan)),
                &plan.currency,
                &currency,
                fx_rates,
            ) {
                Some(amount) => planned_monthly += amount as f64,
                None => missing_fx = true,
            }
        }
        planned_monthly += int_of(Some(map), "monthly_contribution_minor") as f64;

        let months = goal_months_between(today, &target_on);
        let years = months as f64 / 12.0;
        let inflation = inflation_bps as f64 / 10_000.0;
        let expected = expected_bps as f64 / 10_000.0;
        let factor = if months > 0 && 1.0 + inflation > 0.0 {
            (1.0 + inflation).powf(years)
        } else {
            1.0
        };
        let target_real = if amount_mode == "nominal" && factor > 0.0 {
            goal_round(stored_target as f64 / factor)
        } else {
            stored_target
        };
        let target_nominal = goal_round(target_real as f64 * factor);
        let current_nominal = goal_round(current as f64 * factor);
        let progress_percent = if target_real > 0 {
            ((current as i128 * 100 + target_real as i128 / 2) / target_real as i128).clamp(0, 999)
                as i64
        } else {
            0
        };

        let months_left = months.max(0);
        let real_annual = if 1.0 + inflation > 0.0 {
            (1.0 + expected) / (1.0 + inflation) - 1.0
        } else {
            0.0
        };
        let monthly_rate = if 1.0 + real_annual > 0.0 {
            (1.0 + real_annual).powf(1.0 / 12.0) - 1.0
        } else {
            0.0
        };
        let required = if current >= target_real {
            0.0
        } else if months_left <= 0 {
            (target_real - current) as f64
        } else if monthly_rate.abs() < 1e-12 {
            (target_real - current) as f64 / months_left as f64
        } else {
            let growth = (1.0 + monthly_rate).powf(months_left as f64);
            (target_real as f64 - current as f64 * growth) * monthly_rate / (growth - 1.0)
        }
        .max(0.0);
        let required_monthly = goal_round(required);
        let gap = (required - planned_monthly).max(0.0);
        let monthly_gap = goal_round(gap);
        let monthly_gap_nominal = goal_round(gap * factor);
        let ratio = if required <= 0.0 {
            100.0
        } else {
            planned_monthly * 100.0 / required
        };
        let status = string_of(Some(map), "status").unwrap_or_else(|| "active".into());
        let state = if status == "completed" {
            "completed"
        } else if status == "archived" {
            "archived"
        } else if current >= target_real {
            "on_track"
        } else if target_on.as_str() < today {
            "off_track"
        } else if ratio >= 100.0 {
            "on_track"
        } else if ratio >= 80.0 {
            "at_risk"
        } else {
            "off_track"
        };
        out.push(Goal {
            id: id.clone(),
            goal_type: string_of(Some(map), "goal_type").unwrap_or_else(|| "custom".into()),
            name: string_of(Some(map), "name").unwrap_or_default(),
            note: string_of(Some(map), "note").unwrap_or_default(),
            currency,
            scale,
            target_minor: target_real,
            amount_mode,
            target_on,
            linked_account_ids,
            linked_group_ids,
            linked_saving_plan_ids,
            monthly_contribution_minor: int_of(Some(map), "monthly_contribution_minor"),
            expected_return_bps: expected_bps,
            inflation_bps,
            status,
            completed_on: string_of(Some(map), "completed_on").unwrap_or_default(),
            current_minor: current,
            target_real_minor: target_real,
            current_nominal_minor: current_nominal,
            target_nominal_minor: target_nominal,
            progress_percent,
            planned_monthly_minor: goal_round(planned_monthly),
            required_monthly_minor: required_monthly,
            monthly_gap_minor: monthly_gap,
            monthly_gap_nominal_minor: monthly_gap_nominal,
            months_left,
            state: state.into(),
            missing_fx,
            missing_prices,
        });
    }
    out.sort_by(|left, right| {
        let rank = |status: &str| match status {
            "active" => 0,
            "completed" => 1,
            _ => 2,
        };
        rank(&left.status)
            .cmp(&rank(&right.status))
            .then_with(|| left.target_on.cmp(&right.target_on))
            .then_with(|| left.name.cmp(&right.name))
            .then_with(|| left.id.cmp(&right.id))
    });
    out
}
