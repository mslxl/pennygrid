//! Currencies and exchange rates.

use super::*;

pub(super) fn require_currency(book: &LoroMap, code: &str) -> Result<(), String> {
    let currencies = book
        .get("currencies")
        .and_then(ValueExt::map)
        .ok_or("the book has no currencies")?;
    if currencies.get(code).is_none() {
        return Err(format!("unknown currency {code}"));
    }
    Ok(())
}

/// Stores the latest rate for one direction of a currency pair. Conversion
/// falls back to the inverse entry, so only one direction needs saving.
pub(super) fn set_fx_rate(
    book: &LoroMap,
    issued_at: &str,
    from_currency: &str,
    to_currency: &str,
    rate_scaled: i64,
    occurred_on: &str,
) -> Result<(), String> {
    if from_currency == to_currency {
        return Err("a currency cannot be converted to itself".into());
    }
    require_currency(book, from_currency)?;
    require_currency(book, to_currency)?;
    if rate_scaled <= 0 {
        return Err("the rate must be greater than zero".into());
    }
    if !occurred_on.trim().is_empty() {
        require_date(occurred_on)?;
    }
    let rates = book
        .ensure_mergeable_map("fx_rates")
        .map_err(|error| error.to_string())?;
    let rate = rates
        .ensure_mergeable_map(&format!("{from_currency}/{to_currency}"))
        .map_err(|error| error.to_string())?;
    rate.insert("rate_scaled", json!(rate_scaled))
        .map_err(|error| error.to_string())?;
    rate.insert("updated_at", issued_at.trim())
        .map_err(|error| error.to_string())?;
    if !occurred_on.trim().is_empty() {
        let history = rate
            .ensure_mergeable_map("history")
            .map_err(|error| error.to_string())?;
        let point = history
            .ensure_mergeable_map(occurred_on.trim())
            .map_err(|error| error.to_string())?;
        point
            .insert("rate_scaled", json!(rate_scaled))
            .map_err(|error| error.to_string())?;
        point
            .insert("on", occurred_on.trim())
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn book_base_currency(book: &LoroMap) -> String {
    book.get("meta")
        .and_then(ValueExt::map)
        .and_then(|meta| map_string(&meta, "base_currency"))
        .unwrap_or_else(|| BASE_CURRENCY.into())
}

pub(super) fn convert_with_book(book: &LoroMap, amount: i64, from: &str) -> Result<i64, String> {
    let base = book_base_currency(book);
    let fx_rates = book.get("fx_rates").and_then(ValueExt::map);
    convert_amount(amount, from, &base, |a, b| {
        fx_rates
            .as_ref()
            .and_then(|map| map.get(&format!("{a}/{b}")).and_then(ValueExt::map))
            .map(|map| map_int(&map, "rate_scaled"))
    })
    .ok_or_else(|| format!("set the {from}/{base} exchange rate first"))
}

/// The currencies the app knows: ISO code, the symbol shown before an amount,
/// and the decimal places of an amount (ISO 4217's minor units).
pub(crate) const CURRENCY_CATALOG: &[(&str, &str, i64)] = &[
    ("CNY", "¥", 2),
    ("USD", "$", 2),
    ("EUR", "€", 2),
    ("JPY", "¥", 0),
    ("GBP", "£", 2),
    ("HKD", "HK$", 2),
    ("TWD", "NT$", 2),
    ("MOP", "MOP$", 2),
    ("KRW", "₩", 0),
    ("SGD", "S$", 2),
    ("AUD", "A$", 2),
    ("CAD", "C$", 2),
    ("NZD", "NZ$", 2),
    ("CHF", "CHF", 2),
    ("SEK", "kr", 2),
    ("NOK", "kr", 2),
    ("DKK", "kr", 2),
    ("ISK", "kr", 0),
    ("PLN", "zł", 2),
    ("CZK", "Kč", 2),
    ("HUF", "Ft", 2),
    ("RUB", "₽", 2),
    ("UAH", "₴", 2),
    ("TRY", "₺", 2),
    ("ILS", "₪", 2),
    ("AED", "AED", 2),
    ("SAR", "SAR", 2),
    ("QAR", "QAR", 2),
    ("KWD", "KD", 3),
    ("EGP", "E£", 2),
    ("ZAR", "R", 2),
    ("NGN", "₦", 2),
    ("INR", "₹", 2),
    ("PKR", "Rs", 2),
    ("BDT", "৳", 2),
    ("NPR", "Rs", 2),
    ("LKR", "Rs", 2),
    ("THB", "฿", 2),
    ("MYR", "RM", 2),
    ("IDR", "Rp", 2),
    ("PHP", "₱", 2),
    ("VND", "₫", 0),
    ("KHR", "៛", 2),
    ("LAK", "₭", 2),
    ("MMK", "K", 2),
    ("MNT", "₮", 2),
    ("KZT", "₸", 2),
    ("BRL", "R$", 2),
    ("MXN", "MX$", 2),
    ("ARS", "AR$", 2),
    ("CLP", "CLP$", 0),
    ("COP", "COL$", 2),
];

pub(crate) fn catalog_scale(code: &str) -> i64 {
    CURRENCY_CATALOG
        .iter()
        .find(|(known, _, _)| *known == code)
        .map(|(_, _, scale)| *scale)
        .unwrap_or(BASE_SCALE)
}

/// The app's currencies, in the order the list offers them.
pub(crate) fn currency_catalog() -> Vec<Currency> {
    CURRENCY_CATALOG
        .iter()
        .map(|(code, symbol, scale)| Currency {
            code: (*code).into(),
            scale: *scale,
            symbol: (*symbol).into(),
        })
        .collect()
}

/// Adds a currency of the app's list to the book.
pub(super) fn add_currency(book: &LoroMap, code: &str) -> Result<(), String> {
    let code = code.trim().to_uppercase();
    if !CURRENCY_CATALOG.iter().any(|(known, _, _)| *known == code) {
        return Err(format!("unknown currency {code}"));
    }
    ensure_currency(book, &code)
}

/// Makes sure the book has `code`: a currency of the app's list keeps its
/// symbol and decimal places; another one (from an import) gets its code as
/// the symbol and two places.
pub(super) fn ensure_currency(book: &LoroMap, code: &str) -> Result<(), String> {
    let code = code.trim().to_uppercase();
    if code.is_empty() {
        return Err("币种不能为空".into());
    }
    let currencies = book
        .ensure_mergeable_map("currencies")
        .map_err(|error| error.to_string())?;
    if currencies.get(&code).is_some() {
        return Ok(());
    }
    let (symbol, scale) = CURRENCY_CATALOG
        .iter()
        .find(|(known, _, _)| *known == code)
        .map(|(_, symbol, scale)| (*symbol, *scale))
        .unwrap_or((code.as_str(), 2));
    let currency = currencies
        .ensure_mergeable_map(&code)
        .map_err(|error| error.to_string())?;
    currency
        .insert("scale", json!(scale))
        .map_err(|error| error.to_string())?;
    currency
        .insert("symbol", symbol)
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn convert_to_base(
    amount: i64,
    from: &str,
    to: &str,
    fx_rates: Option<&LoroMapValue>,
) -> Option<i64> {
    convert_amount(amount, from, to, |a, b| {
        fx_rates
            .and_then(|map| map.get(&format!("{a}/{b}")))
            .and_then(LoroValue::as_map)
            .map(|map| int_of(Some(map), "rate_scaled"))
    })
}

/// Converts an amount through a rate lookup, preferring the direct direction
/// and falling back to the inverse. A missing or non-positive rate returns
/// `None`: values are never silently treated as 1:1. Nothing is nothing in any
/// currency, rate or not.
fn convert_amount(
    amount: i64,
    from: &str,
    to: &str,
    rate_of: impl Fn(&str, &str) -> Option<i64>,
) -> Option<i64> {
    if from == to || amount == 0 {
        return Some(amount);
    }
    if let Some(rate) = rate_of(from, to).filter(|rate| *rate > 0) {
        return Some(((amount as i128 * rate as i128) / FX_SCALE as i128) as i64);
    }
    let inverse = rate_of(to, from).filter(|rate| *rate > 0)?;
    Some(((amount as i128 * FX_SCALE as i128) / inverse as i128) as i64)
}

pub(super) fn read_currencies(currencies: Option<&LoroMapValue>) -> Vec<Currency> {
    let Some(currencies) = currencies else {
        return Vec::new();
    };
    let mut out: Vec<Currency> = currencies
        .iter()
        .filter_map(|(code, value)| {
            let map = value.as_map()?;
            Some(Currency {
                code: code.clone(),
                scale: int_of(Some(map), "scale"),
                symbol: string_of(Some(map), "symbol").unwrap_or_else(|| code.clone()),
            })
        })
        .collect();
    out.sort_by(|a, b| a.code.cmp(&b.code));
    out
}

pub(super) fn read_fx_rates(book: &LoroMapValue) -> Vec<FxRate> {
    let Some(rates) = book.get("fx_rates").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let mut out: Vec<FxRate> = rates
        .iter()
        .filter_map(|(key, value)| {
            let (from, to) = key.split_once('/')?;
            let rate_scaled = int_of(value.as_map(), "rate_scaled");
            if rate_scaled <= 0 {
                return None;
            }
            Some(FxRate {
                from_currency: from.to_owned(),
                to_currency: to.to_owned(),
                rate_scaled,
                scale: FX_SCALE_DIGITS,
            })
        })
        .collect();
    out.sort_by(|a, b| {
        a.from_currency
            .cmp(&b.from_currency)
            .then_with(|| a.to_currency.cmp(&b.to_currency))
    });
    out
}
