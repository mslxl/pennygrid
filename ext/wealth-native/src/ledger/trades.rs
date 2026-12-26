//! Trades, holding transfers and synced positions.

use super::*;

/// A split, conversion or settlement fixes quantities from the position on
/// that day. Replaying trades alone cannot reconstruct those instructions.
pub(super) fn check_trade_date(
    book: &LoroMap,
    account_id: &str,
    instrument_id: &str,
    occurred_on: &str,
    tx_id: &str,
) -> Result<(), String> {
    let deep = book.get_deep_value();
    let events = security_events(deep.as_map().ok_or("the book is not a map")?);
    if events.iter().any(|event| {
        event.account_id == account_id
            && event.instrument_id == instrument_id
            && (event.occurred_on.as_str(), event.tx_id.as_str()) > (occurred_on, tx_id)
            && !matches!(event.action.as_str(), "buy" | "sell" | "bonus" | "rights")
    }) {
        return Err("补录日期之后有拆股、转换或合约结算，请先核对持仓变动".into());
    }
    Ok(())
}

#[derive(Debug, Clone, Deserialize)]
pub(super) struct TokenSettlement {
    pub(super) instrument_id: String,
    pub(super) quantity_scaled: i64,
}

/// A token spent in settlement must be available on that day and remain
/// available for later trades if this was a backfill.
pub(super) fn check_token_balance(
    book: &LoroMap,
    account_id: &str,
    instrument_id: &str,
    date: &str,
    tx_id: &str,
    change: i64,
) -> Result<(), String> {
    let deep = book.get_deep_value();
    let mut balance = 0i128;
    for event in security_events(deep.as_map().ok_or("the book is not a map")?) {
        if event.account_id != account_id || event.instrument_id != instrument_id {
            continue;
        }
        if (event.occurred_on.as_str(), event.tx_id.as_str()) > (date, tx_id)
            && balance + (change as i128) < 0
        {
            return Err("加密货币余额不足".into());
        }
        balance += event.quantity_scaled as i128;
    }
    if balance + (change as i128) < 0 {
        return Err("加密货币余额不足".into());
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
#[allow(clippy::too_many_arguments)]
pub(super) fn record_trade(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    account_id: &str,
    instrument_id: &str,
    side: &str,
    quantity_scaled: i64,
    price_scaled: i64,
    fee_minor: i64,
    fee_category_id: &str,
    paid_minor: Option<i64>,
    settlement: Option<&TokenSettlement>,
    settlement_fee_quantity_scaled: Option<i64>,
    pair_price_scaled: Option<i64>,
    cash_account_id: Option<&str>,
    cash_currency: Option<&str>,
    cash_amount_minor: Option<i64>,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    if quantity_scaled <= 0 {
        return Err("the quantity must be greater than zero".into());
    }
    if price_scaled < 0 {
        return Err("the price must not be negative".into());
    }
    if fee_minor < 0 {
        return Err("the fee must not be negative".into());
    }
    if !matches!(side, "buy" | "sell") {
        return Err("a trade is either buy or sell".into());
    }
    let account = account_map(book, account_id)?;
    if map_string(&account, "kind").as_deref() != Some("investment") {
        return Err("trades need an investment account".into());
    }
    let instrument = instrument_map(book, instrument_id)?;
    let kind = map_string(&instrument, "instrument_type").unwrap_or_default();
    let currency = if kind == "crypto" {
        book_base_currency(book)
    } else {
        map_string(&instrument, "currency").unwrap_or_else(|| BASE_CURRENCY.into())
    };
    require_currency(book, &currency)?;
    let cash_acct = cash_account_id
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(account_id);
    if cash_acct != account_id {
        let _ = account_map(book, cash_acct)?;
    }
    let cash_curr = cash_currency
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(&currency);
    require_currency(book, cash_curr)?;
    if settlement.is_some() && (cash_acct != account_id || cash_curr != currency) {
        return Err("币币结算仅支持在同一投资账户内完成".into());
    }
    let settlement_fee_quantity_scaled = settlement_fee_quantity_scaled.unwrap_or(0);
    if settlement_fee_quantity_scaled < 0 {
        return Err("兑换手续费不能为负数".into());
    }
    if settlement.is_none() && settlement_fee_quantity_scaled > 0 {
        return Err("兑换手续费需要先选择结算资产".into());
    }
    if cash_curr != currency {
        match cash_amount_minor {
            Some(amount) if amount >= 0 => {}
            _ => return Err("跨币种买卖请填写实际现金金额".into()),
        }
    }
    require_date(occurred_on)?;
    let fee_category_id = if fee_minor > 0 {
        let id = if fee_category_id.trim().is_empty() {
            CAT_INVESTMENT_FEE
        } else {
            fee_category_id.trim()
        };
        if category_kind(book, id)? != "expense" {
            return Err("the fee category must be an expense".into());
        }
        Some(id)
    } else {
        None
    };
    let ticker = map_string(&instrument, "ticker").unwrap_or_default();

    check_trade_date(
        book,
        account_id,
        instrument_id,
        occurred_on,
        &format!("tx-{command_id}"),
    )?;
    let multiplier = map_int(&instrument, "multiplier").max(1);
    let scale = currency_scale_in(book, &currency);
    let effective_price = if price_scaled == 0 {
        if let (Some(token), Some(pair_p)) = (settlement, pair_price_scaled.filter(|p| *p > 0)) {
            let other = instrument_map(book, &token.instrument_id)?;
            let other_ticker = map_string(&other, "ticker").unwrap_or_default().to_uppercase();
            let deep = book.get_deep_value();
            let book_val = deep.as_map().ok_or("the book is not a map")?;
            let base_currency = book_val
                .get("meta")
                .and_then(LoroValue::as_map)
                .and_then(|m| string_of(Some(m), "base_currency"))
                .unwrap_or_else(|| BASE_CURRENCY.into());
            let currencies_map = book_val.get("currencies").and_then(LoroValue::as_map);
            let fx_rates = book_val.get("fx_rates").and_then(LoroValue::as_map);
            let crypto_fiat = read_crypto_fiat_rates(book_val, currencies_map);
            let empty_quotes = BTreeMap::new();
            let histories = read_price_histories(book_val, &empty_quotes);
            let instruments_list = read_instruments(book_val, currencies_map, &histories);
            let quote_fiat = crypto_fiat_in(
                &other_ticker,
                &currency,
                &base_currency,
                &crypto_fiat,
                fx_rates,
                &instruments_list,
            )
            .map(|(rate, _, _)| rate);
            if let Some(quote_fiat) = quote_fiat {
                i64::try_from(rounded_ratio(
                    pair_p as i128 * quote_fiat as i128,
                    PRICE_SCALE as i128,
                ))
                .map_err(|_| "成交价格超出范围".to_string())?
            } else {
                let deep = book.get_deep_value();
                let book_value = deep.as_map().ok_or("the book is not a map")?;
                let replay = replay_cost(book_value);
                let (held_quantity, held_cost) = replay
                    .positions
                    .get(&(account_id.to_string(), token.instrument_id.clone()))
                    .copied()
                    .unwrap_or((0, 0));
                if held_quantity <= 0 || token.quantity_scaled <= 0 || token.quantity_scaled > held_quantity {
                    return Err("请先设置结算加密货币的法币比例，或先在账户中记录结算币的成本".into());
                }
                let settlement_cost = rounded_ratio(
                    held_cost as i128 * token.quantity_scaled as i128,
                    held_quantity as i128,
                ) as i64;
                unit_price_multiplied(settlement_cost, quantity_scaled, multiplier, scale)?
            }
        } else {
            price_scaled
        }
    } else {
        price_scaled
    };
    let paid_minor = if paid_minor.is_none()
        && effective_price == 0
        && cash_curr != currency
    {
        if let Some(cash_amt) = cash_amount_minor {
            let deep = book.get_deep_value();
            let fx = deep
                .as_map()
                .and_then(|m| m.get("fx_rates"))
                .and_then(LoroValue::as_map);
            let base_curr = book_base_currency(book);
            let cash_scale = currency_scale_in(book, cash_curr);
            convert_rate_fiat(cash_amt, cash_curr, &currency, &base_curr, fx).map(|minor| {
                if scale == cash_scale {
                    minor
                } else if scale > cash_scale {
                    minor * 10i64.pow((scale - cash_scale) as u32)
                } else {
                    rounded_ratio(minor as i128, 10i128.pow((cash_scale - scale) as u32)) as i64
                }
            })
        } else {
            None
        }
    } else {
        paid_minor
    };
    let (price_scaled, gross) = if let Some(paid) = paid_minor {
        if paid < 0 {
            return Err("成交总额不能为负数".into());
        }
        let gross = if side == "buy" {
            if paid < fee_minor {
                return Err("实付金额不能小于手续费".into());
            }
            paid - fee_minor
        } else {
            paid.checked_add(fee_minor).ok_or("成交金额超出范围")?
        };
        let derived = if effective_price > 0 {
            effective_price
        } else if gross == 0 {
            0
        } else {
            unit_price_multiplied(gross, quantity_scaled, multiplier, scale)?
        };
        (derived, gross)
    } else {
        (
            effective_price,
            trade_value(quantity_scaled, effective_price, multiplier, scale)?,
        )
    };
    if side == "sell" && gross < fee_minor {
        return Err("费用超过了卖出所得".into());
    }
    let settlement_fee_minor = if settlement_fee_quantity_scaled > 0 {
        if side != "buy" {
            return Err("兑换手续费只能从转出资产扣除".into());
        }
        let settlement_quantity = settlement.map(|token| token.quantity_scaled).unwrap_or(0);
        if settlement_quantity <= 0 {
            return Err("结算资产数量必须大于零".into());
        }
        rounded_ratio(
            gross as i128 * settlement_fee_quantity_scaled as i128,
            settlement_quantity as i128,
        ) as i64
    } else {
        0
    };
    let total_fee_minor = fee_minor
        .checked_add(settlement_fee_minor)
        .ok_or("成交金额超出范围")?;
    // Capitalize purchase fees once. Sale fees stay separate expenses.
    let signed_cost = if side == "buy" {
        gross.checked_add(total_fee_minor).ok_or("成交金额超出范围")?
    } else {
        -gross
    };
    let cash_minor = if side == "buy" {
        -signed_cost
    } else {
        gross - fee_minor
    };
    if kind == "crypto" && side == "sell" && settlement.is_none() {
        check_token_balance(
            book,
            account_id,
            instrument_id,
            occurred_on,
            &format!("tx-{command_id}"),
            -quantity_scaled,
        )?;
    }

    let transactions = book
        .ensure_mergeable_map("transactions")
        .map_err(|error| error.to_string())?;
    let tx_id = format!("tx-{command_id}");
    if transactions.get(&tx_id).is_some() {
        return Err("the transaction already exists".into());
    }
    // Validate both legs before writing. Matching cash postings cancel exactly,
    // even when the quote crypto's implied fiat price rounds to eight decimals.
    let token_leg = if let Some(token) = settlement {
        let other = instrument_map(book, &token.instrument_id)?;
        if kind != "crypto"
            || token.instrument_id == instrument_id
            || token.quantity_scaled <= 0
            || cash_minor == 0
            || map_string(&other, "instrument_type").as_deref() != Some("crypto")
        {
            return Err("请选择两种不同的加密货币并填写实际数量".into());
        }
        let other_id = format!("{tx_id}-settlement");
        if transactions.get(&other_id).is_some() {
            return Err("the transaction already exists".into());
        }
        check_trade_date(
            book,
            account_id,
            &token.instrument_id,
            occurred_on,
            &other_id,
        )?;
        let settlement_quantity = token
            .quantity_scaled
            .checked_add(if side == "buy" {
                settlement_fee_quantity_scaled
            } else {
                0
            })
            .ok_or("结算数量超出范围")?;
        let change = settlement_quantity * cash_minor.signum();
        if change < 0 {
            check_token_balance(
                book,
                account_id,
                &token.instrument_id,
                occurred_on,
                &other_id,
                change,
            )?;
        }
        if side == "sell" {
            check_token_balance(
                book,
                account_id,
                instrument_id,
                occurred_on,
                &tx_id,
                -quantity_scaled,
            )?;
        }
        let other_price = unit_price(cash_minor.abs(), settlement_quantity, scale)?;
        let recorded_pair = pair_price_scaled.filter(|p| *p > 0).unwrap_or_else(|| {
            rounded_ratio(
                token.quantity_scaled as i128 * PRICE_SCALE as i128,
                quantity_scaled as i128,
            ) as i64
        });
        Some((
            other_id,
            change,
            other_price,
            map_string(&other, "ticker").unwrap_or_default(),
            recorded_pair,
            settlement_quantity,
        ))
    } else {
        None
    };
    let description = if description.trim().is_empty() {
        format!("{} {}", if side == "buy" { "买入" } else { "卖出" }, ticker)
    } else {
        description.trim().to_string()
    };
    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    let cash_posting_minor = if cash_curr != currency {
        let amt = cash_amount_minor.unwrap_or(0);
        if side == "buy" { -amt } else { amt }
    } else {
        cash_minor
    };
    write_trade_leg(
        book,
        &transactions,
        &postings,
        &tx_id,
        issued_at,
        account_id,
        cash_acct,
        instrument_id,
        &currency,
        cash_curr,
        side,
        quantity_scaled,
        price_scaled,
        multiplier,
        signed_cost,
        cash_posting_minor,
        fee_minor,
        occurred_on,
        &description,
    )?;
    // settlement_currency is the asset used to pay for this trade.
    // cost_currency is the normalized currency used by the cost-basis engine.
    // For example, BTC can be paid with USDT and normalized to USD without
    // making the asset unit, settlement unit and cost unit share one field.
    let primary_cost_currency = currency.to_string();
    let primary_settlement_currency = settlement
        .and_then(|token| instrument_map(book, &token.instrument_id).ok())
        .and_then(|map| map_string(&map, "ticker"))
        .unwrap_or_else(|| cash_curr.to_string());
    let primary_row = transaction_map(book, &tx_id)?;
    primary_row
        .insert("settlement_currency", primary_settlement_currency.as_str())
        .map_err(|error| error.to_string())?;
    primary_row
        .insert("cost_currency", primary_cost_currency.as_str())
        .map_err(|error| error.to_string())?;
    let primary_security = postings
        .ensure_mergeable_map(&format!("{tx_id}-2"))
        .map_err(|error| error.to_string())?;
    primary_security
        .insert("cost_currency", primary_cost_currency.as_str())
        .map_err(|error| error.to_string())?;
    if side == "sell" {
        if let Some(category) = fee_category_id {
            insert_posting(
                &postings, &tx_id, "-3", "category", category, &currency, fee_minor,
            )?;
        }
    }
    if let (
        Some(token),
        Some((other_id, change, other_price, symbol, recorded_pair, settlement_quantity)),
    ) = (settlement, token_leg)
    {
        write_trade_leg(
            book,
            &transactions,
            &postings,
            &other_id,
            issued_at,
            account_id,
            account_id,
            &token.instrument_id,
            &currency,
            &currency,
            if change < 0 { "sell" } else { "buy" },
            settlement_quantity,
            other_price,
            1,
            cash_minor,
            -cash_minor,
            0,
            occurred_on,
            &format!("{symbol} · {description}"),
        )?;
        let settlement_row = transaction_map(book, &other_id)?;
        settlement_row
            .insert("settlement_currency", ticker.to_uppercase().as_str())
            .map_err(|error| error.to_string())?;
        settlement_row
            .insert("cost_currency", currency)
            .map_err(|error| error.to_string())?;
        if recorded_pair > 0 {
            let primary_row = transaction_map(book, &tx_id)?;
            primary_row
                .insert("pair_base", ticker.to_uppercase().as_str())
                .map_err(|error| error.to_string())?;
            primary_row
                .insert("pair_quote", symbol.to_uppercase().as_str())
                .map_err(|error| error.to_string())?;
            primary_row
                .insert("pair_price_scaled", json!(recorded_pair))
                .map_err(|error| error.to_string())?;
        }
        for (id, peer, target, quantity) in [
            (&tx_id, &other_id, token.instrument_id.as_str(), change),
            (
                &other_id,
                &tx_id,
                instrument_id,
                quantity_scaled * -change.signum(),
            ),
        ] {
            let row = transaction_map(book, id)?;
            row.insert("settlement_peer", peer.as_str())
                .map_err(|error| error.to_string())?;
            row.insert("settlement_id", target)
                .map_err(|error| error.to_string())?;
            row.insert("settlement_quantity", json!(quantity))
                .map_err(|error| error.to_string())?;
        }
    }
    recompute_realized(book, account_id)
}

fn unit_price(amount: i64, quantity: i64, scale: i64) -> Result<i64, String> {
    unit_price_multiplied(amount, quantity, 1, scale)
}

fn unit_price_multiplied(
    amount: i64,
    quantity: i64,
    multiplier: i64,
    scale: i64,
) -> Result<i64, String> {
    let denom = quantity as i128 * multiplier.max(1) as i128;
    if denom <= 0 {
        return Err("成交数量必须大于零".into());
    }
    i64::try_from(rounded_ratio(
        amount as i128 * QUANTITY_SCALE as i128 * price_units_per_minor(scale),
        denom,
    ))
    .map_err(|_| "成交价格超出范围".to_string())
}

#[allow(clippy::too_many_arguments)]
pub(super) fn transfer_holding(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    from_account_id: &str,
    to_account_id: &str,
    instrument_id: &str,
    quantity_scaled: i64,
    fee_quantity_scaled: i64,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    if from_account_id == to_account_id {
        return Err("转出和转入账户不能相同".into());
    }
    if quantity_scaled <= 0 {
        return Err("the quantity must be greater than zero".into());
    }
    if fee_quantity_scaled < 0 || fee_quantity_scaled >= quantity_scaled {
        return Err("手续费数量必须大于等于 0 且小于转出数量".into());
    }
    let from_acct = account_map(book, from_account_id)?;
    let to_acct = account_map(book, to_account_id)?;
    if map_string(&from_acct, "kind").as_deref() != Some("investment")
        || map_string(&to_acct, "kind").as_deref() != Some("investment")
    {
        return Err("转仓/提币需要在两个投资账户之间进行".into());
    }
    let instrument = instrument_map(book, instrument_id)?;
    let currency = if map_string(&instrument, "instrument_type").as_deref() == Some("crypto") {
        book_base_currency(book)
    } else {
        map_string(&instrument, "currency").unwrap_or_else(|| BASE_CURRENCY.into())
    };
    require_currency(book, &currency)?;
    require_date(occurred_on)?;
    let ticker = map_string(&instrument, "ticker").unwrap_or_default();
    let kind = map_string(&instrument, "instrument_type").unwrap_or_default();
    let multiplier = map_int(&instrument, "multiplier").max(1);
    let scale = currency_scale_in(book, &currency);
    let tx_id = format!("tx-{command_id}");
    let transactions = book
        .ensure_mergeable_map("transactions")
        .map_err(|error| error.to_string())?;
    if transactions.get(&tx_id).is_some() {
        return Err("the transaction already exists".into());
    }
    check_trade_date(book, from_account_id, instrument_id, occurred_on, &tx_id)?;
    check_trade_date(book, to_account_id, instrument_id, occurred_on, &tx_id)?;

    let deep = book.get_deep_value();
    let book_val = deep.as_map().ok_or("the book is not a map")?;
    let replay = replay_cost(book_val);
    let source_pair = (from_account_id.to_string(), instrument_id.to_string());
    let (held_qty, _) = replay.positions.get(&source_pair).copied().unwrap_or((0, 0));
    if held_qty < quantity_scaled {
        return Err("转出账户持仓不足".into());
    }
    let method = cost_basis_method(book_val, from_account_id);
    let mut source_lots = replay.lots.get(&source_pair).cloned().unwrap_or_default();
    let moved_basis = consume_lots(&mut source_lots, &method, quantity_scaled).max(0);
    let received_qty = quantity_scaled - fee_quantity_scaled;
    let out_price = if moved_basis > 0 {
        unit_price_multiplied(moved_basis, quantity_scaled, multiplier, scale).unwrap_or(0)
    } else {
        0
    };
    let in_price = if moved_basis > 0 {
        unit_price_multiplied(moved_basis, received_qty, multiplier, scale).unwrap_or(0)
    } else {
        0
    };

    let description = if description.trim().is_empty() {
        format!("{} {}", if kind == "crypto" { "提币" } else { "转仓" }, ticker)
    } else {
        description.trim().to_string()
    };
    let transaction = transactions
        .ensure_mergeable_map(&tx_id)
        .map_err(|error| error.to_string())?;
    for (key, value) in [
        ("primitive", "transfer"),
        ("transfer_group_id", tx_id.as_str()),
        ("occurred_on", occurred_on.trim()),
        ("description", description.as_str()),
        ("status", "posted"),
        ("created_by", book_user_id(book).as_str()),
        ("created_at", issued_at.trim()),
        ("instrument_id", instrument_id),
    ] {
        transaction
            .insert(key, value)
            .map_err(|error| error.to_string())?;
    }
    transaction
        .insert("quantity_scaled", json!(quantity_scaled))
        .map_err(|error| error.to_string())?;
    transaction
        .insert("price_scaled", json!(in_price))
        .map_err(|error| error.to_string())?;
    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    write_security_posting(
        &postings,
        &format!("{tx_id}-1"),
        &tx_id,
        from_account_id,
        instrument_id,
        &currency,
        -quantity_scaled,
        out_price,
        multiplier,
        -moved_basis,
        "transfer_out",
    )?;
    write_security_posting(
        &postings,
        &format!("{tx_id}-2"),
        &tx_id,
        to_account_id,
        instrument_id,
        &currency,
        received_qty,
        in_price,
        multiplier,
        moved_basis,
        "transfer_in",
    )?;
    recompute_realized(book, from_account_id)?;
    recompute_realized(book, to_account_id)
}

#[allow(clippy::too_many_arguments)]
fn write_trade_leg(
    book: &LoroMap,
    transactions: &LoroMap,
    postings: &LoroMap,
    tx_id: &str,
    issued_at: &str,
    account_id: &str,
    cash_account_id: &str,
    instrument_id: &str,
    currency: &str,
    cash_currency: &str,
    side: &str,
    quantity_scaled: i64,
    price_scaled: i64,
    multiplier: i64,
    signed_cost: i64,
    cash_minor: i64,
    fee_minor: i64,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    let transaction = transactions
        .ensure_mergeable_map(tx_id)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("trade_fee_minor", json!(fee_minor))
        .map_err(|error| error.to_string())?;
    for (key, value) in [
        ("primitive", "trade"),
        ("occurred_on", occurred_on.trim()),
        ("description", description),
        ("status", "posted"),
        ("created_by", book_user_id(book).as_str()),
        ("created_at", issued_at.trim()),
        ("instrument_id", instrument_id),
        ("trade_side", side),
    ] {
        transaction
            .insert(key, value)
            .map_err(|error| error.to_string())?;
    }
    transaction
        .insert("multiplier", json!(multiplier))
        .map_err(|error| error.to_string())?;
    transaction
        .insert("quantity_scaled", json!(quantity_scaled))
        .map_err(|error| error.to_string())?;
    transaction
        .insert("price_scaled", json!(price_scaled))
        .map_err(|error| error.to_string())?;

    insert_posting(
        postings,
        tx_id,
        "-1",
        "account",
        cash_account_id,
        cash_currency,
        cash_minor,
    )?;
    let signed_quantity = if side == "buy" {
        quantity_scaled
    } else {
        -quantity_scaled
    };
    write_security_posting(
        postings,
        &format!("{tx_id}-2"),
        tx_id,
        account_id,
        instrument_id,
        currency,
        signed_quantity,
        price_scaled,
        multiplier,
        signed_cost,
        side,
    )?;
    Ok(())
}

/// Writes one security posting in the shape the replay engine expects.
#[allow(clippy::too_many_arguments)]
pub(super) fn write_security_posting(
    postings: &LoroMap,
    key: &str,
    tx_id: &str,
    account_id: &str,
    instrument_id: &str,
    currency: &str,
    quantity_scaled: i64,
    price_scaled: i64,
    multiplier: i64,
    book_value_minor: i64,
    action: &str,
) -> Result<(), String> {
    let posting = postings
        .ensure_mergeable_map(key)
        .map_err(|error| error.to_string())?;
    for (field, value) in [
        ("transaction_id", tx_id),
        ("target_type", "security"),
        ("target_id", instrument_id),
        ("account_id", account_id),
        ("currency", currency),
        ("price_currency", currency),
        ("action", action),
    ] {
        posting
            .insert(field, value)
            .map_err(|error| error.to_string())?;
    }
    if matches!(action, "buy" | "sell") {
        posting
            .insert("gross_minor", json!(book_value_minor.abs()))
            .map_err(|error| error.to_string())?;
    }
    for (field, value) in [
        ("quantity_scaled", quantity_scaled),
        ("price_scaled", price_scaled),
        ("multiplier", multiplier),
        ("book_value_minor", book_value_minor),
        ("amount_minor", book_value_minor),
    ] {
        posting
            .insert(field, json!(value))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Reconciles an investment account's holding in `instrument_id` to
/// `target_quantity_scaled` (signed; positive long, negative short, 0 flat)
/// without moving the cash bucket. Idempotent when already equal.
#[allow(clippy::too_many_arguments)]
pub(super) fn sync_position(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    account_id: &str,
    instrument_id: &str,
    target_quantity_scaled: i64,
    cost_price_scaled: i64,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    if cost_price_scaled < 0 {
        return Err("the price must not be negative".into());
    }
    let account = account_map(book, account_id)?;
    if map_string(&account, "kind").as_deref() != Some("investment") {
        return Err("trades need an investment account".into());
    }
    let instrument = instrument_map(book, instrument_id)?;
    let currency = if map_string(&instrument, "instrument_type").as_deref() == Some("crypto") {
        book_base_currency(book)
    } else {
        map_string(&instrument, "currency").unwrap_or_else(|| BASE_CURRENCY.into())
    };
    require_currency(book, &currency)?;
    require_date(occurred_on)?;
    let ticker = map_string(&instrument, "ticker").unwrap_or_default();
    let multiplier = map_int(&instrument, "multiplier").max(1);
    let scale = currency_scale_in(book, &currency);

    let deep = book.get_deep_value();
    let replay = replay_cost(deep.as_map().ok_or("the book is not a map")?);
    let (current_qty, _) = replay
        .positions
        .get(&(account_id.to_string(), instrument_id.to_string()))
        .copied()
        .unwrap_or((0, 0));
    let delta = target_quantity_scaled
        .checked_sub(current_qty)
        .ok_or("持仓数量超出范围")?;
    if delta == 0 {
        return Ok(());
    }
    let side = if delta > 0 { "buy" } else { "sell" };
    let abs_delta = delta.abs();
    let gross = trade_value(abs_delta, cost_price_scaled, multiplier, scale)?;
    let signed_cost = if delta > 0 { gross } else { -gross };
    let tx_id = format!("tx-{command_id}");
    let transactions = book
        .ensure_mergeable_map("transactions")
        .map_err(|error| error.to_string())?;
    if transactions.get(&tx_id).is_some() {
        return Err("the transaction already exists".into());
    }
    let description = if description.trim().is_empty() {
        format!("持仓同步 · {ticker}")
    } else {
        description.trim().to_string()
    };
    let transaction = transactions
        .ensure_mergeable_map(&tx_id)
        .map_err(|error| error.to_string())?;
    for (key, value) in [
        ("primitive", "adjustment"),
        ("occurred_on", occurred_on.trim()),
        ("description", description.as_str()),
        ("status", "posted"),
        ("created_by", book_user_id(book).as_str()),
        ("created_at", issued_at.trim()),
        ("instrument_id", instrument_id),
    ] {
        transaction
            .insert(key, value)
            .map_err(|error| error.to_string())?;
    }
    transaction
        .insert("price_scaled", json!(cost_price_scaled))
        .map_err(|error| error.to_string())?;
    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    // Offset against opening balance so syncing existing positions does not
    // alter cash or count as income/spending.
    insert_posting(
        &postings,
        &tx_id,
        "-1",
        "category",
        "cat-opening",
        &currency,
        -signed_cost,
    )?;
    write_security_posting(
        &postings,
        &format!("{tx_id}-2"),
        &tx_id,
        account_id,
        instrument_id,
        &currency,
        delta,
        cost_price_scaled,
        multiplier,
        signed_cost,
        side,
    )?;
    recompute_realized(book, account_id)
}
