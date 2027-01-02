//! Lots and cost basis, replayed from the recorded trades.

use super::*;

/// One security posting, flattened with its transaction's day so cost-basis
/// replay stays chronological even when two trades share a day.
#[derive(Clone)]
pub(super) struct SecurityEvent {
    pub(super) occurred_on: String,
    pub(super) tx_id: String,
    pub(super) key: String,
    pub(super) account_id: String,
    pub(super) instrument_id: String,
    pub(super) quantity_scaled: i64,
    pub(super) book_value_minor: i64,
    pub(super) price_scaled: i64,
    /// Gross consideration before fees. Basis postings change during replay.
    pub(super) gross_minor: i64,
    /// Signed cash the action moved through an account posting, used by
    /// option exercise/assignment and bond maturity replay.
    pub(super) cash_minor: i64,
    /// `buy`, `sell`, `split`, `bonus`, `rights`, `conversion_in` or
    /// `conversion_out`. Legacy postings infer it from the transaction.
    pub(super) action: String,
    /// The asset used to settle the acquisition, when the transaction had a
    /// distinct settlement leg. Empty for legacy/non-trade postings.
    pub(super) settlement_currency: String,
    /// The currency in which the replayed cost is normalized.
    pub(super) cost_currency: String,
    pub(super) primitive: String,
}

pub(super) fn security_events(book: &LoroMapValue) -> Vec<SecurityEvent> {
    let Some(postings) = book.get("postings").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let transactions = book.get("transactions").and_then(LoroValue::as_map);
    let mut events: Vec<SecurityEvent> = postings
        .iter()
        .filter_map(|(key, value)| {
            let map = value.as_map()?;
            if string_of(Some(map), "target_type").as_deref() != Some("security") {
                return None;
            }
            let tx_id = string_of(Some(map), "transaction_id")?;
            let transaction = transactions
                .and_then(|map| map.get(&tx_id))
                .and_then(LoroValue::as_map);
            if transaction
                .is_some_and(|tx| tx.get("reversed_by").is_some() || tx.get("reverses").is_some())
            {
                return None;
            }
            let occurred_on = transaction
                .and_then(|map| string_of(Some(map), "occurred_on"))
                .unwrap_or_default();
            let quantity_scaled = int_of(Some(map), "quantity_scaled");
            let action = security_action(transaction, map, quantity_scaled);
            Some(SecurityEvent {
                occurred_on,
                tx_id,
                key: key.clone(),
                account_id: string_of(Some(map), "account_id")?,
                instrument_id: string_of(Some(map), "target_id")?,
                quantity_scaled,
                book_value_minor: int_of(Some(map), "book_value_minor"),
                price_scaled: int_of(Some(map), "price_scaled"),
                gross_minor: int_of(Some(map), "gross_minor"),
                cash_minor: transaction.map_or(0, |map| int_of(Some(map), "cash_minor")),
                action,
                settlement_currency: transaction
                    .and_then(|map| string_of(Some(map), "settlement_currency"))
                    .unwrap_or_default(),
                cost_currency: string_of(Some(map), "cost_currency")
                    .or_else(|| string_of(Some(map), "currency"))
                    .unwrap_or_default(),
                primitive: string_of(transaction, "primitive").unwrap_or_default(),
            })
        })
        .collect();
    events.sort_by(|left, right| {
        left.occurred_on
            .cmp(&right.occurred_on)
            .then_with(|| left.tx_id.cmp(&right.tx_id))
            .then_with(|| left.key.cmp(&right.key))
    });
    events
}

/// New postings carry their action explicitly. Older ones are classified from
/// the transaction primitive so historical books still replay correctly.
fn security_action(
    transaction: Option<&LoroMapValue>,
    posting: &LoroMapValue,
    quantity_scaled: i64,
) -> String {
    let explicit = string_of(Some(posting), "action").unwrap_or_default();
    if !explicit.is_empty() {
        return explicit;
    }
    let primitive = transaction
        .and_then(|map| string_of(Some(map), "primitive"))
        .unwrap_or_default();
    match primitive.as_str() {
        "trade" => {
            if transaction
                .and_then(|map| string_of(Some(map), "trade_side"))
                .as_deref()
                == Some("sell")
            {
                "sell".into()
            } else {
                "buy".into()
            }
        }
        "reinvest" => "buy".into(),
        "corporate_action" => {
            let kind = transaction
                .and_then(|map| string_of(Some(map), "corporate_action_kind"))
                .unwrap_or_default();
            if kind == "conversion" {
                if quantity_scaled >= 0 {
                    "conversion_in".into()
                } else {
                    "conversion_out".into()
                }
            } else {
                kind
            }
        }
        _ => {
            if quantity_scaled >= 0 {
                "buy".into()
            } else {
                "sell".into()
            }
        }
    }
}

/// One acquisition lot during replay. `cost` is the cost still attached to
/// the units still held, so a partial sell leaves the lot consistent.
#[derive(Debug, Clone)]
pub(super) struct LotState {
    pub(super) transaction_id: String,
    pub(super) acquired_on: String,
    pub(super) original_quantity: i64,
    pub(super) quantity: i64,
    pub(super) original_cost: i64,
    pub(super) cost: i64,
    pub(super) price_scaled: i64,
    pub(super) settlement_currency: String,
    pub(super) cost_currency: String,
}

/// The result of replaying every security posting for one book.
pub(super) struct CostReplay {
    pub(super) positions: BTreeMap<(String, String), (i64, i64)>,
    pub(super) lots: BTreeMap<(String, String), Vec<LotState>>,
    /// Realized gain or loss per closing transaction, including short covers.
    pub(super) realized: BTreeMap<String, i64>,
    /// The cost each transfer of units took along.
    pub(super) moved: BTreeMap<String, i64>,
}

pub(super) fn cost_basis_method(book: &LoroMapValue, account_id: &str) -> String {
    book.get("accounts")
        .and_then(LoroValue::as_map)
        .and_then(|accounts| accounts.get(account_id))
        .and_then(LoroValue::as_map)
        .and_then(|account| string_of(Some(account), "cost_basis"))
        .filter(|method| valid_cost_basis(method))
        .unwrap_or_else(|| "wac".into())
}

fn valid_cost_basis(method: &str) -> bool {
    matches!(method, "wac" | "fifo" | "lifo" | "hifo")
}

/// Rebuild lots from the original gross amounts. Replaying an earlier trade
/// or changing the cost method can change the basis of any later disposal.
pub(super) fn replay_cost(book: &LoroMapValue) -> CostReplay {
    replay_events(book, &security_events(book))
}

fn replay_events(book: &LoroMapValue, events: &[SecurityEvent]) -> CostReplay {
    let positions_map = book.get("accounts").and_then(LoroValue::as_map);
    let methods: BTreeMap<String, String> = positions_map
        .map(|accounts| {
            accounts
                .iter()
                .filter_map(|(id, value)| {
                    let map = value.as_map()?;
                    let method = string_of(Some(map), "cost_basis").unwrap_or_else(|| "wac".into());
                    Some((id.clone(), method))
                })
                .collect()
        })
        .unwrap_or_default();
    let mut lots: BTreeMap<(String, String), Vec<LotState>> = BTreeMap::new();
    let mut realized: BTreeMap<String, i64> = BTreeMap::new();
    let mut moved: BTreeMap<String, i64> = BTreeMap::new();
    // Option premium basis/proceeds removed by the close leg, consumed by the
    // paired underlying leg of the same transaction.
    let mut option_closed: BTreeMap<String, i64> = BTreeMap::new();
    let conversion_targets: BTreeMap<String, &SecurityEvent> = events
        .iter()
        .filter(|event| event.action == "conversion_in")
        .map(|event| (event.tx_id.clone(), event))
        .collect();
    let mut handled_conversions: BTreeSet<String> = BTreeSet::new();

    for event in events {
        let pair = (event.account_id.clone(), event.instrument_id.clone());
        let method = methods
            .get(&event.account_id)
            .map(String::as_str)
            .unwrap_or("wac");
        let method = if valid_cost_basis(method) {
            method
        } else {
            "wac"
        };
        if event.action == "conversion_in" {
            // The source leg moves the lots; a target without a source leg is
            // malformed and contributes no cost.
            continue;
        }
        if event.action == "conversion_out" {
            if !handled_conversions.insert(event.tx_id.clone()) {
                continue;
            }
            let Some(target) = conversion_targets.get(&event.tx_id) else {
                continue;
            };
            let source_quantity = -event.quantity_scaled;
            let target_quantity = target.quantity_scaled;
            if source_quantity <= 0 || target_quantity <= 0 {
                continue;
            }
            let source_lots = lots.remove(&pair).unwrap_or_default();
            let target_pair = (target.account_id.clone(), target.instrument_id.clone());
            let target_lots = lots.entry(target_pair).or_default();
            for mut lot in source_lots {
                if lot.quantity <= 0 {
                    continue;
                }
                let quantity = rounded_ratio(
                    lot.quantity as i128 * target_quantity as i128,
                    source_quantity as i128,
                ) as i64;
                if quantity <= 0 {
                    continue;
                }
                lot.original_quantity = rounded_ratio(
                    lot.original_quantity as i128 * target_quantity as i128,
                    source_quantity as i128,
                ) as i64;
                if lot.original_quantity < quantity {
                    lot.original_quantity = quantity;
                }
                lot.quantity = quantity;
                target_lots.push(lot);
            }
            continue;
        }

        let entry = lots.entry(pair).or_default();
        match event.action.as_str() {
            "transfer_out" => {
                // From no account it costs what the entry says.
                if event.quantity_scaled < 0 && event.account_id != ACC_NONE {
                    let basis = consume_lots(entry, method, -event.quantity_scaled).max(0);
                    moved.insert(event.tx_id.clone(), basis);
                }
            }
            "transfer_in" => {
                if event.quantity_scaled > 0 {
                    apply_buy_lots(
                        entry,
                        method,
                        event.quantity_scaled,
                        moved.get(&event.tx_id).copied().unwrap_or(event.book_value_minor).max(0),
                        event.price_scaled,
                        &event.settlement_currency,
                        &event.cost_currency,
                        &event.tx_id,
                        &event.occurred_on,
                        &mut realized,
                    );
                }
            }
            "buy" => {
                if event.quantity_scaled > 0 {
                    apply_buy_lots(
                        entry,
                        method,
                        event.quantity_scaled,
                        event.gross_minor,
                        event.price_scaled,
                        &event.settlement_currency,
                        &event.cost_currency,
                        &event.tx_id,
                        &event.occurred_on,
                        &mut realized,
                    );
                }
            }
            "sell" => {
                if event.quantity_scaled < 0 {
                    apply_sell_lots(
                        entry,
                        method,
                        -event.quantity_scaled,
                        event.gross_minor,
                        event.price_scaled,
                        &event.settlement_currency,
                        &event.cost_currency,
                        &event.tx_id,
                        &event.occurred_on,
                        &mut realized,
                    );
                }
            }
            "option_expire" => {
                let closed: i64 = entry.iter().map(|lot| lot.quantity).sum();
                if closed > 0 {
                    let basis = consume_lots(entry, method, closed);
                    realized.insert(event.tx_id.clone(), -basis);
                } else if closed < 0 {
                    let proceeds = consume_short_lots(entry, method, -closed);
                    realized.insert(event.tx_id.clone(), proceeds);
                }
            }
            "option_exercise" | "option_assign" => {
                let closed: i64 = entry.iter().map(|lot| lot.quantity).sum();
                let removed = if closed > 0 {
                    consume_lots(entry, method, closed)
                } else if closed < 0 {
                    consume_short_lots(entry, method, -closed)
                } else {
                    0
                };
                option_closed.insert(event.tx_id.clone(), removed);
            }
            "exercise_acquire" => {
                let premium = option_closed.get(&event.tx_id).copied().unwrap_or(0);
                let cost = premium - event.cash_minor;
                apply_buy_lots(
                    entry,
                    method,
                    event.quantity_scaled,
                    cost,
                    event.price_scaled,
                    &event.settlement_currency,
                    &event.cost_currency,
                    &event.tx_id,
                    &event.occurred_on,
                    &mut realized,
                );
            }
            "exercise_deliver" => {
                let premium = option_closed.get(&event.tx_id).copied().unwrap_or(0);
                let basis = consume_lots(entry, method, -event.quantity_scaled);
                realized.insert(event.tx_id.clone(), event.cash_minor - basis - premium);
            }
            "assign_deliver" => {
                let premium = option_closed.get(&event.tx_id).copied().unwrap_or(0);
                let basis = consume_lots(entry, method, -event.quantity_scaled);
                realized.insert(event.tx_id.clone(), event.cash_minor - basis + premium);
            }
            "assign_acquire" => {
                let premium = option_closed.get(&event.tx_id).copied().unwrap_or(0);
                let cost = -event.cash_minor - premium;
                apply_buy_lots(
                    entry,
                    method,
                    event.quantity_scaled,
                    cost,
                    event.price_scaled,
                    &event.settlement_currency,
                    &event.cost_currency,
                    &event.tx_id,
                    &event.occurred_on,
                    &mut realized,
                );
            }
            "assign_short" => {
                let premium = option_closed.get(&event.tx_id).copied().unwrap_or(0);
                let quantity = -event.quantity_scaled;
                if quantity > 0 {
                    let proceeds = event.cash_minor;
                    entry.push(LotState {
                        transaction_id: event.tx_id.clone(),
                        acquired_on: event.occurred_on.clone(),
                        original_quantity: -quantity,
                        quantity: -quantity,
                        original_cost: -proceeds,
                        cost: -proceeds,
                        price_scaled: event.price_scaled,
                        settlement_currency: event.settlement_currency.clone(),
                        cost_currency: event.cost_currency.clone(),
                    });
                    *realized.entry(event.tx_id.clone()).or_insert(0) += premium;
                }
            }
            "bond_maturity" => {
                let basis = consume_lots(entry, method, -event.quantity_scaled);
                realized.insert(event.tx_id.clone(), event.cash_minor - basis);
            }
            "split" => {
                if event.quantity_scaled != 0 {
                    // The transaction stores the ratio; recover it from the
                    // posting's total change and the pre-split quantity.
                    let held: i64 = entry.iter().map(|lot| lot.quantity).sum();
                    if held > 0 {
                        let target = held + event.quantity_scaled;
                        for lot in entry.iter_mut() {
                            let quantity =
                                rounded_ratio(lot.quantity as i128 * target as i128, held as i128)
                                    as i64;
                            let original_quantity = rounded_ratio(
                                lot.original_quantity as i128 * target as i128,
                                held as i128,
                            ) as i64;
                            lot.quantity = quantity;
                            lot.original_quantity = original_quantity.max(quantity);
                        }
                    }
                }
            }
            "bonus" => {
                if event.quantity_scaled > 0 {
                    entry.push(LotState {
                        transaction_id: event.tx_id.clone(),
                        acquired_on: event.occurred_on.clone(),
                        original_quantity: event.quantity_scaled,
                        quantity: event.quantity_scaled,
                        original_cost: 0,
                        cost: 0,
                        price_scaled: 0,
                        settlement_currency: event.settlement_currency.clone(),
                        cost_currency: event.cost_currency.clone(),
                    });
                }
            }
            "rights" => {
                if event.quantity_scaled > 0 {
                    entry.push(LotState {
                        transaction_id: event.tx_id.clone(),
                        acquired_on: event.occurred_on.clone(),
                        original_quantity: event.quantity_scaled,
                        quantity: event.quantity_scaled,
                        original_cost: event.book_value_minor.max(0),
                        cost: event.book_value_minor.max(0),
                        price_scaled: event.price_scaled,
                        settlement_currency: event.settlement_currency.clone(),
                        cost_currency: event.cost_currency.clone(),
                    });
                }
            }
            _ => {
                if event.quantity_scaled > 0 {
                    apply_buy_lots(
                        entry,
                        method,
                        event.quantity_scaled,
                        event.book_value_minor,
                        event.price_scaled,
                        &event.settlement_currency,
                        &event.cost_currency,
                        &event.tx_id,
                        &event.occurred_on,
                        &mut realized,
                    );
                } else if event.quantity_scaled < 0 {
                    apply_sell_lots(
                        entry,
                        method,
                        -event.quantity_scaled,
                        event.gross_minor,
                        event.price_scaled,
                        &event.settlement_currency,
                        &event.cost_currency,
                        &event.tx_id,
                        &event.occurred_on,
                        &mut realized,
                    );
                }
            }
        }
    }

    let mut positions = BTreeMap::new();
    lots.retain(|_, lane| {
        lane.retain(|lot| lot.quantity != 0);
        !lane.is_empty()
    });
    for (pair, lane) in &lots {
        let quantity: i64 = lane.iter().map(|lot| lot.quantity).sum();
        let cost: i64 = lane.iter().map(|lot| lot.cost).sum();
        if quantity != 0 || cost != 0 {
            positions.insert(pair.clone(), (quantity, cost));
        }
    }
    CostReplay {
        positions,
        lots,
        realized,
        moved,
    }
}

/// The basis a sale of `quantity` would use without mutating the lots.
pub(super) fn sale_basis(lots: &[LotState], method: &str, quantity: i64) -> i64 {
    let mut copy = lots.to_vec();
    consume_lots(&mut copy, method, quantity)
}

/// Proceeds a short cover of `quantity` would remove without mutating lots.
pub(super) fn short_basis(lots: &[LotState], method: &str, quantity: i64) -> i64 {
    let mut copy = lots.to_vec();
    consume_short_lots(&mut copy, method, quantity)
}

fn apply_buy_lots(
    lots: &mut Vec<LotState>,
    method: &str,
    quantity: i64,
    cost: i64,
    price_scaled: i64,
    settlement_currency: &str,
    cost_currency: &str,
    transaction_id: &str,
    acquired_on: &str,
    realized: &mut BTreeMap<String, i64>,
) {
    if quantity <= 0 {
        return;
    }
    let short_held: i64 = lots
        .iter()
        .filter(|lot| lot.quantity < 0)
        .map(|lot| -lot.quantity)
        .sum();
    let mut covered = 0i64;
    let mut cover_cost = 0i64;
    if short_held > 0 {
        covered = quantity.min(short_held);
        cover_cost = rounded_ratio(cost as i128 * covered as i128, quantity as i128) as i64;
        let proceeds = consume_short_lots(lots, method, covered);
        *realized.entry(transaction_id.to_string()).or_insert(0) += proceeds - cover_cost;
    }
    let remaining = quantity - covered;
    if remaining > 0 {
        let lot_cost = cost - cover_cost;
        lots.push(LotState {
            transaction_id: transaction_id.to_string(),
            acquired_on: acquired_on.to_string(),
            original_quantity: remaining,
            quantity: remaining,
            original_cost: lot_cost,
            cost: lot_cost,
            price_scaled,
            settlement_currency: settlement_currency.to_string(),
            cost_currency: cost_currency.to_string(),
        });
    }
}

fn apply_sell_lots(
    lots: &mut Vec<LotState>,
    method: &str,
    quantity: i64,
    proceeds: i64,
    price_scaled: i64,
    settlement_currency: &str,
    cost_currency: &str,
    transaction_id: &str,
    acquired_on: &str,
    realized: &mut BTreeMap<String, i64>,
) {
    if quantity <= 0 {
        return;
    }
    let long_held: i64 = lots
        .iter()
        .filter(|lot| lot.quantity > 0)
        .map(|lot| lot.quantity)
        .sum();
    let closed = quantity.min(long_held);
    let mut closed_proceeds = 0i64;
    if closed > 0 {
        let basis = consume_lots(lots, method, closed);
        closed_proceeds = rounded_ratio(proceeds as i128 * closed as i128, quantity as i128) as i64;
        *realized.entry(transaction_id.to_string()).or_insert(0) += closed_proceeds - basis;
    }
    let short_quantity = quantity - closed;
    if short_quantity > 0 {
        let short_proceeds = proceeds - closed_proceeds;
        lots.push(LotState {
            transaction_id: transaction_id.to_string(),
            acquired_on: acquired_on.to_string(),
            original_quantity: -short_quantity,
            quantity: -short_quantity,
            original_cost: -short_proceeds,
            cost: -short_proceeds,
            price_scaled,
            settlement_currency: settlement_currency.to_string(),
            cost_currency: cost_currency.to_string(),
        });
    }
}

fn lot_order(lots: &[LotState], method: &str) -> Vec<usize> {
    let mut order: Vec<usize> = (0..lots.len()).collect();
    match method {
        "lifo" => order.sort_by(|&left, &right| {
            lots[right]
                .acquired_on
                .cmp(&lots[left].acquired_on)
                .then_with(|| lots[right].transaction_id.cmp(&lots[left].transaction_id))
        }),
        "hifo" => order.sort_by(|&left, &right| {
            let left_units = lots[left].cost as i128 * lots[right].quantity as i128;
            let right_units = lots[right].cost as i128 * lots[left].quantity as i128;
            right_units.cmp(&left_units).then_with(|| {
                lots[left]
                    .acquired_on
                    .cmp(&lots[right].acquired_on)
                    .then_with(|| lots[left].transaction_id.cmp(&lots[right].transaction_id))
            })
        }),
        _ => order.sort_by(|&left, &right| {
            lots[left]
                .acquired_on
                .cmp(&lots[right].acquired_on)
                .then_with(|| lots[left].transaction_id.cmp(&lots[right].transaction_id))
        }),
    }
    order
}

/// Removes `quantity` units from the lots and returns their cost basis.
pub(super) fn consume_lots(lots: &mut Vec<LotState>, method: &str, quantity: i64) -> i64 {
    let total_quantity: i64 = lots.iter().map(|lot| lot.quantity).sum();
    if quantity <= 0 || total_quantity <= 0 {
        return 0;
    }
    if quantity >= total_quantity {
        let basis: i64 = lots.iter().map(|lot| lot.cost).sum();
        lots.clear();
        return basis;
    }
    if method == "wac" {
        let total_cost: i64 = lots.iter().map(|lot| lot.cost).sum();
        let basis = rounded_ratio(
            total_cost as i128 * quantity as i128,
            total_quantity as i128,
        ) as i64;
        let remaining_quantity = total_quantity - quantity;
        let remaining_cost = total_cost - basis;
        // Allocate quantities first, then cost, through cumulative ratios so
        // every lot stays non-negative and the totals reconcile exactly.
        let mut original_cumulative = 0i64;
        let mut remaining_cumulative = 0i64;
        for lot in lots.iter_mut() {
            original_cumulative += lot.quantity;
            let next = (original_cumulative as i128 * remaining_quantity as i128
                / total_quantity as i128) as i64;
            lot.quantity = next - remaining_cumulative;
            remaining_cumulative = next;
        }
        let mut quantity_cumulative = 0i64;
        let mut cost_cumulative = 0i64;
        for lot in lots.iter_mut() {
            quantity_cumulative += lot.quantity;
            let next = (remaining_cost as i128 * quantity_cumulative as i128
                / remaining_quantity as i128) as i64;
            lot.cost = next - cost_cumulative;
            cost_cumulative = next;
        }
        lots.retain(|lot| lot.quantity > 0);
        return basis;
    }

    let mut remaining = quantity;
    let mut basis = 0i64;
    for index in lot_order(lots, method) {
        if remaining <= 0 {
            break;
        }
        let lot = &mut lots[index];
        if lot.quantity <= 0 {
            continue;
        }
        let take = lot.quantity.min(remaining);
        let removed = if take == lot.quantity {
            lot.cost
        } else {
            rounded_ratio(lot.cost as i128 * take as i128, lot.quantity as i128) as i64
        };
        lot.quantity -= take;
        lot.cost -= removed;
        remaining -= take;
        basis += removed;
    }
    lots.retain(|lot| lot.quantity > 0);
    basis
}

/// Removes covered units from short lots and returns the entry proceeds that
/// leave the liability. Short lots store negative quantity and negative cost.
fn consume_short_lots(lots: &mut Vec<LotState>, method: &str, quantity: i64) -> i64 {
    let total_quantity: i64 = lots
        .iter()
        .filter(|lot| lot.quantity < 0)
        .map(|lot| -lot.quantity)
        .sum();
    if quantity <= 0 || total_quantity <= 0 {
        return 0;
    }
    if quantity >= total_quantity {
        let proceeds: i64 = lots.iter().map(|lot| -lot.cost).sum();
        lots.clear();
        return proceeds;
    }
    if method == "wac" {
        let total_proceeds: i64 = lots.iter().map(|lot| -lot.cost).sum();
        let removed = rounded_ratio(
            total_proceeds as i128 * quantity as i128,
            total_quantity as i128,
        ) as i64;
        let remaining_quantity = total_quantity - quantity;
        let remaining_proceeds = total_proceeds - removed;
        let mut original_cumulative = 0i64;
        let mut remaining_cumulative = 0i64;
        for lot in lots.iter_mut() {
            original_cumulative += -lot.quantity;
            let next = (original_cumulative as i128 * remaining_quantity as i128
                / total_quantity as i128) as i64;
            lot.quantity = -(next - remaining_cumulative);
            remaining_cumulative = next;
        }
        let mut quantity_cumulative = 0i64;
        let mut proceeds_cumulative = 0i64;
        for lot in lots.iter_mut() {
            quantity_cumulative += -lot.quantity;
            let next = (remaining_proceeds as i128 * quantity_cumulative as i128
                / remaining_quantity as i128) as i64;
            lot.cost = -(next - proceeds_cumulative);
            proceeds_cumulative = next;
        }
        lots.retain(|lot| lot.quantity != 0);
        return removed;
    }

    let mut remaining = quantity;
    let mut proceeds = 0i64;
    for index in lot_order(lots, method) {
        if remaining <= 0 {
            break;
        }
        let lot = &mut lots[index];
        if lot.quantity >= 0 {
            continue;
        }
        let held = -lot.quantity;
        let take = held.min(remaining);
        let removed = if take == held {
            -lot.cost
        } else {
            rounded_ratio(-lot.cost as i128 * take as i128, held as i128) as i64
        };
        lot.quantity += take;
        lot.cost += removed;
        remaining -= take;
        proceeds += removed;
    }
    lots.retain(|lot| lot.quantity != 0);
    proceeds
}

pub(super) fn read_lots(
    lots: &BTreeMap<(String, String), Vec<LotState>>,
    accounts: &[Account],
    instruments: &[Instrument],
    base_currency: &str,
) -> Vec<Lot> {
    let account_ids: BTreeSet<&str> = accounts.iter().map(|account| account.id.as_str()).collect();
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
    let mut out = Vec::new();
    for ((account_id, instrument_id), lane) in lots {
        if !account_ids.contains(account_id.as_str()) {
            continue;
        }
        let Some(currency) = instrument_currency.get(instrument_id.as_str()) else {
            continue;
        };
        for lot in lane {
            if lot.quantity == 0 {
                continue;
            }
            out.push(Lot {
                account_id: account_id.clone(),
                instrument_id: instrument_id.clone(),
                transaction_id: lot.transaction_id.clone(),
                acquired_on: lot.acquired_on.clone(),
                quantity_scaled: lot.original_quantity,
                remaining_scaled: lot.quantity,
                cost_minor: lot.original_cost,
                remaining_cost_minor: lot.cost,
                price_scaled: lot.price_scaled,
                currency: (*currency).to_string(),
                settlement_currency: lot.settlement_currency.clone(),
                cost_currency: if lot.cost_currency.is_empty() {
                    (*currency).to_string()
                } else {
                    lot.cost_currency.clone()
                },
            });
        }
    }
    out.sort_by(|left, right| {
        left.account_id
            .cmp(&right.account_id)
            .then_with(|| left.instrument_id.cmp(&right.instrument_id))
            .then_with(|| left.acquired_on.cmp(&right.acquired_on))
            .then_with(|| left.transaction_id.cmp(&right.transaction_id))
    });
    out
}

/// Reprice the account's trades and realized gains after a method change.
pub(super) fn set_cost_basis(
    book: &LoroMap,
    account_id: &str,
    method: &str,
    confirm: bool,
) -> Result<(), String> {
    let method = method.trim().to_ascii_lowercase();
    if !valid_cost_basis(&method) {
        return Err("成本基础只能是 wac、fifo、lifo 或 hifo".into());
    }
    let account = account_map(book, account_id)?;
    if map_string(&account, "kind").as_deref() != Some("investment") {
        return Err("成本基础只适用于投资账户".into());
    }
    let current = map_string(&account, "cost_basis").unwrap_or_else(|| "wac".into());
    if current == method {
        return Ok(());
    }
    let deep = book.get_deep_value();
    let book_value = deep.as_map().ok_or("the book is not a map")?;
    let has_history = security_events(book_value)
        .iter()
        .any(|event| event.account_id == account_id && event.quantity_scaled != 0);
    if has_history && !confirm {
        return Err("切换成本基础会重算历史已实现盈亏，请确认后再切换".into());
    }
    account
        .insert("cost_basis", method.as_str())
        .map_err(|error| error.to_string())?;
    if has_history {
        recompute_realized(book)?;
    }
    Ok(())
}

/// For commands it is `recompute_realized`, which a batch puts off.
pub(super) fn derive_gains(book: &LoroMap) -> Result<(), String> {
    let deep = book.get_deep_value();
    let book_value = deep.as_map().ok_or("the book is not a map")?;
    // All accounts: what left one took its cost along to another.
    let events = security_events(book_value);
    let replay = replay_events(book_value, &events);
    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    let mut quantities = BTreeMap::new();
    for event in &events {
        let held = quantities.entry((&event.account_id, &event.instrument_id)).or_insert(0i64);
        *held += event.quantity_scaled;
        let gain = replay.realized.get(&event.tx_id).copied();
        let trade = matches!(event.action.as_str(), "buy" | "sell");
        if let (false, Some(basis)) = (trade, replay.moved.get(&event.tx_id)) {
            rewrite_moved(book, &postings, event, *basis)?;
            continue;
        }
        if !trade && gain.is_none() {
            continue;
        }
        let transaction = transaction_map(book, &event.tx_id)?;
        let primitive = map_string(&transaction, "primitive").unwrap_or_default();
        let security = postings
            .get(&event.key)
            .and_then(ValueExt::map)
            .ok_or("证券动作的交易记录不存在")?;
        let gain = gain.unwrap_or(0);
        if trade {
            let short = *held < 0;
            if map_bool(&transaction, "short") != short {
                transaction
                    .insert("short", json!(short))
                    .map_err(|error| error.to_string())?;
                security
                    .insert("short", json!(short as i64))
                    .map_err(|error| error.to_string())?;
            }
            // A sale removes basis, and a cover removes the original short
            // proceeds. Both balance the signed gross against realized P/L.
            let signed = if event.action == "buy" {
                event.gross_minor
            } else {
                -event.gross_minor
            };
            let basis = signed + gain;
            if event.book_value_minor != basis {
                for key in ["book_value_minor", "amount_minor"] {
                    security
                        .insert(key, json!(basis))
                        .map_err(|error| error.to_string())?;
                }
            }
        }
        let suffix = match primitive.as_str() {
            "bond_action" => "-3",
            "reinvest" => "-7", // Tax withholding already uses -4.
            _ => "-4",
        };
        let key = format!("{}{suffix}", event.tx_id);
        let previous = postings.get(&key).and_then(ValueExt::map);
        if previous
            .as_ref()
            .map_or(0, |row| map_int(row, "amount_minor"))
            == -gain
        {
            continue;
        }
        if gain == 0 {
            postings.delete(&key).map_err(|error| error.to_string())?;
        } else {
            let currency = map_string(&security, "currency").ok_or("证券缺少币种")?;
            write_gain_posting(&postings, &event.tx_id, suffix, &currency, gain)?;
        }
    }
    Ok(())
}

/// Gives one side of a transfer the cost the units have by now.
fn rewrite_moved(book: &LoroMap, postings: &LoroMap, event: &SecurityEvent, basis: i64) -> Result<(), String> {
    let signed = basis * event.quantity_scaled.signum();
    if event.book_value_minor != signed {
        let security = postings
            .get(&event.key)
            .and_then(ValueExt::map)
            .ok_or("证券动作的交易记录不存在")?;
        let currency = map_string(&security, "currency").ok_or("证券缺少币种")?;
        let units = price_units_per_minor(currency_scale_in(book, &currency)) * QUANTITY_SCALE as i128;
        let each = rounded_ratio(
            basis as i128 * units,
            event.quantity_scaled.unsigned_abs() as i128 * map_int(&security, "multiplier").max(1) as i128,
        ) as i64;
        for (key, value) in [("book_value_minor", signed), ("amount_minor", signed), ("price_scaled", each)] {
            security.insert(key, json!(value)).map_err(|error| error.to_string())?;
        }
    }
    // What a position given up without a counterpart was weighed against.
    let category = postings.get(&format!("{}-1", event.tx_id)).and_then(ValueExt::map);
    if let Some(category) = category.filter(|row| map_string(row, "target_type").as_deref() == Some("category")) {
        if map_int(&category, "amount_minor") != -signed {
            for key in ["amount_minor", "book_value_minor"] {
                category.insert(key, json!(-signed)).map_err(|error| error.to_string())?;
            }
        }
    }
    Ok(())
}
