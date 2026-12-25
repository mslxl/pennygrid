//! Loans: terms, schedules, rate changes and settlement.

use super::*;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct RateRevision {
    pub(super) from_period: i64,
    pub(super) annual_rate_bps: i64,
}

pub(super) struct LoanFields<'a> {
    pub(super) name: &'a str,
    pub(super) account_id: &'a str,
    pub(super) from_account_id: &'a str,
    pub(super) category_id: &'a str,
    pub(super) principal_minor: i64,
    pub(super) currency: &'a str,
    pub(super) annual_rate_bps: i64,
    pub(super) periods: i64,
    pub(super) method: &'a str,
    pub(super) start_on: &'a str,
    pub(super) description: &'a str,
    pub(super) auto_post: bool,
}

fn valid_rate(annual_rate_bps: i64) -> bool {
    (0..=100_000).contains(&annual_rate_bps)
}

pub(super) fn parse_rate_revisions(text: Option<String>) -> Vec<RateRevision> {
    text.and_then(|text| serde_json::from_str::<Vec<RateRevision>>(&text).ok())
        .unwrap_or_default()
}

fn rate_revisions_of(plan: &LoroMap) -> Vec<RateRevision> {
    parse_rate_revisions(map_string(plan, "rate_revisions"))
}

/// Creates a loan plan. The loan account holds the negative balance from its
/// opening entry; each period repays principal and books interest as spending.
pub(super) fn create_loan(
    book: &LoroMap,
    plan_id: &str,
    created_by: &str,
    fields: LoanFields,
) -> Result<(), String> {
    let name = fields.name.trim();
    if name.is_empty() {
        return Err("a loan needs a name".into());
    }
    require_account(book, fields.account_id)?;
    let loan_kind = map_string(&account_map(book, fields.account_id)?, "kind").unwrap_or_default();
    if loan_kind != "loan" {
        return Err("the loan account must be a loan".into());
    }
    require_account(book, fields.from_account_id)?;
    if fields.from_account_id == fields.account_id {
        return Err("the paying account must differ from the loan account".into());
    }
    if category_kind(book, fields.category_id)? != "expense" {
        return Err("the interest category must be an expense category".into());
    }
    if fields.principal_minor <= 0 {
        return Err("the principal must be greater than zero".into());
    }
    require_currency(book, fields.currency)?;
    if !valid_rate(fields.annual_rate_bps) {
        return Err("the annual rate must be between 0 and 1000%".into());
    }
    if !(1..=600).contains(&fields.periods) {
        return Err("the periods must be between 1 and 600".into());
    }
    if !matches!(fields.method, "annuity" | "equal_principal") {
        return Err(format!("unknown loan method {}", fields.method));
    }
    if plan::parse_day(fields.start_on).is_none() {
        return Err(format!("the start day {} is not a date", fields.start_on));
    }
    let schedule = plan::installment_dates(fields.start_on, fields.periods);
    let end_on = schedule
        .last()
        .map(|(_, day)| day.clone())
        .unwrap_or_default();
    let plans = book
        .ensure_mergeable_map("plans")
        .map_err(|error| error.to_string())?;
    if plans.get(plan_id).is_some() {
        return Err("the plan already exists".into());
    }
    let plan = plans
        .ensure_mergeable_map(plan_id)
        .map_err(|error| error.to_string())?;
    let text = [
        ("name", name),
        ("kind", "loan"),
        ("plan_type", "loan"),
        ("account_id", fields.account_id),
        ("to_account_id", fields.from_account_id),
        ("category_id", fields.category_id),
        ("currency", fields.currency),
        ("description", fields.description.trim()),
        ("frequency", "monthly"),
        ("start_on", fields.start_on.trim()),
        ("end_on", end_on.as_str()),
        ("loan_method", fields.method),
        ("rate_revisions", "[]"),
        ("settled_on", ""),
        ("paused_on", ""),
        ("skip_ranges", "[]"),
        ("created_by", created_by),
    ];
    for (key, value) in text {
        plan.insert(key, value).map_err(|error| error.to_string())?;
    }
    for (key, value) in [
        ("amount_minor", json!(fields.principal_minor)),
        ("periods", json!(fields.periods)),
        ("annual_rate_bps", json!(fields.annual_rate_bps)),
        ("interval", json!(1)),
        ("auto_post", json!(fields.auto_post)),
        ("rev", json!(1)),
    ] {
        plan.insert(key, value).map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn max_posted_sequence(book: &LoroMap, plan_id: &str) -> i64 {
    let Some(occurrences) = book.get("occurrences").and_then(ValueExt::map) else {
        return 0;
    };
    let mut max = 0;
    for value in occurrences.values() {
        let Some(occurrence) = value.map() else {
            continue;
        };
        if map_string(&occurrence, "plan_id").as_deref() == Some(plan_id)
            && map_string(&occurrence, "status").as_deref() == Some("posted")
        {
            max = max.max(map_int(&occurrence, "sequence"));
        }
    }
    max
}

pub(super) fn revise_loan_rate(
    book: &LoroMap,
    plan_id: &str,
    from_period: i64,
    annual_rate_bps: i64,
) -> Result<(), String> {
    let plan = plan_map(book, plan_id)?;
    if map_string(&plan, "plan_type").as_deref() != Some("loan") {
        return Err("only a loan has an interest rate".into());
    }
    if !map_string(&plan, "settled_on")
        .unwrap_or_default()
        .is_empty()
    {
        return Err("the loan is already settled".into());
    }
    if !valid_rate(annual_rate_bps) {
        return Err("the annual rate must be between 0 and 1000%".into());
    }
    let periods = map_int(&plan, "periods");
    if !(1..=periods).contains(&from_period) {
        return Err(format!("the period must be between 1 and {periods}"));
    }
    if from_period <= max_posted_sequence(book, plan_id) {
        return Err("the rate revision must start after posted periods".into());
    }
    let mut revisions = rate_revisions_of(&plan);
    revisions.retain(|item| item.from_period != from_period);
    revisions.push(RateRevision {
        from_period,
        annual_rate_bps,
    });
    revisions.sort_by_key(|item| item.from_period);
    plan.insert(
        "rate_revisions",
        serde_json::to_string(&revisions).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    plan.insert("rev", json!(map_int(&plan, "rev") + 1))
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn settle_loan(
    book: &LoroMap,
    plan_id: &str,
    occurred_on: &str,
    fee_minor: i64,
    description: &str,
) -> Result<(), String> {
    let plan = plan_map(book, plan_id)?;
    if map_string(&plan, "plan_type").as_deref() != Some("loan") {
        return Err("only a loan can be settled early".into());
    }
    if !map_string(&plan, "settled_on")
        .unwrap_or_default()
        .is_empty()
    {
        return Err("the loan is already settled".into());
    }
    require_date(occurred_on)?;
    if fee_minor < 0 {
        return Err("the fee must not be negative".into());
    }
    let schedule = loan_schedule(&plan);
    let paid: i64 = schedule
        .iter()
        .filter(|row| row.scheduled_on.as_str() < occurred_on)
        .map(|row| row.principal_minor)
        .sum();
    let remaining = map_int(&plan, "amount_minor") - paid;
    if remaining <= 0 {
        return Err("the loan has no principal left".into());
    }
    let loan = map_string(&plan, "account_id").unwrap_or_default();
    let from = map_string(&plan, "to_account_id").unwrap_or_default();
    let currency = map_string(&plan, "currency").unwrap_or_default();
    let label = map_string(&plan, "name").unwrap_or_default();
    let label = if description.trim().is_empty() {
        format!("提前结清 · {label}")
    } else {
        description.trim().to_string()
    };
    let issued_at = format!("{occurred_on}T00:00:00Z");
    let pay_id = format!("{plan_id}-settle");
    post_transfer(
        book,
        &pay_id,
        &issued_at,
        &from,
        &loan,
        remaining,
        &currency,
        &currency,
        None,
        occurred_on,
        &label,
    )?;
    stamp_plan_transaction(book, &format!("tx-{pay_id}"), plan_id, "")?;
    if fee_minor > 0 {
        let fee_id = format!("{plan_id}-settle-fee");
        post_entry(
            book,
            &fee_id,
            &issued_at,
            "expense",
            &from,
            &map_string(&plan, "category_id").unwrap_or_default(),
            fee_minor,
            &currency,
            occurred_on,
            &format!("提前还款费用 · {label}"),
            &EntryExtras::default(),
        )?;
        stamp_plan_transaction(book, &format!("tx-{fee_id}"), plan_id, "")?;
    }
    plan.insert("settled_on", occurred_on)
        .map_err(|error| error.to_string())?;
    plan.insert("end_on", occurred_on)
        .map_err(|error| error.to_string())?;
    plan.insert("rev", json!(map_int(&plan, "rev") + 1))
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) struct LoanTerms {
    pub(super) principal: i64,
    pub(super) periods: i64,
    pub(super) method: String,
    pub(super) start_on: String,
    pub(super) base_rate: i64,
    pub(super) revisions: Vec<RateRevision>,
}

fn loan_terms_of(plan: &LoroMap) -> LoanTerms {
    LoanTerms {
        principal: map_int(plan, "amount_minor"),
        periods: map_int(plan, "periods"),
        method: map_string(plan, "loan_method").unwrap_or_else(|| "annuity".into()),
        start_on: map_string(plan, "start_on").unwrap_or_default(),
        base_rate: map_int(plan, "annual_rate_bps"),
        revisions: rate_revisions_of(plan),
    }
}

pub(super) fn loan_terms_value(plan: &LoroMapValue) -> LoanTerms {
    LoanTerms {
        principal: int_of(Some(plan), "amount_minor"),
        periods: int_of(Some(plan), "periods"),
        method: string_of(Some(plan), "loan_method").unwrap_or_else(|| "annuity".into()),
        start_on: string_of(Some(plan), "start_on").unwrap_or_default(),
        base_rate: int_of(Some(plan), "annual_rate_bps"),
        revisions: parse_rate_revisions(string_of(Some(plan), "rate_revisions")),
    }
}

pub(super) fn loan_schedule(plan: &LoroMap) -> Vec<LoanPayment> {
    loan_schedule_from(&loan_terms_of(plan))
}

pub(super) fn loan_schedule_from(terms: &LoanTerms) -> Vec<LoanPayment> {
    let principal = terms.principal;
    let periods = terms.periods;
    let method = terms.method.as_str();
    let start_on = terms.start_on.as_str();
    let base_rate = terms.base_rate;
    let revisions = &terms.revisions;
    let dates = plan::installment_dates(start_on, periods);
    let mut balance = principal;
    let mut payment = 0i64;
    let mut out = Vec::new();
    for (sequence, day) in dates {
        let period = sequence + 1;
        let rate = revisions
            .iter()
            .filter(|item| item.from_period <= period)
            .last()
            .map(|item| item.annual_rate_bps)
            .unwrap_or(base_rate);
        let revised = sequence == 0 || revisions.iter().any(|item| item.from_period == period);
        if method == "annuity" && revised {
            payment = annuity_payment(balance, rate, periods - sequence);
        }
        let interest = monthly_interest(balance, rate);
        let principal_part = if method == "equal_principal" {
            period_share(principal, periods, sequence)
        } else if sequence == periods - 1 {
            balance
        } else {
            (payment - interest).clamp(0, balance)
        };
        let principal_part = principal_part.min(balance);
        balance -= principal_part;
        out.push(LoanPayment {
            sequence,
            scheduled_on: day,
            payment_minor: principal_part + interest,
            principal_minor: principal_part,
            interest_minor: interest,
            balance_minor: balance,
            annual_rate_bps: rate,
            status: "planned".into(),
        });
    }
    out
}

fn monthly_interest(balance: i64, annual_rate_bps: i64) -> i64 {
    ((balance as i128 * annual_rate_bps as i128 + 60_000) / 120_000) as i64
}

/// The smallest constant payment that clears `balance` in `periods` at the
/// given monthly rate, using integer minor units throughout.
fn annuity_payment(balance: i64, annual_rate_bps: i64, periods: i64) -> i64 {
    if balance <= 0 || periods <= 0 {
        return 0;
    }
    if annual_rate_bps == 0 {
        return (balance + periods - 1) / periods;
    }
    let mut low = 1i64;
    let mut high = balance + monthly_interest(balance, annual_rate_bps).saturating_mul(periods) + 1;
    while low < high {
        let mid = low + (high - low) / 2;
        if clears_balance(balance, mid, annual_rate_bps, periods) {
            high = mid;
        } else {
            low = mid + 1;
        }
    }
    low
}

fn clears_balance(mut balance: i64, payment: i64, annual_rate_bps: i64, periods: i64) -> bool {
    for _ in 0..periods {
        let interest = monthly_interest(balance, annual_rate_bps);
        if payment <= interest {
            return false;
        }
        let principal = payment - interest;
        if principal >= balance {
            return true;
        }
        balance -= principal;
    }
    balance <= 0
}

/// Posts one loan period: principal leaves the paying account for the loan
/// account, and interest is an expense of the paying account. The loan
/// account stays negative until the principal is fully repaid.
pub(super) fn post_loan_occurrence(
    book: &LoroMap,
    plan: &LoroMap,
    plan_id: &str,
    occurrence_id: &str,
    day: &str,
    sequence: i64,
) -> Result<String, String> {
    let schedule = loan_schedule(plan);
    let row = schedule
        .iter()
        .find(|row| row.sequence == sequence)
        .ok_or_else(|| format!("loan period {sequence} is not in the schedule"))?;
    let loan = map_string(plan, "account_id").unwrap_or_default();
    let from = map_string(plan, "to_account_id").unwrap_or_default();
    let currency = map_string(plan, "currency").unwrap_or_default();
    let category = map_string(plan, "category_id").unwrap_or_default();
    let description = map_string(plan, "description")
        .filter(|text| !text.trim().is_empty())
        .or_else(|| map_string(plan, "name"))
        .unwrap_or_default();
    let issued_at = format!("{day}T00:00:00Z");
    let mut primary = String::new();
    if row.principal_minor > 0 {
        let principal_id = format!("{occurrence_id}-principal");
        post_transfer(
            book,
            &principal_id,
            &issued_at,
            &from,
            &loan,
            row.principal_minor,
            &currency,
            &currency,
            None,
            day,
            &description,
        )?;
        let tx_id = format!("tx-{principal_id}");
        stamp_plan_transaction(book, &tx_id, plan_id, occurrence_id)?;
        primary = tx_id;
    }
    if row.interest_minor > 0 {
        let interest_id = format!("{occurrence_id}-interest");
        post_entry(
            book,
            &interest_id,
            &issued_at,
            "expense",
            &from,
            &category,
            row.interest_minor,
            &currency,
            day,
            &format!("贷款利息 · {description}"),
            &EntryExtras::default(),
        )?;
        let tx_id = format!("tx-{interest_id}");
        stamp_plan_transaction(book, &tx_id, plan_id, occurrence_id)?;
        if primary.is_empty() {
            primary = tx_id;
        }
    }
    if primary.is_empty() {
        return Err("the loan period has no amount".into());
    }
    Ok(primary)
}
