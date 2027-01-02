//! The data health report.

use super::*;

pub(super) fn health_report_from(book_id: String, mut issues: Vec<HealthIssue>) -> HealthReport {
    issues.sort_by(|a, b| {
        (a.severity != "error")
            .cmp(&(b.severity != "error"))
            .then_with(|| a.category.cmp(&b.category))
            .then_with(|| a.id.cmp(&b.id))
    });
    let errors = issues.iter().filter(|issue| issue.severity == "error").count() as i64;
    let warnings = issues.len() as i64 - errors;
    HealthReport {
        checked_at: app_day(),
        book_id,
        healthy: issues.is_empty(),
        errors,
        warnings,
        issues,
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn push_health(
    issues: &mut Vec<HealthIssue>,
    book_id: &str,
    category: &str,
    severity: &str,
    key: String,
    title: String,
    detail: String,
    suggestion: String,
) {
    issues.push(HealthIssue {
        id: format!("{category}-{key}"),
        category: category.into(),
        severity: severity.into(),
        title,
        detail,
        suggestion,
        book_id: book_id.into(),
    });
}

fn health_amount(minor: i64, currency: &str, currencies: Option<&LoroMapValue>) -> String {
    let scale = currency_scale(currencies, currency).unwrap_or(BASE_SCALE) as usize;
    let value = minor as f64 / 10f64.powi(scale as i32);
    format!("{:.*} {currency}", scale, value)
}

pub(super) fn health_book(
    book: &LoroMapValue,
    book_id: &str,
    quotes: &PriceHistories,
    issues: &mut Vec<HealthIssue>,
) {
    let meta = book.get("meta").and_then(LoroValue::as_map);
    let transactions = book.get("transactions").and_then(LoroValue::as_map);
    let postings = book.get("postings").and_then(LoroValue::as_map);
    let accounts = book.get("accounts").and_then(LoroValue::as_map);
    let categories = book.get("categories").and_then(LoroValue::as_map);
    let groups = book.get("account_groups").and_then(LoroValue::as_map);
    let plans = book.get("plans").and_then(LoroValue::as_map);
    let goals = book.get("goals").and_then(LoroValue::as_map);
    let budgets = book.get("budgets").and_then(LoroValue::as_map);
    let instruments = book.get("instruments").and_then(LoroValue::as_map);
    let currencies = book.get("currencies").and_then(LoroValue::as_map);
    let fx_rates = book.get("fx_rates").and_then(LoroValue::as_map);
    let prices = book.get("prices").and_then(LoroValue::as_map);
    let base_currency =
        string_of(meta, "base_currency").unwrap_or_else(|| BASE_CURRENCY.to_string());

    let mut postings_by_tx: BTreeMap<String, Vec<&LoroMapValue>> = BTreeMap::new();
    if let Some(postings) = postings {
        for (posting_id, value) in postings.iter() {
            let Some(posting) = value.as_map() else {
                push_health(
                    issues,
                    book_id,
                    "reference",
                    "error",
                    format!("posting-{posting_id}"),
                    "分录不是可读的记录".into(),
                    format!("分录 {posting_id} 无法解析。"),
                    "从其他设备同步该账本，或用备份恢复。".into(),
                );
                continue;
            };
            let transaction_id =
                string_of(Some(posting), "transaction_id").unwrap_or_default();
            if transaction_id.is_empty() {
                push_health(
                    issues,
                    book_id,
                    "reference",
                    "error",
                    format!("posting-{posting_id}-orphan"),
                    "分录没有所属流水".into(),
                    format!("分录 {posting_id} 缺少 transaction_id。"),
                    "从其他设备同步该账本，或用备份恢复。".into(),
                );
                continue;
            }
            if transactions.is_none_or(|map| map.get(&transaction_id).is_none()) {
                push_health(
                    issues,
                    book_id,
                    "reference",
                    "error",
                    format!("posting-{posting_id}-tx"),
                    "分录指向不存在的流水".into(),
                    format!("分录 {posting_id} 指向 {transaction_id}，但流水中没有这条记录。"),
                    "从其他设备同步该账本，或删除后重新记账。".into(),
                );
            }
            postings_by_tx
                .entry(transaction_id)
                .or_default()
                .push(posting);
        }
    }

    let mut fx_needed: BTreeSet<String> = BTreeSet::new();
    let mut foreign_transactions: BTreeMap<String, i64> = BTreeMap::new();
    if let Some(transactions) = transactions {
        for (transaction_id, value) in transactions.iter() {
            let Some(transaction) = value.as_map() else {
                push_health(
                    issues,
                    book_id,
                    "reference",
                    "error",
                    format!("transaction-{transaction_id}"),
                    "流水不是可读的记录".into(),
                    format!("流水 {transaction_id} 无法解析。"),
                    "从其他设备同步该账本，或用备份恢复。".into(),
                );
                continue;
            };
            let primitive =
                string_of(Some(transaction), "primitive").unwrap_or_default();
            let known = matches!(
                primitive.as_str(),
                "expense" | "income" | "transfer" | "trade" | "adjustment" | "fee" | "reinvest"
            );
            if !known {
                push_health(
                    issues,
                    book_id,
                    "reference",
                    "error",
                    format!("transaction-{transaction_id}-primitive"),
                    "流水类型不受支持".into(),
                    format!(
                        "流水 {transaction_id} 的类型是「{primitive}」。"
                    ),
                    "编辑或删除该流水，使其使用支出、收入、转账、交易或调整。".into(),
                );
            }
            let day = string_of(Some(transaction), "occurred_on").unwrap_or_default();
            if require_date(&day).is_err() {
                push_health(
                    issues,
                    book_id,
                    "reference",
                    "error",
                    format!("transaction-{transaction_id}-date"),
                    "流水日期无效".into(),
                    format!("流水 {transaction_id} 的日期是「{day}」。"),
                    "编辑该流水，把日期改成 YYYY-MM-DD。".into(),
                );
            }
            for (field, label) in [
                ("recovers", "关联的支出"),
                ("reverses", "被冲正的流水"),
                ("reversed_by", "冲正流水"),
            ] {
                let link = string_of(Some(transaction), field).unwrap_or_default();
                if !link.is_empty()
                    && transactions.get(&link).is_none()
                {
                    push_health(
                        issues,
                        book_id,
                        "reference",
                        "error",
                        format!("transaction-{transaction_id}-{field}"),
                        format!("{label}不存在"),
                        format!("流水 {transaction_id} 指向 {link}，但这条记录已经不存在。"),
                        "删除这条流水，或从其他设备同步缺失的记录。".into(),
                    );
                }
            }
            // One device reversed the expense while another recorded this.
            let reversed = |id: &str| {
                let row = transactions.get(id).and_then(LoroValue::as_map);
                string_of(row, "reversed_by").is_some_and(|by| !by.is_empty())
            };
            if string_of(Some(transaction), "recovers").is_some_and(|expense| reversed(&expense))
                && !reversed(transaction_id)
            {
                push_health(
                    issues,
                    book_id,
                    "balance",
                    "warning",
                    format!("transaction-{transaction_id}-recovers-reversed"),
                    "退款或报销对应的支出已删除".into(),
                    format!("流水 {transaction_id} 仍计入收入，但它对应的支出已被删除。"),
                    "如果这笔钱没有收到，删除这条退款或报销。".into(),
                );
            }

            let legs = postings_by_tx
                .get(transaction_id)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            if legs.is_empty() {
                push_health(
                    issues,
                    book_id,
                    "balance",
                    "error",
                    format!("transaction-{transaction_id}-empty"),
                    "流水没有分录".into(),
                    format!("流水 {transaction_id}（{}）没有任何分录。", primitive),
                    "删除这条流水，或从其他设备同步缺失的分录。".into(),
                );
                continue;
            }

            let mut account_legs: Vec<(String, i64, String)> = Vec::new();
            let mut category_legs = Vec::new();
            let mut security_legs = Vec::new();
            let mut totals: BTreeMap<String, i64> = BTreeMap::new();
            let mut transaction_currencies: BTreeSet<String> = BTreeSet::new();
            for (index, posting) in legs.iter().enumerate() {
                let posting_id = format!("{transaction_id}-{index}");
                let target_type =
                    string_of(Some(posting), "target_type").unwrap_or_default();
                let target_id = string_of(Some(posting), "target_id").unwrap_or_default();
                let currency =
                    string_of(Some(posting), "currency").unwrap_or_default();
                let amount = int_of(Some(posting), "amount_minor");
                if !currency.is_empty() {
                    transaction_currencies.insert(currency.clone());
                    if currencies.is_some_and(|map| map.get(&currency).is_none()) {
                        push_health(
                            issues,
                            book_id,
                            "reference",
                            "warning",
                            format!("posting-{posting_id}-currency"),
                            "分录使用了未登记的币种".into(),
                            format!("流水 {transaction_id} 的分录使用 {currency}。"),
                            "在账本币种设置中加入该币种，或把分录改成已登记的币种。".into(),
                        );
                    }
                }
                match target_type.as_str() {
                    "account" => {
                        if target_id.is_empty() {
                            push_health(
                                issues,
                                book_id,
                                "reference",
                                "error",
                                format!("posting-{posting_id}-account"),
                                "账户分录缺少账户".into(),
                                format!("流水 {transaction_id} 有一条账户分录没有 target_id。"),
                                "从其他设备同步该账本，或用备份恢复。".into(),
                            );
                        } else if accounts.is_none_or(|map| map.get(&target_id).is_none()) {
                            push_health(
                                issues,
                                book_id,
                                "reference",
                                "error",
                                format!("posting-{posting_id}-account"),
                                "账户分录指向不存在的账户".into(),
                                format!("流水 {transaction_id} 引用了账户 {target_id}。"),
                                "编辑或删除这条流水，选择仍存在的账户；必要时恢复已删除的账户。".into(),
                            );
                        }
                        account_legs.push((target_id, amount, currency.clone()));
                    }
                    "category" => {
                        if target_id.is_empty() {
                            push_health(
                                issues,
                                book_id,
                                "reference",
                                "error",
                                format!("posting-{posting_id}-category"),
                                "分类分录缺少分类".into(),
                                format!("流水 {transaction_id} 有一条分类分录没有 target_id。"),
                                "从其他设备同步该账本，或用备份恢复。".into(),
                            );
                        } else if categories.is_none_or(|map| map.get(&target_id).is_none()) {
                            push_health(
                                issues,
                                book_id,
                                "reference",
                                "error",
                                format!("posting-{posting_id}-category"),
                                "分类分录指向不存在的分类".into(),
                                format!("流水 {transaction_id} 引用了分类 {target_id}。"),
                                "编辑或删除这条流水，选择仍存在的分类。".into(),
                            );
                        }
                        category_legs.push(amount);
                    }
                    "security" => {
                        if target_id.is_empty() {
                            push_health(
                                issues,
                                book_id,
                                "reference",
                                "error",
                                format!("posting-{posting_id}-security"),
                                "证券分录缺少证券".into(),
                                format!("流水 {transaction_id} 有一条证券分录没有 target_id。"),
                                "从其他设备同步该账本，或用备份恢复。".into(),
                            );
                        } else if instruments.is_none_or(|map| map.get(&target_id).is_none()) {
                            push_health(
                                issues,
                                book_id,
                                "reference",
                                "error",
                                format!("posting-{posting_id}-security"),
                                "证券分录指向不存在的证券".into(),
                                format!("流水 {transaction_id} 引用了证券 {target_id}。"),
                                "编辑或删除这条流水，选择仍存在的证券。".into(),
                            );
                        }
                        security_legs.push(amount);
                    }
                    "" => push_health(
                        issues,
                        book_id,
                        "reference",
                        "error",
                        format!("posting-{posting_id}-type"),
                        "分录缺少目标类型".into(),
                        format!("流水 {transaction_id} 有一条分录没有 target_type。"),
                        "从其他设备同步该账本，或用备份恢复。".into(),
                    ),
                    other => push_health(
                        issues,
                        book_id,
                        "reference",
                        "warning",
                        format!("posting-{posting_id}-type"),
                        "分录目标类型未知".into(),
                        format!("流水 {transaction_id} 的分录类型是「{other}」。"),
                        "检查该流水是否来自更新版本的应用。".into(),
                    ),
                }
                *totals.entry(currency.clone()).or_insert(0) += amount;
            }
            for currency in transaction_currencies {
                if currency != base_currency {
                    *foreign_transactions.entry(currency.clone()).or_insert(0) += 1;
                    fx_needed.insert(currency);
                }
            }

            let multi_currency = totals.len() > 1;
            match primitive.as_str() {
                "expense" | "income" => {
                    if account_legs.len() != 1 || category_legs.len() != 1 {
                        push_health(
                            issues,
                            book_id,
                            "balance",
                            "error",
                            format!("transaction-{transaction_id}-legs"),
                            "收支分录不完整".into(),
                            format!(
                                "流水 {transaction_id} 有 {} 条账户分录和 {} 条分类分录；收支应各有一条。",
                                account_legs.len(),
                                category_legs.len()
                            ),
                            "删除这条流水后重新记账。".into(),
                        );
                    } else if account_legs[0].1 != -category_legs[0] {
                        push_health(
                            issues,
                            book_id,
                            "balance",
                            "error",
                            format!("transaction-{transaction_id}-opposite"),
                            "收支两边金额不相等".into(),
                            format!(
                                "流水 {transaction_id} 的账户分录是 {}，分类分录是 {}。",
                                account_legs[0].1, category_legs[0]
                            ),
                            "编辑金额使两边相等，或删除后重新记账。".into(),
                        );
                    }
                }
                "transfer" => {
                    let outgoing = account_legs.iter().filter(|leg| leg.1 < 0).count();
                    let incoming = account_legs.iter().filter(|leg| leg.1 > 0).count();
                    let valid_cash = account_legs.len() >= 2 && outgoing > 0 && incoming > 0;
                    let valid_holding = security_legs.len() >= 2;
                    if !valid_cash && !valid_holding {
                        push_health(
                            issues,
                            book_id,
                            "balance",
                            "error",
                            format!("transaction-{transaction_id}-transfer"),
                            "转账缺少一条腿".into(),
                            format!(
                                "流水 {transaction_id} 有 {} 条账户分录（转出 {outgoing}、转入 {incoming}）。",
                                account_legs.len()
                            ),
                            "删除这条转账，重新选择转出和转入账户。".into(),
                        );
                    }
                }
                "trade" => {
                    if account_legs.is_empty() || security_legs.is_empty() {
                        push_health(
                            issues,
                            book_id,
                            "balance",
                            "error",
                            format!("transaction-{transaction_id}-trade"),
                            "交易分录不完整".into(),
                            format!(
                                "流水 {transaction_id} 有 {} 条账户分录和 {} 条证券分录。",
                                account_legs.len(),
                                security_legs.len()
                            ),
                            "删除这笔交易后重新记录买卖。".into(),
                        );
                    }
                }
                _ => {}
            }
            if !(matches!(primitive.as_str(), "transfer" | "trade") && multi_currency) {
                for (currency, total) in totals {
                    if total != 0 {
                        push_health(
                            issues,
                            book_id,
                            "balance",
                            "error",
                            format!("transaction-{transaction_id}-sum-{currency}"),
                            "分录合计不为零".into(),
                            format!(
                                "流水 {transaction_id} 的 {currency} 分录合计是 {}。",
                                health_amount(total, &currency, currencies)
                            ),
                            "编辑或删除这条流水，使借贷两边相等。".into(),
                        );
                    }
                }
            }
        }
    }

    if let Some(accounts) = accounts {
        for (account_id, value) in accounts.iter() {
            let Some(account) = value.as_map() else {
                continue;
            };
            let group_id = string_of(Some(account), "group_id").unwrap_or_default();
            if !group_id.is_empty()
                && groups.is_none_or(|map| map.get(&group_id).is_none())
            {
                push_health(
                    issues,
                    book_id,
                    "reference",
                    "warning",
                    format!("account-{account_id}-group"),
                    "账户引用了不存在的分组".into(),
                    format!(
                        "账户「{}」的分组 {group_id} 已经不存在。",
                        string_of(Some(account), "name").unwrap_or_else(|| account_id.clone())
                    ),
                    "在资产页重新选择账户分组。".into(),
                );
            }
        }
    }

    if let Some(plans) = plans {
        for (plan_id, value) in plans.iter() {
            let Some(plan) = value.as_map() else {
                continue;
            };
            for (field, label, map, target) in [
                ("account_id", "账户", accounts, "account"),
                ("to_account_id", "转入账户", accounts, "account"),
                ("category_id", "分类", categories, "category"),
            ] {
                let target_id = string_of(Some(plan), field).unwrap_or_default();
                if !target_id.is_empty() && map.is_none_or(|map| map.get(&target_id).is_none()) {
                    push_health(
                        issues,
                        book_id,
                        "reference",
                        "error",
                        format!("plan-{plan_id}-{target}"),
                        format!("计划引用的{label}不存在"),
                        format!(
                            "计划「{}」引用了 {label} {target_id}。",
                            string_of(Some(plan), "name").unwrap_or_else(|| plan_id.clone())
                        ),
                        "编辑计划，重新选择账户或分类；或暂停该计划。".into(),
                    );
                }
            }
        }
    }

    if let Some(goals) = goals {
        for (goal_id, value) in goals.iter() {
            let Some(goal) = value.as_map() else {
                continue;
            };
            for (field, label, map) in [
                ("linked_account_ids", "账户", accounts),
                ("linked_group_ids", "分组", groups),
                ("linked_saving_plan_ids", "存钱计划", plans),
            ] {
                for target_id in goal_id_list(goal, field) {
                    if map.is_none_or(|map| map.get(&target_id).is_none()) {
                        push_health(
                            issues,
                            book_id,
                            "reference",
                            "warning",
                            format!("goal-{goal_id}-{field}-{target_id}"),
                            format!("目标关联的{label}不存在"),
                            format!(
                                "目标「{}」关联的 {label} {target_id} 已经不存在。",
                                string_of(Some(goal), "name").unwrap_or_else(|| goal_id.clone())
                            ),
                            "编辑目标，重新选择关联的账户、分组或存钱计划。".into(),
                        );
                    }
                }
            }
        }
    }

    if let Some(budgets) = budgets {
        for (budget_id, value) in budgets.iter() {
            let Some(budget) = value.as_map() else {
                continue;
            };
            let stored: Vec<StoredBudgetTarget> =
                string_of(Some(budget), "targets")
                    .and_then(|text| serde_json::from_str(&text).ok())
                    .unwrap_or_default();
            for target in stored {
                let (map, label) = match target.scope.as_str() {
                    "category" => (categories, "分类"),
                    "group" => (groups, "分组"),
                    _ => continue,
                };
                if !target.target_id.is_empty()
                    && map.is_none_or(|map| map.get(&target.target_id).is_none())
                {
                    push_health(
                        issues,
                        book_id,
                        "reference",
                        "warning",
                        format!("budget-{budget_id}-{}", target.target_id),
                        format!("预算引用的{label}不存在"),
                        format!(
                            "预算「{}」引用了{label} {}。",
                            string_of(Some(budget), "name").unwrap_or_else(|| budget_id.clone()),
                            target.target_id
                        ),
                        "编辑预算，重新选择分类或分组。".into(),
                    );
                }
            }
        }
    }

    if let Some(instruments) = instruments {
        for (instrument_id, value) in instruments.iter() {
            let Some(instrument) = value.as_map() else {
                continue;
            };
            for (field, label) in [
                ("underlying_instrument_id", "关联证券"),
                ("conversion_instrument_id", "转换资产"),
            ] {
                let target_id = string_of(Some(instrument), field).unwrap_or_default();
                if !target_id.is_empty()
                    && instruments.get(&target_id).is_none()
                {
                    push_health(
                        issues,
                        book_id,
                        "reference",
                        "warning",
                        format!("instrument-{instrument_id}-{field}"),
                        format!("证券引用的{label}不存在"),
                        format!(
                            "证券「{}」引用了 {label} {target_id}。",
                            string_of(Some(instrument), "ticker")
                                .unwrap_or_else(|| instrument_id.clone())
                        ),
                        "编辑证券，重新选择关联证券；或从其他设备同步该证券。".into(),
                    );
                }
            }
        }
    }

    if let Some(fx_rates) = fx_rates {
        for (pair, value) in fx_rates.iter() {
            let rate = int_of(value.as_map(), "rate_scaled");
            if rate <= 0 {
                push_health(
                    issues,
                    book_id,
                    "fx",
                    "error",
                    format!("fx-{pair}"),
                    "汇率无效".into(),
                    format!("汇率 {pair} 的值是 {rate}，必须大于零。"),
                    "在资产页重新设置这对币种的汇率。".into(),
                );
            }
        }
    }

    for ((_, currency), amount) in account_balances(book) {
        if amount != 0
            && currency != base_currency
            && convert_to_base(amount, &currency, &base_currency, fx_rates).is_none()
        {
            fx_needed.insert(currency);
        }
    }
    for currency in &fx_needed {
        if convert_to_base(1, currency, &base_currency, fx_rates).is_none() {
            let transactions = foreign_transactions.get(currency).copied().unwrap_or(0);
            push_health(
                issues,
                book_id,
                "fx",
                "warning",
                format!("fx-{currency}-{base_currency}"),
                format!("缺少 {currency}/{base_currency} 汇率"),
                format!(
                    "还有 {transactions} 笔 {currency} 流水；外币余额和持仓无法折算为 {base_currency}，净资产会暂时排除它们。"
                ),
                format!("在资产页设置 {currency}/{base_currency} 汇率（或反向汇率）。"),
            );
        }
    }

    let positions = replay_cost(book).positions;
    let traded = trade_prices(book);
    let mut held: BTreeMap<String, i64> = BTreeMap::new();
    for ((_, instrument_id), (quantity, _)) in &positions {
        if *quantity != 0 {
            held.insert(instrument_id.clone(), *quantity);
        }
    }
    for (instrument_id, quantity) in held {
        let Some(instrument) = instruments
            .and_then(|map| map.get(&instrument_id))
            .and_then(LoroValue::as_map)
        else {
            continue;
        };
        let currency =
            string_of(Some(instrument), "currency").unwrap_or_else(|| base_currency.clone());
        if currency != base_currency
            && convert_to_base(1, &currency, &base_currency, fx_rates).is_none()
        {
            fx_needed.insert(currency.clone());
        }
        let manual = prices
            .and_then(|map| map.get(&instrument_id))
            .and_then(LoroValue::as_map);
        let manual_valid = manual.filter(|price| {
            string_of(Some(price), "source").as_deref() == Some("manual")
                && string_of(Some(price), "currency").as_deref() == Some(currency.as_str())
                && int_of(Some(price), "price_scaled") > 0
        });
        let cached = quotes
            .get(&instrument_id)
            .and_then(|history| history.values().next_back())
            .filter(|quote| quote.currency == currency && quote.price_scaled > 0);
        let name = string_of(Some(instrument), "name")
            .or_else(|| string_of(Some(instrument), "ticker"))
            .unwrap_or_else(|| instrument_id.clone());
        if manual.is_some() && manual_valid.is_none() {
            push_health(
                issues,
                book_id,
                "price",
                "warning",
                format!("price-{instrument_id}-invalid"),
                "手工价格无效".into(),
                format!("「{name}」的手工价格不是正数，或币种不是 {currency}。"),
                "在投资页重新设置手工价格。".into(),
            );
        }
        if manual_valid.is_none() && cached.is_none() {
            push_health(
                issues,
                book_id,
                "price",
                "warning",
                format!("price-{instrument_id}-missing"),
                "持仓缺少价格".into(),
                if traded.contains_key(&instrument_id) {
                    format!(
                        "「{name}」有 {} 股/份持仓，但没有手工价格或本地行情，市值暂按最近成交价计入。",
                        quantity as f64 / QUANTITY_SCALE as f64
                    )
                } else {
                    format!(
                        "「{name}」有 {} 股/份持仓，但没有手工价格或本地行情，市值按 0 计入。",
                        quantity as f64 / QUANTITY_SCALE as f64
                    )
                },
                "在投资页设置手工价格，或刷新行情缓存。".into(),
            );
        }
    }
    for currency in &fx_needed {
        if !foreign_transactions.contains_key(currency)
            && convert_to_base(1, currency, &base_currency, fx_rates).is_none()
            && !issues
                .iter()
                .any(|issue| issue.id == format!("fx-{currency}-{base_currency}"))
        {
            push_health(
                issues,
                book_id,
                "fx",
                "warning",
                format!("fx-{currency}-{base_currency}"),
                format!("缺少 {currency}/{base_currency} 汇率"),
                format!("{currency} 持仓无法折算为 {base_currency}，净资产会暂时排除它们。"),
                format!("在资产页设置 {currency}/{base_currency} 汇率（或反向汇率）。"),
            );
        }
    }
}

pub(super) fn health_acl(store: &Store, issues: &mut Vec<HealthIssue>) {
    let book_id = store.book_id.clone();
    let value = store.book.get_deep_value();
    let meta_owner = value
        .as_map()
        .and_then(|root| root.get(BOOK_ROOT))
        .and_then(LoroValue::as_map)
        .and_then(|book| book.get("meta"))
        .and_then(LoroValue::as_map)
        .and_then(|meta| string_of(Some(meta), "owner_user_id"))
        .unwrap_or_default();
    let view = match store.verify_acl() {
        Ok(view) => view,
        Err(reason) => {
            push_health(
                issues,
                &book_id,
                "acl",
                "error",
                "acl-chain".into(),
                "ACL 修订链无法通过校验".into(),
                reason,
                "从其他设备同步最新的 ACL，或用加密备份恢复；在修复前不要继续写入。".into(),
            );
            return;
        }
    };
    match view.members.get(&view.owner_user_id) {
        None => push_health(
            issues,
            &book_id,
            "acl",
            "error",
            "acl-owner-missing".into(),
            "ACL 没有所有者成员".into(),
            format!("ACL 声明的所有者 {} 不在成员列表里。", view.owner_user_id),
            "用加密备份恢复，或由管理员重新建立账本。".into(),
        ),
        Some(owner) => {
            let active_devices = owner
                .devices
                .values()
                .filter(|device| device.status == DEVICE_ACTIVE)
                .count();
            if owner.status != MEMBER_ACTIVE {
                push_health(
                    issues,
                    &book_id,
                    "acl",
                    "error",
                    "acl-owner-inactive".into(),
                    "所有者成员已被撤销".into(),
                    format!("所有者 {} 的状态是「{}」。", owner.name, owner.status),
                    "用所有者设备重新签一条 ACL 修订，或从备份恢复。".into(),
                );
            } else if active_devices == 0 {
                push_health(
                    issues,
                    &book_id,
                    "acl",
                    "error",
                    "acl-owner-devices".into(),
                    "所有者没有活跃设备".into(),
                    format!("所有者 {} 的设备都已撤销。", owner.name),
                    "在所有者设备上恢复身份，或从备份恢复账本。".into(),
                );
            }
        }
    }
    for (user_id, member) in &view.members {
        if member.status != MEMBER_ACTIVE || *user_id == view.owner_user_id {
            continue;
        }
        if !member
            .devices
            .values()
            .any(|device| device.status == DEVICE_ACTIVE)
        {
            push_health(
                issues,
                &book_id,
                "acl",
                "warning",
                format!("acl-member-{user_id}-devices"),
                "成员没有活跃设备".into(),
                format!("成员 {}（{}）的所有设备都已撤销，无法再同步或签名。", member.name, member.role),
                "让该成员重新加入账本，或在成员页撤销这个成员。".into(),
            );
        }
    }
    if !meta_owner.is_empty() && meta_owner != view.owner_user_id {
        push_health(
            issues,
            &book_id,
            "acl",
            "error",
            "acl-owner-meta".into(),
            "账本元数据与 ACL 的所有者不一致".into(),
            format!("账本元数据记录 {meta_owner}，ACL 记录 {}。", view.owner_user_id),
            "从其他设备同步最新的 ACL；不要在两份记录之间手动改所有者。".into(),
        );
    }
    if view.epoch <= 0 || view.key_id.trim().is_empty() {
        push_health(
            issues,
            &book_id,
            "acl",
            "error",
            "acl-epoch".into(),
            "当前加密 epoch 不完整".into(),
            format!("epoch 是 {}，key id 是「{}」。", view.epoch, view.key_id),
            "由所有者轮换一次 epoch，或从加密备份恢复。".into(),
        );
    }
    let identity = read_identity(&store.profile);
    if view
        .role_for_device(&identity.user_id, &identity.device_id)
        .is_none()
    {
        push_health(
            issues,
            &book_id,
            "acl",
            "warning",
            "acl-current-device".into(),
            "当前设备不在活跃 ACL 中".into(),
            format!("设备 {} 无法用当前 ACL 签名。", identity.device_id),
            "重新加入账本，或在另一台仍在 ACL 中的设备上恢复身份。".into(),
        );
    }
}
