//! Securities, crypto assets and other instruments.

use super::*;

pub(super) fn valid_instrument_type(kind: &str) -> bool {
    matches!(
        kind,
        "stock"
            | "etf"
            | "fund"
            | "crypto"
            | "option"
            | "bond"
            | "metal_g"
            | "metal_oz"
            // A share in the outcome of an event, worth one when it comes true.
            | "event"
            // A perpetual future, held as if bought on credit: the cash or
            // stablecoin beside it is less by what the contracts are worth.
            | "perp"
    )
}

pub(super) fn instrument_map(book: &LoroMap, id: &str) -> Result<LoroMap, String> {
    let instruments = book
        .get("instruments")
        .and_then(ValueExt::map)
        .ok_or("the book has no instruments")?;
    instruments
        .get(id)
        .and_then(ValueExt::map)
        .ok_or_else(|| format!("no instrument {id}"))
}

/// Rounds a scaled product to the nearest integer, half away from zero. Money
/// never goes through floating point.
pub(super) fn rounded_ratio(numerator: i128, denominator: i128) -> i128 {
    if denominator == 0 {
        return 0;
    }
    let half = denominator / 2;
    if numerator >= 0 {
        (numerator + half) / denominator
    } else {
        (numerator - half) / denominator
    }
}

/// Number of scaled price units per unit of cash, e.g. 1,000,000 per cent.
pub(super) fn price_units_per_minor(scale: i64) -> i128 {
    10i128.pow((PRICE_DECIMALS - scale).max(0) as u32)
}

/// Round once, after applying both the quantity and the contract multiplier.
pub(crate) fn trade_value(
    quantity: i64,
    price_scaled: i64,
    multiplier: i64,
    scale: i64,
) -> Result<i64, String> {
    let product = (quantity as i128 * price_scaled as i128)
        .checked_mul(multiplier.max(1) as i128)
        .ok_or("成交金额超出范围")?;
    let divisor = QUANTITY_SCALE as i128 * price_units_per_minor(scale);
    if product.unsigned_abs() > (i64::MAX as i128 * divisor) as u128 {
        return Err("成交金额超出范围".into());
    }
    Ok(rounded_ratio(product, divisor) as i64)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn create_instrument(
    book: &LoroMap,
    ticker: &str,
    mic: &str,
    name: &str,
    instrument_type: &str,
    currency: &str,
    multiplier: i64,
    underlying_instrument_id: &str,
    option_kind: &str,
    strike_minor: i64,
    expiry_on: &str,
    face_value_minor: i64,
    coupon_rate_bps: i64,
    coupon_frequency: i64,
    maturity_on: &str,
    conversion_instrument_id: &str,
    conversion_ratio_num: i64,
    conversion_ratio_den: i64,
) -> Result<String, String> {
    let ticker = ticker.trim().to_uppercase();
    let mic = mic.trim().to_uppercase();
    let instrument_type = instrument_type.trim();
    if ticker.is_empty() {
        return Err("an instrument needs a ticker".into());
    }
    if !valid_instrument_type(instrument_type) {
        return Err(format!("unknown instrument type {instrument_type}"));
    }
    if instrument_type != "crypto" {
        require_currency(book, currency)?;
    }
    let instruments = book
        .ensure_mergeable_map("instruments")
        .map_err(|error| error.to_string())?;
    let duplicate = instruments.get_deep_value().as_map().is_some_and(|map| {
        map.iter().any(|(_, value)| {
            value.as_map().is_some_and(|map| {
                string_of(Some(map), "ticker")
                    .map(|value| value.to_uppercase())
                    .as_deref()
                    == Some(ticker.as_str())
                    && string_of(Some(map), "mic")
                        .map(|value| value.to_uppercase())
                        .unwrap_or_default()
                        .as_str()
                        == mic.as_str()
                    && string_of(Some(map), "instrument_type").as_deref() == Some(instrument_type)
            })
        })
    });
    if duplicate {
        return Err("该证券已在账本中".into());
    }
    let digest = import::sha256_hex(&format!("{ticker}|{mic}|{instrument_type}"));
    let id = format!("inst-{}", &digest[..24]);
    if instruments.get(&id).is_some() {
        return Err("该证券已在账本中".into());
    }
    if multiplier <= 0 {
        return Err("乘数必须大于零".into());
    }
    let option_kind = option_kind.trim();
    if instrument_type == "option" {
        if underlying_instrument_id.trim().is_empty() {
            return Err("期权需要关联证券".into());
        }
        if underlying_instrument_id.trim() == id {
            return Err("期权的关联证券不能是自己".into());
        }
        let underlying = instrument_map(book, underlying_instrument_id.trim())?;
        if map_string(&underlying, "instrument_type").as_deref() == Some("option") {
            return Err("期权的关联证券不能是另一个期权".into());
        }
        if !matches!(option_kind, "call" | "put") {
            return Err("期权类型只能是 call 或 put".into());
        }
        if strike_minor <= 0 {
            return Err("期权行权价必须大于零".into());
        }
        if expiry_on.trim().is_empty() {
            return Err("期权需要到期日".into());
        }
        require_date(expiry_on)?;
    } else if !option_kind.is_empty() {
        return Err("只有期权可以有 call/put 类型".into());
    }
    if instrument_type == "bond" {
        let has_bond_terms = face_value_minor != 0
            || coupon_rate_bps != 0
            || coupon_frequency != 0
            || !maturity_on.trim().is_empty()
            || !conversion_instrument_id.trim().is_empty();
        if has_bond_terms {
            if face_value_minor <= 0 {
                return Err("债券面值必须大于零".into());
            }
            if maturity_on.trim().is_empty() {
                return Err("债券需要到期日".into());
            }
            require_date(maturity_on)?;
            if coupon_rate_bps < 0 {
                return Err("票息率不能为负".into());
            }
            if coupon_rate_bps > 0 && coupon_frequency <= 0 {
                return Err("付息频率必须大于零".into());
            }
            if !conversion_instrument_id.trim().is_empty() {
                if conversion_instrument_id.trim() == id {
                    return Err("转股资产不能是债券自己".into());
                }
                instrument_map(book, conversion_instrument_id.trim())?;
                if conversion_ratio_num <= 0 || conversion_ratio_den <= 0 {
                    return Err("转股比例必须大于零".into());
                }
            }
        }
    } else if !conversion_instrument_id.trim().is_empty() {
        return Err("只有债券可以设置转股资产".into());
    }
    let instrument = instruments
        .ensure_mergeable_map(&id)
        .map_err(|error| error.to_string())?;
    let stored_currency = if instrument_type == "crypto" {
        ""
    } else {
        currency.trim()
    };
    let name = if name.trim().is_empty() {
        ticker.as_str()
    } else {
        name.trim()
    };
    for (key, value) in [
        ("ticker", ticker.as_str()),
        ("asset_unit", ticker.as_str()),
        ("mic", mic.as_str()),
        ("name", name),
        ("instrument_type", instrument_type),
        ("currency", stored_currency),
        ("underlying_instrument_id", underlying_instrument_id.trim()),
        ("option_kind", option_kind),
        ("expiry_on", expiry_on.trim()),
        ("maturity_on", maturity_on.trim()),
        ("conversion_instrument_id", conversion_instrument_id.trim()),
        ("created_at", CREATED_AT),
    ] {
        instrument
            .insert(key, value)
            .map_err(|error| error.to_string())?;
    }
    for (key, value) in [
        ("multiplier", multiplier),
        ("strike_minor", strike_minor),
        ("face_value_minor", face_value_minor),
        ("coupon_rate_bps", coupon_rate_bps),
        ("coupon_frequency", coupon_frequency),
        ("conversion_ratio_num", conversion_ratio_num),
        ("conversion_ratio_den", conversion_ratio_den),
    ] {
        instrument
            .insert(key, json!(value))
            .map_err(|error| error.to_string())?;
    }
    Ok(id)
}

pub(super) fn read_instruments(
    book: &LoroMapValue,
    currencies: Option<&LoroMapValue>,
    histories: &PriceHistories,
) -> Vec<Instrument> {
    let Some(instruments) = book.get("instruments").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let base_currency = book
        .get("meta")
        .and_then(LoroValue::as_map)
        .and_then(|meta| string_of(Some(meta), "base_currency"))
        .unwrap_or_else(|| BASE_CURRENCY.into());
    let mut out: Vec<Instrument> = instruments
        .iter()
        .map(|(id, value)| {
            let map = value.as_map();
            let instrument_type = string_of(map, "instrument_type").unwrap_or_default();
            let currency = string_of(map, "currency").unwrap_or_default();
            let scale = if instrument_type == "crypto" {
                currency_scale(currencies, &base_currency).unwrap_or(BASE_SCALE)
            } else {
                currency_scale(currencies, &currency).unwrap_or(BASE_SCALE)
            };
            let latest = histories
                .get(id)
                .and_then(|history| history.last_key_value());
            let ticker = string_of(map, "ticker").unwrap_or_else(|| id.clone());
            Instrument {
                id: id.clone(),
                ticker: ticker.clone(),
                asset_unit: ticker.clone(),
                mic: string_of(map, "mic").unwrap_or_default(),
                name: string_of(map, "name").unwrap_or(ticker),
                sector: string_of(map, "sector").unwrap_or_default(),
                region: string_of(map, "region").unwrap_or_default(),
                instrument_type,
                multiplier: int_of(map, "multiplier").max(1),
                underlying_instrument_id: string_of(map, "underlying_instrument_id")
                    .unwrap_or_default(),
                option_kind: string_of(map, "option_kind").unwrap_or_default(),
                strike_minor: int_of(map, "strike_minor"),
                expiry_on: string_of(map, "expiry_on").unwrap_or_default(),
                face_value_minor: int_of(map, "face_value_minor"),
                coupon_rate_bps: int_of(map, "coupon_rate_bps"),
                coupon_frequency: int_of(map, "coupon_frequency"),
                maturity_on: string_of(map, "maturity_on").unwrap_or_default(),
                conversion_instrument_id: string_of(map, "conversion_instrument_id")
                    .unwrap_or_default(),
                conversion_ratio_num: int_of(map, "conversion_ratio_num"),
                conversion_ratio_den: int_of(map, "conversion_ratio_den"),
                currency: currency.clone(),
                scale,
                previous_price_scaled: histories
                    .get(id)
                    .and_then(|history| history.values().rev().nth(1))
                    .map_or(0, |point| point.price_scaled),
                price_scaled: latest.map_or(0, |(_, point)| point.price_scaled),
                price_currency: latest
                    .map(|(_, point)| point.currency.clone())
                    .unwrap_or_default(),
                price_scale: PRICE_DECIMALS,
                price_on: latest.map(|(day, _)| day.clone()).unwrap_or_default(),
                missing_price: latest.is_none(),
                price_source: latest
                    .map(|(_, point)| point.source.to_string())
                    .unwrap_or_default(),
            }
        })
        .collect();
    out.sort_by(|a, b| a.ticker.cmp(&b.ticker).then_with(|| a.id.cmp(&b.id)));
    out
}
