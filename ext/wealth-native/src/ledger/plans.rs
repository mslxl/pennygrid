//! Recurring and saving plans and their occurrences.

use super::*;

pub(super) fn stamp_plan_transaction(
    book: &LoroMap,
    tx_id: &str,
    plan_id: &str,
    occurrence_id: &str,
) -> Result<(), String> {
    let transaction = book
        .get("transactions")
        .and_then(ValueExt::map)
        .and_then(|transactions| transactions.get(tx_id))
        .and_then(ValueExt::map)
        .ok_or_else(|| format!("the transaction {tx_id} was not written"))?;
    transaction
        .insert("plan_id", plan_id)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("occurrence_id", occurrence_id)
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) struct SavingFields<'a> {
    pub(super) name: &'a str,
    pub(super) from_account_id: &'a str,
    pub(super) saving_account_id: &'a str,
    pub(super) amount_minor: i64,
    pub(super) currency: &'a str,
    pub(super) frequency: &'a str,
    pub(super) interval: i64,
    pub(super) start_on: &'a str,
    pub(super) end_on: &'a str,
    pub(super) goal_id: &'a str,
    pub(super) target_minor: i64,
    pub(super) target_on: &'a str,
    pub(super) description: &'a str,
    pub(super) auto_post: bool,
}

pub(super) fn create_saving_plan(
    book: &LoroMap,
    plan_id: &str,
    created_by: &str,
    fields: SavingFields,
) -> Result<(), String> {
    let name = fields.name.trim();
    if name.is_empty() {
        return Err("a saving plan needs a name".into());
    }
    require_account(book, fields.from_account_id)?;
    require_account(book, fields.saving_account_id)?;
    let saving_kind =
        map_string(&account_map(book, fields.saving_account_id)?, "kind").unwrap_or_default();
    if saving_kind != "saving" {
        return Err("the destination must be a saving account".into());
    }
    if fields.from_account_id == fields.saving_account_id {
        return Err("the source and saving accounts must differ".into());
    }
    if fields.amount_minor <= 0 {
        return Err("the amount must be greater than zero".into());
    }
    require_currency(book, fields.currency)?;
    if !plan::valid_frequency(fields.frequency) {
        return Err(format!("unknown frequency {}", fields.frequency));
    }
    if !(1..=366).contains(&fields.interval) {
        return Err("the interval must be between 1 and 366".into());
    }
    if plan::parse_day(fields.start_on).is_none() {
        return Err(format!("the start day {} is not a date", fields.start_on));
    }
    let end_on = fields.end_on.trim();
    if !end_on.is_empty() && (plan::parse_day(end_on).is_none() || end_on < fields.start_on) {
        return Err("the end day must be a date on or after the start day".into());
    }
    let target_on = fields.target_on.trim();
    if !target_on.is_empty() && plan::parse_day(target_on).is_none() {
        return Err(format!("the target day {target_on} is not a date"));
    }
    if fields.target_minor < 0 {
        return Err("the target must not be negative".into());
    }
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
        ("kind", "transfer"),
        ("plan_type", "saving"),
        ("account_id", fields.from_account_id),
        ("to_account_id", fields.saving_account_id),
        ("currency", fields.currency),
        ("description", fields.description.trim()),
        ("frequency", fields.frequency),
        ("start_on", fields.start_on.trim()),
        ("end_on", end_on),
        ("goal_id", fields.goal_id.trim()),
        ("target_on", target_on),
        ("paused_on", ""),
        ("skip_ranges", "[]"),
        ("created_by", created_by),
    ];
    for (key, value) in text {
        plan.insert(key, value).map_err(|error| error.to_string())?;
    }
    for (key, value) in [
        ("amount_minor", json!(fields.amount_minor)),
        ("target_minor", json!(fields.target_minor)),
        ("interval", json!(fields.interval)),
        ("auto_post", json!(fields.auto_post)),
        ("rev", json!(1)),
    ] {
        plan.insert(key, value).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) struct PlanFields<'a> {
    pub(super) name: &'a str,
    pub(super) kind: &'a str,
    pub(super) account_id: &'a str,
    pub(super) to_account_id: &'a str,
    pub(super) category_id: &'a str,
    pub(super) amount_minor: i64,
    pub(super) currency: &'a str,
    pub(super) description: &'a str,
    pub(super) frequency: &'a str,
    pub(super) interval: i64,
    pub(super) start_on: &'a str,
    pub(super) end_on: &'a str,
    pub(super) auto_post: bool,
    pub(super) payee: &'a str,
}

pub(super) fn create_plan(
    book: &LoroMap,
    plan_id: &str,
    created_by: &str,
    fields: PlanFields,
) -> Result<(), String> {
    let name = fields.name.trim();
    if name.is_empty() {
        return Err("a plan needs a name".into());
    }
    if fields.amount_minor <= 0 {
        return Err("the amount must be greater than zero".into());
    }
    require_account(book, fields.account_id)?;
    require_currency(book, fields.currency)?;
    match fields.kind {
        "expense" | "income" => {
            let kind = category_kind(book, fields.category_id)?;
            if kind != fields.kind {
                return Err(format!("the category is for {kind}, not {}", fields.kind));
            }
        }
        "transfer" if !fields.payee.trim().is_empty() => {
            return Err("only an expense or income has a payee or an event".into());
        }
        "transfer" => {
            require_account(book, fields.to_account_id)?;
            if fields.to_account_id == fields.account_id {
                return Err("a transfer plan needs two different accounts".into());
            }
        }
        other => return Err(format!("a plan cannot be {other}")),
    }
    if !plan::valid_frequency(fields.frequency) {
        return Err(format!("unknown frequency {}", fields.frequency));
    }
    if !(1..=366).contains(&fields.interval) {
        return Err("the interval must be between 1 and 366".into());
    }
    if plan::parse_day(fields.start_on).is_none() {
        return Err(format!("the start day {} is not a date", fields.start_on));
    }
    let end_on = fields.end_on.trim();
    if !end_on.is_empty() && (plan::parse_day(end_on).is_none() || end_on < fields.start_on) {
        return Err("the end day must be a date on or after the start day".into());
    }
    let payee = checked_payee(fields.payee)?;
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
        ("kind", fields.kind),
        ("account_id", fields.account_id),
        ("to_account_id", fields.to_account_id),
        ("category_id", fields.category_id),
        ("currency", fields.currency),
        ("description", fields.description.trim()),
        ("payee", payee),
        ("frequency", fields.frequency),
        ("start_on", fields.start_on.trim()),
        ("end_on", end_on),
        ("paused_on", ""),
        ("skip_ranges", "[]"),
        ("created_by", created_by),
    ];
    for (key, value) in text {
        plan.insert(key, value).map_err(|error| error.to_string())?;
    }
    for (key, value) in [
        ("amount_minor", json!(fields.amount_minor)),
        ("interval", json!(fields.interval)),
        ("auto_post", json!(fields.auto_post)),
        ("rev", json!(1)),
    ] {
        plan.insert(key, value).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn plan_map(book: &LoroMap, plan_id: &str) -> Result<LoroMap, String> {
    book.get("plans")
        .and_then(ValueExt::map)
        .and_then(|plans| plans.get(plan_id))
        .and_then(ValueExt::map)
        .ok_or_else(|| format!("plan {plan_id} does not exist"))
}

fn skip_ranges_of(plan: &LoroMap) -> Vec<String> {
    map_string(plan, "skip_ranges")
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Pausing stops new occurrences from coming due. Resuming without catch-up
/// records the paused days as skipped, so they never come due.
pub(super) fn set_plan_paused(
    book: &LoroMap,
    plan_id: &str,
    paused: bool,
    on: &str,
    catch_up: bool,
) -> Result<(), String> {
    let plan = plan_map(book, plan_id)?;
    if plan::parse_day(on).is_none() {
        return Err(format!("{on} is not a date"));
    }
    let paused_on = map_string(&plan, "paused_on").unwrap_or_default();
    if paused {
        if paused_on.is_empty() {
            plan.insert("paused_on", on)
                .map_err(|error| error.to_string())?;
        }
        return Ok(());
    }
    if paused_on.is_empty() {
        return Ok(());
    }
    if !catch_up && paused_on.as_str() < on {
        let mut ranges = skip_ranges_of(&plan);
        ranges.push(format!("{paused_on}|{on}"));
        plan.insert(
            "skip_ranges",
            serde_json::to_string(&ranges).map_err(|error| error.to_string())?,
        )
        .map_err(|error| error.to_string())?;
    }
    plan.insert("paused_on", "")
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Posts or skips occurrences. Every device derives the same occurrence id
/// and transaction id, so materializing twice is a no-op. When two devices
/// disagree, a post beats a skip whatever order they arrive in, so replicas
/// converge on the same transaction; the occurrence keeps a conflict mark.
pub(super) fn materialize_occurrences(
    book: &LoroMap,
    device_id: &str,
    plan_id: &str,
    plan_rev: i64,
    items: &[OccurrenceAction],
) -> Result<(), String> {
    let plan = plan_map(book, plan_id)?;
    let rev = map_int(&plan, "rev");
    if plan_rev < 1 || plan_rev > rev {
        return Err(format!("plan {plan_id} has no revision {plan_rev}"));
    }
    if items.is_empty() {
        return Err("no occurrences to materialize".into());
    }
    let start_on = map_string(&plan, "start_on").unwrap_or_default();
    let end_on = map_string(&plan, "end_on").unwrap_or_default();
    let frequency = map_string(&plan, "frequency").unwrap_or_default();
    let interval = map_int(&plan, "interval");
    let plan_type = map_string(&plan, "plan_type").unwrap_or_else(|| "recurring".into());
    if plan_type == "loan"
        && !map_string(&plan, "settled_on")
            .unwrap_or_default()
            .is_empty()
    {
        return Err("the loan is already settled".into());
    }
    let occurrences = book
        .ensure_mergeable_map("occurrences")
        .map_err(|error| error.to_string())?;
    for item in items {
        if !matches!(item.action.as_str(), "post" | "skip") {
            return Err(format!("unknown occurrence action {}", item.action));
        }
        let day = item.scheduled_on.trim();
        let sequence = if matches!(plan_type.as_str(), "installment" | "loan") {
            plan::installment_sequence(&start_on, map_int(&plan, "periods"), day)
        } else {
            plan::sequence_of(&start_on, &end_on, &frequency, interval, day)
        }
        .ok_or_else(|| format!("{day} is not an occurrence of plan {plan_id}"))?;
        let id = plan::occurrence_id(plan_id, sequence, day);
        let existing = occurrences.get(&id).and_then(ValueExt::map);
        let status = existing
            .as_ref()
            .and_then(|occurrence| map_string(occurrence, "status"))
            .unwrap_or_default();
        let occurrence = occurrences
            .ensure_mergeable_map(&id)
            .map_err(|error| error.to_string())?;
        match (status.as_str(), item.action.as_str()) {
            ("posted", "post") | ("skipped", "skip") => {
                // The same decision from another device: keep the smallest
                // device id so the record does not depend on arrival order.
                let by = map_string(&occurrence, "materialized_by").unwrap_or_default();
                if device_id < by.as_str() {
                    occurrence
                        .insert("materialized_by", device_id)
                        .map_err(|error| error.to_string())?;
                }
                continue;
            }
            ("posted", "skip") => {
                occurrence
                    .insert("conflict", json!(true))
                    .map_err(|error| error.to_string())?;
                continue;
            }
            ("skipped", "post") => {
                occurrence
                    .insert("conflict", json!(true))
                    .map_err(|error| error.to_string())?;
            }
            _ => {}
        }
        let tx_id = if item.action == "post" {
            post_occurrence(book, &plan, plan_id, &id, day, sequence)?
        } else {
            String::new()
        };
        for (key, value) in [
            ("plan_id", plan_id),
            ("scheduled_on", day),
            (
                "status",
                if item.action == "post" {
                    "posted"
                } else {
                    "skipped"
                },
            ),
            ("transaction_id", tx_id.as_str()),
            ("materialized_by", device_id),
        ] {
            occurrence
                .insert(key, value)
                .map_err(|error| error.to_string())?;
        }
        if item.action == "skip" {
            // Kept apart from the status, which a device that posts the same
            // occurrence at the same time may win.
            occurrence
                .insert("skipped_by", device_id)
                .map_err(|error| error.to_string())?;
        }
        for (key, value) in [("plan_rev", json!(plan_rev)), ("sequence", json!(sequence))] {
            occurrence
                .insert(key, value)
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// Writes the occurrence's transaction with deterministic content: its id and
/// time come from the occurrence, not from the device that posts it. Returns
/// the transaction id that best represents the occurrence.
fn post_occurrence(
    book: &LoroMap,
    plan: &LoroMap,
    plan_id: &str,
    occurrence_id: &str,
    day: &str,
    sequence: i64,
) -> Result<String, String> {
    match map_string(plan, "plan_type").as_deref() {
        Some("installment") => {
            return post_installment_occurrence(book, plan, plan_id, occurrence_id, day, sequence);
        }
        Some("loan") => {
            return post_loan_occurrence(book, plan, plan_id, occurrence_id, day, sequence);
        }
        _ => {}
    }
    let tx_id = format!("tx-{occurrence_id}");
    let exists = book
        .get("transactions")
        .and_then(ValueExt::map)
        .is_some_and(|transactions| transactions.get(&tx_id).is_some());
    if !exists {
        let issued_at = format!("{day}T00:00:00Z");
        let kind = map_string(plan, "kind").unwrap_or_default();
        let account_id = map_string(plan, "account_id").unwrap_or_default();
        let amount = map_int(plan, "amount_minor");
        let currency = map_string(plan, "currency").unwrap_or_default();
        let description = map_string(plan, "description")
            .filter(|text| !text.trim().is_empty())
            .or_else(|| map_string(plan, "name"))
            .unwrap_or_default();
        if kind == "transfer" {
            post_transfer(
                book,
                occurrence_id,
                &issued_at,
                &account_id,
                &map_string(plan, "to_account_id").unwrap_or_default(),
                amount,
                &currency,
                &currency,
                None,
                day,
                &description,
            )?;
        } else {
            post_entry(
                book,
                occurrence_id,
                &issued_at,
                &kind,
                &account_id,
                &map_string(plan, "category_id").unwrap_or_default(),
                amount,
                &currency,
                day,
                &description,
                &EntryExtras {
                    payee: map_string(plan, "payee").unwrap_or_default(),
                    ..EntryExtras::default()
                },
            )?;
        }
    }
    stamp_plan_transaction(book, &tx_id, plan_id, occurrence_id)?;
    Ok(tx_id)
}

pub(super) fn read_plans(
    book: &LoroMapValue,
    currencies: Option<&LoroMapValue>,
    balances: &BTreeMap<(String, String), i64>,
    base_scale: i64,
) -> Vec<Plan> {
    let Some(plans) = book.get("plans").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let occurrences = book.get("occurrences").and_then(LoroValue::as_map);
    let accounts = book.get("accounts").and_then(LoroValue::as_map);
    let categories = book.get("categories").and_then(LoroValue::as_map);
    let name_in = |map: Option<&LoroMapValue>, id: &str| {
        map.and_then(|map| map.get(id))
            .and_then(LoroValue::as_map)
            .and_then(|item| string_of(Some(item), "name"))
            .unwrap_or_default()
    };
    let mut out: Vec<Plan> = plans
        .iter()
        .filter_map(|(id, value)| {
            let map = value.as_map()?;
            let (mut posted, mut skipped, mut conflicts) = (0, 0, 0);
            let mut last_on = String::new();
            for occurrence in occurrences.into_iter().flat_map(|map| map.values()) {
                let occurrence = occurrence.as_map();
                if string_of(occurrence, "plan_id").as_deref() != Some(id.as_str()) {
                    continue;
                }
                match string_of(occurrence, "status").as_deref() {
                    Some("posted") => posted += 1,
                    Some("skipped") => skipped += 1,
                    _ => {}
                }
                if bool_of(occurrence, "conflict") {
                    conflicts += 1;
                }
                let day = string_of(occurrence, "scheduled_on").unwrap_or_default();
                if day > last_on {
                    last_on = day;
                }
            }
            let account_id = string_of(Some(map), "account_id").unwrap_or_default();
            let to_account_id = string_of(Some(map), "to_account_id").unwrap_or_default();
            let category_id = string_of(Some(map), "category_id").unwrap_or_default();
            let currency = string_of(Some(map), "currency").unwrap_or_default();
            let plan_type = string_of(Some(map), "plan_type").unwrap_or_else(|| "recurring".into());
            let rate_revisions = parse_rate_revisions(string_of(Some(map), "rate_revisions"))
                .into_iter()
                .map(|item| LoanRateRevision {
                    from_period: item.from_period,
                    annual_rate_bps: item.annual_rate_bps,
                })
                .collect();
            let mut schedule = if plan_type == "loan" {
                loan_schedule_from(&loan_terms_value(map))
            } else {
                Vec::new()
            };
            for payment in &mut schedule {
                let occurrence_id =
                    plan::occurrence_id(id, payment.sequence, &payment.scheduled_on);
                if let Some(occurrence) = occurrences
                    .and_then(|values| values.get(&occurrence_id))
                    .and_then(LoroValue::as_map)
                {
                    payment.status =
                        string_of(Some(occurrence), "status").unwrap_or_else(|| "planned".into());
                }
            }
            let saved_minor = if plan_type == "saving" {
                balances
                    .get(&(to_account_id.clone(), currency.clone()))
                    .copied()
                    .unwrap_or(0)
            } else {
                0
            };
            Some(Plan {
                id: id.clone(),
                name: string_of(Some(map), "name").unwrap_or_default(),
                kind: string_of(Some(map), "kind").unwrap_or_default(),
                account_name: name_in(accounts, &account_id),
                account_id,
                to_account_name: name_in(accounts, &to_account_id),
                to_account_id,
                category_name: name_in(categories, &category_id),
                category_id,
                amount_minor: int_of(Some(map), "amount_minor"),
                scale: currency_scale(currencies, &currency).unwrap_or(base_scale),
                currency,
                description: string_of(Some(map), "description").unwrap_or_default(),
                payee: string_of(Some(map), "payee").unwrap_or_default(),
                frequency: string_of(Some(map), "frequency").unwrap_or_default(),
                interval: int_of(Some(map), "interval").max(1),
                start_on: string_of(Some(map), "start_on").unwrap_or_default(),
                end_on: string_of(Some(map), "end_on").unwrap_or_default(),
                auto_post: bool_of(Some(map), "auto_post"),
                paused_on: string_of(Some(map), "paused_on").unwrap_or_default(),
                rev: int_of(Some(map), "rev"),
                posted_count: posted,
                skipped_count: skipped,
                conflict_count: conflicts,
                last_on,
                plan_type,
                installment_kind: string_of(Some(map), "installment_kind").unwrap_or_default(),
                periods: int_of(Some(map), "periods"),
                fee_minor: int_of(Some(map), "fee_minor"),
                fee_mode: string_of(Some(map), "fee_mode").unwrap_or_default(),
                purchase_on: string_of(Some(map), "purchase_on").unwrap_or_default(),
                loan_method: string_of(Some(map), "loan_method").unwrap_or_default(),
                annual_rate_bps: int_of(Some(map), "annual_rate_bps"),
                rate_revisions,
                loan_schedule: schedule,
                settled_on: string_of(Some(map), "settled_on").unwrap_or_default(),
                target_minor: int_of(Some(map), "target_minor"),
                target_on: string_of(Some(map), "target_on").unwrap_or_default(),
                saved_minor,
                goal_id: string_of(Some(map), "goal_id").unwrap_or_default(),
            })
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.id.cmp(&b.id)));
    out
}

/// Above this many due auto-post occurrences, catching up waits for review
/// instead of posting everything at once.
const CATCH_UP_LIMIT: usize = 100;

/// Every due, unmaterialized occurrence of the active book through `today`,
/// oldest first, with whether its plan posts automatically.
pub(super) fn due_occurrences(book: &LoroMap, today: &str) -> Vec<(PlanOccurrence, bool, i64)> {
    let mut due = scheduled_occurrences(book, today);
    due.retain(|(occurrence, _, _)| occurrence.status == "planned");
    due
}

/// Every occurrence through `through`, oldest first: those already posted or
/// skipped, and those planned while their plan runs.
pub(super) fn scheduled_occurrences(book: &LoroMap, through: &str) -> Vec<(PlanOccurrence, bool, i64)> {
    let Some(plans) = book.get("plans").and_then(ValueExt::map) else {
        return Vec::new();
    };
    let occurrences = book.get("occurrences").and_then(ValueExt::map);
    let mut out = Vec::new();
    for key in plans.keys() {
        let plan_id = key.to_string();
        let Some(plan) = plans.get(&plan_id).and_then(ValueExt::map) else {
            continue;
        };
        let paused_on = map_string(&plan, "paused_on").unwrap_or_default();
        let ranges = skip_ranges_of(&plan);
        let currency = map_string(&plan, "currency").unwrap_or_default();
        let scale = currency_scale_in(book, &currency);
        let plan_type = map_string(&plan, "plan_type").unwrap_or_else(|| "recurring".into());
        let settled = plan_type == "loan"
            && !map_string(&plan, "settled_on")
                .unwrap_or_default()
                .is_empty();
        let start_on = map_string(&plan, "start_on").unwrap_or_default();
        let schedule = if matches!(plan_type.as_str(), "installment" | "loan") {
            plan::installment_dates(&start_on, map_int(&plan, "periods"))
        } else {
            plan::occurrences(
                &start_on,
                &map_string(&plan, "end_on").unwrap_or_default(),
                &map_string(&plan, "frequency").unwrap_or_default(),
                map_int(&plan, "interval"),
                through,
            )
        };
        let periods = map_int(&plan, "periods");
        let principal = map_int(&plan, "amount_minor");
        let fee_minor = map_int(&plan, "fee_minor");
        let fee_mode = map_string(&plan, "fee_mode").unwrap_or_else(|| "spread".into());
        let loan_payments = if plan_type == "loan" {
            loan_schedule(&plan)
        } else {
            Vec::new()
        };
        for (sequence, day) in schedule {
            if day.as_str() > through {
                continue;
            }
            let id = plan::occurrence_id(&plan_id, sequence, &day);
            let status = occurrences
                .as_ref()
                .and_then(|occurrences| occurrences.get(&id))
                .and_then(ValueExt::map)
                .map_or_else(|| "planned".into(), |occurrence| map_string(&occurrence, "status").unwrap_or_default());
            let stopped = settled
                || (!paused_on.is_empty() && day >= paused_on)
                || plan::in_ranges(&ranges, &day);
            if status == "planned" && stopped {
                continue;
            }
            let amount_minor = if plan_type == "installment" {
                period_share(principal, periods, sequence)
                    + fee_share(fee_minor, periods, sequence, &fee_mode)
            } else if plan_type == "loan" {
                loan_payments
                    .get(sequence as usize)
                    .map(|row| row.payment_minor)
                    .unwrap_or(0)
            } else {
                principal
            };
            out.push((
                PlanOccurrence {
                    id,
                    plan_id: plan_id.clone(),
                    plan_name: map_string(&plan, "name").unwrap_or_default(),
                    scheduled_on: day,
                    kind: map_string(&plan, "kind").unwrap_or_default(),
                    amount_minor,
                    currency: currency.clone(),
                    scale,
                    status,
                },
                map_bool(&plan, "auto_post"),
                map_int(&plan, "rev"),
            ));
        }
    }
    out.sort_by(|a, b| {
        a.0.scheduled_on
            .cmp(&b.0.scheduled_on)
            .then_with(|| a.0.plan_id.cmp(&b.0.plan_id))
    });
    out
}

/// One signed `materialize_occurrences` command per plan.
fn materialize_on_ledger(
    store: &mut Ledger,
    groups: BTreeMap<String, (i64, Vec<String>)>,
    action: &str,
) -> Result<(), String> {
    let book_id = store.book_id.clone();
    let device = store.active_device()?.id;
    for (plan_id, (rev, days)) in groups {
        let command_id = format!(
            "mat-{}",
            &import_hash(&[
                &plan_id,
                &days.join(","),
                action,
                &device,
                &(nsh_core::time::unix_ms() as i64).to_string(),
            ])[..20]
        );
        let items: Vec<Value> = days
            .iter()
            .map(|day| json!({ "scheduled_on": day, "action": action }))
            .collect();
        store.dispatch_in_book(
            &book_id,
            &command_id,
            json!({
                "type": "materialize_occurrences",
                "plan_id": plan_id,
                "plan_rev": rev,
                "items": items,
            }),
        )?;
    }
    Ok(())
}

pub(super) fn plan_due_on(store: &mut Ledger, today: &str) -> Result<PlanDue, String> {
    require_date(today)?;
    if plan::parse_day(today).is_none() {
        return Err(format!("{today} is not a date"));
    }
    let role = store.snapshot()?.acl.role;
    let writable = matches!(role.as_str(), ROLE_OWNER | ROLE_EDITOR);
    let due = due_occurrences(&store.book.get_map(BOOK_ROOT), today);
    let auto: Vec<&(PlanOccurrence, bool, i64)> = due.iter().filter(|item| item.1).collect();
    let mut auto_posted = 0i64;
    if writable && !auto.is_empty() && auto.len() <= CATCH_UP_LIMIT {
        let mut groups: BTreeMap<String, (i64, Vec<String>)> = BTreeMap::new();
        for (occurrence, _, rev) in &auto {
            groups
                .entry(occurrence.plan_id.clone())
                .or_insert_with(|| (*rev, Vec::new()))
                .1
                .push(occurrence.scheduled_on.clone());
        }
        materialize_on_ledger(store, groups, "post")?;
        auto_posted = auto.len() as i64;
    }
    let review: Vec<PlanOccurrence> = due
        .into_iter()
        .filter(|item| !(item.1 && auto_posted > 0))
        .map(|item| item.0)
        .collect();
    let review_count = review.len() as i64;
    let message = match (auto_posted, review_count) {
        (0, 0) => "没有到期的周期记账".to_string(),
        (posted, 0) => format!("已自动记账 {posted} 笔"),
        (0, waiting) => format!("{waiting} 笔周期记账等待确认"),
        (posted, waiting) => format!("已自动记账 {posted} 笔；{waiting} 笔等待确认"),
    };
    Ok(PlanDue {
        auto_posted,
        review_count,
        review: review.into_iter().take(500).collect(),
        message,
        snapshot: store.snapshot()?,
    })
}

pub(crate) fn plan_due(today: &str) -> Result<PlanDue, String> {
    plan_due_on(&mut store(), today)
}

/// The active book's plan occurrences from `from` through `to`, oldest first.
pub(crate) fn plan_schedule(from: &str, to: &str) -> Result<Vec<PlanOccurrence>, String> {
    require_date(from)?;
    require_date(to)?;
    Ok(scheduled_occurrences(&store().book.get_map(BOOK_ROOT), to)
        .into_iter()
        .map(|(occurrence, _, _)| occurrence)
        .filter(|occurrence| occurrence.scheduled_on.as_str() >= from)
        .collect())
}

pub(super) fn plan_resolve_on(store: &mut Ledger, items_json: &str, action: &str) -> Result<Snapshot, String> {
    if !matches!(action, "post" | "skip") {
        return Err("action must be post or skip".into());
    }
    let items: Vec<Value> =
        serde_json::from_str(items_json).map_err(|error| format!("invalid items: {error}"))?;
    let book = store.book.get_map(BOOK_ROOT);
    let mut groups: BTreeMap<String, (i64, Vec<String>)> = BTreeMap::new();
    for item in &items {
        let plan_id = string_of_value(item, "planId");
        let day = string_of_value(item, "scheduledOn");
        let rev = map_int(&plan_map(&book, &plan_id)?, "rev");
        groups
            .entry(plan_id)
            .or_insert_with(|| (rev, Vec::new()))
            .1
            .push(day);
    }
    if groups.is_empty() {
        return Err("没有选择要处理的周期记账".into());
    }
    materialize_on_ledger(store, groups, action)?;
    store.snapshot()
}

pub(crate) fn plan_resolve(items_json: &str, action: &str) -> Result<Snapshot, String> {
    plan_resolve_on(&mut store(), items_json, action)
}
