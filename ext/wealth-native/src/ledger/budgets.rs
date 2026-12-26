//! Budgets and what was spent against them.

use super::*;

pub(super) struct BudgetFields<'a> {
    pub(super) name: &'a str,
    pub(super) period: &'a str,
    pub(super) period_key: &'a str,
    pub(super) rollover: bool,
    pub(super) alert_thresholds: &'a [i64],
    pub(super) targets: &'a [BudgetTargetCommand],
}

pub(super) fn create_budget(
    book: &LoroMap,
    budget_id: &str,
    created_by: &str,
    fields: BudgetFields,
) -> Result<(), String> {
    let name = fields.name.trim();
    if name.is_empty() {
        return Err("a budget needs a name".into());
    }
    if !matches!(fields.period, "month" | "quarter" | "year") {
        return Err(format!("unknown budget period {}", fields.period));
    }
    let (period_start, period_end) = plan::budget_bounds(fields.period, fields.period_key)
        .ok_or_else(|| format!("{} is not a {} key", fields.period_key, fields.period))?;
    if fields.targets.is_empty() {
        return Err("a budget needs at least one target".into());
    }
    let mut alerts: Vec<i64> = fields.alert_thresholds.to_vec();
    if alerts.iter().any(|value| !(1..=100).contains(value)) {
        return Err("alert thresholds must be between 1 and 100".into());
    }
    alerts.sort_unstable();
    alerts.dedup();
    for target in fields.targets {
        if target.amount_minor <= 0 {
            return Err("a target must be greater than zero".into());
        }
        match target.scope.as_str() {
            "total" => {
                if !target.target_id.trim().is_empty() {
                    return Err("a total target has no id".into());
                }
            }
            "category" => {
                if category_kind(book, target.target_id.trim())? != "expense" {
                    return Err("a category target must be an expense category".into());
                }
            }
            "group" => require_group(book, target.target_id.trim())?,
            other => return Err(format!("unknown budget scope {other}")),
        }
    }
    let budgets = book
        .ensure_mergeable_map("budgets")
        .map_err(|error| error.to_string())?;
    if budgets.get(budget_id).is_some() {
        return Err("the budget already exists".into());
    }
    let budget = budgets
        .ensure_mergeable_map(budget_id)
        .map_err(|error| error.to_string())?;
    let alerts_json = serde_json::to_string(&alerts).map_err(|error| error.to_string())?;
    let targets_json = serde_json::to_string(fields.targets).map_err(|error| error.to_string())?;
    let text = [
        ("name", name),
        ("period", fields.period),
        ("period_key", fields.period_key.trim()),
        ("period_start", period_start.as_str()),
        ("period_end", period_end.as_str()),
        ("created_by", created_by),
        ("alert_thresholds", alerts_json.as_str()),
        ("targets", targets_json.as_str()),
    ];
    for (key, value) in text {
        budget
            .insert(key, value)
            .map_err(|error| error.to_string())?;
    }
    budget
        .insert("rollover", json!(fields.rollover))
        .map_err(|error| error.to_string())?;
    budget
        .insert("rev", json!(1))
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub(super) struct StoredBudgetTarget {
    pub(super) scope: String,
    #[serde(default)]
    pub(super) target_id: String,
    pub(super) amount_minor: i64,
}

pub(super) fn read_budgets(book: &LoroMapValue, base_currency: &str, base_scale: i64) -> Vec<Budget> {
    let Some(budgets) = book.get("budgets").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let categories = book.get("categories").and_then(LoroValue::as_map);
    let groups = book.get("account_groups").and_then(LoroValue::as_map);
    let category_name = |id: &str| {
        categories
            .and_then(|map| map.get(id))
            .and_then(LoroValue::as_map)
            .and_then(|map| string_of(Some(map), "name"))
            .unwrap_or_else(|| id.to_string())
    };
    let group_name = |id: &str| {
        groups
            .and_then(|map| map.get(id))
            .and_then(LoroValue::as_map)
            .and_then(|map| string_of(Some(map), "name"))
            .unwrap_or_else(|| id.to_string())
    };
    let mut out = Vec::new();
    for (id, value) in budgets.iter() {
        let Some(map) = value.as_map() else {
            continue;
        };
        let period = string_of(Some(map), "period").unwrap_or_default();
        let period_key = string_of(Some(map), "period_key").unwrap_or_default();
        let Some((period_start, period_end)) = plan::budget_bounds(&period, &period_key) else {
            continue;
        };
        let rollover = bool_of(Some(map), "rollover");
        let alerts: Vec<i64> = string_of(Some(map), "alert_thresholds")
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_else(|| vec![80, 100]);
        let stored: Vec<StoredBudgetTarget> = string_of(Some(map), "targets")
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        if stored.is_empty() {
            continue;
        }
        let mut targets = Vec::new();
        let (mut total_budget, mut total_actual, mut total_remaining) = (0i64, 0i64, 0i64);
        let mut missing_fx = false;
        for target in stored {
            let carry = if rollover {
                budget_carry(book, &period, &period_key, &target, base_currency, 0)
            } else {
                0
            };
            let (actual, target_missing) = budget_actual(
                book,
                &period_start,
                &period_end,
                &target.scope,
                &target.target_id,
                base_currency,
            );
            let effective = target.amount_minor + carry;
            let used_percent = budget_used_percent(actual, effective);
            let crossed = alerts.iter().any(|alert| used_percent >= *alert);
            let state = if actual > 0 && actual >= effective {
                "over"
            } else if crossed {
                "warning"
            } else {
                "normal"
            };
            let remaining = (effective - actual).max(0);
            let name = match target.scope.as_str() {
                "category" => category_name(&target.target_id),
                "group" => group_name(&target.target_id),
                _ => "全部支出".to_string(),
            };
            total_budget += effective;
            total_actual += actual;
            total_remaining += remaining;
            missing_fx |= target_missing;
            targets.push(BudgetTarget {
                scope: target.scope,
                target_id: target.target_id,
                name,
                amount_minor: target.amount_minor,
                carry_minor: carry,
                actual_minor: actual,
                remaining_minor: remaining,
                used_percent,
                state: state.into(),
                currency: base_currency.into(),
                scale: base_scale,
                missing_fx: target_missing,
            });
        }
        out.push(Budget {
            id: id.clone(),
            name: string_of(Some(map), "name").unwrap_or_default(),
            period,
            period_key,
            period_start,
            period_end,
            rollover,
            alert_thresholds: alerts,
            targets,
            total_budget_minor: total_budget,
            total_actual_minor: total_actual,
            total_remaining_minor: total_remaining,
            missing_fx,
            currency: base_currency.into(),
            scale: base_scale,
        });
    }
    out.sort_by(|a, b| {
        a.period_key
            .cmp(&b.period_key)
            .then_with(|| a.name.cmp(&b.name))
            .then_with(|| a.id.cmp(&b.id))
    });
    out
}

fn budget_used_percent(actual: i64, effective: i64) -> i64 {
    if effective > 0 {
        ((actual as i128 * 100 + effective as i128 / 2) / effective as i128).max(0) as i64
    } else if actual > 0 {
        100
    } else {
        0
    }
}

/// The unused amount a previous period hands to this target. Only a matching
/// target in the immediately previous period of the same kind contributes.
fn budget_carry(
    book: &LoroMapValue,
    period: &str,
    period_key: &str,
    target: &StoredBudgetTarget,
    base_currency: &str,
    depth: i64,
) -> i64 {
    if depth > 240 {
        return 0;
    }
    let Some(previous_key) = plan::budget_previous_key(period, period_key) else {
        return 0;
    };
    let Some((start, end)) = plan::budget_bounds(period, &previous_key) else {
        return 0;
    };
    let Some(budgets) = book.get("budgets").and_then(LoroValue::as_map) else {
        return 0;
    };
    let mut ids: Vec<String> = budgets.keys().map(|key| key.to_string()).collect();
    ids.sort();
    for id in ids {
        let Some(map) = budgets.get(&id).and_then(LoroValue::as_map) else {
            continue;
        };
        if string_of(Some(map), "period").as_deref() != Some(period)
            || string_of(Some(map), "period_key").as_deref() != Some(previous_key.as_str())
        {
            continue;
        }
        let stored: Vec<StoredBudgetTarget> = string_of(Some(map), "targets")
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        let Some(previous) = stored
            .iter()
            .find(|item| item.scope == target.scope && item.target_id == target.target_id)
        else {
            continue;
        };
        let earlier = if bool_of(Some(map), "rollover") {
            budget_carry(
                book,
                period,
                &previous_key,
                previous,
                base_currency,
                depth + 1,
            )
        } else {
            0
        };
        let (actual, _) = budget_actual(
            book,
            &start,
            &end,
            &previous.scope,
            &previous.target_id,
            base_currency,
        );
        return (previous.amount_minor + earlier - actual).max(0);
    }
    0
}

/// Spending in a period for one target, converted to the base currency.
fn budget_actual(
    book: &LoroMapValue,
    start: &str,
    end: &str,
    scope: &str,
    target_id: &str,
    base_currency: &str,
) -> (i64, bool) {
    let Some(transactions) = book.get("transactions").and_then(LoroValue::as_map) else {
        return (0, false);
    };
    let Some(postings) = book.get("postings").and_then(LoroValue::as_map) else {
        return (0, false);
    };
    let categories = book.get("categories").and_then(LoroValue::as_map);
    let accounts = book.get("accounts").and_then(LoroValue::as_map);
    let fx_rates = book.get("fx_rates").and_then(LoroValue::as_map);
    let category_kinds: BTreeMap<String, String> = categories
        .map(|map| {
            map.iter()
                .filter_map(|(id, value)| {
                    value
                        .as_map()
                        .and_then(|item| string_of(Some(item), "kind"))
                        .map(|kind| (id.clone(), kind))
                })
                .collect()
        })
        .unwrap_or_default();
    let category_parents: BTreeMap<String, String> = categories
        .map(|map| {
            map.iter()
                .filter_map(|(id, value)| {
                    value
                        .as_map()
                        .and_then(|item| string_of(Some(item), "parent_id"))
                        .filter(|parent| !parent.is_empty())
                        .map(|parent| (id.clone(), parent))
                })
                .collect()
        })
        .unwrap_or_default();
    let account_groups: BTreeMap<String, String> = accounts
        .map(|map| {
            map.iter()
                .filter_map(|(id, value)| {
                    value
                        .as_map()
                        .and_then(|item| string_of(Some(item), "group_id"))
                        .filter(|group| !group.is_empty())
                        .map(|group| (id.clone(), group))
                })
                .collect()
        })
        .unwrap_or_default();
    let mut category_entries: BTreeMap<String, Vec<(String, i64, String)>> = BTreeMap::new();
    let mut transaction_group: BTreeMap<String, String> = BTreeMap::new();
    for posting in postings.values() {
        let Some(map) = posting.as_map() else {
            continue;
        };
        let Some(transaction_id) = string_of(Some(map), "transaction_id") else {
            continue;
        };
        let target_type = string_of(Some(map), "target_type").unwrap_or_default();
        let target = string_of(Some(map), "target_id").unwrap_or_default();
        if target_type == "category" {
            category_entries.entry(transaction_id).or_default().push((
                target,
                int_of(Some(map), "book_value_minor"),
                string_of(Some(map), "currency").unwrap_or_else(|| base_currency.to_string()),
            ));
        } else if target_type == "account" && !is_internal_account(&target) {
            if let Some(group) = account_groups.get(&target) {
                transaction_group
                    .entry(transaction_id)
                    .or_insert_with(|| group.clone());
            }
        }
    }
    let mut total = 0i64;
    let mut missing_fx = false;
    for (transaction_id, value) in transactions.iter() {
        let Some(map) = value.as_map() else {
            continue;
        };
        let recovers = string_of(Some(map), "recovers").unwrap_or_default();
        let inherited_exclusion = !recovers.is_empty()
            && transactions
                .get(recovers.as_str())
                .and_then(LoroValue::as_map)
                .is_some_and(|original| bool_of(Some(original), "exclude_from_budget"));
        if string_of(Some(map), "status").as_deref() != Some("posted")
            || !string_of(Some(map), "reversed_by")
                .unwrap_or_default()
                .is_empty()
            || bool_of(Some(map), "exclude_from_budget")
            || inherited_exclusion
        {
            continue;
        }
        let Some(day) = string_of(Some(map), "occurred_on") else {
            continue;
        };
        if day.as_str() < start || day.as_str() >= end {
            continue;
        }
        if matches!(
            string_of(Some(map), "primitive").as_deref(),
            Some("transfer" | "trade")
        ) {
            continue;
        }
        let group = transaction_group.get(transaction_id);
        let Some(entries) = category_entries.get(transaction_id) else {
            continue;
        };
        for (category_id, value, currency) in entries {
            if category_kinds.get(category_id).map(String::as_str) != Some("expense") {
                continue;
            }
            let matched = match scope {
                "total" => true,
                // A top-level category's budget covers its subcategories.
                "category" => {
                    category_id == target_id
                        || category_parents.get(category_id).map(String::as_str) == Some(target_id)
                }
                "group" => group.map(String::as_str) == Some(target_id),
                _ => false,
            };
            if !matched {
                continue;
            }
            match convert_to_base(*value, currency, base_currency, fx_rates) {
                Some(converted) => total += converted,
                None => missing_fx = true,
            }
        }
    }
    (total, missing_fx)
}
