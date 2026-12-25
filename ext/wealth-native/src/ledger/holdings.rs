//! Holdings valued at the latest prices.

use super::*;

pub(super) fn read_holdings(
    book: &LoroMapValue,
    accounts: &[Account],
    instruments: &[Instrument],
    positions: &BTreeMap<(String, String), (i64, i64)>,
    lots: &BTreeMap<(String, String), Vec<LotState>>,
    base_currency: &str,
    crypto_fiat_rates: &[CryptoFiatRate],
    pair_prices: &[PairPrice],
) -> Vec<Holding> {
    let fx_rates = book.get("fx_rates").and_then(LoroValue::as_map);
    let account_by_id: BTreeMap<&str, &Account> = accounts
        .iter()
        .map(|account| (account.id.as_str(), account))
        .collect();
    let instrument_by_id: BTreeMap<&str, &Instrument> = instruments
        .iter()
        .map(|instrument| (instrument.id.as_str(), instrument))
        .collect();
    let mut out = Vec::new();
    for ((account_id, instrument_id), (quantity_scaled, cost_minor)) in positions {
        if *quantity_scaled == 0 {
            continue;
        }
        let (Some(account), Some(instrument)) = (
            account_by_id.get(account_id.as_str()),
            instrument_by_id.get(instrument_id.as_str()),
        ) else {
            continue;
        };
        let valuation_currency = if instrument.instrument_type == "crypto" {
            base_currency
        } else {
            instrument.currency.as_str()
        };
        let valuation_scale = if instrument.instrument_type == "crypto" {
            currency_scale(
                book.get("currencies").and_then(LoroValue::as_map),
                valuation_currency,
            )
            .unwrap_or(BASE_SCALE)
        } else {
            instrument.scale
        };
        let lane = lots.get(&(account_id.clone(), instrument_id.clone()));
        let mut cost_currencies = BTreeSet::new();
        let mut settlement_currencies = BTreeSet::new();
        if let Some(lane) = lane {
            for lot in lane {
                if !lot.cost_currency.is_empty() {
                    cost_currencies.insert(lot.cost_currency.clone());
                }
                if !lot.settlement_currency.is_empty() {
                    settlement_currencies.insert(lot.settlement_currency.clone());
                }
            }
        }
        let cost_currency = if cost_currencies.len() == 1 {
            cost_currencies.into_iter().next().unwrap_or_default()
        } else if cost_currencies.is_empty() {
            valuation_currency.to_string()
        } else {
            "MULTI".into()
        };
        let settlement_currency = if settlement_currencies.len() == 1 {
            settlement_currencies.into_iter().next().unwrap_or_default()
        } else if settlement_currencies.is_empty() {
            String::new()
        } else {
            "MULTI".into()
        };
        let mut effective_price_scaled = instrument.price_scaled;
        let mut effective_price_currency = instrument.price_currency.clone();
        let mut effective_price_on = instrument.price_on.clone();
        let mut effective_price_source = instrument.price_source.clone();
        let mut effective_has_price =
            !instrument.missing_price
                && (instrument.instrument_type == "crypto"
                    || instrument.price_currency == valuation_currency);
        let mut quote_crypto = String::new();
        let mut quote_price_scaled = 0i64;
        let mut quote_value_scaled = 0i64;
        let mut computed_market_minor: Option<i64> = None;

        if instrument.instrument_type == "crypto" {
            let ticker = instrument.ticker.to_uppercase();
            if !account.display_crypto.is_empty() {
                let target = account.display_crypto.to_uppercase();
                quote_crypto = target.clone();
                if let Some((pair_ratio, pair_scaled, pair_day, pair_src)) =
                    resolve_pair_rate(pair_prices, &ticker, &target, &account.institution)
                {
                    quote_price_scaled = pair_scaled;
                    quote_value_scaled = (*quantity_scaled as f64 * pair_ratio).round() as i64;
                    if let Some((fiat_rate, fiat_day, fiat_src)) = crypto_fiat_in(
                        &target,
                        valuation_currency,
                        base_currency,
                        crypto_fiat_rates,
                        fx_rates,
                        instruments,
                    ) {
                        let unit_fiat = pair_ratio * fiat_rate as f64;
                        let unit_scaled = unit_fiat.round() as i64;
                        let minor_factor = 10f64.powi(valuation_scale as i32) / PRICE_SCALE as f64;
                        let value_minor =
                            ((*quantity_scaled as f64 / QUANTITY_SCALE as f64) * unit_fiat * minor_factor)
                                .round() as i64;
                        effective_price_scaled = unit_scaled;
                        effective_price_currency = valuation_currency.to_string();
                        effective_price_on = if pair_day.is_empty() { fiat_day } else { pair_day };
                        effective_price_source = if pair_src == "exact" { fiat_src } else { pair_src };
                        effective_has_price = true;
                        computed_market_minor = Some(value_minor);
                    }
                }
            } else if let Some(entry) = crypto_fiat_rates
                .iter()
                .find(|r| r.ticker == ticker && r.rate_scaled > 0)
            {
                if let Some(unit_scaled) = convert_rate_fiat(
                    entry.rate_scaled,
                    &entry.currency,
                    valuation_currency,
                    base_currency,
                    fx_rates,
                ) {
                    effective_price_scaled = unit_scaled;
                    effective_price_currency = valuation_currency.to_string();
                    effective_price_on = entry.updated_on.clone();
                    effective_price_source = "manual".into();
                    effective_has_price = true;
                }
            } else {
                // No display_crypto on the account: try converting via any book-wide benchmark crypto.
                for entry in crypto_fiat_rates {
                    if entry.rate_scaled <= 0 {
                        continue;
                    }
                    if let (Some((pair_ratio, _, pair_day, pair_src)), Some(fiat_rate)) = (
                        resolve_pair_rate(pair_prices, &ticker, &entry.ticker, &account.institution),
                        convert_rate_fiat(
                            entry.rate_scaled,
                            &entry.currency,
                            valuation_currency,
                            base_currency,
                            fx_rates,
                        ),
                    ) {
                        let unit_fiat = pair_ratio * fiat_rate as f64;
                        let minor_factor = 10f64.powi(valuation_scale as i32) / PRICE_SCALE as f64;
                        let value_minor =
                            ((*quantity_scaled as f64 / QUANTITY_SCALE as f64) * unit_fiat * minor_factor)
                                .round() as i64;
                        effective_price_scaled = unit_fiat.round() as i64;
                        effective_price_currency = valuation_currency.to_string();
                        effective_price_on = if pair_day.is_empty() {
                            entry.updated_on.clone()
                        } else {
                            pair_day
                        };
                        effective_price_source = if pair_src == "exact" {
                            "manual".into()
                        } else {
                            pair_src
                        };
                        effective_has_price = true;
                        computed_market_minor = Some(value_minor);
                        break;
                    }
                }
            }
        }

        let market_value_minor = if let Some(minor) = computed_market_minor {
            Some(minor)
        } else if effective_has_price && effective_price_currency == valuation_currency {
            trade_value(
                *quantity_scaled,
                effective_price_scaled,
                instrument.multiplier,
                valuation_scale,
            )
            .ok()
        } else {
            None
        };
        let has_price = market_value_minor.is_some();
        let market_value_minor = market_value_minor.unwrap_or(0);
        let converted = if has_price {
            convert_to_base(
                market_value_minor,
                valuation_currency,
                base_currency,
                fx_rates,
            )
        } else {
            None
        };
        let missing_fx = has_price && converted.is_none();
        out.push(Holding {
            account_id: account_id.clone(),
            account_name: account.name.clone(),
            instrument_id: instrument_id.clone(),
            ticker: instrument.ticker.clone(),
            asset_unit: instrument.asset_unit.clone(),
            name: instrument.name.clone(),
            instrument_type: instrument.instrument_type.clone(),
            currency: valuation_currency.to_string(),
            scale: valuation_scale,
            quantity_scaled: *quantity_scaled,
            short: *quantity_scaled < 0,
            multiplier: instrument.multiplier,
            wac_scaled: rounded_ratio(
                (*cost_minor as i128).abs()
                    * QUANTITY_SCALE as i128
                    * price_units_per_minor(valuation_scale),
                (*quantity_scaled as i128).abs(),
            ) as i64,
            cost_minor: *cost_minor,
            cost_currency: cost_currency.clone(),
            cost_scale: book
                .get("currencies")
                .and_then(LoroValue::as_map)
                .and_then(|currencies| currency_scale(Some(currencies), &cost_currency))
                .unwrap_or(valuation_scale),
            settlement_currency,
            cost_basis: account.cost_basis.clone(),
            price_scaled: effective_price_scaled,
            price_currency: effective_price_currency,
            price_scale: instrument.price_scale,
            price_on: effective_price_on,
            price_source: effective_price_source,
            market_value_minor,
            market_value_base_minor: converted.unwrap_or(0),
            unrealized_minor: if has_price {
                market_value_minor - *cost_minor
            } else {
                0
            },
            missing_price: !has_price,
            missing_fx,
            quote_crypto,
            quote_price_scaled,
            quote_value_scaled,
        });
    }
    out.sort_by(|left, right| {
        left.account_name
            .cmp(&right.account_name)
            .then_with(|| left.ticker.cmp(&right.ticker))
            .then_with(|| left.instrument_id.cmp(&right.instrument_id))
    });
    out
}
