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
    quantity_scaled: i64,
    currency: &str,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    let kind = kind.trim();
    if !matches!(kind, "dividend" | "reinvest" | "interest" | "reward") {
        return Err("投资收入类型只能是 dividend、reinvest、interest 或 reward".into());
    }
    // It adds units, whether bought with the income or given as such.
    let in_units = matches!(kind, "reinvest" | "reward");
    // A few units of a coin may be worth less than a cent.
    if gross_minor < 0 || (gross_minor == 0 && kind != "reward") {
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
    if in_units && instrument.is_none() {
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
    let quantity_scaled = if in_units {
        if quantity_scaled < 0 || (kind == "reward" && quantity_scaled == 0) {
            return Err("the quantity must be greater than zero".into());
        }
        if quantity_scaled == 0 && price_scaled <= 0 {
            return Err("红利再投资需要一个大于零的价格".into());
        }
        if net_minor <= 0 && kind != "reward" {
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
        let quantity = if quantity_scaled > 0 {
            quantity_scaled
        } else {
            i64::try_from(rounded_ratio(
                net_minor as i128 * QUANTITY_SCALE as i128 * units,
                price_scaled as i128,
            ))
            .map_err(|_| "红利再投资数量超出范围")?
        };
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
            if in_units {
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
    if in_units {
        let units = price_units_per_minor(currency_scale_in(book, currency));
        let price_scaled = if price_scaled > 0 {
            price_scaled
        } else {
            rounded_ratio(net_minor as i128 * QUANTITY_SCALE as i128 * units, quantity_scaled as i128) as i64
        };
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
        recompute_realized(book)?;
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
    paid_with: Option<(&str, i64)>,
    category_id: &str,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    // A few units of a coin may be worth less than a cent.
    if amount_minor < 0 || (amount_minor == 0 && paid_with.is_none()) {
        return Err("费用金额必须大于零".into());
    }
    let account = account_map(book, account_id)?;
    if map_string(&account, "kind").as_deref() != Some("investment") {
        return Err("投资费用需要投资账户".into());
    }
    require_currency(book, currency)?;
    require_date(occurred_on)?;
    let category_id = category_id.trim();
    let category_id = if category_id.is_empty() { CAT_INVESTMENT_FEE } else { category_id };
    if category_kind(book, category_id)? != "expense" {
        return Err("the fee category must be an expense".into());
    }
    let transactions = book
        .ensure_mergeable_map("transactions")
        .map_err(|error| error.to_string())?;
    let tx_id = format!("tx-{command_id}");
    if transactions.get(&tx_id).is_some() {
        return Err("the transaction already exists".into());
    }
    if let Some((instrument_id, quantity_scaled)) = paid_with {
        if quantity_scaled <= 0 {
            return Err("the quantity must be greater than zero".into());
        }
        let instrument = instrument_map(book, instrument_id)?;
        let valued_in = if map_string(&instrument, "instrument_type").as_deref() == Some("crypto") {
            book_base_currency(book)
        } else {
            map_string(&instrument, "currency").unwrap_or_else(|| BASE_CURRENCY.into())
        };
        if valued_in != currency {
            return Err("费用币种必须与资产的估值币种一致".into());
        }
        check_trade_date(book, account_id, instrument_id, occurred_on, &tx_id)?;
        check_token_balance(book, account_id, instrument_id, occurred_on, &tx_id, -quantity_scaled)?;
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
        ("primitive", if category_id == CAT_INVESTMENT_FEE { "fee" } else { "expense" }),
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
    match paid_with {
        Some((instrument_id, quantity_scaled)) => {
            transaction
                .insert("instrument_id", instrument_id)
                .map_err(|error| error.to_string())?;
            let units = price_units_per_minor(currency_scale_in(book, currency));
            write_security_posting(
                &postings,
                &format!("{tx_id}-1"),
                &tx_id,
                account_id,
                instrument_id,
                currency,
                -quantity_scaled,
                rounded_ratio(amount_minor as i128 * QUANTITY_SCALE as i128 * units, quantity_scaled as i128) as i64,
                1,
                -amount_minor,
                "sell",
            )?;
        }
        None => insert_posting(
            &postings,
            &tx_id,
            "-1",
            "account",
            account_id,
            currency,
            -amount_minor,
        )?,
    }
    insert_posting(
        &postings,
        &tx_id,
        "-2",
        "category",
        category_id,
        currency,
        amount_minor,
    )?;
    if paid_with.is_some() {
        recompute_realized(book)?;
    }
    Ok(())
}
