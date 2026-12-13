//! Recurring plan schedules.
//!
//! A plan's occurrences are pure functions of its start day, frequency and
//! interval, so every device computes the same dates and the same occurrence
//! ids. Monthly and yearly steps are taken from the start day (not from the
//! previous occurrence) and clamped to the month's last day, so a plan that
//! starts on the 31st falls on the 28th/29th in February and returns to the
//! 31st in March.

use sha2::{Digest, Sha256};

/// Occurrences past this many on one plan are not enumerated: a daily plan
/// over 27 years. It bounds the work a malformed plan can cause.
pub(crate) const MAX_OCCURRENCES: usize = 10_000;

/// A calendar day as (year, month, day).
type Day = (i64, i64, i64);

pub(crate) fn parse_day(text: &str) -> Option<Day> {
    let text = text.trim();
    if text.len() != 10 || text.as_bytes()[4] != b'-' || text.as_bytes()[7] != b'-' {
        return None;
    }
    let year = text[..4].parse().ok()?;
    let month = text[5..7].parse().ok()?;
    let day = text[8..10].parse().ok()?;
    if !(1..=12).contains(&month) || day < 1 || day > days_in_month(year, month) {
        return None;
    }
    Some((year, month, day))
}

fn format_day((year, month, day): Day) -> String {
    format!("{year:04}-{month:02}-{day:02}")
}

fn is_leap(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: i64, month: i64) -> i64 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        _ if is_leap(year) => 29,
        _ => 28,
    }
}

/// Days since 1970-01-01 (Howard Hinnant's algorithm).
fn days_from_civil((year, month, day): Day) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let month_index = (month + 9) % 12;
    let day_of_year = (153 * month_index + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

fn civil_from_days(days: i64) -> Day {
    let days = days + 719_468;
    let era = days.div_euclid(146_097);
    let day_of_era = days - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_index + 2) / 5 + 1;
    let month = if month_index < 10 {
        month_index + 3
    } else {
        month_index - 9
    };
    let year = year_of_era + era * 400 + if month <= 2 { 1 } else { 0 };
    (year, month, day)
}

pub(crate) fn valid_frequency(frequency: &str) -> bool {
    matches!(frequency, "daily" | "weekly" | "monthly" | "yearly")
}

/// The `index`-th occurrence day (0 is the start day).
fn nth(start: Day, frequency: &str, interval: i64, index: i64) -> Day {
    match frequency {
        "daily" => civil_from_days(days_from_civil(start) + index * interval),
        "weekly" => civil_from_days(days_from_civil(start) + index * interval * 7),
        "monthly" | "yearly" => {
            let months = if frequency == "monthly" {
                index * interval
            } else {
                index * interval * 12
            };
            let total = start.0 * 12 + (start.1 - 1) + months;
            let year = total.div_euclid(12);
            let month = total.rem_euclid(12) + 1;
            (year, month, start.2.min(days_in_month(year, month)))
        }
        _ => start,
    }
}

/// The most recent day on or before `day` whose day-of-month is `target`,
/// clamped to the month's last day. Statement days work this way: a card whose
/// statement day is the 31st gets the 28th in February.
pub(crate) fn monthly_on_or_before(day: &str, target: i64) -> Option<String> {
    let (year, month, date) = parse_day(day)?;
    if date >= target {
        return Some(format_day((
            year,
            month,
            target.clamp(1, days_in_month(year, month)),
        )));
    }
    let (year, month) = if month == 1 {
        (year - 1, 12)
    } else {
        (year, month - 1)
    };
    Some(format_day((
        year,
        month,
        target.clamp(1, days_in_month(year, month)),
    )))
}

/// The same day-of-month one month before `day`, clamped to that month's end.
pub(crate) fn monthly_before(day: &str, target: i64) -> Option<String> {
    let (year, month, _) = parse_day(day)?;
    let (year, month) = if month == 1 {
        (year - 1, 12)
    } else {
        (year, month - 1)
    };
    Some(format_day((
        year,
        month,
        target.clamp(1, days_in_month(year, month)),
    )))
}

/// The same month and day-of-month as `day`, clamped to the month's end.
pub(crate) fn monthly_same(day: &str, target: i64) -> Option<String> {
    let (year, month, _) = parse_day(day)?;
    Some(format_day((
        year,
        month,
        target.clamp(1, days_in_month(year, month)),
    )))
}

/// The same day-of-month one month after `day`, clamped to that month's end.
pub(crate) fn monthly_after(day: &str, target: i64) -> Option<String> {
    let (year, month, _) = parse_day(day)?;
    let (year, month) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    Some(format_day((
        year,
        month,
        target.clamp(1, days_in_month(year, month)),
    )))
}

/// `day` moved by `days` calendar days.
pub(crate) fn add_days(day: &str, days: i64) -> Option<String> {
    parse_day(day).map(|day| format_day(civil_from_days(days_from_civil(day) + days)))
}

/// Today's UTC calendar day from Unix milliseconds.
pub(crate) fn day_from_unix_ms(ms: f64) -> String {
    format_day(civil_from_days((ms / 86_400_000.0).floor() as i64))
}

/// The dates an installment plan with `periods` monthly periods pays on, from
/// `start_on`. Sequence 0 is the first payment; ids stay stable per sequence.
pub(crate) fn installment_dates(start_on: &str, periods: i64) -> Vec<(i64, String)> {
    let Some(start) = parse_day(start_on) else {
        return Vec::new();
    };
    (0..periods.clamp(0, MAX_OCCURRENCES as i64))
        .map(|index| (index, format_day(nth(start, "monthly", 1, index))))
        .collect()
}

/// The period number of `day` in an installment schedule, if it is one.
pub(crate) fn installment_sequence(start_on: &str, periods: i64, day: &str) -> Option<i64> {
    installment_dates(start_on, periods)
        .into_iter()
        .find(|(_, scheduled)| scheduled == day)
        .map(|(sequence, _)| sequence)
}

/// A budget period's first day and the day after its last day (exclusive).
pub(crate) fn budget_bounds(period: &str, key: &str) -> Option<(String, String)> {
    let key = key.trim();
    match period {
        "month" => {
            let (year, month) = parse_month_key(key)?;
            let next = if month == 12 {
                (year + 1, 1)
            } else {
                (year, month + 1)
            };
            Some((
                format_day((year, month, 1)),
                format_day((next.0, next.1, 1)),
            ))
        }
        "quarter" => {
            let (year, quarter) = parse_quarter_key(key)?;
            let month = (quarter - 1) * 3 + 1;
            let next_month = quarter * 3 + 1;
            let next = if next_month > 12 {
                (year + 1, 1)
            } else {
                (year, next_month)
            };
            Some((
                format_day((year, month, 1)),
                format_day((next.0, next.1, 1)),
            ))
        }
        "year" => {
            let year = parse_year_key(key)?;
            Some((format_day((year, 1, 1)), format_day((year + 1, 1, 1))))
        }
        _ => None,
    }
}

/// The period key immediately before `key`.
pub(crate) fn budget_previous_key(period: &str, key: &str) -> Option<String> {
    let key = key.trim();
    match period {
        "month" => {
            let (year, month) = parse_month_key(key)?;
            let (year, month) = if month == 1 {
                (year - 1, 12)
            } else {
                (year, month - 1)
            };
            Some(format!("{year:04}-{month:02}"))
        }
        "quarter" => {
            let (year, quarter) = parse_quarter_key(key)?;
            let (year, quarter) = if quarter == 1 {
                (year - 1, 4)
            } else {
                (year, quarter - 1)
            };
            Some(format!("{year:04}-Q{quarter}"))
        }
        "year" => {
            let year = parse_year_key(key)?;
            Some(format!("{:04}", year - 1))
        }
        _ => None,
    }
}

fn parse_month_key(key: &str) -> Option<(i64, i64)> {
    if key.len() != 7 || key.as_bytes()[4] != b'-' {
        return None;
    }
    let year = key[..4].parse().ok()?;
    let month = key[5..7].parse().ok()?;
    if !(1..=12).contains(&month) {
        return None;
    }
    Some((year, month))
}

fn parse_quarter_key(key: &str) -> Option<(i64, i64)> {
    if key.len() != 7 || key.as_bytes()[4] != b'-' || !key[5..].starts_with('Q') {
        return None;
    }
    let year = key[..4].parse().ok()?;
    let quarter = key[6..].parse().ok()?;
    if !(1..=4).contains(&quarter) {
        return None;
    }
    Some((year, quarter))
}

fn parse_year_key(key: &str) -> Option<i64> {
    if key.len() != 4 {
        return None;
    }
    key.parse().ok()
}

/// Every (sequence, day) from `start_on` through `through` (inclusive) and,
/// when given, through `end_on`.
pub(crate) fn occurrences(
    start_on: &str,
    end_on: &str,
    frequency: &str,
    interval: i64,
    through: &str,
) -> Vec<(i64, String)> {
    let (Some(start), Some(through)) = (parse_day(start_on), parse_day(through)) else {
        return Vec::new();
    };
    let end = parse_day(end_on);
    let interval = interval.max(1);
    let last = match end {
        Some(end) if days_from_civil(end) < days_from_civil(through) => end,
        _ => through,
    };
    let last = days_from_civil(last);
    let mut out = Vec::new();
    for index in 0..MAX_OCCURRENCES as i64 {
        let day = nth(start, frequency, interval, index);
        if days_from_civil(day) > last {
            break;
        }
        out.push((index, format_day(day)));
    }
    out
}

/// The sequence number of `day` in the plan, if it is one of its occurrences.
pub(crate) fn sequence_of(
    start_on: &str,
    end_on: &str,
    frequency: &str,
    interval: i64,
    day: &str,
) -> Option<i64> {
    occurrences(start_on, end_on, frequency, interval, day)
        .last()
        .filter(|(_, last)| last == day)
        .map(|(sequence, _)| *sequence)
}

/// `occ-` + 24 hex of SHA-256(plan id | sequence | day). Every device that
/// materializes the same occurrence writes under the same id.
pub(crate) fn occurrence_id(plan_id: &str, sequence: i64, day: &str) -> String {
    let digest = Sha256::digest(format!("{plan_id}|{sequence}|{day}").as_bytes());
    let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    format!("occ-{}", &hex[..24])
}

/// Whether `day` falls in one of `ranges`, each `from|to` with `to` exclusive.
pub(crate) fn in_ranges(ranges: &[String], day: &str) -> bool {
    ranges.iter().any(|range| {
        let mut parts = range.split('|');
        let from = parts.next().unwrap_or("");
        let to = parts.next().unwrap_or("");
        day >= from && (to.is_empty() || day < to)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monthly_steps_clamp_to_the_month_end_and_return() {
        let days: Vec<String> = occurrences("2026-01-31", "", "monthly", 1, "2026-04-30")
            .into_iter()
            .map(|(_, day)| day)
            .collect();
        assert_eq!(
            days,
            ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]
        );
    }

    #[test]
    fn daily_weekly_and_yearly_schedules() {
        let daily = occurrences("2026-12-30", "", "daily", 1, "2027-01-02");
        assert_eq!(daily.len(), 4);
        assert_eq!(daily[3].1, "2027-01-02");
        let weekly = occurrences("2026-01-01", "", "weekly", 2, "2026-02-01");
        let days: Vec<&str> = weekly.iter().map(|(_, day)| day.as_str()).collect();
        assert_eq!(days, ["2026-01-01", "2026-01-15", "2026-01-29"]);
        let yearly = occurrences("2024-02-29", "", "yearly", 1, "2028-03-01");
        let days: Vec<&str> = yearly.iter().map(|(_, day)| day.as_str()).collect();
        assert_eq!(
            days,
            [
                "2024-02-29",
                "2025-02-28",
                "2026-02-28",
                "2027-02-28",
                "2028-02-29"
            ]
        );
    }

    #[test]
    fn end_day_and_sequence_are_respected() {
        let days = occurrences("2026-01-01", "2026-03-01", "monthly", 1, "2026-12-31");
        assert_eq!(days.len(), 3);
        assert_eq!(
            sequence_of("2026-01-01", "", "monthly", 1, "2026-03-01"),
            Some(2)
        );
        assert_eq!(
            sequence_of("2026-01-01", "", "monthly", 1, "2026-03-02"),
            None
        );
    }

    #[test]
    fn occurrence_ids_are_golden() {
        // Changing this id would let two app versions materialize the same
        // occurrence twice.
        assert_eq!(
            occurrence_id("plan-rent", 0, "2026-01-01"),
            occurrence_id("plan-rent", 0, "2026-01-01")
        );
        assert_ne!(
            occurrence_id("plan-rent", 0, "2026-01-01"),
            occurrence_id("plan-rent", 1, "2026-02-01")
        );
        assert_eq!(occurrence_id("plan-rent", 0, "2026-01-01"), GOLDEN_RENT_ID);
    }

    const GOLDEN_RENT_ID: &str = "occ-417e5bdef47a5e4323d39a71";

    #[test]
    fn pause_ranges_exclude_their_days() {
        let ranges = vec!["2026-02-01|2026-04-01".to_string()];
        assert!(!in_ranges(&ranges, "2026-01-31"));
        assert!(in_ranges(&ranges, "2026-02-01"));
        assert!(in_ranges(&ranges, "2026-03-31"));
        assert!(!in_ranges(&ranges, "2026-04-01"));
    }

    #[test]
    fn statement_days_clamp_to_the_month_end() {
        assert_eq!(
            monthly_on_or_before("2026-02-15", 31),
            Some("2026-01-31".into())
        );
        assert_eq!(
            monthly_on_or_before("2026-03-31", 31),
            Some("2026-03-31".into())
        );
        assert_eq!(monthly_before("2026-03-31", 31), Some("2026-02-28".into()));
        assert_eq!(monthly_after("2026-01-31", 31), Some("2026-02-28".into()));
        assert_eq!(add_days("2026-02-28", 1), Some("2026-03-01".into()));
    }

    #[test]
    fn budget_periods_round_trip() {
        assert_eq!(
            budget_bounds("month", "2026-12"),
            Some(("2026-12-01".into(), "2027-01-01".into()))
        );
        assert_eq!(
            budget_bounds("quarter", "2026-Q4"),
            Some(("2026-10-01".into(), "2027-01-01".into()))
        );
        assert_eq!(
            budget_bounds("year", "2026"),
            Some(("2026-01-01".into(), "2027-01-01".into()))
        );
        assert_eq!(
            budget_previous_key("month", "2026-01"),
            Some("2025-12".into())
        );
        assert_eq!(
            budget_previous_key("quarter", "2026-Q1"),
            Some("2025-Q4".into())
        );
        assert_eq!(budget_previous_key("year", "2026"), Some("2025".into()));
        assert_eq!(budget_bounds("month", "2026-13"), None);
    }

    #[test]
    fn installment_dates_are_monthly_and_bounded() {
        let dates = installment_dates("2026-01-31", 4);
        let days: Vec<&str> = dates.iter().map(|(_, day)| day.as_str()).collect();
        assert_eq!(
            days,
            ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]
        );
        assert_eq!(installment_sequence("2026-01-31", 4, "2026-02-28"), Some(1));
        assert_eq!(installment_sequence("2026-01-31", 4, "2026-05-31"), None);
        assert!(installment_dates("2026-01-31", 0).is_empty());
    }
}
