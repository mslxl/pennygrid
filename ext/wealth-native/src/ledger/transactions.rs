//! Entries, transfers, recoveries, reversals and edits.

use super::*;

pub(super) fn transaction_map(book: &LoroMap, id: &str) -> Result<LoroMap, String> {
    let transactions = book
        .get("transactions")
        .and_then(ValueExt::map)
        .ok_or("the book has no transactions")?;
    transactions
        .get(id)
        .and_then(ValueExt::map)
        .ok_or_else(|| format!("no transaction {id}"))
}

/// A transaction's postings, in a deterministic order. The key is the
/// posting's map key, so a reversal writes its mirrors in the same order.
pub(super) fn transaction_postings(
    book: &LoroMap,
    transaction_id: &str,
) -> Result<Vec<(String, LoroMap)>, String> {
    let postings = book
        .get("postings")
        .and_then(ValueExt::map)
        .ok_or("the book has no postings")?;
    let mut out = Vec::new();
    for key in postings.keys() {
        let key = key.to_string();
        let Some(posting) = postings.get(&key).and_then(ValueExt::map) else {
            continue;
        };
        if map_string(&posting, "transaction_id").as_deref() == Some(transaction_id) {
            out.push((key, posting));
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

fn transaction_amount(book: &LoroMap, transaction_id: &str) -> Result<i64, String> {
    let postings = transaction_postings(book, transaction_id)?;
    let mut amount = 0i64;
    for (_, posting) in &postings {
        if map_string(posting, "target_type").as_deref() == Some("account") {
            amount = amount.max(map_int(posting, "amount_minor").abs());
        }
    }
    if amount == 0 {
        for (_, posting) in &postings {
            amount = amount.max(map_int(posting, "amount_minor").abs());
        }
    }
    Ok(amount)
}

fn transaction_currency(book: &LoroMap, transaction_id: &str) -> Result<String, String> {
    let postings = transaction_postings(book, transaction_id)?;
    for (_, posting) in &postings {
        if let Some(currency) = map_string(posting, "currency") {
            if !currency.is_empty() {
                return Ok(currency);
            }
        }
    }
    Err("the transaction has no currency".into())
}

fn transaction_category(book: &LoroMap, transaction_id: &str) -> Result<String, String> {
    let postings = transaction_postings(book, transaction_id)?;
    for (_, posting) in &postings {
        if map_string(posting, "target_type").as_deref() == Some("category") {
            if let Some(id) = map_string(posting, "target_id") {
                if !id.is_empty() {
                    return Ok(id);
                }
            }
        }
    }
    Err("the transaction has no category posting".into())
}

/// Refunds and reimbursements that are still active (not reversed), summed by
/// the expense they point at: `(refunded, reimbursed)`.
fn recovery_totals(book: &LoroMap) -> BTreeMap<String, (i64, i64)> {
    let mut totals: BTreeMap<String, (i64, i64)> = BTreeMap::new();
    let Some(transactions) = book.get("transactions").and_then(ValueExt::map) else {
        return totals;
    };
    for id in transactions.keys() {
        let id = id.to_string();
        let Some(transaction) = transactions.get(&id).and_then(ValueExt::map) else {
            continue;
        };
        if !map_string(&transaction, "reversed_by")
            .unwrap_or_default()
            .is_empty()
        {
            continue;
        }
        let kind = map_string(&transaction, "recovery_kind").unwrap_or_default();
        let recovers = map_string(&transaction, "recovers").unwrap_or_default();
        if kind.is_empty() || recovers.is_empty() {
            continue;
        }
        // Money in another currency says how much of the expense it covers.
        let amount = match map_int(&transaction, "covers_minor") {
            0 => transaction_amount(book, &id).unwrap_or(0),
            covers => covers,
        };
        let entry = totals.entry(recovers).or_insert((0, 0));
        if kind == "refund" {
            entry.0 += amount;
        } else if kind == "reimbursement" {
            entry.1 += amount;
        }
    }
    totals
}

pub(super) fn require_date(value: &str) -> Result<(), String> {
    let date = value.trim();
    let bytes = date.as_bytes();
    let shaped = bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| index == 4 || index == 7 || byte.is_ascii_digit());
    if !shaped {
        return Err(format!(
            "the date must be written as YYYY-MM-DD, not {date}"
        ));
    }
    Ok(())
}

/// What an entry may carry besides its legs.
#[derive(Debug, Default, Deserialize)]
pub(super) struct EntryExtras {
    /// What a discount took off the price, in `discount_currency`;
    /// `amount_minor` is what was paid.
    #[serde(default)]
    pub(super) discount_minor: i64,
    /// The discount's currency; empty: the price's.
    #[serde(default)]
    pub(super) discount_currency: String,
    /// The price as the receipt shows it when it is not in the currency paid
    /// (1141 EGP paid from an SGD account), in minor units of
    /// `price_currency`. Empty: the price is in the currency paid, the amount
    /// paid plus the discount. Only the amount paid enters the ledger; the
    /// price is what the receipt said.
    #[serde(default)]
    pub(super) price_minor: i64,
    #[serde(default)]
    pub(super) price_currency: String,
    /// An expense to be reimbursed later.
    #[serde(default)]
    pub(super) reimbursable: bool,
    /// Reports leave the entry out of income and spending.
    #[serde(default)]
    pub(super) exclude_from_income_expense: bool,
    /// Budgets leave the expense out of what was spent.
    #[serde(default)]
    pub(super) exclude_from_budget: bool,
    /// Files of any type in the app's data directory (`attachments/…`):
    /// receipts, invoices as PDF or XML…
    #[serde(default)]
    pub(super) attachments: Vec<AttachmentInput>,
    /// Who was paid, or who paid; empty when not said.
    #[serde(default)]
    pub(super) payee: String,
    /// The event it belongs to, or empty.
    #[serde(default)]
    pub(super) event_id: String,
    /// What venues call the movements it records, so that a sync knows them
    /// again: a transfer between two venues has a name at each.
    #[serde(default)]
    pub(super) refs: Vec<String>,
    /// The time of day, `HH:MM`, of an entry whose command has no field for it.
    #[serde(default)]
    pub(super) at_time: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct AttachmentInput {
    pub(super) name: String,
    pub(super) file: String,
}

impl EntryExtras {
    /// `currency` is the one paid in.
    pub(super) fn validate(&self, book: &LoroMap, primitive: &str, currency: &str) -> Result<(), String> {
        if self.discount_minor < 0 {
            return Err("a discount cannot be negative".into());
        }
        if primitive != "expense" && self.reimbursable {
            return Err("only an expense is reimbursable".into());
        }
        check_exclusions(primitive, self.exclude_from_income_expense, self.exclude_from_budget)?;
        if !matches!(primitive, "expense" | "transfer" | "purchase") && self.discount_minor != 0 {
            return Err("only an expense, a transfer or a purchase has a discount".into());
        }
        // Their discount is always in the currency they pay in.
        if !matches!(primitive, "expense" | "income")
            && (self.price_minor != 0 || !self.price_currency.is_empty() || !self.discount_currency.is_empty())
        {
            return Err("only an expense or income has a price in another currency".into());
        }
        let price_currency = self.price_currency.trim();
        if price_currency.is_empty() {
            if self.price_minor != 0 {
                return Err("a price needs its currency".into());
            }
        } else {
            require_currency(book, price_currency)?;
            if self.price_minor <= 0 {
                return Err("the price must be greater than zero".into());
            }
        }
        let price_currency = if price_currency.is_empty() { currency } else { price_currency };
        let discount_currency = self.discount_currency.trim();
        if !discount_currency.is_empty() {
            require_currency(book, discount_currency)?;
            if discount_currency != currency && self.price_currency.trim().is_empty() {
                return Err("a discount in another currency than the one paid needs the price".into());
            }
        }
        let discount_currency = if discount_currency.is_empty() { price_currency } else { discount_currency };
        if self.price_minor > 0 && discount_currency == price_currency && self.discount_minor >= self.price_minor {
            return Err("the discount must be less than the price".into());
        }
        if !matches!(primitive, "expense" | "income") && !(self.payee.is_empty() && self.event_id.is_empty()) {
            return Err("only an expense or income has a payee or an event".into());
        }
        checked_payee(&self.payee)?;
        require_event(book, &self.event_id)?;
        for attachment in &self.attachments {
            if !valid_attachment_file(&attachment.file) || attachment.name.chars().count() > 120 {
                return Err(format!("{} is not an attachment file", attachment.file));
            }
        }
        Ok(())
    }

    pub(super) fn write(&self, transaction: &LoroMap) -> Result<(), String> {
        if self.discount_minor > 0 {
            transaction
                .insert("discount_minor", json!(self.discount_minor))
                .map_err(|error| error.to_string())?;
            if !self.discount_currency.trim().is_empty() {
                transaction
                    .insert("discount_currency", self.discount_currency.trim())
                    .map_err(|error| error.to_string())?;
            }
        }
        if self.price_minor > 0 {
            transaction
                .insert("price_minor", json!(self.price_minor))
                .map_err(|error| error.to_string())?;
            transaction
                .insert("price_currency", self.price_currency.trim())
                .map_err(|error| error.to_string())?;
        }
        for (key, value) in [
            ("reimbursable", self.reimbursable),
            ("exclude_from_income_expense", self.exclude_from_income_expense),
            ("exclude_from_budget", self.exclude_from_budget),
        ] {
            if value {
                transaction.insert(key, json!(true)).map_err(|error| error.to_string())?;
            }
        }
        if !self.attachments.is_empty() {
            let text = serde_json::to_string(&self.attachments).map_err(|error| error.to_string())?;
            transaction
                .insert("attachments", text)
                .map_err(|error| error.to_string())?;
        }
        checked_time(&self.at_time)?;
        for (key, value) in [
            ("payee", self.payee.trim()),
            ("event_id", self.event_id.as_str()),
            ("refs", self.refs.join("\n").as_str()),
            ("occurred_time", self.at_time.as_str()),
        ] {
            if !value.is_empty() {
                transaction.insert(key, value).map_err(|error| error.to_string())?;
            }
        }
        Ok(())
    }
}

/// A payee is its name, so entries with the same name have the same payee.
pub(super) fn checked_payee(payee: &str) -> Result<&str, String> {
    let payee = payee.trim();
    if payee.chars().count() > 80 {
        return Err("the payee's name is too long".into());
    }
    Ok(payee)
}

/// Gives every entry and plan of the payee `from` the name `to`. A name
/// already in use merges the two; an empty one removes the payee.
pub(super) fn rename_payee(book: &LoroMap, from: &str, to: &str) -> Result<(), String> {
    let from = from.trim();
    let to = checked_payee(to)?;
    if from.is_empty() {
        return Err("no payee to rename".into());
    }
    let mut found = false;
    for part in ["transactions", "plans"] {
        let Some(rows) = book.get(part).and_then(ValueExt::map) else {
            continue;
        };
        for key in rows.keys() {
            let Some(row) = rows.get(&key.to_string()).and_then(ValueExt::map) else {
                continue;
            };
            if map_string(&row, "payee").as_deref() == Some(from) {
                row.insert("payee", to).map_err(|error| error.to_string())?;
                found = true;
            }
        }
    }
    if found { Ok(()) } else { Err(format!("no entry has the payee {from}")) }
}

/// `attachments/<name>`: one plain file name, so it never leaves that folder.
pub(super) fn valid_attachment_file(file: &str) -> bool {
    file.strip_prefix("attachments/").is_some_and(|name| {
        !name.is_empty()
            && name.len() <= 120
            && !name.starts_with('.')
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
    })
}

pub(super) fn read_attachments(map: Option<&LoroMapValue>) -> Vec<Attachment> {
    string_of(map, "attachments")
        .and_then(|text| serde_json::from_str::<Vec<AttachmentInput>>(&text).ok())
        .unwrap_or_default()
        .into_iter()
        .map(|item| Attachment {
            name: item.name,
            file: item.file,
        })
        .collect()
}

pub(super) fn set_reimbursable(book: &LoroMap, transaction_id: &str, reimbursable: bool) -> Result<(), String> {
    let transaction = book
        .get("transactions")
        .and_then(ValueExt::map)
        .and_then(|transactions| transactions.get(transaction_id).and_then(ValueExt::map))
        .ok_or_else(|| format!("no transaction {transaction_id}"))?;
    if map_string(&transaction, "primitive").as_deref() != Some("expense") {
        return Err("only an expense can be reimbursable".into());
    }
    transaction
        .insert("reimbursable", json!(reimbursable))
        .map_err(|error| error.to_string())?;
    transaction
        .insert("reimbursement_closed", json!(false))
        .map_err(|error| error.to_string())?;
    Ok(())
}

fn check_exclusions(primitive: &str, from_income_expense: bool, from_budget: bool) -> Result<(), String> {
    if from_income_expense && !matches!(primitive, "expense" | "income") {
        return Err("only an expense or income can be left out of income and spending".into());
    }
    if from_budget && primitive != "expense" {
        return Err("only an expense can be left out of budgets".into());
    }
    Ok(())
}

/// Changes whether reports and budgets leave an entry out; `None` keeps it.
pub(super) fn set_exclusions(
    book: &LoroMap,
    transaction_id: &str,
    from_income_expense: Option<bool>,
    from_budget: Option<bool>,
) -> Result<(), String> {
    let transaction = transaction_map(book, transaction_id)?;
    check_exclusions(
        &map_string(&transaction, "primitive").unwrap_or_default(),
        from_income_expense.unwrap_or(false),
        from_budget.unwrap_or(false),
    )?;
    if !map_string(&transaction, "reversed_by").unwrap_or_default().is_empty() {
        return Err("a reversed transaction cannot be edited".into());
    }
    for (key, value) in [
        ("exclude_from_income_expense", from_income_expense),
        ("exclude_from_budget", from_budget),
    ] {
        if let Some(value) = value {
            transaction.insert(key, json!(value)).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// Nothing more is expected for the expense, whatever is still open.
pub(super) fn close_reimbursement(book: &LoroMap, transaction_id: &str) -> Result<(), String> {
    set_reimbursable(book, transaction_id, false)?;
    transaction_map(book, transaction_id)?
        .insert("reimbursement_closed", json!(true))
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Takes expenses that were not reimbursed off the list of awaited ones.
/// Marking one to be reimbursed again undoes it.
pub(super) fn close_reimbursements(book: &LoroMap, transaction_ids: &[String]) -> Result<(), String> {
    let ids = bulk_ids(transaction_ids)?;
    for id in &ids {
        check_recovery(book, "reimbursement", id, 1, &transaction_currency(book, id)?, 0)?;
    }
    for id in &ids {
        close_reimbursement(book, id)?;
    }
    Ok(())
}

/// Posts an expense or income: the account leg and the category leg have
/// opposite signs, so the transaction balances and every later total derives
/// from these two postings.
pub(super) fn post_entry(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    primitive: &str,
    account_id: &str,
    category_id: &str,
    amount_minor: i64,
    currency: &str,
    occurred_on: &str,
    description: &str,
    extras: &EntryExtras,
) -> Result<(), String> {
    if amount_minor <= 0 {
        return Err("the amount must be greater than zero".into());
    }
    require_account(book, account_id)?;
    require_currency(book, currency)?;
    let kind = category_kind(book, category_id)?;
    if kind != primitive {
        return Err(format!("the category is for {kind}, not {primitive}"));
    }
    extras.validate(book, primitive, currency)?;
    require_date(occurred_on)?;
    let description = description.trim();
    let description = if description.is_empty() {
        category_name(book, category_id)?
    } else {
        description.to_owned()
    };

    let transactions = book
        .ensure_mergeable_map("transactions")
        .map_err(|error| error.to_string())?;
    let tx_id = format!("tx-{command_id}");
    if transactions.get(&tx_id).is_some() {
        return Err("the transaction already exists".into());
    }
    let transaction = transactions
        .ensure_mergeable_map(&tx_id)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("primitive", primitive)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("occurred_on", occurred_on.trim())
        .map_err(|error| error.to_string())?;
    transaction
        .insert("description", description)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("status", "posted")
        .map_err(|error| error.to_string())?;
    transaction
        .insert("created_by", book_user_id(book).as_str())
        .map_err(|error| error.to_string())?;
    transaction
        .insert("created_at", issued_at.trim())
        .map_err(|error| error.to_string())?;
    extras.write(&transaction)?;

    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    let (account_amount, category_amount) = if primitive == "expense" {
        (-amount_minor, amount_minor)
    } else {
        (amount_minor, -amount_minor)
    };
    for (suffix, target_type, target_id, amount) in [
        ("-1", "account", account_id, account_amount),
        ("-2", "category", category_id, category_amount),
    ] {
        let posting = postings
            .ensure_mergeable_map(&format!("{tx_id}{suffix}"))
            .map_err(|error| error.to_string())?;
        posting
            .insert("transaction_id", tx_id.as_str())
            .map_err(|error| error.to_string())?;
        posting
            .insert("target_type", target_type)
            .map_err(|error| error.to_string())?;
        posting
            .insert("target_id", target_id)
            .map_err(|error| error.to_string())?;
        posting
            .insert("currency", currency)
            .map_err(|error| error.to_string())?;
        posting
            .insert("amount_minor", json!(amount))
            .map_err(|error| error.to_string())?;
        posting
            .insert("book_value_minor", json!(amount))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Posts an opening balance: the account leg and the opening balance's category leg.
pub(super) fn post_opening(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    account_id: &str,
    amount_minor: i64,
    currency: &str,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    post_adjustment(
        book,
        command_id,
        issued_at,
        account_id,
        amount_minor,
        currency,
        occurred_on,
        "cat-opening",
        if description.trim().is_empty() {
            "期初余额"
        } else {
            description
        },
    )
}

/// Posts an adjustment against an adjustment-kind category. Import opening
/// balances and reconciliation differences both use it.
#[allow(clippy::too_many_arguments)]
pub(super) fn post_adjustment(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    account_id: &str,
    amount_minor: i64,
    currency: &str,
    occurred_on: &str,
    category_id: &str,
    description: &str,
) -> Result<(), String> {
    if amount_minor == 0 {
        return Err("the adjustment amount must not be zero".into());
    }
    require_account(book, account_id)?;
    require_currency(book, currency)?;
    let kind = category_kind(book, category_id)?;
    if kind != "adjustment" {
        return Err(format!("the category is for {kind}, not adjustment"));
    }
    require_date(occurred_on)?;

    let transactions = book
        .ensure_mergeable_map("transactions")
        .map_err(|error| error.to_string())?;
    let tx_id = format!("tx-{command_id}");
    if transactions.get(&tx_id).is_some() {
        return Err("the transaction already exists".into());
    }
    let tx = transactions
        .ensure_mergeable_map(&tx_id)
        .map_err(|error| error.to_string())?;
    tx.insert(
        "book_id",
        book.get("meta")
            .and_then(ValueExt::map)
            .and_then(|meta| map_string(&meta, "id"))
            .unwrap_or_default()
            .as_str(),
    )
    .map_err(|error| error.to_string())?;
    tx.insert("primitive", "adjustment")
        .map_err(|error| error.to_string())?;
    tx.insert("occurred_on", occurred_on.trim())
        .map_err(|error| error.to_string())?;
    tx.insert("description", description.trim())
        .map_err(|error| error.to_string())?;
    tx.insert("status", "posted")
        .map_err(|error| error.to_string())?;
    tx.insert("created_by", book_user_id(book).as_str())
        .map_err(|error| error.to_string())?;
    tx.insert("created_at", issued_at.trim())
        .map_err(|error| error.to_string())?;

    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    for (suffix, target_type, target_id, amount) in [
        ("-1", "account", account_id, amount_minor),
        ("-2", "category", category_id, -amount_minor),
    ] {
        let posting = postings
            .ensure_mergeable_map(&format!("{tx_id}{suffix}"))
            .map_err(|error| error.to_string())?;
        posting
            .insert("transaction_id", tx_id.as_str())
            .map_err(|error| error.to_string())?;
        posting
            .insert("target_type", target_type)
            .map_err(|error| error.to_string())?;
        posting
            .insert("target_id", target_id)
            .map_err(|error| error.to_string())?;
        posting
            .insert("currency", currency)
            .map_err(|error| error.to_string())?;
        posting
            .insert("amount_minor", json!(amount))
            .map_err(|error| error.to_string())?;
        posting
            .insert("book_value_minor", json!(amount))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Moves value between two accounts. A same-currency transfer touches accounts
/// only, so it never reaches a category. A cross-currency transfer credits the
/// destination in its own currency; the difference between the two legs,
/// converted to the base currency, is posted to FX loss / FX gain, so a
/// purchase of foreign currency at an off-market rate shows up as a real loss
/// or gain instead of silently changing net worth.
pub(super) fn post_transfer(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    from_account_id: &str,
    to_account_id: &str,
    amount_minor: i64,
    currency: &str,
    to_currency: &str,
    to_amount_minor: Option<i64>,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    if amount_minor <= 0 {
        return Err("the amount must be greater than zero".into());
    }
    // One account to itself is an exchange between two of its currencies.
    let exchange = from_account_id == to_account_id;
    if exchange && (to_currency.trim().is_empty() || to_currency.trim() == currency) {
        return Err("a transfer needs two different accounts".into());
    }
    require_account(book, from_account_id)?;
    require_account(book, to_account_id)?;
    require_currency(book, currency)?;
    let to_currency = if to_currency.trim().is_empty() {
        currency
    } else {
        to_currency.trim()
    };
    require_currency(book, to_currency)?;
    let to_amount_minor = match to_amount_minor {
        Some(amount) => amount,
        None if to_currency == currency => amount_minor,
        None => {
            return Err("a cross-currency transfer needs the destination amount".into());
        }
    };
    if to_amount_minor <= 0 {
        return Err("the destination amount must be greater than zero".into());
    }
    if to_currency == currency && to_amount_minor != amount_minor {
        return Err("both legs of a same-currency transfer must match".into());
    }

    let base_currency = book_base_currency(book);
    // Without the book's rates there is no gain or loss to tell.
    let fx_posting = if to_currency == currency {
        None
    } else if let (Ok(from_value), Ok(to_value)) = (
        convert_with_book(book, amount_minor, currency),
        convert_with_book(book, to_amount_minor, to_currency),
    ) {
        let balance = from_value - to_value;
        if balance == 0 {
            None
        } else {
            let category_id = if balance > 0 {
                "cat-fx-loss"
            } else {
                "cat-fx-gain"
            };
            Some((category_id, balance))
        }
    } else {
        None
    };

    require_date(occurred_on)?;
    let to_kind = map_string(&account_map(book, to_account_id)?, "kind").unwrap_or_default();
    let description = description.trim();
    let description = if description.is_empty() {
        if exchange {
            "换汇"
        } else if to_currency != currency {
            "购汇"
        } else if is_liability_kind(&to_kind) {
            "还款"
        } else {
            "转账"
        }
    } else {
        description
    };

    let transactions = book
        .ensure_mergeable_map("transactions")
        .map_err(|error| error.to_string())?;
    let tx_id = format!("tx-{command_id}");
    if transactions.get(&tx_id).is_some() {
        return Err("the transaction already exists".into());
    }
    let transaction = transactions
        .ensure_mergeable_map(&tx_id)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("primitive", "transfer")
        .map_err(|error| error.to_string())?;
    transaction
        .insert("transfer_group_id", tx_id.as_str())
        .map_err(|error| error.to_string())?;
    transaction
        .insert("occurred_on", occurred_on.trim())
        .map_err(|error| error.to_string())?;
    transaction
        .insert("description", description)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("status", "posted")
        .map_err(|error| error.to_string())?;
    transaction
        .insert("created_by", book_user_id(book).as_str())
        .map_err(|error| error.to_string())?;
    transaction
        .insert("created_at", issued_at.trim())
        .map_err(|error| error.to_string())?;

    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    for (suffix, target_id, amount, leg_currency) in [
        ("-1", from_account_id, -amount_minor, currency),
        ("-2", to_account_id, to_amount_minor, to_currency),
    ] {
        let posting = postings
            .ensure_mergeable_map(&format!("{tx_id}{suffix}"))
            .map_err(|error| error.to_string())?;
        posting
            .insert("transaction_id", tx_id.as_str())
            .map_err(|error| error.to_string())?;
        posting
            .insert("transfer_group_id", tx_id.as_str())
            .map_err(|error| error.to_string())?;
        posting
            .insert("target_type", "account")
            .map_err(|error| error.to_string())?;
        posting
            .insert("target_id", target_id)
            .map_err(|error| error.to_string())?;
        posting
            .insert("currency", leg_currency)
            .map_err(|error| error.to_string())?;
        posting
            .insert("amount_minor", json!(amount))
            .map_err(|error| error.to_string())?;
        posting
            .insert("book_value_minor", json!(amount))
            .map_err(|error| error.to_string())?;
    }
    if let Some((category_id, amount)) = fx_posting {
        let posting = postings
            .ensure_mergeable_map(&format!("{tx_id}-3"))
            .map_err(|error| error.to_string())?;
        posting
            .insert("transaction_id", tx_id.as_str())
            .map_err(|error| error.to_string())?;
        posting
            .insert("target_type", "category")
            .map_err(|error| error.to_string())?;
        posting
            .insert("target_id", category_id)
            .map_err(|error| error.to_string())?;
        posting
            .insert("currency", base_currency.as_str())
            .map_err(|error| error.to_string())?;
        posting
            .insert("amount_minor", json!(amount))
            .map_err(|error| error.to_string())?;
        posting
            .insert("book_value_minor", json!(amount))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// The fee a transfer's source account paid on top: out of the account, into
/// Fees, in the transfer's own transaction.
pub(super) fn post_transfer_fee(book: &LoroMap, tx_id: &str, account_id: &str, fee_minor: i64, currency: &str) -> Result<(), String> {
    if fee_minor == 0 {
        return Ok(());
    }
    if fee_minor < 0 {
        return Err("a fee cannot be negative".into());
    }
    require_currency(book, currency)?;
    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    for (suffix, target_type, target_id, amount) in [
        ("-fee-1", "account", account_id, -fee_minor),
        ("-fee-2", "category", "cat-transfer-fee", fee_minor),
    ] {
        let posting = postings
            .ensure_mergeable_map(&format!("{tx_id}{suffix}"))
            .map_err(|error| error.to_string())?;
        for (key, value) in [
            ("transaction_id", json!(tx_id)),
            ("transfer_group_id", json!(tx_id)),
            ("target_type", json!(target_type)),
            ("target_id", json!(target_id)),
            ("currency", json!(currency)),
            ("amount_minor", json!(amount)),
            ("book_value_minor", json!(amount)),
        ] {
            posting.insert(key, value).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// Takes a discount off what a transfer's source pays. The target still gets
/// the full amount, so the difference is income (a coupon on a card repayment).
pub(super) fn post_transfer_discount(
    book: &LoroMap,
    tx_id: &str,
    amount_minor: i64,
    currency: &str,
    discount_minor: i64,
) -> Result<(), String> {
    if discount_minor == 0 {
        return Ok(());
    }
    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    let source = postings
        .ensure_mergeable_map(&format!("{tx_id}-1"))
        .map_err(|error| error.to_string())?;
    for key in ["amount_minor", "book_value_minor"] {
        source
            .insert(key, json!(discount_minor - amount_minor))
            .map_err(|error| error.to_string())?;
    }
    insert_posting(&postings, tx_id, "-discount", "category", "cat-other-income", currency, -discount_minor)
}

/// Posts one leg of a cross-book transfer against the internal clearing
/// account. The other book posts the opposite leg with the same group id, so
/// net worth only moves when both legs exist.
pub(super) fn post_cross_book_leg(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    group_id: &str,
    peer_book_id: &str,
    account_id: &str,
    amount_minor: i64,
    currency: &str,
    occurred_on: &str,
    direction: &str,
    description: &str,
) -> Result<(), String> {
    if group_id.trim().is_empty() || peer_book_id.trim().is_empty() {
        return Err("a cross-book transfer needs a group and a peer book".into());
    }
    let (from, to) = match direction {
        "out" => (account_id, "acc-clearing"),
        "in" => ("acc-clearing", account_id),
        _ => return Err("a cross-book leg is neither outgoing nor incoming".into()),
    };
    let description = if description.trim().is_empty() {
        "跨账本转账"
    } else {
        description.trim()
    };
    post_transfer(
        book,
        command_id,
        issued_at,
        from,
        to,
        amount_minor,
        currency,
        currency,
        None,
        occurred_on,
        description,
    )?;
    let transactions = book
        .get("transactions")
        .and_then(ValueExt::map)
        .ok_or("the book has no transactions")?;
    let tx_id = format!("tx-{command_id}");
    let transaction = transactions
        .get(&tx_id)
        .and_then(ValueExt::map)
        .ok_or("the cross-book leg has no transaction")?;
    transaction
        .insert("transfer_group_id", group_id)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("peer_book_id", peer_book_id)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("peer_tx_id", format!("tx-{group_id}").as_str())
        .map_err(|error| error.to_string())?;
    transaction
        .insert("cross_book_group_id", group_id)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("cross_book_direction", direction)
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Whether `amount_minor` can come back for an expense. A refund never exceeds
/// what is open; a reimbursement may (a fixed allowance). One in another
/// currency names the part of the expense it covers.
fn check_recovery(
    book: &LoroMap,
    recovery_kind: &str,
    expense_id: &str,
    amount_minor: i64,
    currency: &str,
    covers_minor: i64,
) -> Result<(), String> {
    if amount_minor <= 0 {
        return Err("the amount must be greater than zero".into());
    }
    let original = transaction_map(book, expense_id)?;
    if map_string(&original, "primitive").as_deref() != Some("expense") {
        return Err("only an expense can be refunded or reimbursed".into());
    }
    if !map_string(&original, "reversed_by")
        .unwrap_or_default()
        .is_empty()
    {
        return Err("the expense was already reversed".into());
    }
    let (refunded, reimbursed) = recovery_totals(book)
        .get(expense_id)
        .copied()
        .unwrap_or((0, 0));
    let open = transaction_amount(book, expense_id)? - refunded - reimbursed;
    if open <= 0 {
        return Err("the expense has nothing left to refund or reimburse".into());
    }
    let same_currency = transaction_currency(book, expense_id)? == currency;
    if same_currency && covers_minor != 0 {
        return Err("only a reimbursement in another currency names what it covers".into());
    }
    if !same_currency && (recovery_kind != "reimbursement" || covers_minor <= 0) {
        return Err("the recovery must use the expense's currency".into());
    }
    let bounded = if same_currency { amount_minor } else { covers_minor };
    if bounded > open && !(same_currency && recovery_kind == "reimbursement") {
        return Err("the refund and reimbursement exceed the expense".into());
    }
    Ok(())
}

/// Records the money received for several expenses as one signed command: one
/// linked reimbursement each, all into one account. Every row is checked
/// before the first write. What stays open is still awaited, unless
/// `close_rest` ends the wait for it. An amount of zero only marks its expense as
/// awaited: the money received did not reach it. The reimbursements share the
/// command's id, which tells what arrived together.
pub(super) fn reimburse_expenses(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    account_id: &str,
    currency: &str,
    occurred_on: &str,
    occurred_time: &str,
    items: &[ReimbursedExpense],
    close_rest: bool,
) -> Result<(), String> {
    let ids = bulk_ids(&items.iter().map(|item| item.expense_id.clone()).collect::<Vec<_>>())?;
    if ids.len() != items.len() {
        return Err("an expense is listed twice".into());
    }
    if items.iter().all(|item| item.amount_minor == 0) {
        return Err("the amount must be greater than zero".into());
    }
    for item in items {
        let unreached = item.amount_minor == 0 && !close_rest;
        check_recovery(
            book,
            "reimbursement",
            &item.expense_id,
            if unreached { 1 } else { item.amount_minor },
            currency,
            item.covers_minor,
        )?;
    }
    for (index, item) in items.iter().enumerate() {
        if item.amount_minor == 0 {
            set_reimbursable(book, &item.expense_id, true)?;
            continue;
        }
        let id = format!("{command_id}-{}", index + 1);
        post_recovery(
            book,
            &id,
            issued_at,
            "reimbursement",
            account_id,
            &item.expense_id,
            item.amount_minor,
            currency,
            item.covers_minor,
            occurred_on,
            &item.description,
        )?;
        let tx_id = format!("tx-{id}");
        transaction_map(book, &tx_id)?
            .insert("reimbursement_id", command_id)
            .map_err(|error| error.to_string())?;
        if !occurred_time.trim().is_empty() {
            set_occurred_time(book, &tx_id, occurred_time)?;
        }
        let (refunded, reimbursed) = recovery_totals(book)
            .get(&item.expense_id)
            .copied()
            .unwrap_or((0, 0));
        if refunded + reimbursed < transaction_amount(book, &item.expense_id)? {
            if close_rest {
                close_reimbursement(book, &item.expense_id)?;
            } else {
                set_reimbursable(book, &item.expense_id, true)?;
            }
        }
    }
    Ok(())
}

/// Records a refund or reimbursement. Linked to an expense, it credits the
/// account and debits the expense's own category, so spending falls and the
/// money never appears as income. Unlinked, the category leg goes to the
/// adjustment category `cat-suspense` (unexplained), which reports hide; it is still
/// not income.
pub(super) fn post_recovery(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    recovery_kind: &str,
    account_id: &str,
    expense_id: &str,
    amount_minor: i64,
    currency: &str,
    covers_minor: i64,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    if amount_minor <= 0 {
        return Err("the amount must be greater than zero".into());
    }
    require_account(book, account_id)?;
    require_currency(book, currency)?;
    require_date(occurred_on)?;

    let mut category_id = "cat-suspense".to_string();
    let mut recovers = String::new();
    if !expense_id.trim().is_empty() {
        check_recovery(book, recovery_kind, expense_id, amount_minor, currency, covers_minor)?;
        category_id = transaction_category(book, expense_id)?;
        recovers = expense_id.to_string();
    }

    let label = if recovery_kind == "refund" {
        "退款"
    } else {
        "报销"
    };
    let description = description.trim();
    let description = if description.is_empty() {
        if recovers.is_empty() {
            format!("{label}（待解释）")
        } else {
            label.to_string()
        }
    } else {
        description.to_owned()
    };

    let transactions = book
        .ensure_mergeable_map("transactions")
        .map_err(|error| error.to_string())?;
    let tx_id = format!("tx-{command_id}");
    if transactions.get(&tx_id).is_some() {
        return Err("the transaction already exists".into());
    }
    let transaction = transactions
        .ensure_mergeable_map(&tx_id)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("primitive", "adjustment")
        .map_err(|error| error.to_string())?;
    transaction
        .insert("recovery_kind", recovery_kind)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("recovers", recovers.as_str())
        .map_err(|error| error.to_string())?;
    if covers_minor != 0 {
        transaction
            .insert("covers_minor", json!(covers_minor))
            .map_err(|error| error.to_string())?;
    }
    transaction
        .insert("occurred_on", occurred_on.trim())
        .map_err(|error| error.to_string())?;
    transaction
        .insert("description", description)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("status", "posted")
        .map_err(|error| error.to_string())?;
    transaction
        .insert("created_by", book_user_id(book).as_str())
        .map_err(|error| error.to_string())?;
    transaction
        .insert("created_at", issued_at.trim())
        .map_err(|error| error.to_string())?;

    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    for (suffix, target_type, target_id, amount) in [
        ("-1", "account", account_id, amount_minor),
        ("-2", "category", category_id.as_str(), -amount_minor),
    ] {
        let posting = postings
            .ensure_mergeable_map(&format!("{tx_id}{suffix}"))
            .map_err(|error| error.to_string())?;
        posting
            .insert("transaction_id", tx_id.as_str())
            .map_err(|error| error.to_string())?;
        posting
            .insert("target_type", target_type)
            .map_err(|error| error.to_string())?;
        posting
            .insert("target_id", target_id)
            .map_err(|error| error.to_string())?;
        posting
            .insert("currency", currency)
            .map_err(|error| error.to_string())?;
        posting
            .insert("amount_minor", json!(amount))
            .map_err(|error| error.to_string())?;
        posting
            .insert("book_value_minor", json!(amount))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// A crypto-to-crypto exchange has two trades. Validate them together, mirror
/// both, then replay once so the remaining lots and gains use the same history.
pub(super) fn reverse_transaction(
    book: &LoroMap,
    tx_id: &str,
    issued_at: &str,
    transaction_id: &str,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    let original = transaction_map(book, transaction_id)?;
    if map_string(&original, "primitive").as_deref() != Some("trade") {
        return mirror_transaction(
            book,
            tx_id,
            issued_at,
            transaction_id,
            occurred_on,
            description,
        );
    }
    let peer = map_string(&original, "settlement_peer");
    let mut legs = vec![(transaction_id, tx_id.to_string())];
    if let Some(id) = &peer {
        legs.push((id, format!("{tx_id}-settlement")));
    }
    let deep = book.get_deep_value();
    let events = security_events(deep.as_map().ok_or("the book is not a map")?);
    for (source, target) in &legs {
        if transaction_map(book, target).is_ok() {
            return Err("the transaction already exists".into());
        }
        let event = events
            .iter()
            .find(|event| event.tx_id == *source)
            .ok_or("证券动作的交易记录不存在")?;
        check_trade_date(
            book,
            &event.account_id,
            &event.instrument_id,
            &event.occurred_on,
            source,
        )?;
        if event.quantity_scaled > 0
            && map_string(
                &instrument_map(book, &event.instrument_id)?,
                "instrument_type",
            )
            .as_deref()
                == Some("crypto")
        {
            check_token_balance(
                book,
                &event.account_id,
                &event.instrument_id,
                &event.occurred_on,
                source,
                -event.quantity_scaled,
            )?;
        }
    }
    for (source, target) in legs {
        mirror_transaction(book, &target, issued_at, source, occurred_on, description)?;
    }
    recompute_realized(book)
}

/// Reverses a transaction with a new mirror transaction. The original stays in
/// the log, marked by `reversed_by`; every posting is negated, so balances and
/// category totals return to what they were before the original.
fn mirror_transaction(
    book: &LoroMap,
    tx_id: &str,
    issued_at: &str,
    transaction_id: &str,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    let original = transaction_map(book, transaction_id)?;
    if !map_string(&original, "reverses")
        .unwrap_or_default()
        .is_empty()
    {
        return Err("a reversal cannot be reversed".into());
    }
    if !map_string(&original, "reversed_by")
        .unwrap_or_default()
        .is_empty()
    {
        return Err("the transaction was already reversed".into());
    }
    let (refunded, reimbursed) = recovery_totals(book)
        .get(transaction_id)
        .copied()
        .unwrap_or((0, 0));
    if refunded + reimbursed != 0 {
        return Err("reverse the linked refunds and reimbursements first".into());
    }
    require_date(occurred_on)?;
    let original_postings = transaction_postings(book, transaction_id)?;
    if original_postings.is_empty() {
        return Err("the transaction has no postings".into());
    }

    let transactions = book
        .ensure_mergeable_map("transactions")
        .map_err(|error| error.to_string())?;
    if transactions.get(tx_id).is_some() {
        return Err("the transaction already exists".into());
    }
    let original_description = map_string(&original, "description").unwrap_or_default();
    let description = description.trim();
    let description = if description.is_empty() {
        if original_description.is_empty() {
            "冲正".to_string()
        } else {
            format!("冲正 · {original_description}")
        }
    } else {
        description.to_owned()
    };

    let transaction = transactions
        .ensure_mergeable_map(tx_id)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("primitive", "adjustment")
        .map_err(|error| error.to_string())?;
    transaction
        .insert("reverses", transaction_id)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("occurred_on", occurred_on.trim())
        .map_err(|error| error.to_string())?;
    transaction
        .insert("description", description)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("status", "posted")
        .map_err(|error| error.to_string())?;
    transaction
        .insert("created_by", book_user_id(book).as_str())
        .map_err(|error| error.to_string())?;
    transaction
        .insert("created_at", issued_at.trim())
        .map_err(|error| error.to_string())?;

    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    for (index, (_, posting)) in original_postings.iter().enumerate() {
        let mirror = postings
            .ensure_mergeable_map(&format!("{tx_id}-{}", index + 1))
            .map_err(|error| error.to_string())?;
        mirror
            .insert("transaction_id", tx_id)
            .map_err(|error| error.to_string())?;
        mirror
            .insert("reverses", transaction_id)
            .map_err(|error| error.to_string())?;
        for key in ["target_type", "target_id", "currency"] {
            if let Some(value) = map_string(posting, key) {
                mirror
                    .insert(key, value.as_str())
                    .map_err(|error| error.to_string())?;
            }
        }
        mirror
            .insert("amount_minor", json!(-map_int(posting, "amount_minor")))
            .map_err(|error| error.to_string())?;
        mirror
            .insert(
                "book_value_minor",
                json!(-map_int(posting, "book_value_minor")),
            )
            .map_err(|error| error.to_string())?;
    }
    original
        .insert("reversed_by", tx_id)
        .map_err(|error| error.to_string())?;
    // Without its reimbursement the expense waits for one again.
    let expense = map_string(&original, "recovers").unwrap_or_default();
    if map_string(&original, "recovery_kind").as_deref() == Some("reimbursement") && !expense.is_empty() {
        set_reimbursable(book, &expense, true)?;
    }
    Ok(())
}

/// Edits an expense or income in place. The postings are rewritten with the
/// new amount or category, so balances and category totals re-derive; nothing
/// stores a balance to patch.
/// A time of day, `HH:MM`, or empty.
fn checked_time(time: &str) -> Result<&str, String> {
    let time = time.trim();
    let bytes = time.as_bytes();
    let shaped = time.is_empty()
        || (bytes.len() == 5
            && bytes[2] == b':'
            && bytes.iter().enumerate().all(|(index, byte)| index == 2 || byte.is_ascii_digit())
            && time[..2] < *"24"
            && time[3..] < *"60");
    if !shaped {
        return Err(format!("the time must be written as HH:MM, not {time}"));
    }
    Ok(time)
}

/// Sets the time of day a transaction happened, `HH:MM`, or clears it.
pub(super) fn set_occurred_time(book: &LoroMap, transaction_id: &str, time: &str) -> Result<(), String> {
    let time = checked_time(time)?;
    let transaction = book
        .get("transactions")
        .and_then(ValueExt::map)
        .and_then(|transactions| transactions.get(transaction_id).and_then(ValueExt::map))
        .ok_or_else(|| format!("no transaction {transaction_id}"))?;
    transaction
        .insert("occurred_time", time)
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn update_transaction(
    book: &LoroMap,
    transaction_id: &str,
    amount_minor: Option<i64>,
    category_id: Option<&str>,
    occurred_on: Option<&str>,
    description: Option<&str>,
    payee: Option<&str>,
    event_id: Option<&str>,
) -> Result<(), String> {
    let transactions = book
        .get("transactions")
        .and_then(ValueExt::map)
        .ok_or("the book has no transactions")?;
    let transaction = transactions
        .get(transaction_id)
        .and_then(ValueExt::map)
        .ok_or_else(|| format!("no transaction {transaction_id}"))?;
    let primitive = map_string(&transaction, "primitive").unwrap_or_default();
    if primitive != "expense" && primitive != "income" {
        return Err("only expense and income transactions can be edited".into());
    }
    if !map_string(&transaction, "reversed_by")
        .unwrap_or_default()
        .is_empty()
    {
        return Err("a reversed transaction cannot be edited".into());
    }

    // The first of each kind: a dividend's withheld tax follows with its own.
    let mut account_posting: Option<LoroMap> = None;
    let mut category_posting: Option<LoroMap> = None;
    for (_, posting) in transaction_postings(book, transaction_id)? {
        match map_string(&posting, "target_type").as_deref() {
            Some("account") => {
                account_posting.get_or_insert(posting);
            }
            Some("category") => {
                category_posting.get_or_insert(posting);
            }
            _ => {}
        }
    }
    let account_posting = account_posting.ok_or("the transaction has no account posting")?;
    let category_posting = category_posting.ok_or("the transaction has no category posting")?;

    if let Some(amount) = amount_minor {
        if amount <= 0 {
            return Err("the amount must be greater than zero".into());
        }
        let (refunded, reimbursed) = recovery_totals(book)
            .get(transaction_id)
            .copied()
            .unwrap_or((0, 0));
        // A reimbursement above the expense must not lock its other fields.
        if amount < refunded + reimbursed && amount != transaction_amount(book, transaction_id)? {
            return Err("the amount is below the linked refunds and reimbursements".into());
        }
    }
    if let Some(id) = category_id {
        let kind = category_kind(book, id)?;
        if kind != primitive {
            return Err(format!("the category is for {kind}, not {primitive}"));
        }
        let (refunded, reimbursed) = recovery_totals(book)
            .get(transaction_id)
            .copied()
            .unwrap_or((0, 0));
        if refunded + reimbursed != 0 && transaction_category(book, transaction_id)? != id {
            return Err(
                "the category cannot change while refunds or reimbursements are linked".into(),
            );
        }
    }
    if let Some(date) = occurred_on {
        require_date(date)?;
    }
    let payee = payee.map(checked_payee).transpose()?;
    if let Some(id) = event_id {
        require_event(book, id)?;
    }

    if let Some(amount) = amount_minor {
        let (account_amount, category_amount) = if primitive == "expense" {
            (-amount, amount)
        } else {
            (amount, -amount)
        };
        for (posting, value) in [
            (&account_posting, account_amount),
            (&category_posting, category_amount),
        ] {
            posting
                .insert("amount_minor", json!(value))
                .map_err(|error| error.to_string())?;
            posting
                .insert("book_value_minor", json!(value))
                .map_err(|error| error.to_string())?;
        }
    }
    if let Some(id) = category_id {
        category_posting
            .insert("target_id", id)
            .map_err(|error| error.to_string())?;
    }
    if let Some(date) = occurred_on {
        transaction
            .insert("occurred_on", date.trim())
            .map_err(|error| error.to_string())?;
    }
    if let Some(text) = description {
        let text = text.trim();
        if !text.is_empty() {
            transaction
                .insert("description", text)
                .map_err(|error| error.to_string())?;
        }
    }
    for (key, value) in [("payee", payee), ("event_id", event_id)] {
        if let Some(value) = value {
            transaction.insert(key, value).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// The most rows one bulk command may touch. It keeps a signed command and
/// its UI batch small enough to sync and undo as one unit.
const BULK_LIMIT: usize = 5_000;

fn bulk_ids(transaction_ids: &[String]) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    for id in transaction_ids {
        let id = id.trim();
        if id.is_empty() || !seen.insert(id.to_string()) {
            continue;
        }
        out.push(id.to_string());
    }
    if out.is_empty() {
        return Err("没有选择任何流水".into());
    }
    if out.len() > BULK_LIMIT {
        return Err(format!("一次最多修改 {BULK_LIMIT} 笔流水"));
    }
    Ok(out)
}

/// Applies the same category, date, note, payee or event to several expense/income rows.
/// Every row is validated before the first write, so a bad selection changes
/// nothing.
pub(super) fn bulk_update_transactions(
    book: &LoroMap,
    transaction_ids: &[String],
    category_id: Option<&str>,
    occurred_on: Option<&str>,
    description: Option<&str>,
    payee: Option<&str>,
    event_id: Option<&str>,
) -> Result<(), String> {
    let ids = bulk_ids(transaction_ids)?;
    if [category_id, occurred_on, description, payee, event_id].iter().all(Option::is_none) {
        return Err("没有要修改的内容".into());
    }
    if let Some(day) = occurred_on {
        require_date(day)?;
    }
    if let Some(text) = description {
        if text.trim().is_empty() {
            return Err("备注不能为空".into());
        }
    }
    checked_payee(payee.unwrap_or_default())?;
    require_event(book, event_id.unwrap_or_default())?;
    let category_kind = match category_id {
        Some(category) => Some(category_kind(book, category)?),
        None => None,
    };
    let recoveries = recovery_totals(book);
    for id in &ids {
        let transaction = transaction_map(book, id)?;
        let primitive = map_string(&transaction, "primitive").unwrap_or_default();
        if primitive != "expense" && primitive != "income" {
            return Err(format!("流水 {id} 不是支出或收入，不能批量修改"));
        }
        if !map_string(&transaction, "reversed_by")
            .unwrap_or_default()
            .is_empty()
        {
            return Err(format!("流水 {id} 已删除，不能修改"));
        }
        if let Some(kind) = &category_kind {
            if kind != &primitive {
                return Err(format!("流水 {id} 的分类方向与所选分类不一致"));
            }
            let (refunded, reimbursed) = recoveries.get(id).copied().unwrap_or((0, 0));
            if refunded + reimbursed != 0
                && category_id != Some(transaction_category(book, id)?.as_str())
            {
                return Err(format!("流水 {id} 已有关联退款或报销，不能改分类"));
            }
        }
    }
    for id in &ids {
        update_transaction(
            book,
            id,
            None,
            category_id,
            occurred_on,
            description,
            payee,
            event_id,
        )?;
    }
    Ok(())
}

/// Reverses several rows as one signed command. Originals stay in the ledger;
/// each reversal links back to the row it cancels.
pub(super) fn bulk_reverse_transactions(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    transaction_ids: &[String],
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    let ids = bulk_ids(transaction_ids)?;
    require_date(occurred_on)?;
    let recoveries = recovery_totals(book);
    for id in &ids {
        let transaction = transaction_map(book, id)?;
        if !map_string(&transaction, "reverses")
            .unwrap_or_default()
            .is_empty()
        {
            return Err(format!("流水 {id} 本身是冲正记录，不能删除"));
        }
        if !map_string(&transaction, "reversed_by")
            .unwrap_or_default()
            .is_empty()
        {
            return Err(format!("流水 {id} 已经删除"));
        }
        let (refunded, reimbursed) = recoveries.get(id).copied().unwrap_or((0, 0));
        if refunded + reimbursed != 0 {
            return Err(format!("流水 {id} 还有关联退款或报销，先删除它们"));
        }
        if transaction_postings(book, id)?.is_empty() {
            return Err(format!("流水 {id} 没有分录，无法删除"));
        }
    }
    let mut mirrored = BTreeSet::new();
    for (index, id) in ids.iter().enumerate() {
        if mirrored.contains(id) {
            continue;
        }
        if let Some(peer) = map_string(&transaction_map(book, id)?, "settlement_peer") {
            mirrored.insert(peer);
        }
        let tx_id = format!("tx-{command_id}-{}", index + 1);
        reverse_transaction(book, &tx_id, issued_at, id, occurred_on, description)?;
    }
    Ok(())
}

pub(super) fn read_transactions(
    book: &LoroMapValue,
    currencies: Option<&LoroMapValue>,
    base_currency: &str,
    base_scale: i64,
) -> Vec<Transaction> {
    let Some(transactions) = book.get("transactions").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let postings = book.get("postings").and_then(LoroValue::as_map);
    let accounts = book.get("accounts").and_then(LoroValue::as_map);
    let categories = book.get("categories").and_then(LoroValue::as_map);

    // Index postings once so deriving 50k rows stays linear in the number of
    // postings instead of scanning every posting for every transaction.
    let mut postings_by_tx: BTreeMap<&str, Vec<(&str, &LoroMapValue)>> = BTreeMap::new();
    if let Some(postings) = postings {
        for (key, posting) in postings.iter() {
            let Some(posting) = posting.as_map() else {
                continue;
            };
            let Some(transaction_id) = posting
                .get("transaction_id")
                .and_then(LoroValue::as_string)
                .map(|value| value.as_str())
            else {
                continue;
            };
            postings_by_tx
                .entry(transaction_id)
                .or_default()
                .push((key.as_str(), posting));
        }
    }
    // The map has no order of its own. By key, a transaction's main postings
    // come before its tax and fee, as in `transaction_postings`.
    for postings in postings_by_tx.values_mut() {
        postings.sort_unstable_by_key(|(key, _)| *key);
    }

    let mut recovery_targets: BTreeMap<&str, (&str, &str)> = BTreeMap::new();
    for (id, value) in transactions.iter() {
        let map = value.as_map();
        if !string_of(map, "reversed_by").unwrap_or_default().is_empty() {
            continue;
        }
        let kind = map
            .and_then(|map| map.get("recovery_kind"))
            .and_then(LoroValue::as_string)
            .map(|value| value.as_str())
            .unwrap_or("");
        let recovers = map
            .and_then(|map| map.get("recovers"))
            .and_then(LoroValue::as_string)
            .map(|value| value.as_str())
            .unwrap_or("");
        if !kind.is_empty() && !recovers.is_empty() {
            recovery_targets.insert(id, (kind, recovers));
        }
    }
    let mut recovery_totals: BTreeMap<String, (i64, i64)> = BTreeMap::new();
    for (transaction_id, (kind, recovers)) in recovery_targets {
        let mut amount = 0i64;
        for (_, posting) in postings_by_tx
            .get(transaction_id)
            .map(Vec::as_slice)
            .unwrap_or(&[])
        {
            if string_of(Some(posting), "target_type").as_deref() == Some("account") {
                amount = amount.max(int_of(Some(posting), "amount_minor").abs());
            }
        }
        let covers = int_of(
            transactions.get(transaction_id).and_then(LoroValue::as_map),
            "covers_minor",
        );
        if covers != 0 {
            amount = covers;
        }
        let entry = recovery_totals
            .entry(recovers.to_string())
            .or_insert((0, 0));
        if kind == "refund" {
            entry.0 += amount;
        } else if kind == "reimbursement" {
            entry.1 += amount;
        }
    }

    let mut out: Vec<Transaction> = transactions
        .iter()
        .map(|(id, value)| {
            let map = value.as_map();
            let primitive = string_of(map, "primitive").unwrap_or_else(|| "adjustment".into());
            // What was paid in units of a holding: no money moved.
            let mut category_minor = 0i64;
            let mut account_postings: Vec<(String, i64, String)> = Vec::new();
            let mut security_postings: Vec<(String, i64, i64, String)> = Vec::new();
            let mut category_id = String::new();
            let mut category_name = String::new();
            let mut category_kind = String::new();
            let mut realized_minor = 0;
            let mut income_minor = 0;
            let mut tax_minor = 0;
            let mut instrument_id = string_of(map, "instrument_id").unwrap_or_default();
            let mut security_quantity = 0;
            if let Some(tx_postings) = postings_by_tx.get(id.as_str()) {
                for (_, posting) in tx_postings {
                    match string_of(Some(posting), "target_type").as_deref() {
                        Some("account") => {
                            if let (Some(account_id), Some(currency)) = (
                                string_of(Some(posting), "target_id"),
                                string_of(Some(posting), "currency"),
                            ) {
                                account_postings.push((
                                    account_id,
                                    int_of(Some(posting), "amount_minor"),
                                    currency,
                                ));
                            }
                        }
                        Some("security") => {
                            let target = string_of(Some(posting), "target_id").unwrap_or_default();
                            if instrument_id.is_empty() {
                                instrument_id = target.clone();
                            }
                            let qty = int_of(Some(posting), "quantity_scaled");
                            // What lies with no account is not the user's.
                            let outside = string_of(Some(posting), "account_id").as_deref() == Some(ACC_NONE);
                            if target == instrument_id && !outside {
                                security_quantity += qty;
                            }
                            if let (Some(acct), Some(curr)) = (
                                string_of(Some(posting), "account_id"),
                                string_of(Some(posting), "currency"),
                            ) {
                                security_postings.push((
                                    acct,
                                    qty,
                                    int_of(Some(posting), "book_value_minor"),
                                    curr,
                                ));
                            }
                        }
                        Some("category") => {
                            if let Some(id) = string_of(Some(posting), "target_id") {
                                let amount = int_of(Some(posting), "amount_minor");
                                let gain =
                                    matches!(id.as_str(), CAT_INVESTMENT_GAIN | CAT_INVESTMENT_LOSS);
                                if !gain {
                                    category_minor = category_minor.max(amount.abs());
                                }
                                match id.as_str() {
                                    CAT_INVESTMENT_GAIN | CAT_INVESTMENT_LOSS => {
                                        realized_minor -= amount
                                    }
                                    CAT_DIVIDEND_INCOME | CAT_INTEREST_INCOME => {
                                        income_minor -= amount
                                    }
                                    CAT_INVESTMENT_TAX => tax_minor += amount,
                                    _ => {}
                                }
                                // A sale is named by its result, not by its fee.
                                if category_id.is_empty()
                                    || (gain && !matches!(primitive.as_str(), "expense" | "fee"))
                                {
                                    let category = categories
                                        .and_then(|map| map.get(&id))
                                        .and_then(LoroValue::as_map);
                                    category_name = category
                                        .and_then(|map| string_of(Some(map), "name"))
                                        .unwrap_or_else(|| id.clone());
                                    category_kind = category
                                        .and_then(|map| string_of(Some(map), "kind"))
                                        .unwrap_or_default();
                                    category_id = id;
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            let mut to_account_id = String::new();
            let mut to_amount_minor = 0i64;
            let mut to_currency = String::new();
            let (account_id, amount_minor, currency) = if primitive == "transfer" {
                if !account_postings.is_empty() {
                    // A transfer has one leg leaving and one entering; the row
                    // shows the source and keeps the destination for its arrow.
                    let mut source: Option<(String, i64, String)> = None;
                    let mut destination: Option<(String, i64, String)> = None;
                    for (id, amount, currency) in &account_postings {
                        if *amount < 0 {
                            source.get_or_insert_with(|| (id.clone(), *amount, currency.clone()));
                        } else if *amount > 0 {
                            destination
                                .get_or_insert_with(|| (id.clone(), *amount, currency.clone()));
                        }
                    }
                    if let Some((_, amount, currency)) = &destination {
                        to_amount_minor = amount.abs();
                        to_currency = currency.clone();
                    }
                    let fallback =
                        destination.unwrap_or_else(|| (String::new(), 0, base_currency.to_owned()));
                    to_account_id = fallback.0.clone();
                    source
                        .map(|(id, amount, currency)| (id, amount.abs(), currency))
                        .unwrap_or(fallback)
                } else {
                    // Holding-to-holding transfer (crypto withdrawal / broker transfer).
                    let source = security_postings.iter().find(|(_, qty, _, _)| *qty < 0);
                    let destination = security_postings.iter().find(|(_, qty, _, _)| *qty > 0);
                    if let Some((dest_acct, _, dest_basis, dest_curr)) = destination {
                        to_account_id = dest_acct.clone();
                        to_amount_minor = dest_basis.abs();
                        to_currency = dest_curr.clone();
                    }
                    source
                        .map(|(acct, _, basis, curr)| (acct.clone(), basis.abs(), curr.clone()))
                        .or_else(|| {
                            destination
                                .map(|(acct, _, basis, curr)| (acct.clone(), basis.abs(), curr.clone()))
                        })
                        .unwrap_or_else(|| (String::new(), 0, base_currency.to_owned()))
                }
            } else if primitive == "trade" {
                let cash = account_postings
                    .iter()
                    .max_by_key(|(_, amount, _)| amount.abs());
                let sec = security_postings.first();
                if let (Some((cash_acct, cash_amt, cash_curr)), Some((sec_acct, _, _, _))) =
                    (cash, sec)
                {
                    if cash_acct != sec_acct {
                        to_account_id = cash_acct.clone();
                        to_amount_minor = cash_amt.abs();
                        to_currency = cash_curr.clone();
                        (sec_acct.clone(), cash_amt.abs(), cash_curr.clone())
                    } else {
                        (cash_acct.clone(), cash_amt.abs(), cash_curr.clone())
                    }
                } else {
                    cash.map(|(account_id, amount, currency)| {
                        (account_id.clone(), amount.abs(), currency.clone())
                    })
                    .unwrap_or_else(|| (String::new(), 0, base_currency.to_owned()))
                }
            } else {
                account_postings
                    .iter()
                    .max_by_key(|(_, amount, _)| amount.abs())
                    .map(|(account_id, amount, currency)| {
                        (account_id.clone(), amount.abs(), currency.clone())
                    })
                    .or_else(|| {
                        let (account_id, _, _, currency) = security_postings.first()?;
                        Some((account_id.clone(), category_minor, currency.clone()))
                    })
                    .unwrap_or_else(|| (String::new(), 0, base_currency.to_owned()))
            };
            let name_of = |id: &str| {
                accounts
                    .and_then(|map| map.get(id))
                    .and_then(LoroValue::as_map)
                    .and_then(|map| string_of(Some(map), "name"))
                    .unwrap_or_else(|| id.to_owned())
            };
            let account_name = name_of(&account_id);
            let to_account_name = if to_account_id.is_empty() {
                String::new()
            } else {
                name_of(&to_account_id)
            };
            let (refunded_minor, reimbursed_minor) =
                recovery_totals.get(id).copied().unwrap_or((0, 0));
            let reimbursement_status = if primitive == "expense" {
                if reimbursed_minor <= 0 {
                    "none"
                } else if refunded_minor + reimbursed_minor >= amount_minor {
                    "full"
                } else {
                    "partial"
                }
            } else {
                ""
            };
            Transaction {
                id: id.clone(),
                primitive,
                instrument_id,
                security_quantity,
                sent_quantity: security_postings.iter().map(|(_, qty, _, _)| -qty).max().unwrap_or(0).max(0),
                trade_side: string_of(map, "trade_side").unwrap_or_default(),
                trade_fee_minor: int_of(map, "trade_fee_minor"),
                settlement_currency: string_of(map, "settlement_currency").unwrap_or_default(),
                cost_currency: string_of(map, "cost_currency")
                    .or_else(|| string_of(map, "currency"))
                    .unwrap_or_default(),
                settlement_id: string_of(map, "settlement_id").unwrap_or_default(),
                settlement_quantity: int_of(map, "settlement_quantity"),
                realized_minor,
                income_minor,
                tax_minor,
                occurred_on: string_of(map, "occurred_on").unwrap_or_default(),
                occurred_time: string_of(map, "occurred_time").unwrap_or_default(),
                description: string_of(map, "description").unwrap_or_default(),
                amount_minor,
                currency: currency.clone(),
                scale: currency_scale(currencies, &currency).unwrap_or(base_scale),
                account_id,
                account_name,
                to_account_id,
                to_account_name,
                to_amount_minor,
                to_currency: to_currency.clone(),
                to_scale: currency_scale(currencies, &to_currency).unwrap_or(base_scale),
                category_id,
                category_name,
                category_kind,
                recovery_kind: string_of(map, "recovery_kind").unwrap_or_default(),
                recovers: string_of(map, "recovers").unwrap_or_default(),
                reverses: string_of(map, "reverses").unwrap_or_default(),
                reversed_by: string_of(map, "reversed_by").unwrap_or_default(),
                refunded_minor,
                reimbursed_minor,
                reimbursement_status: reimbursement_status.to_string(),
                status: string_of(map, "status").unwrap_or_else(|| "posted".into()),
                peer_book_id: string_of(map, "peer_book_id").unwrap_or_default(),
                peer_tx_id: string_of(map, "peer_tx_id").unwrap_or_default(),
                cross_book_group_id: string_of(map, "cross_book_group_id").unwrap_or_default(),
                orphan: false,
                exclude_from_income_expense: bool_of(map, "exclude_from_income_expense"),
                exclude_from_budget: bool_of(map, "exclude_from_budget"),
                import_source: string_of(map, "import_source").unwrap_or_default(),
                import_source_key: string_of(map, "import_source_key").unwrap_or_default(),
                import_batch: string_of(map, "import_batch").unwrap_or_default(),
                plan_id: string_of(map, "plan_id").unwrap_or_default(),
                occurrence_id: string_of(map, "occurrence_id").unwrap_or_default(),
                discount_minor: int_of(map, "discount_minor"),
                discount_currency: {
                    let code = string_of(map, "discount_currency").unwrap_or_default();
                    if code.is_empty() {
                        string_of(map, "price_currency").unwrap_or_else(|| currency.clone())
                    } else {
                        code
                    }
                },
                price_minor: int_of(map, "price_minor"),
                price_currency: string_of(map, "price_currency").unwrap_or_default(),
                reimbursable: bool_of(map, "reimbursable"),
                reimbursement_closed: bool_of(map, "reimbursement_closed"),
                reimbursement_id: string_of(map, "reimbursement_id").unwrap_or_default(),
                attachments: read_attachments(map),
                payee: string_of(map, "payee").unwrap_or_default(),
                event_id: string_of(map, "event_id").unwrap_or_default(),
                refs: string_of(map, "refs")
                    .map(|refs| refs.lines().map(String::from).collect())
                    .unwrap_or_default(),
            }
        })
        .collect();
    out.sort_by(|a, b| {
        b.occurred_on
            .cmp(&a.occurred_on)
            .then_with(|| b.occurred_time.cmp(&a.occurred_time))
            .then_with(|| b.id.cmp(&a.id))
    });
    out
}

pub(super) fn insert_posting(
    postings: &LoroMap,
    tx_id: &str,
    suffix: &str,
    target_type: &str,
    target_id: &str,
    currency: &str,
    amount_minor: i64,
) -> Result<(), String> {
    let posting = postings
        .ensure_mergeable_map(&format!("{tx_id}{suffix}"))
        .map_err(|error| error.to_string())?;
    for (key, value) in [
        ("transaction_id", tx_id),
        ("target_type", target_type),
        ("target_id", target_id),
        ("currency", currency),
    ] {
        posting
            .insert(key, value)
            .map_err(|error| error.to_string())?;
    }
    posting
        .insert("amount_minor", json!(amount_minor))
        .map_err(|error| error.to_string())?;
    posting
        .insert("book_value_minor", json!(amount_minor))
        .map_err(|error| error.to_string())?;
    Ok(())
}
