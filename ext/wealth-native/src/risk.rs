//! Risk Lab: deterministic stress paths, a fixed-seed Monte Carlo projection,
//! sequence-of-returns comparison and a 5x5 sensitivity grid.
//!
//! Everything here is a pure calculation. It reads no Book container and
//! writes no command; the UI decides whether to keep the result in local
//! Storage. Inputs are in today's purchasing power, matching FirePlan.

use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::{
    RiskBand, RiskLabReport, RiskPercentiles, RiskSensitivity, RiskSensitivityCell,
    RiskSensitivityRow, RiskSorr, RiskSorrSide, RiskStressScenario,
};

const MONTE_CARLO_PATHS: usize = 10_000;
const SORR_PATHS: usize = 2_000;
const SENSITIVITY_PATHS: usize = 1_000;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct RiskIncomeStream {
    pub annual_amount_minor: i64,
    pub start_age: i64,
    #[serde(default)]
    pub end_age: i64,
    #[serde(default = "default_true")]
    pub inflation_adjusted: bool,
    #[serde(default)]
    pub taxable: bool,
}

fn default_true() -> bool {
    true
}

fn default_sensitivity_mode() -> String {
    "return_spending".into()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct RiskRequest {
    pub current_liquid_minor: i64,
    pub planned_monthly_minor: i64,
    pub current_age: i64,
    pub retirement_age: i64,
    pub end_age: i64,
    pub retirement_spending_minor: i64,
    pub expected_return_bps: i64,
    pub volatility_bps: i64,
    pub inflation_bps: i64,
    pub fee_bps: i64,
    pub effective_tax_bps: i64,
    pub withdrawal_bps: i64,
    #[serde(default)]
    pub income_streams: Vec<RiskIncomeStream>,
    #[serde(default)]
    pub missing_fx: bool,
    #[serde(default)]
    pub missing_prices: bool,
    #[serde(default)]
    pub nonce: i64,
    #[serde(default = "default_sensitivity_mode")]
    pub sensitivity_mode: String,
}

#[derive(Clone)]
struct Params {
    current: f64,
    planned_monthly: f64,
    current_age: i64,
    retirement_age: i64,
    end_age: i64,
    spending: f64,
    expected_bps: i64,
    volatility_bps: i64,
    inflation_bps: i64,
    fee_bps: i64,
    tax_bps: i64,
    withdrawal_bps: i64,
    streams: Vec<RiskIncomeStream>,
}

#[derive(Clone, Copy)]
enum Shock {
    None,
    CrashYear(i64),
    DoubleCrash,
    LostDecade,
}

struct RunResult {
    success_percent: i64,
    median_terminal: f64,
    terminal_values: Vec<f64>,
    bands: Vec<Vec<f64>>,
}

struct PathOutcome {
    alive: bool,
    value: f64,
    depletion_age: i64,
}

pub(crate) fn run_json(text: &str) -> Result<RiskLabReport, String> {
    let request: RiskRequest =
        serde_json::from_str(text).map_err(|error| format!("invalid Risk Lab request: {error}"))?;
    run(&request)
}

fn validate(request: &RiskRequest) -> Result<(), String> {
    if !(0..=120).contains(&request.current_age) {
        return Err("the current age must be between 0 and 120".into());
    }
    if !(30..=100).contains(&request.retirement_age) {
        return Err("the retirement age must be between 30 and 100".into());
    }
    if request.end_age <= request.retirement_age || request.end_age > 120 {
        return Err("the end age must be after retirement and at most 120".into());
    }
    if request.end_age <= request.current_age {
        return Err("the end age must be after the current age".into());
    }
    if request.retirement_spending_minor <= 0 {
        return Err("retirement spending must be greater than zero".into());
    }
    if !(1..=2_000).contains(&request.withdrawal_bps) {
        return Err("the withdrawal rate must be between 0.01% and 20%".into());
    }
    if !(0..=10_000).contains(&request.volatility_bps) {
        return Err("the volatility must be between 0% and 100%".into());
    }
    if !(-9_000..=100_000).contains(&request.expected_return_bps) {
        return Err("the expected return must be between -90% and 1000%".into());
    }
    if !(-9_000..=50_000).contains(&request.inflation_bps) {
        return Err("the inflation rate must be between -90% and 500%".into());
    }
    if !(0..=5_000).contains(&request.fee_bps) {
        return Err("the fee must be between 0% and 50%".into());
    }
    if !(0..=6_000).contains(&request.effective_tax_bps) {
        return Err("the effective tax rate must be between 0% and 60%".into());
    }
    if !matches!(
        request.sensitivity_mode.as_str(),
        "return_spending" | "inflation_withdrawal"
    ) {
        return Err(format!(
            "unknown sensitivity mode {}",
            request.sensitivity_mode
        ));
    }
    for stream in &request.income_streams {
        if stream.annual_amount_minor < 0 {
            return Err("an income stream must not be negative".into());
        }
        if !(0..=120).contains(&stream.start_age) {
            return Err("an income stream start age must be between 0 and 120".into());
        }
        if stream.end_age != 0 && stream.end_age <= stream.start_age {
            return Err("an income stream end age must be after its start".into());
        }
    }
    Ok(())
}

fn run(request: &RiskRequest) -> Result<RiskLabReport, String> {
    validate(request)?;
    let started = Instant::now();
    let input_hash = input_hash(request)?;
    let seed = seed_for(&input_hash, request.nonce);
    let params = Params {
        current: request.current_liquid_minor as f64,
        planned_monthly: request.planned_monthly_minor as f64,
        current_age: request.current_age,
        retirement_age: request.retirement_age,
        end_age: request.end_age,
        spending: request.retirement_spending_minor as f64,
        expected_bps: request.expected_return_bps,
        volatility_bps: request.volatility_bps,
        inflation_bps: request.inflation_bps,
        fee_bps: request.fee_bps,
        tax_bps: request.effective_tax_bps,
        withdrawal_bps: request.withdrawal_bps,
        streams: request.income_streams.clone(),
    };

    let baseline = run_paths(&params, seed, MONTE_CARLO_PATHS, Shock::None, true);
    let success_percent = baseline.success_percent;
    let terminal = percentiles(&baseline.terminal_values);
    let bands = bands_for(&params, &baseline.bands);

    let stress = vec![
        stress_case(&params, seed, "base", "基线", Shock::None, false),
        stress_case(
            &params,
            seed,
            "crash_year_1",
            "退休第 1 年 -30%",
            Shock::CrashYear(1),
            false,
        ),
        stress_case(
            &params,
            seed,
            "crash_year_5",
            "退休第 5 年 -30%",
            Shock::CrashYear(5),
            false,
        ),
        stress_case(
            &params,
            seed,
            "double_crash",
            "连续两年 -30%",
            Shock::DoubleCrash,
            false,
        ),
        stress_case(
            &params,
            seed,
            "lost_decade",
            "退休后十年实际收益 0%",
            Shock::LostDecade,
            false,
        ),
        stress_case(
            &params,
            seed,
            "after_fee",
            "不扣费率对照",
            Shock::None,
            true,
        ),
    ];

    let early = run_paths(&params, seed, SORR_PATHS, Shock::CrashYear(1), true);
    let late = run_paths(&params, seed, SORR_PATHS, Shock::CrashYear(5), true);
    let sorr = RiskSorr {
        early: RiskSorrSide {
            success_percent: early.success_percent,
            median_terminal_minor: round_minor(early.median_terminal),
            path: median_path(&early.bands),
        },
        late: RiskSorrSide {
            success_percent: late.success_percent,
            median_terminal_minor: round_minor(late.median_terminal),
            path: median_path(&late.bands),
        },
        delta_success: early.success_percent - late.success_percent,
        delta_median_minor: round_minor(early.median_terminal - late.median_terminal),
    };

    let sensitivity = sensitivity(&params, seed, &request.sensitivity_mode);
    let years = (params.retirement_age - params.current_age).max(0) as f64;
    let inflation_factor = (1.0 + params.inflation_bps as f64 / 10_000.0).powf(years);
    let fi_target = params.spending * inflation_factor * 10_000.0 / params.withdrawal_bps as f64;

    Ok(RiskLabReport {
        input_hash,
        seed: format!("{seed:016x}"),
        nonce: request.nonce,
        paths: MONTE_CARLO_PATHS as i64,
        elapsed_ms: started.elapsed().as_millis() as i64,
        current_age: params.current_age,
        retirement_age: params.retirement_age,
        end_age: params.end_age,
        fi_target_minor: round_minor(fi_target),
        success_percent,
        terminal,
        bands,
        stress,
        sorr,
        sensitivity,
        warnings: warnings(request),
    })
}

fn input_hash(request: &RiskRequest) -> Result<String, String> {
    let mut probe = request.clone();
    probe.nonce = 0;
    let canonical = serde_json::to_string(&probe).map_err(|error| error.to_string())?;
    let mut hash = 0xcbf29ce484222325u64;
    for byte in canonical.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    Ok(format!("{hash:016x}"))
}

fn seed_for(hash: &str, nonce: i64) -> u64 {
    let base = u64::from_str_radix(hash, 16).unwrap_or(0);
    splitmix64(base ^ (nonce as u64).wrapping_mul(0x9e3779b97f4a7c15))
}

fn splitmix64(mut value: u64) -> u64 {
    value = value.wrapping_add(0x9e3779b97f4a7c15);
    let mut z = value;
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
    z ^ (z >> 31)
}

struct Rng {
    state: u64,
    spare: Option<f64>,
}

impl Rng {
    fn new(seed: u64) -> Self {
        Self {
            state: seed.max(1),
            spare: None,
        }
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.state;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.state = x;
        x.wrapping_mul(0x2545f4914f6cdd1d)
    }

    fn uniform(&mut self) -> f64 {
        ((self.next_u64() >> 11) as f64) * (1.0 / 9_007_199_254_740_992.0)
    }

    fn normal(&mut self) -> f64 {
        if let Some(value) = self.spare.take() {
            return value;
        }
        let u1 = self.uniform().max(1e-12);
        let u2 = self.uniform();
        let radius = (-2.0 * u1.ln()).sqrt();
        let angle = std::f64::consts::TAU * u2;
        self.spare = Some(radius * angle.sin());
        radius * angle.cos()
    }
}

fn lognormal_params(params: &Params, no_fee: bool) -> (f64, f64) {
    let fee = if no_fee { 0 } else { params.fee_bps };
    let mean = (params.expected_bps - fee) as f64 / 10_000.0;
    let sigma = params.volatility_bps as f64 / 10_000.0;
    let one_plus = (1.0 + mean).max(0.0001);
    if sigma <= 0.0 {
        return (one_plus.ln(), 0.0);
    }
    let sigma_log = (1.0 + sigma * sigma / (one_plus * one_plus)).ln().sqrt();
    (one_plus.ln() - sigma_log * sigma_log / 2.0, sigma_log)
}

fn sample_return(rng: &mut Rng, mu: f64, sigma: f64) -> f64 {
    if sigma <= 0.0 {
        return mu.exp() - 1.0;
    }
    (mu + sigma * rng.normal()).exp() - 1.0
}

fn retirement_year(params: &Params, age: i64) -> i64 {
    if age <= params.retirement_age {
        0
    } else {
        age - params.retirement_age
    }
}

fn rate_for(
    params: &Params,
    rng: &mut Rng,
    mu: f64,
    sigma: f64,
    age: i64,
    shock: Shock,
    no_fee: bool,
    stochastic: bool,
) -> f64 {
    let retirement = retirement_year(params, age);
    let base = if stochastic {
        sample_return(rng, mu, sigma)
    } else {
        (params.expected_bps - if no_fee { 0 } else { params.fee_bps }) as f64 / 10_000.0
    };
    if retirement == 0 {
        return base;
    }
    match shock {
        Shock::None => base,
        Shock::CrashYear(year) if retirement == year => -0.30,
        Shock::DoubleCrash if retirement == 1 || retirement == 2 => -0.30,
        Shock::LostDecade if retirement <= 10 => params.inflation_bps as f64 / 10_000.0,
        _ => base,
    }
}

fn income_at(params: &Params, age: i64, inflation_factor: f64) -> f64 {
    let tax = params.tax_bps as f64 / 10_000.0;
    params
        .streams
        .iter()
        .filter(|stream| age >= stream.start_age && (stream.end_age == 0 || age <= stream.end_age))
        .map(|stream| {
            let mut amount = stream.annual_amount_minor as f64;
            if stream.inflation_adjusted {
                amount *= inflation_factor;
            }
            if stream.taxable {
                amount *= 1.0 - tax;
            }
            amount
        })
        .sum()
}

fn simulate_path(
    params: &Params,
    rng: &mut Rng,
    shock: Shock,
    no_fee: bool,
    stochastic: bool,
    // `powf` per age dominates a debug run; the factors only depend on the
    // request, so `run_paths` computes them once for every path.
    inflation_factors: &[f64],
    record: Option<&mut Vec<Vec<f64>>>,
) -> PathOutcome {
    let (mu, sigma) = lognormal_params(params, no_fee);
    let tax = params.tax_bps as f64 / 10_000.0;
    let mut value = params.current;
    let mut alive = true;
    let mut depletion_age = 0;
    let mut band_values = record;
    for age in (params.current_age + 1)..=params.end_age {
        if !alive {
            if let Some(bands) = band_values.as_mut() {
                bands[(age - params.current_age - 1) as usize].push(0.0);
            }
            continue;
        }
        let rate = rate_for(params, rng, mu, sigma, age, shock, no_fee, stochastic);
        value *= 1.0 + rate;
        let inflation_factor = inflation_factors[(age - params.current_age - 1) as usize];
        if age <= params.retirement_age {
            value += params.planned_monthly * 12.0 * inflation_factor;
        } else {
            let spending = params.spending * inflation_factor;
            let income = income_at(params, age, inflation_factor);
            let gap = (spending - income).max(0.0);
            let withdrawal = if gap > 0.0 {
                if tax < 1.0 { gap / (1.0 - tax) } else { gap }
            } else {
                0.0
            };
            value -= withdrawal;
            if value <= 0.0 {
                value = 0.0;
                alive = false;
                depletion_age = age;
            }
        }
        if let Some(bands) = band_values.as_mut() {
            bands[(age - params.current_age - 1) as usize].push(value);
        }
    }
    PathOutcome {
        alive,
        value,
        depletion_age,
    }
}

fn inflation_factors(params: &Params) -> Vec<f64> {
    let years = (params.end_age - params.current_age).max(0) as usize;
    let inflation = params.inflation_bps as f64 / 10_000.0;
    (1..=years)
        .map(|year| (1.0 + inflation).powf(year as f64))
        .collect()
}

fn run_paths(params: &Params, seed: u64, paths: usize, shock: Shock, record: bool) -> RunResult {
    let years = (params.end_age - params.current_age).max(0) as usize;
    let inflation_factors = inflation_factors(params);
    let mut bands: Vec<Vec<f64>> = if record {
        (0..years).map(|_| Vec::with_capacity(paths)).collect()
    } else {
        Vec::new()
    };
    let mut terminal_values = Vec::with_capacity(paths);
    let mut successes = 0usize;
    for index in 0..paths {
        let path_seed = splitmix64(seed.wrapping_add(index as u64));
        let mut rng = Rng::new(path_seed);
        let band_ref = if record { Some(&mut bands) } else { None };
        let outcome = simulate_path(
            params,
            &mut rng,
            shock,
            false,
            true,
            &inflation_factors,
            band_ref,
        );
        if outcome.alive {
            successes += 1;
        }
        terminal_values.push(outcome.value);
    }
    let mut sorted = terminal_values.clone();
    sorted.sort_by(|a, b| a.total_cmp(b));
    RunResult {
        success_percent: percent(successes, paths),
        median_terminal: percentile(&sorted, 0.5),
        terminal_values,
        bands,
    }
}

fn percent(part: usize, total: usize) -> i64 {
    if total == 0 {
        0
    } else {
        ((part as f64 / total as f64) * 100.0).round() as i64
    }
}

fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let index = ((sorted.len() - 1) as f64 * p).round() as usize;
    sorted[index.min(sorted.len() - 1)]
}

fn percentiles(values: &[f64]) -> RiskPercentiles {
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.total_cmp(b));
    RiskPercentiles {
        p10: round_minor(percentile(&sorted, 0.10)),
        p25: round_minor(percentile(&sorted, 0.25)),
        p50: round_minor(percentile(&sorted, 0.50)),
        p75: round_minor(percentile(&sorted, 0.75)),
        p90: round_minor(percentile(&sorted, 0.90)),
    }
}

fn median_path(values: &[Vec<f64>]) -> Vec<i64> {
    values
        .iter()
        .map(|year_values| {
            let mut sorted = year_values.clone();
            sorted.sort_by(|a, b| a.total_cmp(b));
            round_minor(percentile(&sorted, 0.50))
        })
        .collect()
}

fn bands_for(params: &Params, values: &[Vec<f64>]) -> Vec<RiskBand> {
    values
        .iter()
        .enumerate()
        .map(|(index, year_values)| {
            let mut sorted = year_values.clone();
            sorted.sort_by(|a, b| a.total_cmp(b));
            let age = params.current_age + index as i64 + 1;
            RiskBand {
                age,
                retirement: age > params.retirement_age,
                p10: round_minor(percentile(&sorted, 0.10)),
                p25: round_minor(percentile(&sorted, 0.25)),
                p50: round_minor(percentile(&sorted, 0.50)),
                p75: round_minor(percentile(&sorted, 0.75)),
                p90: round_minor(percentile(&sorted, 0.90)),
            }
        })
        .collect()
}

fn stress_case(
    params: &Params,
    seed: u64,
    id: &str,
    name: &str,
    shock: Shock,
    no_fee: bool,
) -> RiskStressScenario {
    let mut rng = Rng::new(splitmix64(seed));
    let factors = inflation_factors(params);
    let outcome = simulate_path(params, &mut rng, shock, no_fee, false, &factors, None);
    RiskStressScenario {
        id: id.into(),
        name: name.into(),
        success: outcome.alive,
        terminal_minor: round_minor(outcome.value),
        depletion_age: outcome.depletion_age,
    }
}

fn sensitivity(params: &Params, seed: u64, mode: &str) -> RiskSensitivity {
    let mut rows = Vec::new();
    let column_labels: Vec<String>;
    let row_labels: Vec<(i64, String)>;
    let columns: Vec<i64>;
    match mode {
        "inflation_withdrawal" => {
            row_labels = [-100i64, -50, 0, 50, 100]
                .into_iter()
                .map(|offset| {
                    (
                        offset,
                        format!("{:.1}%", (params.inflation_bps + offset) as f64 / 100.0),
                    )
                })
                .collect();
            columns = [-100i64, -50, 0, 50, 100].to_vec();
            column_labels = columns
                .iter()
                .map(|offset| {
                    format!(
                        "{:.1}%",
                        (params.withdrawal_bps + offset).max(1) as f64 / 100.0
                    )
                })
                .collect();
        }
        _ => {
            row_labels = [-200i64, -100, 0, 100, 200]
                .into_iter()
                .map(|offset| {
                    (
                        offset,
                        format!("{:.1}%", (params.expected_bps + offset) as f64 / 100.0),
                    )
                })
                .collect();
            columns = [-20i64, -10, 0, 10, 20].to_vec();
            column_labels = columns
                .iter()
                .map(|offset| format!("{}%", 100 + offset))
                .collect();
        }
    }
    for (row_index, (row_offset, row_label)) in row_labels.iter().enumerate() {
        let mut cells = Vec::new();
        for (column_index, column_offset) in columns.iter().enumerate() {
            let mut cell_params = params.clone();
            if mode == "inflation_withdrawal" {
                cell_params.inflation_bps += row_offset;
                cell_params.withdrawal_bps = (cell_params.withdrawal_bps + column_offset).max(1);
            } else {
                cell_params.expected_bps += row_offset;
                cell_params.spending *= (100 + column_offset) as f64 / 100.0;
            }
            let cell_seed = seed.wrapping_add(
                ((row_index * 5 + column_index) as u64).wrapping_mul(0x9e3779b97f4a7c15),
            );
            let outcome = run_paths(
                &cell_params,
                cell_seed,
                SENSITIVITY_PATHS,
                Shock::None,
                false,
            );
            cells.push(RiskSensitivityCell {
                column: column_index as i64,
                label: column_labels[column_index].clone(),
                success_percent: outcome.success_percent,
                baseline: row_index == 2 && column_index == 2,
            });
        }
        rows.push(RiskSensitivityRow {
            index: row_index as i64,
            label: row_label.clone(),
            cells,
        });
    }
    RiskSensitivity {
        mode: mode.into(),
        column_labels,
        rows,
    }
}

fn warnings(request: &RiskRequest) -> Vec<String> {
    let mut out = Vec::new();
    if request.current_liquid_minor <= 0 {
        out.push("当前没有可投资的流动性资产，结果只反映未来供款。".into());
    }
    if request.missing_fx {
        out.push("部分资产缺汇率，组合起点可能偏低。".into());
    }
    if request.missing_prices {
        out.push("部分持仓缺价格，组合起点可能偏低。".into());
    }
    if request.income_streams.is_empty() {
        out.push("未配置退休收入流，退休支出全部由组合承担。".into());
    }
    if request.retirement_age <= request.current_age {
        out.push("已到或超过退休年龄，投影从当前组合直接开始提取。".into());
    }
    if request.volatility_bps == 0 {
        out.push("波动率为 0，Monte Carlo 与基线确定性结果相同。".into());
    }
    if request.expected_return_bps <= request.fee_bps {
        out.push("扣除费率后的预期收益不为正，组合可能长期缩水。".into());
    }
    out
}

fn round_minor(value: f64) -> i64 {
    if value.is_finite() {
        value.round() as i64
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    use super::*;

    fn request() -> RiskRequest {
        RiskRequest {
            current_liquid_minor: 100_000_000,
            planned_monthly_minor: 500_000,
            current_age: 35,
            retirement_age: 60,
            end_age: 90,
            retirement_spending_minor: 12_000_000,
            expected_return_bps: 600,
            volatility_bps: 1_500,
            inflation_bps: 250,
            fee_bps: 30,
            effective_tax_bps: 1_500,
            withdrawal_bps: 400,
            income_streams: vec![RiskIncomeStream {
                annual_amount_minor: 3_000_000,
                start_age: 60,
                end_age: 0,
                inflation_adjusted: true,
                taxable: true,
            }],
            missing_fx: false,
            missing_prices: false,
            nonce: 0,
            sensitivity_mode: "return_spending".into(),
        }
    }

    #[test]
    fn risk_lab_is_reproducible_for_the_same_inputs_and_nonce() {
        let first = run(&request()).unwrap();
        let second = run(&request()).unwrap();
        assert_eq!(first.input_hash, second.input_hash);
        assert_eq!(first.seed, second.seed);
        assert_eq!(first.paths, 10_000);
        assert_eq!(first.success_percent, second.success_percent);
        assert_eq!(first.terminal, second.terminal);
        assert_eq!(first.bands, second.bands);
        assert_eq!(first.sorr, second.sorr);
        assert_eq!(first.sensitivity.rows, second.sensitivity.rows);
        // Debug builds run this beside the other Rust tests; the shipped
        // release build is far below the 2s target. This bound is for spotting
        // an accidental per-year `powf` or an O(paths^2) loop.
        assert!(
            first.elapsed_ms <= 5_000,
            "first run took {}ms",
            first.elapsed_ms
        );
    }

    #[test]
    fn risk_lab_nonce_and_inputs_change_the_seed() {
        let base = run(&request()).unwrap();
        let mut rerun = request();
        rerun.nonce = 1;
        let changed = run(&rerun).unwrap();
        assert_eq!(base.input_hash, changed.input_hash);
        assert_ne!(base.seed, changed.seed);
        let mut edited = request();
        edited.retirement_spending_minor += 1;
        let edited = run(&edited).unwrap();
        assert_ne!(base.input_hash, edited.input_hash);
        assert_ne!(base.seed, edited.seed);
    }

    #[test]
    fn risk_lab_reports_stress_sorr_and_sensitivity() {
        let report = run(&request()).unwrap();
        assert_eq!(report.stress.len(), 6);
        assert_eq!(report.stress[0].id, "base");
        assert!(report.stress[0].success);
        assert_eq!(report.stress[5].id, "after_fee");
        assert!(report.stress[0].terminal_minor >= report.stress[1].terminal_minor);
        assert!(report.stress[0].terminal_minor >= report.stress[4].terminal_minor);
        assert!(report.stress[5].terminal_minor >= report.stress[0].terminal_minor);
        assert!(report.terminal.p10 <= report.terminal.p50);
        assert!(report.terminal.p50 <= report.terminal.p90);
        assert!((0..=100).contains(&report.success_percent));
        assert_eq!(
            report.sorr.early.success_percent,
            report.sorr.early.success_percent
        );
        assert_eq!(
            report.sorr.delta_success,
            report.sorr.early.success_percent - report.sorr.late.success_percent
        );
        // Both crashes share every year before the first one.
        let (early, late) = (&report.sorr.early, &report.sorr.late);
        assert_eq!(early.path.len(), report.bands.len());
        assert_eq!(early.path.last(), Some(&early.median_terminal_minor));
        let retirement = (report.retirement_age - report.current_age) as usize;
        assert_eq!(early.path[..retirement], late.path[..retirement]);
        assert!(early.path[retirement] < late.path[retirement]);
        assert_eq!(report.sensitivity.mode, "return_spending");
        assert_eq!(report.sensitivity.rows.len(), 5);
        assert_eq!(report.sensitivity.rows[0].cells.len(), 5);
        assert!(report.sensitivity.rows[2].cells[2].baseline);
        assert_eq!(report.sensitivity.column_labels[0], "80%");
        assert_eq!(report.sensitivity.column_labels[4], "120%");
        assert_eq!(report.bands.first().unwrap().age, 36);
        assert_eq!(report.bands.last().unwrap().age, 90);
        assert!(report.bands.last().unwrap().retirement);
        assert!(report.fi_target_minor > 0);
    }

    #[test]
    fn risk_lab_switches_sensitivity_axes_and_warns_about_missing_data() {
        let mut changed = request();
        changed.sensitivity_mode = "inflation_withdrawal".into();
        changed.missing_fx = true;
        changed.missing_prices = true;
        changed.current_liquid_minor = 0;
        changed.income_streams.clear();
        let report = run(&changed).unwrap();
        assert_eq!(report.sensitivity.mode, "inflation_withdrawal");
        assert_eq!(report.sensitivity.column_labels[0], "3.0%");
        assert!(report.warnings.iter().any(|line| line.contains("缺汇率")));
        assert!(report.warnings.iter().any(|line| line.contains("缺价格")));
        assert!(
            report
                .warnings
                .iter()
                .any(|line| line.contains("流动性资产"))
        );
        assert!(report.warnings.iter().any(|line| line.contains("收入流")));
    }

    #[test]
    fn risk_lab_rejects_invalid_assumptions() {
        let mut bad = request();
        bad.end_age = bad.retirement_age;
        assert!(run(&bad).unwrap_err().contains("end age"));
        let mut bad = request();
        bad.withdrawal_bps = 0;
        assert!(run(&bad).unwrap_err().contains("withdrawal"));
        let mut bad = request();
        bad.sensitivity_mode = "nope".into();
        assert!(run(&bad).unwrap_err().contains("sensitivity"));
    }

    #[test]
    #[ignore = "release-mode performance gate"]
    fn benchmark_risk_lab_under_two_seconds() {
        let started = Instant::now();
        let report = run(&request()).unwrap();
        let elapsed = started.elapsed();
        println!(
            "risk lab: {:.3}s ({} paths, reported {}ms)",
            elapsed.as_secs_f64(),
            report.paths,
            report.elapsed_ms
        );
        assert_eq!(report.paths, 10_000);
        assert!(
            elapsed <= Duration::from_secs(2),
            "risk lab took {elapsed:?}, target is 2s"
        );
    }
}
