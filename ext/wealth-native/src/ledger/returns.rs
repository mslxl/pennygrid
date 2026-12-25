//! Performance of accounts: flows, returns and series.

use super::*;

/// Money and holdings that crossed the edge of a set of investment accounts.
#[derive(Default)]
pub(super) struct PortfolioFlows<'a> {
    pub(super) cash: Vec<(&'a str, &'a str, i64)>,
    /// Holdings that came or went without cash: a position sync, or a transfer
    /// to or from an account outside the set.
    pub(super) in_kind: Vec<&'a SecurityEvent>,
}

pub(super) fn portfolio_flows<'a>(
    postings: &'a [NetWorthPosting],
    security: &'a [SecurityEvent],
    inside: &dyn Fn(&str) -> bool,
) -> PortfolioFlows<'a> {
    let is_flow = |primitive: &str| matches!(primitive, "transfer" | "adjustment" | "valuation");
    // For each transaction that moved holdings: whether some and whether all
    // of them moved inside the set.
    let mut moved: BTreeMap<&str, (bool, bool)> = BTreeMap::new();
    for event in security {
        let held_inside = inside(&event.account_id);
        let entry = moved.entry(event.tx_id.as_str()).or_insert((false, true));
        entry.0 |= held_inside;
        entry.1 &= held_inside;
    }
    let mut flows = PortfolioFlows::default();
    for posting in postings {
        let paid_inside = inside(&posting.account_id);
        let amount = if is_flow(&posting.primitive) {
            if paid_inside { posting.amount_minor } else { 0 }
        } else {
            // A trade settled in another account pays that cash in or out.
            match (moved.get(posting.tx_id.as_str()), paid_inside) {
                (Some((true, _)), false) => -posting.amount_minor,
                (Some((false, _)), true) => posting.amount_minor,
                _ => 0,
            }
        };
        if amount != 0 {
            flows.cash.push((&posting.day, &posting.currency, amount));
        }
    }
    flows.in_kind = security
        .iter()
        .filter(|event| is_flow(&event.primitive) && inside(&event.account_id))
        .filter(|event| {
            event.primitive != "transfer"
                || moved.get(event.tx_id.as_str()).is_some_and(|(_, all)| !all)
        })
        .collect();
    flows
}

/// What holdings that moved without cash were worth, as (day, currency, minor
/// units). They count at that day's price, not at cost, so a gain made before
/// they arrived is no return. When only a trade price or none is known, the
/// step to the first market price counts as part of the flow as well.
pub(super) fn in_kind_values(
    in_kind: &[&SecurityEvent],
    security: &[SecurityEvent],
    inside: &dyn Fn(&str) -> bool,
    instruments: &[Instrument],
    price_histories: &PriceHistories,
) -> Vec<(String, String, i64)> {
    let mut out = Vec::new();
    let value = |instrument_id: &str, units: i64, price: &PricePoint| -> i64 {
        let multiplier = instruments
            .iter()
            .find(|instrument| instrument.id == instrument_id)
            .map_or(1, |instrument| instrument.multiplier.max(1));
        trade_value(units, price.price_scaled, multiplier, price.scale).unwrap_or(0)
    };
    let mut unquoted: BTreeMap<&str, i64> = BTreeMap::new();
    for event in in_kind {
        let price = price_histories
            .get(&event.instrument_id)
            .and_then(|history| price_at(history, &event.occurred_on));
        if price.as_ref().is_none_or(|price| price.source == "trade") {
            *unquoted.entry(event.instrument_id.as_str()).or_default() += event.quantity_scaled;
        }
        if let Some(price) = price {
            let amount = value(&event.instrument_id, event.quantity_scaled, &price);
            out.push((event.occurred_on.clone(), price.currency, amount));
        }
    }
    for (instrument_id, units) in unquoted {
        let Some(history) = price_histories.get(instrument_id) else {
            continue;
        };
        let Some((day, market)) = history.iter().find(|(_, point)| point.source != "trade") else {
            continue;
        };
        let held: i64 = security
            .iter()
            .filter(|event| {
                event.instrument_id == instrument_id
                    && event.occurred_on < *day
                    && inside(&event.account_id)
            })
            .map(|event| event.quantity_scaled)
            .sum();
        let units = if units > 0 {
            units.min(held.max(0))
        } else {
            units.max(held.min(0))
        };
        out.push((day.clone(), market.currency.clone(), value(instrument_id, units, market)));
        if let Some((_, before)) = history.range(..day.clone()).next_back() {
            out.push((day.clone(), before.currency.clone(), -value(instrument_id, units, before)));
        }
    }
    out
}

/// The performance of `account_ids` valued as one portfolio: a transfer
/// between two of them is no flow. The series has at most `series_points`.
#[allow(clippy::too_many_arguments)]
pub(super) fn account_performance(
    book: &LoroMapValue,
    account_ids: &[&str],
    account_name: &str,
    instruments: &[Instrument],
    quote_histories: &PriceHistories,
    fx_histories: &BTreeMap<String, FxHistory>,
    base_currency: &str,
    base_scale: i64,
    benchmark: Option<&Instrument>,
    series_points: usize,
) -> Option<AccountPerformance> {
    let inside = |id: &str| account_ids.contains(&id);
    // A reversed transaction and its reversal cancel out; the holdings already
    // leave both out, so the cash does too.
    let mut postings = net_worth_postings(book);
    postings.retain(|posting| !posting.reversed);
    let mut security = security_events(book);
    let crossing = portfolio_flows(&postings, &security, &inside);
    let mut flows: BTreeMap<String, BTreeMap<String, i64>> = BTreeMap::new();
    for (day, currency, amount) in &crossing.cash {
        *flows
            .entry(day.to_string())
            .or_default()
            .entry(currency.to_string())
            .or_insert(0) += amount;
    }
    // The net-invested line takes holdings that moved without cash at their
    // cost, while the return takes them at their value: this is the difference.
    let mut cost_over_value: BTreeMap<String, f64> = BTreeMap::new();
    let to_base = |day: &str, currency: &str, amount: i64| {
        fx_rate_to(fx_histories, day, currency, base_currency)
            .map_or(0.0, |(rate, _)| amount as f64 * rate as f64 / FX_SCALE as f64)
    };
    for event in &crossing.in_kind {
        *cost_over_value.entry(event.occurred_on.clone()).or_default() +=
            to_base(&event.occurred_on, &event.cost_currency, event.book_value_minor);
    }
    for (day, currency, amount) in
        in_kind_values(&crossing.in_kind, &security, &inside, instruments, quote_histories)
    {
        *cost_over_value.entry(day.clone()).or_default() -= to_base(&day, &currency, amount);
        *flows.entry(day).or_default().entry(currency).or_insert(0) += amount;
    }
    postings.retain(|posting| inside(&posting.account_id));
    security.retain(|event| inside(&event.account_id));
    if postings.is_empty() && security.is_empty() {
        return None;
    }
    let mut earliest = postings
        .iter()
        .map(|event| event.day.as_str())
        .chain(security.iter().map(|event| event.occurred_on.as_str()))
        .min()
        .unwrap_or_default()
        .to_string();
    if earliest.is_empty() {
        return None;
    }
    let mut latest = postings
        .iter()
        .map(|event| event.day.as_str())
        .chain(security.iter().map(|event| event.occurred_on.as_str()))
        .max()
        .unwrap_or_default()
        .to_string();
    let instrument_currency: BTreeMap<&str, &str> = instruments
        .iter()
        .map(|instrument| {
            (
                instrument.id.as_str(),
                if instrument.instrument_type == "crypto" {
                    base_currency
                } else {
                    instrument.currency.as_str()
                },
            )
        })
        .collect();
    let instrument_multiplier: BTreeMap<&str, i64> = instruments
        .iter()
        .map(|instrument| (instrument.id.as_str(), instrument.multiplier))
        .collect();
    let held: BTreeSet<&str> = security
        .iter()
        .map(|event| event.instrument_id.as_str())
        .collect();
    let mut currencies: BTreeSet<String> = postings
        .iter()
        .map(|event| event.currency.clone())
        .collect();
    for id in &held {
        if let Some(currency) = instrument_currency.get(id) {
            currencies.insert((*currency).to_string());
        }
        if let Some(history) = quote_histories.get(*id) {
            if let Some((day, _)) = history.iter().next_back() {
                latest = latest.max(day.clone());
            }
        }
    }
    if let Some(benchmark) = benchmark {
        currencies.insert(if benchmark.instrument_type == "crypto" {
            base_currency.to_string()
        } else {
            benchmark.currency.clone()
        });
        if let Some(history) = quote_histories.get(&benchmark.id) {
            if let Some((day, _)) = history.iter().next_back() {
                latest = latest.max(day.clone());
            }
        }
    }
    for (pair, history) in fx_histories {
        let involved = pair
            .split_once('/')
            .is_some_and(|(from, to)| currencies.contains(from) || currencies.contains(to));
        if !involved {
            continue;
        }
        if let Some((day, _)) = history.points.iter().next_back() {
            latest = latest.max(day.clone());
        }
    }
    let capped_start =
        plan::add_days(&latest, -(PERFORMANCE_MAX_DAYS - 1)).unwrap_or_else(|| earliest.clone());
    let starts_later = capped_start > earliest;
    earliest = earliest.max(capped_start);
    let mut days = Vec::new();
    let mut day = earliest.clone();
    loop {
        days.push(day.clone());
        if day >= latest {
            break;
        }
        let Some(next) = plan::add_days(&day, 1) else {
            break;
        };
        day = next;
        if days.len() as i64 >= PERFORMANCE_MAX_DAYS {
            break;
        }
    }
    let last_day = days.last()?.clone();

    let mut cash: BTreeMap<String, i64> = BTreeMap::new();
    let mut quantity: BTreeMap<String, i64> = BTreeMap::new();
    let mut posting_index = 0usize;
    let mut security_index = 0usize;
    let mut base_points: Vec<DailyPoint> = Vec::new();
    let mut local_points: Vec<DailyPoint> = Vec::new();
    let mut net_flow_minor = 0i64;
    let mut invested: Vec<f64> = Vec::new();
    let mut missing_prices = false;
    let mut missing_fx = false;
    let mut estimated_fx = false;
    let mut end_value_minor = 0i64;

    for day in &days {
        while posting_index < postings.len() && postings[posting_index].day <= *day {
            let event = &postings[posting_index];
            *cash.entry(event.currency.clone()).or_insert(0) += event.amount_minor;
            posting_index += 1;
        }
        while security_index < security.len() && security[security_index].occurred_on <= *day {
            let event = &security[security_index];
            *quantity.entry(event.instrument_id.clone()).or_insert(0) += event.quantity_scaled;
            security_index += 1;
        }

        let mut base_flow = 0f64;
        let mut local_flow = 0f64;
        if let Some(by_currency) = flows.get(day) {
            for (currency, amount) in by_currency {
                if *amount == 0 {
                    continue;
                }
                if let Some((rate, estimated)) =
                    fx_rate_to(fx_histories, day, currency, base_currency)
                {
                    base_flow += *amount as f64 * rate as f64 / FX_SCALE as f64;
                    estimated_fx |= estimated;
                } else {
                    missing_fx = true;
                }
                if let Some((rate, estimated)) =
                    fx_rate_to(fx_histories, &earliest, currency, base_currency)
                {
                    local_flow += *amount as f64 * rate as f64 / FX_SCALE as f64;
                    estimated_fx |= estimated;
                } else {
                    missing_fx = true;
                }
            }
        }
        net_flow_minor += base_flow.round() as i64;

        let mut base_value = 0f64;
        let mut local_value = 0f64;
        for (currency, amount) in &cash {
            if *amount == 0 {
                continue;
            }
            if let Some((rate, estimated)) = fx_rate_to(fx_histories, day, currency, base_currency)
            {
                base_value += *amount as f64 * rate as f64 / FX_SCALE as f64;
                estimated_fx |= estimated;
            } else {
                missing_fx = true;
            }
            if let Some((rate, estimated)) =
                fx_rate_to(fx_histories, &earliest, currency, base_currency)
            {
                local_value += *amount as f64 * rate as f64 / FX_SCALE as f64;
                estimated_fx |= estimated;
            } else {
                missing_fx = true;
            }
        }
        let mut priced = true;
        for (instrument_id, units) in &quantity {
            if *units == 0 {
                continue;
            }
            let Some(price) = quote_histories
                .get(instrument_id)
                .and_then(|history| price_at(history, day))
            else {
                missing_prices = true;
                priced = false;
                continue;
            };
            missing_prices |= price.source == "trade";
            let multiplier = instrument_multiplier
                .get(instrument_id.as_str())
                .copied()
                .unwrap_or(1);
            let Ok(market_value) = trade_value(*units, price.price_scaled, multiplier, price.scale)
            else {
                missing_prices = true;
                priced = false;
                continue;
            };
            let market_value = market_value as f64;
            if let Some((rate, estimated)) =
                fx_rate_to(fx_histories, day, &price.currency, base_currency)
            {
                base_value += market_value * rate as f64 / FX_SCALE as f64;
                estimated_fx |= estimated;
            } else {
                missing_fx = true;
            }
            if let Some((rate, estimated)) =
                fx_rate_to(fx_histories, &earliest, &price.currency, base_currency)
            {
                local_value += market_value * rate as f64 / FX_SCALE as f64;
                estimated_fx |= estimated;
            } else {
                missing_fx = true;
            }
        }
        let paid_in = base_flow + cost_over_value.get(day).copied().unwrap_or(0.0);
        invested.push(match invested.last() {
            Some(before) => before + paid_in,
            None if starts_later => base_value,
            None => paid_in,
        });
        base_points.push(DailyPoint {
            value: base_value,
            flow: base_flow,
            priced,
        });
        local_points.push(DailyPoint {
            value: local_value,
            flow: local_flow,
            priced,
        });
        end_value_minor = base_value.round() as i64;
    }

    let base_returns = performance::returns(&base_points);
    let local_returns = performance::returns(&local_points);
    let day_count = (days.len().saturating_sub(1)) as i64;
    let annualized_return = performance::annualize(base_returns.twr, day_count);
    let mut cash_flows: Vec<(i64, f64)> = Vec::new();
    if let Some(first) = base_points.first() {
        if first.value.abs() > 1e-9 {
            cash_flows.push((0, -first.value));
        } else if first.flow.abs() > 1e-9 {
            cash_flows.push((0, -first.flow));
        }
    }
    for (index, point) in base_points.iter().enumerate().skip(1) {
        if point.flow.abs() > 1e-9 {
            cash_flows.push((index as i64, -point.flow));
        }
    }
    if let Some(last) = base_points.last() {
        cash_flows.push(((base_points.len() - 1) as i64, last.value));
    }
    let irr_value = performance::irr(&cash_flows);

    let mut benchmark_instrument_id = String::new();
    let mut benchmark_name = String::new();
    let mut benchmark_return = 0f64;
    let mut has_benchmark = false;
    if let Some(benchmark) = benchmark {
        benchmark_instrument_id = benchmark.id.clone();
        benchmark_name = format!("{} · {}", benchmark.ticker, benchmark.name);
        if let Some(history) = quote_histories.get(&benchmark.id) {
            if let (Some(start_price), Some(end_price)) =
                (market_price_at(history, &earliest), market_price_at(history, &last_day))
            {
                let mut convert = |price: &PricePoint, day: &str| -> Option<f64> {
                    match fx_rate_to(fx_histories, day, &price.currency, base_currency) {
                        Some((rate, estimated)) => {
                            estimated_fx |= estimated;
                            Some(price.price_scaled as f64 * rate as f64 / FX_SCALE as f64)
                        }
                        None => {
                            missing_fx = true;
                            None
                        }
                    }
                };
                if let (Some(start_value), Some(end_value)) = (
                    convert(&start_price, &earliest),
                    convert(&end_price, &last_day),
                ) {
                    if start_value > 0.0 {
                        benchmark_return = end_value / start_value - 1.0;
                        has_benchmark = true;
                    }
                }
            }
        }
    }
    let series = performance_series(
        &days,
        &base_points,
        &invested,
        &base_returns.index,
        benchmark.and_then(|benchmark| quote_histories.get(&benchmark.id)),
        fx_histories,
        base_currency,
        series_points,
    );
    let partial = missing_prices
        || missing_fx
        || estimated_fx
        || (!benchmark_instrument_id.is_empty() && !has_benchmark);
    let asset_return = local_returns.twr;
    let fx_return = if 1.0 + asset_return != 0.0 {
        (1.0 + base_returns.twr) / (1.0 + asset_return) - 1.0
    } else {
        0.0
    };
    Some(AccountPerformance {
        account_id: account_ids.join(","),
        account_name: account_name.to_string(),
        currency: base_currency.to_string(),
        scale: base_scale,
        start_on: earliest,
        end_on: last_day,
        days: day_count,
        observations: base_returns.observations as i64,
        start_value_minor: base_points
            .first()
            .map_or(0, |point| point.value.round() as i64),
        end_value_minor,
        net_flow_minor,
        twr: base_returns.twr,
        annualized_return,
        irr: irr_value.unwrap_or(0.0),
        max_drawdown: base_returns.max_drawdown,
        volatility: base_returns.volatility,
        asset_return,
        fx_return,
        benchmark_instrument_id,
        benchmark_name,
        benchmark_return,
        excess_return: base_returns.twr - benchmark_return,
        has_irr: irr_value.is_some(),
        has_benchmark,
        partial,
        missing_prices,
        missing_fx,
        estimated_fx,
        series,
    })
}

const PERFORMANCE_SERIES_POINTS: usize = 180;

/// Samples the cumulative return path evenly, keeping the last day. The
/// benchmark is valued at each sampled day against its first priced day, so a
/// missing price or rate only drops that point rather than the whole line.
#[allow(clippy::too_many_arguments)]
fn performance_series(
    days: &[String],
    points: &[DailyPoint],
    invested: &[f64],
    index: &[f64],
    benchmark_history: Option<&BTreeMap<String, PricePoint>>,
    fx_histories: &BTreeMap<String, FxHistory>,
    base_currency: &str,
    max_points: usize,
) -> Vec<PerformancePoint> {
    let count = days.len().min(points.len()).min(index.len());
    if count == 0 {
        return Vec::new();
    }
    let step = count.div_ceil(max_points).max(1);
    let mut sampled: Vec<usize> = (0..count).step_by(step).collect();
    if sampled.last() != Some(&(count - 1)) {
        sampled.push(count - 1);
    }
    let benchmark_value = |day: &str| -> Option<f64> {
        let price = market_price_at(benchmark_history?, day)?;
        let (rate, _) = fx_rate_to(fx_histories, day, &price.currency, base_currency)?;
        Some(price.price_scaled as f64 * rate as f64 / FX_SCALE as f64)
    };
    let benchmark_start = benchmark_value(&days[0]).filter(|value| *value > 0.0);
    sampled
        .into_iter()
        .map(|at| {
            let benchmark = benchmark_start
                .and_then(|start| benchmark_value(&days[at]).map(|value| value / start - 1.0));
            PerformancePoint {
                day: days[at].clone(),
                priced: points[at].priced,
                twr: index[at] - 1.0,
                value_minor: points[at].value.round() as i64,
                net_invested_minor: invested[at].round() as i64,
                benchmark_return: benchmark.unwrap_or(0.0),
                has_benchmark: benchmark.is_some(),
            }
        })
        .collect()
}

pub(super) fn read_performance(
    book: &LoroMapValue,
    accounts: &[Account],
    instruments: &[Instrument],
    price_histories: &PriceHistories,
    base_currency: &str,
    base_scale: i64,
    benchmark_instrument_id: &str,
) -> Vec<AccountPerformance> {
    let fx_histories = read_fx_histories(book);
    let benchmark = instruments
        .iter()
        .find(|instrument| instrument.id == benchmark_instrument_id);
    let mut out: Vec<AccountPerformance> = accounts
        .iter()
        .filter(|account| account.kind == "investment")
        .filter_map(|account| {
            account_performance(
                book,
                &[account.id.as_str()],
                &account.name,
                instruments,
                price_histories,
                &fx_histories,
                base_currency,
                base_scale,
                benchmark,
                PERFORMANCE_SERIES_POINTS,
            )
        })
        .collect();
    out.sort_by(|left, right| left.account_name.cmp(&right.account_name));
    out
}
