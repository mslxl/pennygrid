//! Corporate actions, and what options and bonds go through.

use super::*;

#[allow(clippy::too_many_arguments)]
pub(super) fn record_corporate_action(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    account_id: &str,
    instrument_id: &str,
    kind: &str,
    to_instrument_id: &str,
    ratio_num: i64,
    ratio_den: i64,
    quantity_scaled: i64,
    price_scaled: i64,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    let kind = kind.trim();
    if !matches!(kind, "split" | "bonus" | "rights" | "conversion") {
        return Err("公司行动类型只能是 split、bonus、rights 或 conversion".into());
    }
    let account = account_map(book, account_id)?;
    if map_string(&account, "kind").as_deref() != Some("investment") {
        return Err("公司行动需要投资账户".into());
    }
    let instrument = instrument_map(book, instrument_id)?;
    let currency = map_string(&instrument, "currency").unwrap_or_else(|| BASE_CURRENCY.into());
    require_currency(book, &currency)?;
    require_date(occurred_on)?;
    let ticker = map_string(&instrument, "ticker").unwrap_or_default();

    let deep = book.get_deep_value();
    let book_value = deep.as_map().ok_or("the book is not a map")?;
    let events = security_events(book_value);
    let pair = (account_id.to_string(), instrument_id.to_string());
    let latest = events
        .iter()
        .filter(|event| event.account_id == account_id && event.instrument_id == instrument_id)
        .map(|event| event.occurred_on.as_str())
        .max()
        .unwrap_or("");
    if occurred_on < latest {
        return Err("公司行动日期不能早于该持仓的最近一笔交易".into());
    }
    let replay = replay_cost(book_value);
    let (held, held_cost) = replay.positions.get(&pair).copied().unwrap_or((0, 0));
    if held <= 0 {
        return Err("该账户没有这只证券的持仓".into());
    }

    let mut new_instrument_id = String::new();
    let (signed_quantity, basis, action, default_label) = match kind {
        "split" => {
            if ratio_num <= 0 || ratio_den <= 0 {
                return Err("拆股比例必须大于零".into());
            }
            if ratio_num == ratio_den {
                return Err("拆股比例不能是 1:1".into());
            }
            let target = rounded_ratio(held as i128 * ratio_num as i128, ratio_den as i128) as i64;
            if target <= 0 {
                return Err("拆股后的数量必须大于零".into());
            }
            if target == held {
                return Err("拆股比例太小，持仓数量没有变化".into());
            }
            (target - held, 0, "split", "拆股")
        }
        "bonus" => {
            if quantity_scaled <= 0 {
                return Err("送股数量必须大于零".into());
            }
            (quantity_scaled, 0, "bonus", "送股")
        }
        "rights" => {
            if quantity_scaled <= 0 {
                return Err("配股数量必须大于零".into());
            }
            if price_scaled <= 0 {
                return Err("配股价格必须大于零".into());
            }
            let cost = trade_value(
                quantity_scaled,
                price_scaled,
                1,
                currency_scale_in(book, &currency),
            )?;
            if cost <= 0 {
                return Err("配股金额太小".into());
            }
            (quantity_scaled, cost, "rights", "配股")
        }
        _ => {
            if to_instrument_id.trim().is_empty() {
                return Err("转换需要目标证券".into());
            }
            if to_instrument_id == instrument_id {
                return Err("转换的目标证券不能是原证券".into());
            }
            let target = instrument_map(book, to_instrument_id)?;
            let target_currency =
                map_string(&target, "currency").unwrap_or_else(|| BASE_CURRENCY.into());
            if target_currency != currency {
                return Err("转换的目标证券币种必须一致".into());
            }
            let target_pair = (account_id.to_string(), to_instrument_id.to_string());
            if replay
                .positions
                .get(&target_pair)
                .is_some_and(|(quantity, _)| *quantity != 0)
            {
                return Err("目标证券已有持仓，不能直接转换".into());
            }
            if ratio_num <= 0 || ratio_den <= 0 {
                return Err("转换比例必须大于零".into());
            }
            let target_quantity =
                rounded_ratio(held as i128 * ratio_num as i128, ratio_den as i128) as i64;
            if target_quantity <= 0 {
                return Err("转换后的数量必须大于零".into());
            }
            new_instrument_id = to_instrument_id.trim().to_string();
            (target_quantity, held_cost, "conversion", "转换")
        }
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
    let target_ticker = if new_instrument_id.is_empty() {
        String::new()
    } else {
        instrument_map(book, &new_instrument_id)
            .ok()
            .and_then(|instrument| map_string(&instrument, "ticker"))
            .unwrap_or_default()
    };
    let description = if description.trim().is_empty() {
        if kind == "conversion" {
            format!("{default_label} {ticker} -> {target_ticker}")
        } else {
            format!("{default_label} {ticker}")
        }
    } else {
        description.trim().to_string()
    };
    for (field, value) in [
        ("primitive", "corporate_action"),
        ("occurred_on", occurred_on.trim()),
        ("description", description.as_str()),
        ("status", "posted"),
        ("created_by", book_user_id(book).as_str()),
        ("created_at", issued_at.trim()),
        ("instrument_id", instrument_id),
        ("corporate_action_kind", kind),
    ] {
        transaction
            .insert(field, value)
            .map_err(|error| error.to_string())?;
    }
    if ratio_num > 0 {
        transaction
            .insert("ratio_num", json!(ratio_num))
            .map_err(|error| error.to_string())?;
    }
    if ratio_den > 0 {
        transaction
            .insert("ratio_den", json!(ratio_den))
            .map_err(|error| error.to_string())?;
    }
    if !new_instrument_id.is_empty() {
        transaction
            .insert("to_instrument_id", new_instrument_id.as_str())
            .map_err(|error| error.to_string())?;
    }

    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    match kind {
        "conversion" => {
            write_security_posting(
                &postings,
                &format!("{tx_id}-1"),
                &tx_id,
                account_id,
                instrument_id,
                &currency,
                -held,
                0,
                1,
                -basis,
                "conversion_out",
            )?;
            write_security_posting(
                &postings,
                &format!("{tx_id}-2"),
                &tx_id,
                account_id,
                &new_instrument_id,
                &currency,
                signed_quantity,
                0,
                1,
                basis,
                "conversion_in",
            )?;
        }
        "rights" => {
            insert_posting(
                &postings, &tx_id, "-1", "account", account_id, &currency, -basis,
            )?;
            write_security_posting(
                &postings,
                &format!("{tx_id}-2"),
                &tx_id,
                account_id,
                instrument_id,
                &currency,
                signed_quantity,
                price_scaled,
                1,
                basis,
                action,
            )?;
        }
        _ => {
            write_security_posting(
                &postings,
                &format!("{tx_id}-1"),
                &tx_id,
                account_id,
                instrument_id,
                &currency,
                signed_quantity,
                0,
                1,
                0,
                action,
            )?;
        }
    }
    Ok(())
}

pub(super) fn write_gain_posting(
    postings: &LoroMap,
    tx_id: &str,
    suffix: &str,
    currency: &str,
    gain_minor: i64,
) -> Result<(), String> {
    if gain_minor == 0 {
        return Ok(());
    }
    let (category, amount) = if gain_minor > 0 {
        (CAT_INVESTMENT_GAIN, -gain_minor)
    } else {
        (CAT_INVESTMENT_LOSS, -gain_minor)
    };
    let row = postings
        .ensure_mergeable_map(&format!("{tx_id}{suffix}"))
        .map_err(|error| error.to_string())?;
    for (field, value) in [
        ("transaction_id", tx_id),
        ("target_type", "category"),
        ("target_id", category),
        ("currency", currency),
    ] {
        row.insert(field, value)
            .map_err(|error| error.to_string())?;
    }
    row.insert("amount_minor", json!(amount))
        .map_err(|error| error.to_string())?;
    row.insert("book_value_minor", json!(amount))
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub(super) fn record_option_action(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    account_id: &str,
    instrument_id: &str,
    kind: &str,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    let kind = kind.trim();
    if !matches!(kind, "expire" | "exercise" | "assign") {
        return Err("期权动作只能是 expire、exercise 或 assign".into());
    }
    let account = account_map(book, account_id)?;
    if map_string(&account, "kind").as_deref() != Some("investment") {
        return Err("期权动作需要投资账户".into());
    }
    let option = instrument_map(book, instrument_id)?;
    if map_string(&option, "instrument_type").as_deref() != Some("option") {
        return Err("该证券不是期权".into());
    }
    let underlying_id = map_string(&option, "underlying_instrument_id").unwrap_or_default();
    if underlying_id.is_empty() {
        return Err("期权缺少关联证券".into());
    }
    let underlying = instrument_map(book, &underlying_id)?;
    let option_kind = map_string(&option, "option_kind").unwrap_or_default();
    if !matches!(option_kind.as_str(), "call" | "put") {
        return Err("期权缺少 call/put 类型".into());
    }
    let strike_minor = map_int(&option, "strike_minor");
    if strike_minor <= 0 {
        return Err("期权缺少行权价".into());
    }
    let multiplier = map_int(&option, "multiplier").max(1);
    let currency = map_string(&option, "currency").unwrap_or_else(|| BASE_CURRENCY.into());
    require_currency(book, &currency)?;
    require_date(occurred_on)?;
    let deep = book.get_deep_value();
    let book_value = deep.as_map().ok_or("the book is not a map")?;
    let events = security_events(book_value);
    let latest = events
        .iter()
        .filter(|event| event.account_id == account_id && event.instrument_id == instrument_id)
        .map(|event| event.occurred_on.as_str())
        .max()
        .unwrap_or("");
    if occurred_on < latest {
        return Err("期权动作日期不能早于该持仓的最近一笔交易".into());
    }
    let replay = replay_cost(book_value);
    let method = cost_basis_method(book_value, account_id);
    let option_pair = (account_id.to_string(), instrument_id.to_string());
    let position = replay
        .positions
        .get(&option_pair)
        .map_or(0, |(qty, _)| *qty);
    if position == 0 {
        return Err("该账户没有这只期权的持仓".into());
    }
    if kind == "exercise" && position < 0 {
        return Err("空头期权不能行权，请使用指派".into());
    }
    if kind == "assign" && position > 0 {
        return Err("多头期权不能指派，请使用行权".into());
    }
    let long = position > 0;
    let contracts = position.abs();
    let empty: &[LotState] = &[];
    let option_lots = replay.lots.get(&option_pair).map_or(empty, Vec::as_slice);
    let premium = if long {
        sale_basis(option_lots, &method, contracts)
    } else {
        short_basis(option_lots, &method, contracts)
    };
    let underlying_pair = (account_id.to_string(), underlying_id.clone());
    let underlying_position = replay
        .positions
        .get(&underlying_pair)
        .map_or(0, |(qty, _)| *qty);
    let underlying_lots = replay
        .lots
        .get(&underlying_pair)
        .map_or(empty, Vec::as_slice);
    let underlying_multiplier = map_int(&underlying, "multiplier").max(1);
    let underlying_quantity = contracts
        .checked_mul(multiplier)
        .ok_or("成交金额超出范围")?;
    // Strikes are contract terms already denominated in cash minor units.
    let strike_amount = i64::try_from(rounded_ratio(
        underlying_quantity as i128 * strike_minor as i128,
        QUANTITY_SCALE as i128,
    ))
    .map_err(|_| "成交金额超出范围")?;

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
    let ticker = map_string(&option, "ticker").unwrap_or_default();
    let label = match kind {
        "expire" => "期权到期",
        "exercise" => "期权行权",
        _ => "期权指派",
    };
    let description = if description.trim().is_empty() {
        format!("{label} {ticker}")
    } else {
        description.trim().to_string()
    };
    for (field, value) in [
        ("primitive", "option_action"),
        ("option_action_kind", kind),
        ("occurred_on", occurred_on.trim()),
        ("description", description.as_str()),
        ("status", "posted"),
        ("created_by", book_user_id(book).as_str()),
        ("created_at", issued_at.trim()),
        ("instrument_id", instrument_id),
        ("underlying_instrument_id", underlying_id.as_str()),
        ("option_kind", option_kind.as_str()),
    ] {
        transaction
            .insert(field, value)
            .map_err(|error| error.to_string())?;
    }
    for (field, value) in [
        ("multiplier", multiplier),
        ("strike_minor", strike_minor),
        ("cash_minor", 0i64),
    ] {
        transaction
            .insert(field, json!(value))
            .map_err(|error| error.to_string())?;
    }

    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    let close_quantity = -position;
    let mut cash_minor = 0i64;
    let mut realized = 0i64;
    match (kind, long) {
        ("expire", true) => {
            write_security_posting(
                &postings,
                &format!("{tx_id}-1"),
                &tx_id,
                account_id,
                instrument_id,
                &currency,
                close_quantity,
                0,
                multiplier,
                0,
                "option_expire",
            )?;
            realized = -premium;
        }
        ("expire", false) => {
            write_security_posting(
                &postings,
                &format!("{tx_id}-1"),
                &tx_id,
                account_id,
                instrument_id,
                &currency,
                close_quantity,
                0,
                multiplier,
                0,
                "option_expire",
            )?;
            realized = premium;
        }
        ("exercise", true) if option_kind == "call" => {
            cash_minor = -strike_amount;
            write_security_posting(
                &postings,
                &format!("{tx_id}-1"),
                &tx_id,
                account_id,
                instrument_id,
                &currency,
                close_quantity,
                0,
                multiplier,
                0,
                "option_exercise",
            )?;
            write_security_posting(
                &postings,
                &format!("{tx_id}-2"),
                &tx_id,
                account_id,
                &underlying_id,
                &currency,
                underlying_quantity,
                0,
                underlying_multiplier,
                premium - cash_minor,
                "exercise_acquire",
            )?;
        }
        ("exercise", true) => {
            if underlying_position < underlying_quantity {
                return Err("关联证券持仓不足，无法行权卖出".into());
            }
            let underlying_basis = sale_basis(underlying_lots, &method, underlying_quantity);
            cash_minor = strike_amount;
            realized = strike_amount - underlying_basis - premium;
            write_security_posting(
                &postings,
                &format!("{tx_id}-1"),
                &tx_id,
                account_id,
                instrument_id,
                &currency,
                close_quantity,
                0,
                multiplier,
                0,
                "option_exercise",
            )?;
            write_security_posting(
                &postings,
                &format!("{tx_id}-2"),
                &tx_id,
                account_id,
                &underlying_id,
                &currency,
                -underlying_quantity,
                0,
                underlying_multiplier,
                -underlying_basis,
                "exercise_deliver",
            )?;
        }
        ("assign", false) if option_kind == "call" => {
            cash_minor = strike_amount;
            if underlying_position >= underlying_quantity {
                let underlying_basis = sale_basis(underlying_lots, &method, underlying_quantity);
                realized = strike_amount - underlying_basis + premium;
                write_security_posting(
                    &postings,
                    &format!("{tx_id}-2"),
                    &tx_id,
                    account_id,
                    &underlying_id,
                    &currency,
                    -underlying_quantity,
                    0,
                    underlying_multiplier,
                    -underlying_basis,
                    "assign_deliver",
                )?;
            } else if underlying_position == 0 {
                realized = premium;
                write_security_posting(
                    &postings,
                    &format!("{tx_id}-2"),
                    &tx_id,
                    account_id,
                    &underlying_id,
                    &currency,
                    -underlying_quantity,
                    0,
                    underlying_multiplier,
                    -strike_amount,
                    "assign_short",
                )?;
            } else {
                return Err("关联证券持仓不足以完成指派".into());
            }
            write_security_posting(
                &postings,
                &format!("{tx_id}-1"),
                &tx_id,
                account_id,
                instrument_id,
                &currency,
                close_quantity,
                0,
                multiplier,
                0,
                "option_assign",
            )?;
        }
        ("assign", false) => {
            if underlying_position < 0 {
                return Err("关联证券为空头，暂不支持指派买入".into());
            }
            cash_minor = -strike_amount;
            write_security_posting(
                &postings,
                &format!("{tx_id}-1"),
                &tx_id,
                account_id,
                instrument_id,
                &currency,
                close_quantity,
                0,
                multiplier,
                0,
                "option_assign",
            )?;
            write_security_posting(
                &postings,
                &format!("{tx_id}-2"),
                &tx_id,
                account_id,
                &underlying_id,
                &currency,
                underlying_quantity,
                0,
                underlying_multiplier,
                -cash_minor - premium,
                "assign_acquire",
            )?;
        }
        _ => return Err("期权动作与持仓方向不匹配".into()),
    }
    if cash_minor != 0 {
        insert_posting(
            &postings, &tx_id, "-3", "account", account_id, &currency, cash_minor,
        )?;
    }
    transaction
        .insert("cash_minor", json!(cash_minor))
        .map_err(|error| error.to_string())?;
    write_gain_posting(&postings, &tx_id, "-4", &currency, realized)?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub(super) fn record_bond_action(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    account_id: &str,
    instrument_id: &str,
    kind: &str,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    let kind = kind.trim();
    if !matches!(kind, "coupon" | "maturity" | "conversion") {
        return Err("债券动作只能是 coupon、maturity 或 conversion".into());
    }
    let account = account_map(book, account_id)?;
    if map_string(&account, "kind").as_deref() != Some("investment") {
        return Err("债券动作需要投资账户".into());
    }
    let bond = instrument_map(book, instrument_id)?;
    if map_string(&bond, "instrument_type").as_deref() != Some("bond") {
        return Err("该证券不是债券".into());
    }
    let currency = map_string(&bond, "currency").unwrap_or_else(|| BASE_CURRENCY.into());
    require_currency(book, &currency)?;
    require_date(occurred_on)?;
    let face_value = map_int(&bond, "face_value_minor");
    let coupon_rate = map_int(&bond, "coupon_rate_bps");
    let coupon_frequency = map_int(&bond, "coupon_frequency");
    let conversion_instrument_id =
        map_string(&bond, "conversion_instrument_id").unwrap_or_default();
    let conversion_ratio_num = map_int(&bond, "conversion_ratio_num");
    let conversion_ratio_den = map_int(&bond, "conversion_ratio_den");

    let deep = book.get_deep_value();
    let book_value = deep.as_map().ok_or("the book is not a map")?;
    let events = security_events(book_value);
    let latest = events
        .iter()
        .filter(|event| event.account_id == account_id && event.instrument_id == instrument_id)
        .map(|event| event.occurred_on.as_str())
        .max()
        .unwrap_or("");
    if occurred_on < latest {
        return Err("债券动作日期不能早于该持仓的最近一笔交易".into());
    }
    let replay = replay_cost(book_value);
    let pair = (account_id.to_string(), instrument_id.to_string());
    let position = replay.positions.get(&pair).map_or(0, |(qty, _)| *qty);
    if position <= 0 {
        return Err("该账户没有这只债券的多头持仓".into());
    }
    let empty: &[LotState] = &[];
    let lots = replay.lots.get(&pair).map_or(empty, Vec::as_slice);
    let method = cost_basis_method(book_value, account_id);
    let multiplier = map_int(&bond, "multiplier").max(1);
    let ticker = map_string(&bond, "ticker").unwrap_or_default();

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
    let label = match kind {
        "coupon" => "债券付息",
        "maturity" => "债券到期",
        _ => "债券转股",
    };
    let description = if description.trim().is_empty() {
        format!("{label} {ticker}")
    } else {
        description.trim().to_string()
    };
    for (field, value) in [
        ("primitive", "bond_action"),
        ("bond_action_kind", kind),
        ("occurred_on", occurred_on.trim()),
        ("description", description.as_str()),
        ("status", "posted"),
        ("created_by", book_user_id(book).as_str()),
        ("created_at", issued_at.trim()),
        ("instrument_id", instrument_id),
    ] {
        transaction
            .insert(field, value)
            .map_err(|error| error.to_string())?;
    }
    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    let mut cash_minor = 0i64;
    let mut realized = 0i64;
    match kind {
        "coupon" => {
            if face_value <= 0 || coupon_rate <= 0 || coupon_frequency <= 0 {
                return Err("债券缺少面值、票息率或付息频率".into());
            }
            let amount = rounded_ratio(
                position as i128 * face_value as i128 * coupon_rate as i128,
                QUANTITY_SCALE as i128 * 10_000 * coupon_frequency as i128,
            ) as i64;
            if amount <= 0 {
                return Err("本期票息金额太小".into());
            }
            cash_minor = amount;
            insert_posting(
                &postings, &tx_id, "-1", "account", account_id, &currency, amount,
            )?;
            insert_posting(
                &postings,
                &tx_id,
                "-2",
                "category",
                CAT_INTEREST_INCOME,
                &currency,
                -amount,
            )?;
        }
        "maturity" => {
            if face_value <= 0 {
                return Err("债券缺少面值".into());
            }
            let principal = rounded_ratio(
                position as i128 * face_value as i128,
                QUANTITY_SCALE as i128,
            ) as i64;
            if principal <= 0 {
                return Err("债券到期金额太小".into());
            }
            let basis = sale_basis(lots, &method, position);
            cash_minor = principal;
            realized = principal - basis;
            insert_posting(
                &postings, &tx_id, "-1", "account", account_id, &currency, principal,
            )?;
            write_security_posting(
                &postings,
                &format!("{tx_id}-2"),
                &tx_id,
                account_id,
                instrument_id,
                &currency,
                -position,
                0,
                multiplier,
                -basis,
                "bond_maturity",
            )?;
        }
        _ => {
            if conversion_instrument_id.is_empty()
                || conversion_ratio_num <= 0
                || conversion_ratio_den <= 0
            {
                return Err("债券缺少转股资产或转股比例".into());
            }
            let target = instrument_map(book, &conversion_instrument_id)?;
            let target_pair = (account_id.to_string(), conversion_instrument_id.clone());
            if replay
                .positions
                .get(&target_pair)
                .is_some_and(|(quantity, _)| *quantity != 0)
            {
                return Err("转股目标已有持仓，不能直接转股".into());
            }
            let target_quantity = rounded_ratio(
                position as i128 * conversion_ratio_num as i128,
                conversion_ratio_den as i128,
            ) as i64;
            if target_quantity <= 0 {
                return Err("转股后的数量必须大于零".into());
            }
            let target_currency =
                map_string(&target, "currency").unwrap_or_else(|| BASE_CURRENCY.into());
            if target_currency != currency {
                return Err("转股资产的币种必须一致".into());
            }
            let basis = sale_basis(lots, &method, position);
            write_security_posting(
                &postings,
                &format!("{tx_id}-1"),
                &tx_id,
                account_id,
                instrument_id,
                &currency,
                -position,
                0,
                multiplier,
                -basis,
                "conversion_out",
            )?;
            write_security_posting(
                &postings,
                &format!("{tx_id}-2"),
                &tx_id,
                account_id,
                &conversion_instrument_id,
                &currency,
                target_quantity,
                0,
                map_int(&target, "multiplier").max(1),
                basis,
                "conversion_in",
            )?;
        }
    }
    transaction
        .insert("cash_minor", json!(cash_minor))
        .map_err(|error| error.to_string())?;
    write_gain_posting(&postings, &tx_id, "-3", &currency, realized)?;
    Ok(())
}
