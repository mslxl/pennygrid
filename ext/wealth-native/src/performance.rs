//! Return and risk metrics over a daily valuation series.
//!
//! Values and flows share one unit (usually the book's base-currency minor
//! unit). A flow is assumed to enter or leave at the start of its day, so the
//! day's return removes it before comparing with the prior close. Ratios use
//! `f64`; the underlying values still come from integer postings.

/// One day's closing value and that day's external flow. A positive flow is a
/// contribution into the account; a negative flow is a withdrawal.
#[derive(Debug, Clone, Copy)]
pub(crate) struct DailyPoint {
    pub value: f64,
    pub flow: f64,
    /// Whether every position had a price that day. An unpriced day is a gap:
    /// its value is unknown, so it forms no return and its flow joins the
    /// next priced day's.
    pub priced: bool,
}

/// Time-weighted return and the risk measures derived from the same series.
#[derive(Debug, Clone)]
pub(crate) struct Returns {
    pub twr: f64,
    pub max_drawdown: f64,
    pub volatility: f64,
    pub observations: usize,
    /// The TWR growth factor after each point (1.0 on the first), one per point.
    pub index: Vec<f64>,
}

/// Chains daily time-weighted returns and measures drawdown and volatility.
pub(crate) fn returns(points: &[DailyPoint]) -> Returns {
    let mut factor = 1.0f64;
    let mut peak = 1.0f64;
    let mut max_drawdown = 0.0f64;
    let mut daily: Vec<f64> = Vec::new();
    let mut index: Vec<f64> = Vec::with_capacity(points.len());
    if !points.is_empty() {
        index.push(1.0);
    }
    let mut anchor = points.first().filter(|point| point.priced).map(|point| point.value);
    let mut pending_flow = 0.0f64;
    for point in points.iter().skip(1) {
        if !point.priced {
            pending_flow += point.flow;
            index.push(factor);
            continue;
        }
        let flow = point.flow + pending_flow;
        pending_flow = 0.0;
        let Some(previous) = anchor.replace(point.value) else {
            index.push(factor);
            continue;
        };
        if previous.abs() < 1e-9 {
            index.push(factor);
            continue;
        }
        let daily_return = (point.value - flow) / previous - 1.0;
        if !daily_return.is_finite() {
            index.push(factor);
            continue;
        }
        let next = factor * (1.0 + daily_return);
        if next <= 0.0 {
            factor = 0.0;
            max_drawdown = 1.0;
            index.resize(points.len(), 0.0);
            break;
        }
        factor = next;
        index.push(factor);
        daily.push(daily_return);
        peak = peak.max(factor);
        max_drawdown = max_drawdown.max(1.0 - factor / peak);
    }
    let volatility = if daily.len() < 2 {
        0.0
    } else {
        let mean = daily.iter().sum::<f64>() / daily.len() as f64;
        let variance = daily
            .iter()
            .map(|value| (value - mean).powi(2))
            .sum::<f64>()
            / (daily.len() - 1) as f64;
        variance.max(0.0).sqrt() * 365.0f64.sqrt()
    };
    Returns {
        twr: factor - 1.0,
        max_drawdown,
        volatility,
        observations: daily.len(),
        index,
    }
}

/// Annualizes a period return over `days` calendar days.
pub(crate) fn annualize(total_return: f64, days: i64) -> f64 {
    if days <= 0 || total_return <= -1.0 {
        return 0.0;
    }
    (1.0 + total_return).powf(365.0 / days as f64) - 1.0
}

/// Money-weighted annual return from dated cash flows. `days` is the offset
/// from the first flow. Returns `None` when the flows have no sign change, no
/// rate brackets zero NPV, or all of them are on one day, which any rate fits.
pub(crate) fn irr(flows: &[(i64, f64)]) -> Option<f64> {
    if flows.iter().all(|(days, _)| *days == flows[0].0)
        || !flows.iter().any(|(_, amount)| *amount > 0.0)
        || !flows.iter().any(|(_, amount)| *amount < 0.0)
    {
        return None;
    }
    let npv = |rate: f64| -> f64 {
        flows
            .iter()
            .map(|(days, amount)| amount / (1.0 + rate).powf(*days as f64 / 365.0))
            .sum()
    };
    let mut low = -0.999_999f64;
    let mut high = 10.0f64;
    let mut low_value = npv(low);
    let mut high_value = npv(high);
    while low_value * high_value > 0.0 && high < 1_000_000_000_000_000.0 {
        high *= 10.0;
        high_value = npv(high);
    }
    if !low_value.is_finite() || !high_value.is_finite() || low_value * high_value > 0.0 {
        return None;
    }
    for _ in 0..200 {
        let middle = (low + high) / 2.0;
        let value = npv(middle);
        if !value.is_finite() {
            return None;
        }
        if value.abs() < 1e-9 {
            return Some(middle);
        }
        if value * low_value <= 0.0 {
            high = middle;
        } else {
            low = middle;
            low_value = value;
        }
    }
    Some((low + high) / 2.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn time_weighted_return_ignores_external_flows() {
        let points = [
            DailyPoint {
                value: 100.0,
                flow: 0.0,
                priced: true,
            },
            DailyPoint {
                value: 110.0,
                flow: 0.0,
                priced: true,
            },
            DailyPoint {
                value: 220.0,
                flow: 100.0,
                priced: true,
            },
            DailyPoint {
                value: 198.0,
                flow: 0.0,
                priced: true,
            },
        ];
        let result = returns(&points);
        assert!((result.twr - 0.08).abs() < 1e-9);
        assert!((result.max_drawdown - 0.10).abs() < 1e-9);
        assert!(result.volatility > 0.0);
    }

    #[test]
    fn annualize_and_irr_round_trip() {
        assert!((annualize(0.21, 730) - 0.1).abs() < 1e-6);
        let rate = irr(&[(0, -100.0), (365, 110.0)]).unwrap();
        assert!((rate - 0.1).abs() < 1e-6);
        assert!(irr(&[(0, -100.0), (365, -10.0)]).is_none());
        // An account opened today has earned nothing a year yet.
        assert!(irr(&[(0, -100.0), (0, 100.0)]).is_none());
        assert!(irr(&[]).is_none());
    }
}
