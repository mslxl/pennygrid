//! Net worth over time and what changed it.

use super::*;

#[derive(Clone)]
pub(super) struct NetWorthPosting {
    pub(super) day: String,
    pub(super) tx_id: String,
    pub(super) account_id: String,
    pub(super) currency: String,
    pub(super) amount_minor: i64,
    /// A reversal carries the primitive of what it reverses, so the two are
    /// both flows or both not.
    pub(super) primitive: String,
    pub(super) external: bool,
    /// Whether this is a reversed transaction or the reversal of one.
    pub(super) reversed: bool,
}

fn external_transaction_ids(book: &LoroMapValue) -> BTreeSet<String> {
    let mut ids = BTreeSet::new();
    if let Some(transactions) = book.get("transactions").and_then(LoroValue::as_map) {
        for (id, value) in transactions.iter() {
            let map = value.as_map();
            if !string_of(map, "peer_book_id")
                .unwrap_or_default()
                .is_empty()
            {
                ids.insert(id.clone());
            }
        }
    }
    if let Some(postings) = book.get("postings").and_then(LoroValue::as_map) {
        for value in postings.values() {
            let Some(map) = value.as_map() else {
                continue;
            };
            if string_of(Some(map), "target_type").as_deref() == Some("category")
                && string_of(Some(map), "target_id").as_deref() == Some("cat-opening")
            {
                if let Some(transaction_id) = string_of(Some(map), "transaction_id") {
                    ids.insert(transaction_id);
                }
            }
        }
    }
    ids
}

pub(super) fn net_worth_postings(book: &LoroMapValue) -> Vec<NetWorthPosting> {
    let external = external_transaction_ids(book);
    let Some(postings) = book.get("postings").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let transactions = book.get("transactions").and_then(LoroValue::as_map);
    let mut out: Vec<(String, NetWorthPosting)> = postings
        .iter()
        .filter_map(|(key, value)| {
            let map = value.as_map()?;
            if string_of(Some(map), "target_type").as_deref() != Some("account") {
                return None;
            }
            let account_id = string_of(Some(map), "target_id")?;
            if is_internal_account(&account_id) {
                return None;
            }
            let transaction_id = string_of(Some(map), "transaction_id")?;
            let transaction = transactions
                .and_then(|map| map.get(&transaction_id))
                .and_then(LoroValue::as_map);
            let day = transaction
                .and_then(|map| string_of(Some(map), "occurred_on"))
                .unwrap_or_default();
            if day.is_empty() {
                return None;
            }
            let reverses = string_of(transaction, "reverses").unwrap_or_default();
            let original = transactions
                .and_then(|map| map.get(&reverses))
                .and_then(LoroValue::as_map)
                .or(transaction);
            Some((
                format!("{day}|{transaction_id}|{key}"),
                NetWorthPosting {
                    day,
                    account_id,
                    currency: string_of(Some(map), "currency").unwrap_or_default(),
                    amount_minor: int_of(Some(map), "amount_minor"),
                    primitive: string_of(original, "primitive").unwrap_or_default(),
                    external: external.contains(&transaction_id),
                    reversed: !reverses.is_empty()
                        || !string_of(transaction, "reversed_by").unwrap_or_default().is_empty(),
                    tx_id: transaction_id,
                },
            ))
        })
        .collect();
    out.sort_by(|left, right| left.0.cmp(&right.0));
    out.into_iter().map(|(_, posting)| posting).collect()
}

#[derive(Default)]
struct NetWorthState {
    cash: BTreeMap<(String, String), i64>,
    quantity: BTreeMap<(String, String), i64>,
}

#[derive(Default)]
struct NetWorthValue {
    assets_minor: i64,
    liabilities_minor: i64,
    investment_net_minor: i64,
    missing_prices: bool,
    missing_fx: bool,
    estimated_fx: bool,
}

fn add_balance_side(value: &mut NetWorthValue, amount: i64, investment: bool) -> i64 {
    if amount >= 0 {
        value.assets_minor += amount;
    } else {
        value.liabilities_minor -= amount;
    }
    if investment {
        value.investment_net_minor += amount;
    }
    amount
}

fn net_worth_value(
    state: &NetWorthState,
    day: &str,
    price_histories: &PriceHistories,
    fx_histories: &BTreeMap<String, FxHistory>,
    instrument_multiplier: &BTreeMap<String, i64>,
    investment_accounts: &BTreeSet<String>,
    base_currency: &str,
) -> NetWorthValue {
    let mut value = NetWorthValue::default();
    for ((account_id, currency), amount) in &state.cash {
        if *amount == 0 {
            continue;
        }
        match fx_rate_to(fx_histories, day, currency, base_currency) {
            Some((rate, estimated)) => {
                value.estimated_fx |= estimated;
                let converted = ((*amount as i128 * rate as i128) / FX_SCALE as i128) as i64;
                add_balance_side(
                    &mut value,
                    converted,
                    investment_accounts.contains(account_id),
                );
            }
            None => value.missing_fx = true,
        }
    }
    for ((account_id, instrument_id), units) in &state.quantity {
        if *units == 0 {
            continue;
        }
        let Some(price) = price_histories
            .get(instrument_id)
            .and_then(|history| price_at(history, day))
        else {
            value.missing_prices = true;
            continue;
        };
        value.missing_prices |= price.source == "trade";
        let multiplier = instrument_multiplier
            .get(instrument_id)
            .copied()
            .unwrap_or(1)
            .max(1);
        let Ok(market_value) = trade_value(*units, price.price_scaled, multiplier, price.scale)
        else {
            value.missing_prices = true;
            continue;
        };
        match fx_rate_to(fx_histories, day, &price.currency, base_currency) {
            Some((rate, estimated)) => {
                value.estimated_fx |= estimated;
                let converted = ((market_value as i128 * rate as i128) / FX_SCALE as i128) as i64;
                add_balance_side(
                    &mut value,
                    converted,
                    investment_accounts.contains(account_id),
                );
            }
            None => value.missing_fx = true,
        }
    }
    value
}

/// The FX contribution on end-of-window cash and holdings: the same amounts
/// valued at the window's start rates. A missing rate is flagged, not guessed.
fn net_worth_fx_effect(
    state: &NetWorthState,
    start_day: &str,
    end_day: &str,
    price_histories: &PriceHistories,
    fx_histories: &BTreeMap<String, FxHistory>,
    instrument_multiplier: &BTreeMap<String, i64>,
    investment_accounts: &BTreeSet<String>,
    only_investment: bool,
    base_currency: &str,
) -> (i64, bool, bool) {
    let mut total = 0i64;
    let mut missing_fx = false;
    let mut estimated_fx = false;
    let mut effect = |amount: i64, currency: &str| {
        if amount == 0 {
            return;
        }
        let (Some((start_rate, start_estimated)), Some((end_rate, end_estimated))) = (
            fx_rate_to(fx_histories, start_day, currency, base_currency),
            fx_rate_to(fx_histories, end_day, currency, base_currency),
        ) else {
            missing_fx = true;
            return;
        };
        estimated_fx |= start_estimated || end_estimated;
        total += ((amount as i128 * (end_rate - start_rate) as i128) / FX_SCALE as i128) as i64;
    };
    for ((account_id, currency), amount) in &state.cash {
        if only_investment && !investment_accounts.contains(account_id) {
            continue;
        }
        effect(*amount, currency);
    }
    for ((account_id, instrument_id), units) in &state.quantity {
        if only_investment && !investment_accounts.contains(account_id) {
            continue;
        }
        if *units == 0 {
            continue;
        }
        let Some(price) = price_histories
            .get(instrument_id)
            .and_then(|history| price_at(history, end_day))
        else {
            continue;
        };
        let multiplier = instrument_multiplier
            .get(instrument_id)
            .copied()
            .unwrap_or(1)
            .max(1);
        let Ok(market_value) = trade_value(*units, price.price_scaled, multiplier, price.scale)
        else {
            continue;
        };
        effect(market_value, &price.currency);
    }
    (total, missing_fx, estimated_fx)
}

fn apply_net_worth_events(
    state: &mut NetWorthState,
    postings: &[NetWorthPosting],
    posting_index: &mut usize,
    security: &[SecurityEvent],
    security_index: &mut usize,
    day: &str,
) {
    while *posting_index < postings.len() && postings[*posting_index].day.as_str() <= day {
        let posting = &postings[*posting_index];
        *state
            .cash
            .entry((posting.account_id.clone(), posting.currency.clone()))
            .or_insert(0) += posting.amount_minor;
        *posting_index += 1;
    }
    while *security_index < security.len() && security[*security_index].occurred_on.as_str() <= day
    {
        let event = &security[*security_index];
        *state
            .quantity
            .entry((event.account_id.clone(), event.instrument_id.clone()))
            .or_insert(0) += event.quantity_scaled;
        *security_index += 1;
    }
}

pub(super) fn net_worth_report_on(
    book: &LoroMapValue,
    quotes: &PriceHistories,
    from: &str,
    to: &str,
) -> Result<NetWorthReport, String> {
    require_date(from)?;
    require_date(to)?;
    if to < from {
        return Err("the report end must not be before its start".into());
    }
    let currencies = book.get("currencies").and_then(LoroValue::as_map);
    let meta = book.get("meta").and_then(LoroValue::as_map);
    let base_currency = string_of(meta, "base_currency").unwrap_or_else(|| BASE_CURRENCY.into());
    let base_scale = currency_scale(currencies, &base_currency).unwrap_or(BASE_SCALE);
    let accounts = read_accounts(book, currencies, &account_balances(book));
    let investment_accounts: BTreeSet<String> = accounts
        .iter()
        .filter(|account| account.kind == "investment" && !account.outside_net_worth)
        .map(|account| account.id.clone())
        .collect();
    let outside: BTreeSet<&str> = accounts
        .iter()
        .filter(|account| account.outside_net_worth)
        .map(|account| account.id.as_str())
        .collect();
    let price_histories = read_price_histories(book, quotes);
    let instruments = read_instruments(book, currencies, &price_histories);
    let instrument_multiplier: BTreeMap<String, i64> = instruments
        .iter()
        .map(|instrument| (instrument.id.clone(), instrument.multiplier))
        .collect();
    let fx_histories = read_fx_histories(book);
    let all_postings = net_worth_postings(book);
    let all_security = security_events(book);
    // Money that goes to or comes from an account left out enters or leaves
    // the net worth, as an opening balance does.
    let crossing_out: BTreeSet<&str> = all_postings
        .iter()
        .filter(|posting| outside.contains(posting.account_id.as_str()))
        .map(|posting| posting.tx_id.as_str())
        .collect();
    let postings: Vec<NetWorthPosting> = all_postings
        .iter()
        .filter(|posting| !outside.contains(posting.account_id.as_str()))
        .cloned()
        .map(|mut posting| {
            posting.external |= crossing_out.contains(posting.tx_id.as_str());
            posting
        })
        .collect();
    let security: Vec<SecurityEvent> = all_security
        .iter()
        .filter(|event| !outside.contains(event.account_id.as_str()))
        .cloned()
        .collect();

    let earliest = postings
        .iter()
        .map(|posting| posting.day.as_str())
        .chain(security.iter().map(|event| event.occurred_on.as_str()))
        .filter(|day| !day.is_empty())
        .min()
        .unwrap_or_default()
        .to_string();

    let start_day = plan::add_days(from, -1).unwrap_or_else(|| from.to_string());
    let mut start_state = NetWorthState::default();
    let (mut posting_index, mut security_index) = (0usize, 0usize);
    if !earliest.is_empty() && earliest.as_str() < from {
        let before = plan::add_days(from, -1).unwrap_or_else(|| from.to_string());
        apply_net_worth_events(
            &mut start_state,
            &postings,
            &mut posting_index,
            &security,
            &mut security_index,
            &before,
        );
    }
    let start_value = net_worth_value(
        &start_state,
        &start_day,
        &price_histories,
        &fx_histories,
        &instrument_multiplier,
        &investment_accounts,
        &base_currency,
    );

    let capped_start = plan::add_days(to, -(PERFORMANCE_MAX_DAYS - 1));
    let series_start = match capped_start {
        Some(day) if day.as_str() > from => day,
        _ => from.to_string(),
    };
    let series_start = if !earliest.is_empty() && earliest > series_start {
        earliest.clone()
    } else {
        series_start
    };

    let mut state = NetWorthState::default();
    let (mut point_posting_index, mut point_security_index) = (0usize, 0usize);
    if !series_start.is_empty() && series_start.as_str() > from {
        let before = plan::add_days(&series_start, -1).unwrap_or_else(|| series_start.clone());
        apply_net_worth_events(
            &mut state,
            &postings,
            &mut point_posting_index,
            &security,
            &mut point_security_index,
            &before,
        );
    }
    let mut points = Vec::new();
    let mut flags = NetWorthValue::default();
    if !earliest.is_empty() && series_start.as_str() <= to && series_start.as_str() >= from {
        let mut day = series_start.clone();
        loop {
            apply_net_worth_events(
                &mut state,
                &postings,
                &mut point_posting_index,
                &security,
                &mut point_security_index,
                &day,
            );
            let value = net_worth_value(
                &state,
                &day,
                &price_histories,
                &fx_histories,
                &instrument_multiplier,
                &investment_accounts,
                &base_currency,
            );
            flags.missing_prices |= value.missing_prices;
            flags.missing_fx |= value.missing_fx;
            flags.estimated_fx |= value.estimated_fx;
            points.push(NetWorthPoint {
                day: day.clone(),
                assets_minor: value.assets_minor,
                liabilities_minor: value.liabilities_minor,
                net_worth_minor: value.assets_minor - value.liabilities_minor,
            });
            if day.as_str() >= to {
                break;
            }
            let Some(next) = plan::add_days(&day, 1) else {
                break;
            };
            day = next;
            if points.len() as i64 >= PERFORMANCE_MAX_DAYS {
                break;
            }
        }
    }

    let end_day = to.to_string();
    let mut end_state = NetWorthState::default();
    let (mut end_posting_index, mut end_security_index) = (0usize, 0usize);
    apply_net_worth_events(
        &mut end_state,
        &postings,
        &mut end_posting_index,
        &security,
        &mut end_security_index,
        &end_day,
    );
    let end_value = net_worth_value(
        &end_state,
        &end_day,
        &price_histories,
        &fx_histories,
        &instrument_multiplier,
        &investment_accounts,
        &base_currency,
    );

    let mut net_flow = 0i64;
    let mut investment_net_flow = 0i64;
    let mut missing_fx = false;
    let mut estimated_fx = false;
    let mut converted = |day: &str, currency: &str, amount: i64| -> i64 {
        if day < from || day > to {
            return 0;
        }
        match fx_rate_to(&fx_histories, day, currency, &base_currency) {
            Some((rate, estimated)) => {
                estimated_fx |= estimated;
                ((amount as i128 * rate as i128) / FX_SCALE as i128) as i64
            }
            None => {
                missing_fx = true;
                0
            }
        }
    };
    for posting in postings.iter().filter(|posting| posting.external) {
        net_flow += converted(&posting.day, &posting.currency, posting.amount_minor);
    }
    let inside = |id: &str| investment_accounts.contains(id);
    let crossing = portfolio_flows(&all_postings, &all_security, &inside);
    for (day, currency, amount) in &crossing.cash {
        investment_net_flow += converted(day, currency, *amount);
    }
    // Holdings only move between investment accounts, so any that came without
    // cash are new to the book as well.
    for (day, currency, amount) in
        in_kind_values(&crossing.in_kind, &all_security, &inside, &instruments, &price_histories)
    {
        let amount = converted(&day, &currency, amount);
        net_flow += amount;
        investment_net_flow += amount;
    }

    // FX on positions held before the window is measured from the day before
    // it; FX on everything held at the end is measured across the window.
    // Splitting them keeps a flow posted on the first day from borrowing the
    // previous day's rate.
    let (fx_before, fx_before_missing, fx_before_estimated) = net_worth_fx_effect(
        &start_state,
        &start_day,
        from,
        &price_histories,
        &fx_histories,
        &instrument_multiplier,
        &investment_accounts,
        false,
        &base_currency,
    );
    let (fx_window, fx_window_missing, fx_window_estimated) = net_worth_fx_effect(
        &end_state,
        from,
        &end_day,
        &price_histories,
        &fx_histories,
        &instrument_multiplier,
        &investment_accounts,
        false,
        &base_currency,
    );
    let (investment_fx_before, investment_fx_before_missing, investment_fx_before_estimated) =
        net_worth_fx_effect(
            &start_state,
            &start_day,
            from,
            &price_histories,
            &fx_histories,
            &instrument_multiplier,
            &investment_accounts,
            true,
            &base_currency,
        );
    let (investment_fx_window, investment_fx_window_missing, investment_fx_window_estimated) =
        net_worth_fx_effect(
            &end_state,
            from,
            &end_day,
            &price_histories,
            &fx_histories,
            &instrument_multiplier,
            &investment_accounts,
            true,
            &base_currency,
        );
    let fx_minor = fx_before + fx_window;
    let investment_fx = investment_fx_before + investment_fx_window;
    missing_fx |= fx_before_missing
        || fx_window_missing
        || investment_fx_before_missing
        || investment_fx_window_missing;
    estimated_fx |= fx_before_estimated
        || fx_window_estimated
        || investment_fx_before_estimated
        || investment_fx_window_estimated;
    let investment_pnl = (end_value.investment_net_minor - start_value.investment_net_minor)
        - investment_net_flow
        - investment_fx;
    let change = (end_value.assets_minor - end_value.liabilities_minor)
        - (start_value.assets_minor - start_value.liabilities_minor);
    let other = change - investment_pnl - fx_minor - net_flow;

    let report_missing_prices = flags.missing_prices || end_value.missing_prices;
    let report_missing_fx =
        flags.missing_fx || end_value.missing_fx || start_value.missing_fx || missing_fx;
    let report_estimated_fx =
        flags.estimated_fx || end_value.estimated_fx || start_value.estimated_fx || estimated_fx;

    Ok(NetWorthReport {
        currency: base_currency.clone(),
        scale: base_scale,
        start_on: points
            .first()
            .map(|point| point.day.clone())
            .unwrap_or_default(),
        end_on: if points.is_empty() {
            String::new()
        } else {
            end_day.clone()
        },
        points,
        attribution: NetWorthAttribution {
            currency: base_currency,
            scale: base_scale,
            start_minor: start_value.assets_minor - start_value.liabilities_minor,
            end_minor: end_value.assets_minor - end_value.liabilities_minor,
            change_minor: change,
            asset_change_minor: end_value.assets_minor - start_value.assets_minor,
            liability_change_minor: end_value.liabilities_minor - start_value.liabilities_minor,
            investment_pnl_minor: investment_pnl,
            fx_minor,
            net_flow_minor: net_flow,
            other_minor: other,
            missing_prices: report_missing_prices,
            missing_fx: report_missing_fx,
            estimated_fx: report_estimated_fx,
        },
        missing_prices: report_missing_prices,
        missing_fx: report_missing_fx,
        estimated_fx: report_estimated_fx,
    })
}

pub(super) fn totals_of(
    accounts: &[Account],
    holdings: &[Holding],
    book: &LoroMapValue,
    base_currency: &str,
    base_scale: i64,
) -> Totals {
    let fx_rates = book.get("fx_rates").and_then(LoroValue::as_map);
    let mut assets = 0i64;
    let mut liabilities = 0i64;
    let mut missing_fx = false;
    let mut missing_prices = false;
    let outside = |id: &str| accounts.iter().any(|account| account.outside_net_worth && account.id == id);
    for account in accounts.iter().filter(|account| !account.outside_net_worth) {
        // A currency held at zero needs no rate.
        for balance in account.balances.iter().filter(|balance| balance.amount_minor != 0) {
            let Some(value) = convert_to_base(
                balance.amount_minor,
                &balance.currency,
                base_currency,
                fx_rates,
            ) else {
                missing_fx = true;
                continue;
            };
            if value >= 0 {
                assets += value;
            } else {
                liabilities -= value;
            }
        }
    }
    for holding in holdings.iter().filter(|holding| !outside(&holding.account_id)) {
        // A trade-priced holding counts at that price but still lacks a
        // market price.
        missing_prices |= holding.price_source == "trade";
        if holding.missing_price {
            missing_prices = true;
            continue;
        }
        if holding.missing_fx {
            missing_fx = true;
            continue;
        }
        let value = holding.market_value_base_minor;
        if value >= 0 {
            assets += value;
        } else {
            liabilities -= value;
        }
    }
    Totals {
        currency: base_currency.into(),
        scale: base_scale,
        assets_minor: assets,
        liabilities_minor: liabilities,
        net_worth_minor: assets - liabilities,
        missing_fx,
        missing_prices,
    }
}
