//! Investment income and fees.

use super::*;

#[allow(clippy::too_many_arguments)]
pub(super) fn record_investment_income(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    account_id: &str,
    instrument_id: &str,
    kind: &str,
    gross_minor: i64,
    tax_minor: i64,
    price_scaled: i64,
    currency: &str,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    let kind = kind.trim();
    if !matches!(kind, "dividend" | "reinvest" | "interest") {
        return Err("投资收入类型只能是 dividend、reinvest 或 interest".into());
    }
    if gross_minor <= 0 {
        return Err("收入金额必须大于零".into());
    }
    if tax_minor < 0 || tax_minor > gross_minor {
        return Err("预扣税必须在零和收入金额之间".into());
    }
    let account = account_map(book, account_id)?;
    if map_string(&account, "kind").as_deref() != Some("investment") {
        return Err("投资收入需要投资账户".into());
    }
    require_currency(book, currency)?;
    require_date(occurred_on)?;
    let instrument = if instrument_id.trim().is_empty() {
        None
    } else {
        Some(instrument_map(book, instrument_id)?)
    };
    if kind == "reinvest" && instrument.is_none() {
        return Err("红利再投资需要证券".into());
    }
    if let Some(instrument) = &instrument {
        let instrument_currency =
            if map_string(instrument, "instrument_type").as_deref() == Some("crypto") {
                book_base_currency(book)
            } else {
                map_string(instrument, "currency").unwrap_or_else(|| BASE_CURRENCY.into())
            };
        if instrument_currency != currency {
            return Err("收入币种必须与证券币种一致".into());
        }
    }
    let net_minor = gross_minor - tax_minor;
    let quantity_scaled = if kind == "reinvest" {
        if price_scaled <= 0 {
            return Err("红利再投资需要一个大于零的价格".into());
        }
        if net_minor <= 0 {
            return Err("扣税后的红利不足以再投资".into());
        }
        check_trade_date(
            book,
            account_id,
            instrument_id,
            occurred_on,
            &format!("tx-{command_id}"),
        )?;
        let units = price_units_per_minor(currency_scale_in(book, currency));
        let quantity = i64::try_from(rounded_ratio(
            net_minor as i128 * QUANTITY_SCALE as i128 * units,
            price_scaled as i128,
        ))
        .map_err(|_| "红利再投资数量超出范围")?;
        if quantity <= 0 {
            return Err("红利再投资的数量太小".into());
        }
        quantity
    } else {
        0
    };
    let ticker = instrument
        .as_ref()
        .and_then(|instrument| map_string(instrument, "ticker"))
        .unwrap_or_default();
    let (category_id, label) = match kind {
        "dividend" => (CAT_DIVIDEND_INCOME, "股息收入"),
        "reinvest" => (CAT_DIVIDEND_INCOME, "红利再投资"),
        _ => (CAT_INTEREST_INCOME, "利息收入"),
    };
    if category_kind(book, category_id)? != "income" {
        return Err("收入分类必须是收入类型".into());
    }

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
    let description = if description.trim().is_empty() {
        if ticker.is_empty() {
            label.to_string()
        } else {
            format!("{label} {ticker}")
        }
    } else {
        description.trim().to_string()
    };
    for (key, value) in [
        (
            "primitive",
            if kind == "reinvest" {
                "reinvest"
            } else {
                "income"
            },
        ),
        ("occurred_on", occurred_on.trim()),
        ("description", description.as_str()),
        ("status", "posted"),
        ("created_by", book_user_id(book).as_str()),
        ("created_at", issued_at.trim()),
        ("investment_income_kind", kind),
    ] {
        transaction
            .insert(key, value)
            .map_err(|error| error.to_string())?;
    }
    if !instrument_id.trim().is_empty() {
        transaction
            .insert("instrument_id", instrument_id)
            .map_err(|error| error.to_string())?;
    }

    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    insert_posting(
        &postings,
        &tx_id,
        "-1",
        "account",
        account_id,
        currency,
        gross_minor,
    )?;
    insert_posting(
        &postings,
        &tx_id,
        "-2",
        "category",
        category_id,
        currency,
        -gross_minor,
    )?;
    if tax_minor > 0 {
        insert_posting(
            &postings, &tx_id, "-3", "account", account_id, currency, -tax_minor,
        )?;
        insert_posting(
            &postings,
            &tx_id,
            "-4",
            "category",
            CAT_INVESTMENT_TAX,
            currency,
            tax_minor,
        )?;
    }
    if kind == "reinvest" {
        insert_posting(
            &postings, &tx_id, "-5", "account", account_id, currency, -net_minor,
        )?;
        write_security_posting(
            &postings,
            &format!("{tx_id}-6"),
            &tx_id,
            account_id,
            instrument_id,
            currency,
            quantity_scaled,
            price_scaled,
            1,
            net_minor,
            "buy",
        )?;
        recompute_realized(book, account_id)?;
    }
    Ok(())
}

pub(super) fn record_investment_fee(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    account_id: &str,
    amount_minor: i64,
    currency: &str,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    if amount_minor <= 0 {
        return Err("费用金额必须大于零".into());
    }
    let account = account_map(book, account_id)?;
    if map_string(&account, "kind").as_deref() != Some("investment") {
        return Err("投资费用需要投资账户".into());
    }
    require_currency(book, currency)?;
    require_date(occurred_on)?;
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
    let description = if description.trim().is_empty() {
        "投资费用"
    } else {
        description.trim()
    };
    for (key, value) in [
        ("primitive", "fee"),
        ("occurred_on", occurred_on.trim()),
        ("description", description),
        ("status", "posted"),
        ("created_by", book_user_id(book).as_str()),
        ("created_at", issued_at.trim()),
    ] {
        transaction
            .insert(key, value)
            .map_err(|error| error.to_string())?;
    }
    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    insert_posting(
        &postings,
        &tx_id,
        "-1",
        "account",
        account_id,
        currency,
        -amount_minor,
    )?;
    insert_posting(
        &postings,
        &tx_id,
        "-2",
        "category",
        CAT_INVESTMENT_FEE,
        currency,
        amount_minor,
    )?;
    Ok(())
}
