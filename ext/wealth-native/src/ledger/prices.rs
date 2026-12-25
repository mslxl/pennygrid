//! Prices of instruments and pairs, and their histories.

use super::*;

impl Store {
    /// Caches an automatic quote for this install only. The Book is not
    /// touched, so the quote never reaches another device or the shared
    /// ledger. A manual price takes precedence on the same day.
    pub(super) fn set_local_quote(
        &mut self,
        instrument_id: &str,
        price_scaled: i64,
        currency: &str,
        occurred_on: &str,
    ) -> Result<Snapshot, String> {
        if price_scaled < 0 {
            return Err("the price must not be negative".into());
        }
        require_date(occurred_on)?;
        let book = self.book.get_map(BOOK_ROOT);
        let instrument = instrument_map(&book, instrument_id)?;
        let instrument_currency =
            map_string(&instrument, "currency").unwrap_or_else(|| BASE_CURRENCY.into());
        let instrument_type = map_string(&instrument, "instrument_type").unwrap_or_default();
        if instrument_type != "crypto" && currency != instrument_currency {
            return Err("价格币种必须与证券币种一致".into());
        }
        if instrument_type == "crypto" && !known_price_currency(&book, currency) {
            return Err("价格币种必须是账本货币或已添加的加密货币".into());
        }
        self.quotes
            .entry(instrument_id.to_string())
            .or_default()
            .insert(
                occurred_on.trim().to_string(),
                PricePoint {
                    price_scaled,
                    currency: currency.to_string(),
                    scale: currency_scale_in(&book, currency),
                    source: "local",
                },
            );
        self.snapshot()
    }

    pub(super) fn set_local_quotes(&mut self, quotes_json: &str) -> Result<Snapshot, String> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct QuoteInput {
            instrument_id: String,
            price_scaled: i64,
            currency: String,
            occurred_on: String,
        }
        let items: Vec<QuoteInput> =
            serde_json::from_str(quotes_json).map_err(|error| format!("invalid quotes: {error}"))?;
        let book = self.book.get_map(BOOK_ROOT);
        for item in items {
            if item.price_scaled < 0 || require_date(&item.occurred_on).is_err() {
                continue;
            }
            let Ok(instrument) = instrument_map(&book, &item.instrument_id) else {
                continue;
            };
            let instrument_currency =
                map_string(&instrument, "currency").unwrap_or_else(|| BASE_CURRENCY.into());
            let instrument_type = map_string(&instrument, "instrument_type").unwrap_or_default();
            if instrument_type != "crypto" && item.currency != instrument_currency {
                continue;
            }
            if instrument_type == "crypto" && !known_price_currency(&book, &item.currency) {
                continue;
            }
            self.quotes
                .entry(item.instrument_id)
                .or_default()
                .insert(
                    item.occurred_on.trim().to_string(),
                    PricePoint {
                        price_scaled: item.price_scaled,
                        currency: item.currency.clone(),
                        scale: currency_scale_in(&book, &item.currency),
                        source: "local",
                    },
                );
        }
        self.snapshot()
    }

    /// Caches daily closes that only feed the return and price charts. They
    /// replace the instrument's earlier ones and never become its valuation
    /// price, nor override a quote or a manual price of the same day.
    pub(super) fn set_local_price_history(&mut self, history_json: &str) -> Result<Snapshot, String> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct HistoryInput {
            instrument_id: String,
            currency: String,
            days: Vec<String>,
            prices_scaled: Vec<i64>,
        }
        let items: Vec<HistoryInput> = serde_json::from_str(history_json)
            .map_err(|error| format!("invalid price history: {error}"))?;
        let book = self.book.get_map(BOOK_ROOT);
        for item in items {
            let Ok(instrument) = instrument_map(&book, &item.instrument_id) else {
                continue;
            };
            let crypto = map_string(&instrument, "instrument_type").as_deref() == Some("crypto");
            let expected = if crypto {
                book_base_currency(&book)
            } else {
                map_string(&instrument, "currency").unwrap_or_else(|| BASE_CURRENCY.into())
            };
            if item.currency != expected {
                continue;
            }
            let scale = currency_scale_in(&book, &item.currency);
            let points = self.quotes.entry(item.instrument_id).or_default();
            points.retain(|_, point| point.source != "history");
            for (day, price_scaled) in item.days.into_iter().zip(item.prices_scaled) {
                if price_scaled <= 0 || require_date(&day).is_err() {
                    continue;
                }
                points.entry(day).or_insert_with(|| PricePoint {
                    price_scaled,
                    currency: item.currency.clone(),
                    scale,
                    source: "history",
                });
            }
        }
        self.snapshot()
    }

    pub(super) fn price_history(&self, instrument_id: &str) -> Result<PriceHistory, String> {
        let value = self.book.get_deep_value();
        let book = value
            .as_map()
            .and_then(|root| root.get(BOOK_ROOT))
            .and_then(LoroValue::as_map)
            .ok_or("the book document has no book")?;
        price_history_on(book, &self.quotes, instrument_id)
    }

    /// The daily return path of one investment account, or of all of them
    /// taken together when `account_id` is empty.
    pub(super) fn return_history(&self, account_id: &str) -> Result<Vec<PerformancePoint>, String> {
        let value = self.book.get_deep_value();
        let book = value
            .as_map()
            .and_then(|root| root.get(BOOK_ROOT))
            .and_then(LoroValue::as_map)
            .ok_or("the book document has no book")?;
        let meta = book.get("meta").and_then(LoroValue::as_map);
        let currencies = book.get("currencies").and_then(LoroValue::as_map);
        let base_currency =
            string_of(meta, "base_currency").unwrap_or_else(|| BASE_CURRENCY.into());
        let base_scale = currency_scale(currencies, &base_currency).unwrap_or(BASE_SCALE);
        let accounts = read_accounts(book, currencies, &account_balances(book));
        let portfolios = read_portfolios(book);
        let members = portfolios.iter().find(|portfolio| portfolio.id == account_id);
        let ids: Vec<&str> = accounts
            .iter()
            .filter(|account| account.kind == "investment")
            .map(|account| account.id.as_str())
            .filter(|id| match members {
                Some(portfolio) => portfolio.account_ids.iter().any(|member| member == id),
                None => account_id.is_empty() || *id == account_id,
            })
            .collect();
        let price_histories = read_price_histories(book, &self.quotes);
        let instruments = read_instruments(book, currencies, &price_histories);
        Ok(account_performance(
            book,
            &ids,
            "",
            &instruments,
            &price_histories,
            &read_fx_histories(book),
            &base_currency,
            base_scale,
            None,
            PERFORMANCE_MAX_DAYS as usize,
        )
        .map(|performance| performance.series)
        .unwrap_or_default())
    }

    pub(super) fn set_local_pair_quote(
        &mut self,
        base_ticker: &str,
        quote_ticker: &str,
        price_scaled: i64,
        occurred_on: &str,
    ) -> Result<Snapshot, String> {
        self.insert_local_pair_quote(base_ticker, quote_ticker, price_scaled, occurred_on, "")?;
        self.snapshot()
    }

    pub(super) fn set_local_pair_quotes(&mut self, quotes_json: &str) -> Result<Snapshot, String> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct PairQuoteInput {
            base_ticker: String,
            quote_ticker: String,
            price_scaled: i64,
            occurred_on: String,
            #[serde(default)]
            exchange: String,
        }
        let items: Vec<PairQuoteInput> =
            serde_json::from_str(quotes_json).map_err(|error| format!("invalid pair quotes: {error}"))?;
        for item in items {
            let _ = self.insert_local_pair_quote(
                &item.base_ticker,
                &item.quote_ticker,
                item.price_scaled,
                &item.occurred_on,
                &item.exchange,
            );
        }
        self.snapshot()
    }

    fn insert_local_pair_quote(
        &mut self,
        base_ticker: &str,
        quote_ticker: &str,
        price_scaled: i64,
        occurred_on: &str,
        exchange: &str,
    ) -> Result<(), String> {
        let base = base_ticker.trim().to_uppercase();
        let quote = quote_ticker.trim().to_uppercase();
        if base.is_empty() || quote.is_empty() || base == quote {
            return Err("交易对币种无效".into());
        }
        if price_scaled <= 0 {
            return Err("交易对价格必须大于零".into());
        }
        require_date(occurred_on)?;
        self.pair_quotes
            .entry((base, quote, exchange.trim().to_lowercase()))
            .or_default()
            .insert(
                occurred_on.trim().to_string(),
                PairPoint {
                    price_scaled,
                    source: "local",
                },
            );
        Ok(())
    }
}

fn known_price_currency(book: &LoroMap, currency: &str) -> bool {
    let currency = currency.trim();
    book.get("currencies")
        .and_then(ValueExt::map)
        .is_some_and(|currencies| currencies.get(currency).is_some())
        || book
            .get("instruments")
            .and_then(ValueExt::map)
            .is_some_and(|instruments| {
                instruments.values().any(|value| {
                    value.map().is_some_and(|map| {
                        map_string(&map, "instrument_type").as_deref() == Some("crypto")
                            && map_string(&map, "ticker")
                                .is_some_and(|ticker| ticker.eq_ignore_ascii_case(currency))
                    })
                })
            })
}

pub(super) fn set_manual_price(
    book: &LoroMap,
    instrument_id: &str,
    price_scaled: i64,
    currency: &str,
    occurred_on: &str,
) -> Result<(), String> {
    if price_scaled < 0 {
        return Err("the price must not be negative".into());
    }
    require_date(occurred_on)?;
    let instrument = instrument_map(book, instrument_id)?;
    let instrument_type = map_string(&instrument, "instrument_type").unwrap_or_default();
    let currency = currency.trim().to_uppercase();
    if currency.is_empty() {
        return Err("价格币种不能为空".into());
    }
    if instrument_type != "crypto" {
        let instrument_currency =
            map_string(&instrument, "currency").unwrap_or_else(|| BASE_CURRENCY.into());
        if currency != instrument_currency {
            return Err("价格币种必须与证券币种一致".into());
        }
        require_currency(book, &currency)?;
    } else {
        if !known_price_currency(book, &currency) {
            return Err("价格币种必须是账本货币或已添加的加密货币".into());
        }
    }
    let prices = book
        .ensure_mergeable_map("prices")
        .map_err(|error| error.to_string())?;
    let price = prices
        .ensure_mergeable_map(instrument_id)
        .map_err(|error| error.to_string())?;
    let occurred_on = occurred_on.trim();
    let existing_on = map_string(&price, "on").unwrap_or_default();
    if existing_on.is_empty() || existing_on.as_str() <= occurred_on {
        for (key, value) in [
            ("currency", currency.as_str()),
            ("on", occurred_on),
            ("source", "manual"),
        ] {
            price
                .insert(key, value)
                .map_err(|error| error.to_string())?;
        }
        price
            .insert("price_scaled", json!(price_scaled))
            .map_err(|error| error.to_string())?;
    }
    let history = price
        .ensure_mergeable_map("history")
        .map_err(|error| error.to_string())?;
    let point = history
        .ensure_mergeable_map(occurred_on)
        .map_err(|error| error.to_string())?;
    for (key, value) in [
        ("currency", currency.as_str()),
        ("on", occurred_on),
        ("source", "manual"),
    ] {
        point
            .insert(key, value)
            .map_err(|error| error.to_string())?;
    }
    point
        .insert("price_scaled", json!(price_scaled))
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Sets (or clears when `rate_scaled == 0`) the book-wide fiat conversion ratio
/// for one cryptocurrency ticker (e.g. `1 USDT = 1 USD` or `1 BTC = 80500 USD`).
pub(super) fn set_crypto_fiat_rate(
    book: &LoroMap,
    ticker: &str,
    currency: &str,
    rate_scaled: i64,
    occurred_on: &str,
) -> Result<(), String> {
    let ticker = ticker.trim().to_uppercase();
    if ticker.is_empty() || ticker.chars().count() > 24 {
        return Err("加密货币代码无效".into());
    }
    if rate_scaled < 0 {
        return Err("换算比例不能为负".into());
    }
    let rates = book
        .ensure_mergeable_map("crypto_fiat_rates")
        .map_err(|error| error.to_string())?;
    if rate_scaled == 0 {
        rates.delete(&ticker).map_err(|error| error.to_string())?;
        return Ok(());
    }
    let currency = currency.trim().to_uppercase();
    require_currency(book, &currency)?;
    require_date(occurred_on)?;
    let entry = rates
        .ensure_mergeable_map(&ticker)
        .map_err(|error| error.to_string())?;
    for (key, value) in [
        ("ticker", ticker.as_str()),
        ("currency", currency.as_str()),
        ("updated_on", occurred_on.trim()),
    ] {
        entry
            .insert(key, value)
            .map_err(|error| error.to_string())?;
    }
    entry
        .insert("rate_scaled", json!(rate_scaled))
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Records a manual trading-pair price `base_ticker / quote_ticker` on a day.
pub(super) fn set_pair_price(
    book: &LoroMap,
    base_ticker: &str,
    quote_ticker: &str,
    price_scaled: i64,
    occurred_on: &str,
) -> Result<(), String> {
    let base = base_ticker.trim().to_uppercase();
    let quote = quote_ticker.trim().to_uppercase();
    if base.is_empty() || quote.is_empty() || base == quote {
        return Err("交易对币种无效".into());
    }
    if price_scaled <= 0 {
        return Err("交易对价格必须大于零".into());
    }
    require_date(occurred_on)?;
    let occurred_on = occurred_on.trim();
    let pairs = book
        .ensure_mergeable_map("pair_prices")
        .map_err(|error| error.to_string())?;
    let pair_key = format!("{base}/{quote}");
    let pair = pairs
        .ensure_mergeable_map(&pair_key)
        .map_err(|error| error.to_string())?;
    for (key, value) in [("base_ticker", base.as_str()), ("quote_ticker", quote.as_str())] {
        pair.insert(key, value).map_err(|error| error.to_string())?;
    }
    let history = pair
        .ensure_mergeable_map("history")
        .map_err(|error| error.to_string())?;
    let point = history
        .ensure_mergeable_map(occurred_on)
        .map_err(|error| error.to_string())?;
    point
        .insert("on", occurred_on)
        .map_err(|error| error.to_string())?;
    point
        .insert("price_scaled", json!(price_scaled))
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) type PairPriceHistories = BTreeMap<(String, String, String), BTreeMap<String, PairPoint>>;

#[derive(Debug, Clone)]
pub(super) struct PairPoint {
    pub(super) price_scaled: i64,
    pub(super) source: &'static str,
}

pub(super) fn read_crypto_fiat_rates(
    book: &LoroMapValue,
    currencies: Option<&LoroMapValue>,
) -> Vec<CryptoFiatRate> {
    let Some(rates) = book.get("crypto_fiat_rates").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (key, value) in rates.iter() {
        let Some(map) = value.as_map() else {
            continue;
        };
        let rate_scaled = int_of(Some(map), "rate_scaled");
        if rate_scaled <= 0 {
            continue;
        }
        let ticker = string_of(Some(map), "ticker")
            .unwrap_or_else(|| key.clone())
            .to_uppercase();
        let currency = string_of(Some(map), "currency").unwrap_or_else(|| BASE_CURRENCY.into());
        let scale = currency_scale(currencies, &currency).unwrap_or(BASE_SCALE);
        out.push(CryptoFiatRate {
            ticker,
            currency,
            scale,
            rate_scaled,
            updated_on: string_of(Some(map), "updated_on").unwrap_or_default(),
        });
    }
    out.sort_by(|a, b| a.ticker.cmp(&b.ticker));
    out
}

pub(super) fn read_pair_histories(
    book: &LoroMapValue,
    pair_quotes: &PairPriceHistories,
) -> PairPriceHistories {
    let mut out = pair_quotes.clone();
    if let Some(pairs) = book.get("pair_prices").and_then(LoroValue::as_map) {
        for (pair_key, value) in pairs.iter() {
            let Some(map) = value.as_map() else {
                continue;
            };
            let Some((base, quote)) = string_of(Some(map), "base_ticker")
                .zip(string_of(Some(map), "quote_ticker"))
                .or_else(|| {
                    pair_key
                        .split_once('/')
                        .map(|(b, q)| (b.to_string(), q.to_string()))
                })
            else {
                continue;
            };
            let base = base.trim().to_uppercase();
            let quote = quote.trim().to_uppercase();
            let Some(history) = map.get("history").and_then(LoroValue::as_map) else {
                continue;
            };
            let points = out.entry((base, quote, String::new())).or_default();
            for (day, point_val) in history.iter() {
                let Some(point) = point_val.as_map() else {
                    continue;
                };
                let price_scaled = int_of(Some(point), "price_scaled");
                if price_scaled <= 0 {
                    continue;
                }
                points.insert(
                    day.clone(),
                    PairPoint {
                        price_scaled,
                        source: "manual",
                    },
                );
            }
        }
    }
    // Trade pair prices cover days before the first manual/exchange quote.
    if let Some(transactions) = book.get("transactions").and_then(LoroValue::as_map) {
        let mut trades: PairPriceHistories = BTreeMap::new();
        for (_, tx_val) in transactions.iter() {
            let Some(tx) = tx_val.as_map() else {
                continue;
            };
            if tx.get("reversed_by").is_some() || tx.get("reverses").is_some() {
                continue;
            }
            let price_scaled = int_of(Some(tx), "pair_price_scaled");
            if price_scaled <= 0 {
                continue;
            }
            let Some(base) = string_of(Some(tx), "pair_base") else {
                continue;
            };
            let Some(quote) = string_of(Some(tx), "pair_quote") else {
                continue;
            };
            let day = string_of(Some(tx), "occurred_on").unwrap_or_default();
            if day.is_empty() {
                continue;
            }
            trades
                .entry((base.to_uppercase(), quote.to_uppercase(), String::new()))
                .or_default()
                .insert(
                    day,
                    PairPoint {
                        price_scaled,
                        source: "trade",
                    },
                );
        }
        for (pair, days) in trades {
            let first_market = out.get(&pair).and_then(|h| h.keys().next().cloned());
            for (day, point) in days {
                if first_market.as_ref().is_none_or(|first| &day < first) {
                    out.entry(pair.clone()).or_default().insert(day, point);
                }
            }
        }
    }
    out
}

pub(super) fn read_pair_prices(histories: &PairPriceHistories) -> Vec<PairPrice> {
    let mut out = Vec::new();
        for ((base, quote, exchange), days) in histories {
        let Some((day, point)) = days.last_key_value() else {
            continue;
        };
        out.push(PairPrice {
            base_ticker: base.clone(),
            quote_ticker: quote.clone(),
                exchange: exchange.clone(),
            price_scaled: point.price_scaled,
            occurred_on: day.clone(),
            source: point.source.to_string(),
        });
    }
    out.sort_by(|a, b| {
        a.base_ticker
            .cmp(&b.base_ticker)
            .then_with(|| a.quote_ticker.cmp(&b.quote_ticker))
    });
    out
}

pub(super) fn convert_rate_fiat(
    rate_scaled: i64,
    from: &str,
    to: &str,
    base_currency: &str,
    fx_rates: Option<&LoroMapValue>,
) -> Option<i64> {
    if from == to {
        return Some(rate_scaled);
    }
    if let Some(direct) = convert_to_base(rate_scaled, from, to, fx_rates) {
        return Some(direct);
    }
    let via_base = convert_to_base(rate_scaled, from, base_currency, fx_rates)?;
    convert_to_base(via_base, base_currency, to, fx_rates)
}

pub(super) fn crypto_fiat_in(
    ticker: &str,
    target_currency: &str,
    base_currency: &str,
    crypto_fiat_rates: &[CryptoFiatRate],
    fx_rates: Option<&LoroMapValue>,
    instruments: &[Instrument],
) -> Option<(i64, String, String)> {
    let upper = ticker.trim().to_uppercase();
    if let Some(entry) = crypto_fiat_rates
        .iter()
        .find(|item| item.ticker == upper && item.rate_scaled > 0)
    {
        if let Some(converted) = convert_rate_fiat(
            entry.rate_scaled,
            &entry.currency,
            target_currency,
            base_currency,
            fx_rates,
        ) {
            return Some((converted, entry.updated_on.clone(), "manual".to_string()));
        }
    }
    if let Some(inst) = instruments.iter().find(|item| {
        item.instrument_type == "crypto"
            && item.ticker.eq_ignore_ascii_case(&upper)
            && !item.missing_price
            && item.price_scaled > 0
    }) {
        if let Some(converted) = convert_rate_fiat(
            inst.price_scaled,
            &inst.price_currency,
            target_currency,
            base_currency,
            fx_rates,
        ) {
            return Some((converted, inst.price_on.clone(), inst.price_source.clone()));
        }
    }
    None
}

fn merge_pair_source(a: &str, b: &str) -> String {
    if a == "trade" || b == "trade" {
        "trade".into()
    } else if a == "local" || b == "local" {
        "local".into()
    } else {
        "manual".into()
    }
}

/// Resolves `from_ticker / to_ticker` using direct pair, inverse pair, or up to
/// 3-hop exchange pair path. Returns `(exact_ratio_f64, price_scaled, occurred_on, source)`.
pub(super) fn resolve_pair_rate(
    pairs: &[PairPrice],
    from_ticker: &str,
    to_ticker: &str,
    exchange: &str,
) -> Option<(f64, i64, String, String)> {
    let from = from_ticker.trim().to_uppercase();
    let to = to_ticker.trim().to_uppercase();
    if from.is_empty() || to.is_empty() {
        return None;
    }
    if from == to {
        return Some((1.0, PRICE_SCALE, String::new(), "exact".into()));
    }
    let venue = exchange.trim().to_lowercase();
    let pair_for = |base: &str, quote: &str| {
        pairs
            .iter()
            .filter(|p| p.base_ticker == base && p.quote_ticker == quote && p.price_scaled > 0)
            .min_by_key(|p| {
                if p.exchange.is_empty() {
                    0
                } else if !venue.is_empty() && p.exchange == venue {
                    1
                } else {
                    2
                }
            })
    };
    if let Some(direct) = pair_for(&from, &to)
    {
        return Some((
            direct.price_scaled as f64 / PRICE_SCALE as f64,
            direct.price_scaled,
            direct.occurred_on.clone(),
            direct.source.clone(),
        ));
    }
    if let Some(inv) = pair_for(&to, &from)
    {
        let ratio = PRICE_SCALE as f64 / inv.price_scaled as f64;
        let scaled = (ratio * PRICE_SCALE as f64).round() as i64;
        return Some((ratio, scaled, inv.occurred_on.clone(), inv.source.clone()));
    }
    // BFS up to 3 hops over directed and inverse edges.
    let mut visited = BTreeSet::new();
    visited.insert(from.clone());
    let mut queue: std::collections::VecDeque<(String, f64, String, String, usize)> =
        std::collections::VecDeque::new();
    queue.push_back((from, 1.0, String::new(), "manual".into(), 0));
    while let Some((curr, ratio, day, source, depth)) = queue.pop_front() {
        if depth >= 3 {
            continue;
        }
        for pair in pairs {
            if !venue.is_empty() && !pair.exchange.is_empty() && pair.exchange != venue {
                continue;
            }
            if pair.price_scaled <= 0 {
                continue;
            }
            let edge = if pair.base_ticker == curr {
                Some((
                    &pair.quote_ticker,
                    pair.price_scaled as f64 / PRICE_SCALE as f64,
                ))
            } else if pair.quote_ticker == curr {
                Some((
                    &pair.base_ticker,
                    PRICE_SCALE as f64 / pair.price_scaled as f64,
                ))
            } else {
                None
            };
            let Some((next, factor)) = edge else {
                continue;
            };
            if visited.contains(next) {
                continue;
            }
            let next_ratio = ratio * factor;
            let next_day = if pair.occurred_on > day {
                pair.occurred_on.clone()
            } else {
                day.clone()
            };
            let next_source = if depth == 0 {
                pair.source.clone()
            } else {
                merge_pair_source(&source, &pair.source)
            };
            if next == &to {
                let scaled = (next_ratio * PRICE_SCALE as f64).round() as i64;
                return Some((next_ratio, scaled, next_day, next_source));
            }
            visited.insert(next.clone());
            queue.push_back((next.clone(), next_ratio, next_day, next_source, depth + 1));
        }
    }
    None
}

pub(super) const PERFORMANCE_MAX_DAYS: i64 = 3650;

pub(super) type PriceHistories = BTreeMap<String, BTreeMap<String, PricePoint>>;

#[derive(Debug, Clone)]
pub(super) struct PricePoint {
    pub(super) price_scaled: i64,
    pub(super) currency: String,
    pub(super) scale: i64,
    pub(super) source: &'static str,
}

/// The latest buy or sell price of each instrument per trade day, in the
/// instrument's currency. A fresh position has a real price to be valued at
/// before any quote exists, instead of counting as worth nothing.
pub(super) fn trade_prices(book: &LoroMapValue) -> PriceHistories {
    let instruments = book.get("instruments").and_then(LoroValue::as_map);
    let mut out: PriceHistories = BTreeMap::new();
    let currencies = book.get("currencies").and_then(LoroValue::as_map);
    for event in security_events(book) {
        if event.price_scaled <= 0 || !matches!(event.action.as_str(), "buy" | "sell") {
            continue;
        }
        let Some(currency) = instruments
            .and_then(|map| map.get(&event.instrument_id))
            .and_then(LoroValue::as_map)
            .and_then(|map| string_of(Some(map), "currency"))
        else {
            continue;
        };
        // Crypto has no currency of its own; its trades are priced in the one
        // their cost is in.
        let currency = if currency.is_empty() { event.cost_currency.clone() } else { currency };
        out.entry(event.instrument_id.clone()).or_default().insert(
            event.occurred_on.clone(),
            PricePoint {
                price_scaled: event.price_scaled,
                scale: currency_scale(currencies, &currency).unwrap_or(BASE_SCALE),
                currency,
                source: "trade",
            },
        );
    }
    out
}

/// The quotes an instrument may be valued at now, without the chart-only closes.
pub(super) fn live_quotes(quotes: &PriceHistories) -> PriceHistories {
    quotes
        .iter()
        .filter_map(|(id, history)| {
            let live: BTreeMap<String, PricePoint> = history
                .iter()
                .filter(|(_, point)| point.source != "history")
                .map(|(day, point)| (day.clone(), point.clone()))
                .collect();
            (!live.is_empty()).then(|| (id.clone(), live))
        })
        .collect()
}

/// New units per old unit of the splits and bonus issues the book recorded,
/// by instrument and day. Several accounts recording one split count once.
fn recorded_splits(book: &LoroMapValue) -> BTreeMap<String, BTreeMap<String, f64>> {
    let mut held: BTreeMap<(String, String), i64> = BTreeMap::new();
    let mut out: BTreeMap<String, BTreeMap<String, f64>> = BTreeMap::new();
    for event in security_events(book) {
        let units = held
            .entry((event.account_id, event.instrument_id.clone()))
            .or_insert(0);
        let before = *units;
        *units += event.quantity_scaled;
        if matches!(event.action.as_str(), "split" | "bonus") && before > 0 && *units > 0 {
            out.entry(event.instrument_id)
                .or_default()
                .entry(event.occurred_on)
                .or_insert(*units as f64 / before as f64);
        }
    }
    out
}

/// How many of today's units one unit held on `day` has become.
fn split_factor(splits: Option<&BTreeMap<String, f64>>, day: &str) -> f64 {
    splits.map_or(1.0, |splits| {
        splits
            .iter()
            .filter(|(on, _)| day < on.as_str())
            .map(|(_, ratio)| ratio)
            .product()
    })
}

/// Merge by trading day. Manual entries supersede device quotes on that day.
pub(super) fn read_price_histories(book: &LoroMapValue, quotes: &PriceHistories) -> PriceHistories {
    let mut out = quotes.clone();
    // Sources adjust their past closes for every split; the book's quantities
    // before a recorded one are in old units, so those closes go back to them.
    for (id, splits) in recorded_splits(book) {
        let Some(points) = out.get_mut(&id) else {
            continue;
        };
        for (day, point) in points.iter_mut() {
            if point.source == "history" {
                point.price_scaled =
                    (point.price_scaled as f64 * split_factor(Some(&splits), day)).round() as i64;
            }
        }
    }
    let currencies = book.get("currencies").and_then(LoroValue::as_map);
    if let Some(prices) = book.get("prices").and_then(LoroValue::as_map) {
        for (id, value) in prices.iter() {
            let Some(history) = value
                .as_map()
                .and_then(|price| price.get("history"))
                .and_then(LoroValue::as_map)
            else {
                continue;
            };
            let points = out.entry(id.clone()).or_default();
            for (day, value) in history.iter() {
                let Some(point) = value.as_map() else {
                    continue;
                };
                let currency = string_of(Some(point), "currency").unwrap_or_default();
                points.insert(
                    day.clone(),
                    PricePoint {
                        price_scaled: int_of(Some(point), "price_scaled"),
                        scale: currency_scale(currencies, &currency).unwrap_or(BASE_SCALE),
                        currency,
                        source: "manual",
                    },
                );
            }
        }
    }
    // Trade prices only cover the days before an instrument's first market
    // price, so they never override one.
    for (id, trades) in trade_prices(book) {
        let first_market = out.get(&id).and_then(|history| history.keys().next().cloned());
        for (day, point) in trades {
            if first_market.as_ref().is_none_or(|first| &day < first) {
                out.entry(id.clone()).or_default().insert(day, point);
            }
        }
    }
    out
}

/// Every known price of one instrument in today's units, oldest first. Crypto
/// is in the base currency, like its holdings.
fn price_history_on(
    book: &LoroMapValue,
    quotes: &PriceHistories,
    instrument_id: &str,
) -> Result<PriceHistory, String> {
    let instrument = book
        .get("instruments")
        .and_then(LoroValue::as_map)
        .and_then(|instruments| instruments.get(instrument_id))
        .and_then(LoroValue::as_map)
        .ok_or_else(|| format!("no instrument {instrument_id}"))?;
    let meta = book.get("meta").and_then(LoroValue::as_map);
    let currency = if string_of(Some(instrument), "instrument_type").as_deref() == Some("crypto") {
        string_of(meta, "base_currency")
    } else {
        string_of(Some(instrument), "currency")
    }
    .unwrap_or_else(|| BASE_CURRENCY.into());
    let fx_histories = read_fx_histories(book);
    let splits = recorded_splits(book).remove(instrument_id);
    let points = read_price_histories(book, quotes)
        .remove(instrument_id)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(day, point)| {
            let (rate, _) = fx_rate_to(&fx_histories, &day, &point.currency, &currency)?;
            let price = point.price_scaled as f64 * rate as f64
                / FX_SCALE as f64
                / split_factor(splits.as_ref(), &day);
            Some(PriceHistoryPoint {
                price_scaled: price.round() as i64,
                source: point.source.into(),
                day,
            })
        })
        .collect();
    Ok(PriceHistory { currency, points })
}

pub(super) fn price_at(history: &BTreeMap<String, PricePoint>, day: &str) -> Option<PricePoint> {
    history
        .range(..=day.to_string())
        .next_back()
        .map(|(_, point)| point.clone())
}

/// A benchmark is compared on market prices only: a trade price would make
/// its return the user's own entry price.
pub(super) fn market_price_at(history: &BTreeMap<String, PricePoint>, day: &str) -> Option<PricePoint> {
    price_at(history, day).filter(|point| point.source != "trade")
}

#[derive(Debug, Clone, Default)]
pub(super) struct FxHistory {
    pub(super) points: BTreeMap<String, i64>,
    pub(super) latest: i64,
}

pub(super) fn read_fx_histories(book: &LoroMapValue) -> BTreeMap<String, FxHistory> {
    let mut out = BTreeMap::new();
    let Some(rates) = book.get("fx_rates").and_then(LoroValue::as_map) else {
        return out;
    };
    for (pair, value) in rates.iter() {
        let Some(map) = value.as_map() else {
            continue;
        };
        let mut history = FxHistory {
            points: BTreeMap::new(),
            latest: int_of(Some(map), "rate_scaled"),
        };
        if let Some(points) = map.get("history").and_then(LoroValue::as_map) {
            for (day, value) in points.iter() {
                let Some(point) = value.as_map() else {
                    continue;
                };
                let rate = int_of(Some(point), "rate_scaled");
                if rate <= 0 {
                    continue;
                }
                let point_day = string_of(Some(point), "on").unwrap_or_else(|| day.clone());
                history.points.insert(point_day, rate);
            }
        }
        out.insert(pair.clone(), history);
    }
    out
}

/// Returns a multiplier that converts `from` minor units to `to` at `day`, and
/// whether the rate was estimated from the latest value because no historical
/// point covered the day. No rate is ever treated as 1:1.
pub(super) fn fx_rate_to(
    histories: &BTreeMap<String, FxHistory>,
    day: &str,
    from: &str,
    to: &str,
) -> Option<(i64, bool)> {
    if from == to {
        return Some((FX_SCALE, false));
    }
    let direct = histories.get(&format!("{from}/{to}"));
    if let Some(history) = direct {
        if let Some((_, rate)) = history.points.range(..=day.to_string()).next_back() {
            return Some((*rate, false));
        }
        if history.latest > 0 {
            return Some((history.latest, true));
        }
    }
    let inverse = histories.get(&format!("{to}/{from}"))?;
    if inverse.latest <= 0 && inverse.points.is_empty() {
        return None;
    }
    let (rate, estimated) =
        if let Some((_, value)) = inverse.points.range(..=day.to_string()).next_back() {
            (*value, false)
        } else if inverse.latest > 0 {
            (inverse.latest, true)
        } else {
            return None;
        };
    if rate <= 0 {
        return None;
    }
    Some((
        (FX_SCALE as i128 * FX_SCALE as i128 / rate as i128) as i64,
        estimated,
    ))
}
