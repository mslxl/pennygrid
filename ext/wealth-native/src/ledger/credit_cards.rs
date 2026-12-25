//! Credit card settings, bills and installments.

use super::*;

/// Creates the accounts and categories an import needs, then posts each row.
/// A row that fails is left out; the commit report checks which deterministic
/// transaction ids exist afterwards, so a failure is visible, never silent.

pub(super) fn configure_credit_card(
    book: &LoroMap,
    account_id: &str,
    statement_day: i64,
    due_day: i64,
    grace_days: i64,
) -> Result<(), String> {
    let account = account_map(book, account_id)?;
    if map_string(&account, "kind").as_deref() != Some("credit") {
        return Err("only a credit card has a statement day".into());
    }
    if !(1..=31).contains(&statement_day) {
        return Err("the statement day must be between 1 and 31".into());
    }
    if !(1..=31).contains(&due_day) {
        return Err("the due day must be between 1 and 31".into());
    }
    if !(0..=30).contains(&grace_days) {
        return Err("the grace period must be between 0 and 30 days".into());
    }
    account
        .insert("statement_day", json!(statement_day))
        .map_err(|error| error.to_string())?;
    account
        .insert("due_day", json!(due_day))
        .map_err(|error| error.to_string())?;
    account
        .insert("grace_days", json!(grace_days))
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Splits `total` into `periods` payments. The first payment carries the
/// remainder, so the shares always add back to `total`.
pub(super) fn period_share(total: i64, periods: i64, sequence: i64) -> i64 {
    if periods <= 0 || sequence < 0 || sequence >= periods {
        return 0;
    }
    let base = total / periods;
    if sequence == 0 {
        base + total % periods
    } else {
        base
    }
}

pub(super) fn fee_share(fee_minor: i64, periods: i64, sequence: i64, fee_mode: &str) -> i64 {
    if fee_mode == "first" {
        if sequence == 0 { fee_minor } else { 0 }
    } else {
        period_share(fee_minor, periods, sequence)
    }
}

pub(super) struct InstallmentFields<'a> {
    pub(super) name: &'a str,
    pub(super) installment_kind: &'a str,
    pub(super) account_id: &'a str,
    pub(super) from_account_id: &'a str,
    pub(super) category_id: &'a str,
    pub(super) fee_category_id: &'a str,
    pub(super) principal_minor: i64,
    pub(super) periods: i64,
    pub(super) fee_minor: i64,
    pub(super) fee_mode: &'a str,
    pub(super) currency: &'a str,
    pub(super) purchase_on: &'a str,
    pub(super) start_on: &'a str,
    pub(super) description: &'a str,
    pub(super) auto_post: bool,
}

/// Creates an installment plan. A merchant installment posts the purchase on
/// the credit card at once; a bill installment does not, because that purchase
/// is already in the ledger. Both then repay principal + fee over the periods.
pub(super) fn create_installment(
    book: &LoroMap,
    plan_id: &str,
    created_by: &str,
    fields: InstallmentFields,
) -> Result<(), String> {
    let name = fields.name.trim();
    if name.is_empty() {
        return Err("an installment needs a name".into());
    }
    if !matches!(fields.installment_kind, "merchant" | "bill") {
        return Err(format!(
            "unknown installment kind {}",
            fields.installment_kind
        ));
    }
    let card = account_map(book, fields.account_id)?;
    if map_string(&card, "kind").as_deref() != Some("credit") {
        return Err("an installment must be charged to a credit card".into());
    }
    require_account(book, fields.from_account_id)?;
    if fields.from_account_id == fields.account_id {
        return Err("the paying account must differ from the credit card".into());
    }
    require_currency(book, fields.currency)?;
    if fields.principal_minor <= 0 {
        return Err("the principal must be greater than zero".into());
    }
    if !(1..=120).contains(&fields.periods) {
        return Err("the periods must be between 1 and 120".into());
    }
    if fields.fee_minor < 0 {
        return Err("the fee cannot be negative".into());
    }
    if !matches!(fields.fee_mode, "spread" | "first") {
        return Err(format!("unknown fee mode {}", fields.fee_mode));
    }
    if plan::parse_day(fields.start_on).is_none() {
        return Err(format!("the start day {} is not a date", fields.start_on));
    }
    let purchase_on = fields.purchase_on.trim();
    if fields.installment_kind == "merchant" && plan::parse_day(purchase_on).is_none() {
        return Err("a merchant installment needs a purchase day".into());
    }
    let mut category_id = fields.category_id.trim().to_string();
    if fields.installment_kind == "merchant" {
        if category_id.is_empty() {
            return Err("a merchant installment needs a category".into());
        }
        if category_kind(book, &category_id)? != "expense" {
            return Err("the purchase category must be an expense category".into());
        }
    } else {
        category_id.clear();
    }
    let fee_category_id = if fields.fee_minor > 0 {
        let id = if fields.fee_category_id.trim().is_empty() {
            "cat-other-expense"
        } else {
            fields.fee_category_id.trim()
        };
        if category_kind(book, id)? != "expense" {
            return Err("the fee category must be an expense category".into());
        }
        id.to_string()
    } else {
        String::new()
    };
    let schedule = plan::installment_dates(fields.start_on, fields.periods);
    let end_on = schedule
        .last()
        .map(|(_, day)| day.clone())
        .unwrap_or_default();
    let plans = book
        .ensure_mergeable_map("plans")
        .map_err(|error| error.to_string())?;
    if plans.get(plan_id).is_some() {
        return Err("the installment already exists".into());
    }
    let plan = plans
        .ensure_mergeable_map(plan_id)
        .map_err(|error| error.to_string())?;
    for (key, value) in [
        ("name", name),
        ("kind", "installment"),
        ("plan_type", "installment"),
        ("installment_kind", fields.installment_kind),
        ("account_id", fields.account_id),
        ("to_account_id", fields.from_account_id),
        ("category_id", category_id.as_str()),
        ("fee_category_id", fee_category_id.as_str()),
        ("currency", fields.currency),
        ("description", fields.description.trim()),
        ("frequency", "monthly"),
        ("start_on", fields.start_on),
        ("end_on", end_on.as_str()),
        ("purchase_on", purchase_on),
        ("fee_mode", fields.fee_mode),
        ("paused_on", ""),
        ("skip_ranges", "[]"),
        ("created_by", created_by),
    ] {
        plan.insert(key, value).map_err(|error| error.to_string())?;
    }
    for (key, value) in [
        ("amount_minor", json!(fields.principal_minor)),
        ("periods", json!(fields.periods)),
        ("fee_minor", json!(fields.fee_minor)),
        ("interval", json!(1)),
        ("auto_post", json!(fields.auto_post)),
        ("rev", json!(1)),
    ] {
        plan.insert(key, value).map_err(|error| error.to_string())?;
    }
    if fields.installment_kind == "merchant" {
        let description = fields.description.trim();
        let description = if description.is_empty() {
            name
        } else {
            description
        };
        let command_id = format!("{plan_id}-purchase");
        post_entry(
            book,
            &command_id,
            &format!("{purchase_on}T00:00:00Z"),
            "expense",
            fields.account_id,
            &category_id,
            fields.principal_minor,
            fields.currency,
            purchase_on,
            description,
            &EntryExtras::default(),
        )?;
        stamp_plan_transaction(book, &format!("tx-{command_id}"), plan_id, "")?;
    }
    Ok(())
}

/// Posts one installment period: a transfer from the paying account to the
/// card for principal + fee, plus the fee as an expense on the card. The fee
/// expense raises the card balance and the transfer clears it in the same
/// period, so a settled installment leaves the card at zero without counting
/// the principal as spending twice.
pub(super) fn post_installment_occurrence(
    book: &LoroMap,
    plan: &LoroMap,
    plan_id: &str,
    occurrence_id: &str,
    day: &str,
    sequence: i64,
) -> Result<String, String> {
    let principal = map_int(plan, "amount_minor");
    let periods = map_int(plan, "periods");
    let fee_minor = map_int(plan, "fee_minor");
    let fee_mode = map_string(plan, "fee_mode").unwrap_or_else(|| "spread".into());
    let principal_share = period_share(principal, periods, sequence);
    let fee_share = fee_share(fee_minor, periods, sequence, &fee_mode);
    let card = map_string(plan, "account_id").unwrap_or_default();
    let from = map_string(plan, "to_account_id").unwrap_or_default();
    let currency = map_string(plan, "currency").unwrap_or_default();
    let description = map_string(plan, "description")
        .filter(|text| !text.trim().is_empty())
        .or_else(|| map_string(plan, "name"))
        .unwrap_or_default();
    let issued_at = format!("{day}T00:00:00Z");
    let payment = principal_share + fee_share;
    let mut primary = String::new();
    if payment > 0 {
        let pay_id = format!("{occurrence_id}-pay");
        post_transfer(
            book,
            &pay_id,
            &issued_at,
            &from,
            &card,
            payment,
            &currency,
            &currency,
            None,
            day,
            &description,
        )?;
        let tx_id = format!("tx-{pay_id}");
        stamp_plan_transaction(book, &tx_id, plan_id, occurrence_id)?;
        primary = tx_id;
    }
    if fee_share > 0 {
        let fee_id = format!("{occurrence_id}-fee");
        post_entry(
            book,
            &fee_id,
            &issued_at,
            "expense",
            &card,
            &map_string(plan, "fee_category_id").unwrap_or_else(|| "cat-other-expense".into()),
            fee_share,
            &currency,
            day,
            &format!("分期手续费 · {description}"),
            &EntryExtras::default(),
        )?;
        let tx_id = format!("tx-{fee_id}");
        stamp_plan_transaction(book, &tx_id, plan_id, occurrence_id)?;
        if primary.is_empty() {
            primary = tx_id;
        }
    }
    Ok(primary)
}

/// One account posting rolled up by transaction: enough to derive a card's
/// statement without reading every posting from every screen.
struct CardEntry {
    day: String,
    amount_minor: i64,
    primitive: String,
}

fn card_entries(book: &LoroMapValue, account_id: &str, currency: &str) -> Vec<CardEntry> {
    let Some(postings) = book.get("postings").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let mut amounts: BTreeMap<String, i64> = BTreeMap::new();
    for posting in postings.values() {
        let Some(map) = posting.as_map() else {
            continue;
        };
        if string_of(Some(map), "target_type").as_deref() != Some("account")
            || string_of(Some(map), "target_id").as_deref() != Some(account_id)
            || string_of(Some(map), "currency").as_deref() != Some(currency)
        {
            continue;
        }
        let Some(transaction_id) = string_of(Some(map), "transaction_id") else {
            continue;
        };
        *amounts.entry(transaction_id).or_insert(0) += int_of(Some(map), "amount_minor");
    }
    let Some(transactions) = book.get("transactions").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let mut out: Vec<CardEntry> = amounts
        .into_iter()
        .filter_map(|(transaction_id, amount_minor)| {
            let transaction = transactions.get(&transaction_id)?.as_map();
            Some(CardEntry {
                day: string_of(transaction, "occurred_on").unwrap_or_default(),
                amount_minor,
                primitive: string_of(transaction, "primitive").unwrap_or_default(),
            })
        })
        .collect();
    out.sort_by(|a, b| {
        a.day
            .cmp(&b.day)
            .then_with(|| a.amount_minor.cmp(&b.amount_minor))
    });
    out
}

/// The current statement of every credit card that has a statement day and a
/// due day configured, as of `today`. A statement is a derived view: nothing
/// is stored, so a late or edited transaction moves the figures with it.
pub(super) fn credit_card_bills_on(
    book: &LoroMapValue,
    currencies: Option<&LoroMapValue>,
    today: &str,
) -> Vec<CreditCardBill> {
    let Some(accounts) = book.get("accounts").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (id, value) in accounts.iter() {
        let map = value.as_map();
        if string_of(map, "kind").as_deref() != Some("credit") {
            continue;
        }
        let statement_day = int_of(map, "statement_day");
        let due_day = int_of(map, "due_day");
        if !(1..=31).contains(&statement_day) || !(1..=31).contains(&due_day) {
            continue;
        }
        let Some(statement_on) = plan::monthly_on_or_before(today, statement_day) else {
            continue;
        };
        let Some(previous_on) = plan::monthly_before(&statement_on, statement_day) else {
            continue;
        };
        let due_on = match plan::monthly_same(&statement_on, due_day) {
            Some(same) if same > statement_on => same,
            _ => plan::monthly_after(&statement_on, due_day).unwrap_or_default(),
        };
        let grace_until =
            plan::add_days(&due_on, int_of(map, "grace_days")).unwrap_or_else(|| due_on.clone());
        let currency = string_of(map, "primary_currency").unwrap_or_else(|| BASE_CURRENCY.into());
        let entries = card_entries(book, id, &currency);
        let in_cycle = |entry: &CardEntry| entry.day > previous_on && entry.day <= statement_on;
        let after_statement =
            |entry: &CardEntry| entry.day > statement_on && entry.day.as_str() <= today;
        let billed_minor = entries
            .iter()
            .filter(|entry| in_cycle(entry))
            .map(|entry| -entry.amount_minor)
            .sum::<i64>()
            .max(0);
        let unbilled_minor = entries
            .iter()
            .filter(|entry| after_statement(entry) && entry.amount_minor < 0)
            .map(|entry| -entry.amount_minor)
            .sum::<i64>();
        let paid_minor = entries
            .iter()
            .filter(|entry| {
                after_statement(entry) && entry.primitive == "transfer" && entry.amount_minor > 0
            })
            .map(|entry| entry.amount_minor)
            .sum::<i64>();
        let remaining_minor = (billed_minor - paid_minor).max(0);
        let balance_minor = entries.iter().map(|entry| entry.amount_minor).sum::<i64>();
        let status = if billed_minor <= 0 {
            "无账单"
        } else if remaining_minor <= 0 {
            "已还"
        } else if today > grace_until.as_str() {
            "已过宽限期"
        } else if today >= due_on.as_str() {
            "已到期"
        } else {
            "待还"
        };
        out.push(CreditCardBill {
            account_id: id.clone(),
            account_name: string_of(map, "name").unwrap_or_else(|| id.clone()),
            scale: currency_scale(currencies, &currency).unwrap_or(BASE_SCALE),
            currency,
            statement_on,
            due_on,
            grace_until,
            billed_minor,
            unbilled_minor,
            paid_minor,
            remaining_minor,
            balance_minor,
            status: status.into(),
        });
    }
    out.sort_by(|a, b| a.account_name.cmp(&b.account_name));
    out
}
