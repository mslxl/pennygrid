use super::*;

fn cost_basis_payload(method: &str, confirm: bool) -> Value {
    json!({
        "type": "set_cost_basis",
        "account_id": "acc-cmd-inv-account",
        "method": method,
        "confirm": confirm,
    })
}

#[test]
fn cost_basis_methods_recompute_realized_gain_and_lots() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    for (id, quantity, price, day) in [
        ("cmd-basis-buy-1", QUANTITY_SCALE * 10, 10_000, "2026-01-01"),
        ("cmd-basis-buy-2", QUANTITY_SCALE * 10, 20_000, "2026-01-02"),
    ] {
        store
            .dispatch(&command(
                id,
                trade_payload(&instrument_id, "buy", quantity, price, 0, day),
            ))
            .unwrap();
    }
    let baseline = store
        .dispatch(&command(
            "cmd-basis-sell",
            trade_payload(
                &instrument_id,
                "sell",
                QUANTITY_SCALE * 5,
                30_000,
                0,
                "2026-01-03",
            ),
        ))
        .unwrap();
    // Default WAC: (1000 + 2000) * 5 / 20 = 750 cost, 1500 - 750 gain.
    assert_eq!(category_total(&baseline, CAT_INVESTMENT_GAIN), 75_000);
    assert_eq!(holding_of(&baseline, &instrument_id).cost_minor, 225_000);

    let rejected = store.dispatch(&command(
        "cmd-basis-fifo-unconfirmed",
        cost_basis_payload("fifo", false),
    ));
    assert!(rejected.unwrap_err().contains("请确认"));

    let fifo = store
        .dispatch(&command("cmd-basis-fifo", cost_basis_payload("fifo", true)))
        .unwrap();
    assert_eq!(
        fifo.accounts
            .iter()
            .find(|account| account.id == "acc-cmd-inv-account")
            .unwrap()
            .cost_basis,
        "fifo"
    );
    // FIFO sells the 100-cost lot: 500 basis, 1000 gain, 2500 left.
    assert_eq!(category_total(&fifo, CAT_INVESTMENT_GAIN), 100_000);
    assert_eq!(holding_of(&fifo, &instrument_id).cost_minor, 250_000);
    assert_eq!(holding_of(&fifo, &instrument_id).wac_scaled, 16_666_666_667);
    let first = fifo
        .lots
        .iter()
        .find(|lot| lot.transaction_id == "tx-cmd-basis-buy-1")
        .unwrap();
    assert_eq!(first.remaining_scaled, QUANTITY_SCALE * 5);
    assert_eq!(first.remaining_cost_minor, 50_000);
    let second = fifo
        .lots
        .iter()
        .find(|lot| lot.transaction_id == "tx-cmd-basis-buy-2")
        .unwrap();
    assert_eq!(second.remaining_scaled, QUANTITY_SCALE * 10);

    let lifo = store
        .dispatch(&command("cmd-basis-lifo", cost_basis_payload("lifo", true)))
        .unwrap();
    // LIFO sells the 200-cost lot: 1000 basis, 500 gain, 2000 left.
    assert_eq!(category_total(&lifo, CAT_INVESTMENT_GAIN), 50_000);
    assert_eq!(holding_of(&lifo, &instrument_id).cost_minor, 200_000);
    let first = lifo
        .lots
        .iter()
        .find(|lot| lot.transaction_id == "tx-cmd-basis-buy-1")
        .unwrap();
    assert_eq!(first.remaining_scaled, QUANTITY_SCALE * 10);
    let second = lifo
        .lots
        .iter()
        .find(|lot| lot.transaction_id == "tx-cmd-basis-buy-2")
        .unwrap();
    assert_eq!(second.remaining_scaled, QUANTITY_SCALE * 5);

    let hifo = store
        .dispatch(&command("cmd-basis-hifo", cost_basis_payload("hifo", true)))
        .unwrap();
    assert_eq!(category_total(&hifo, CAT_INVESTMENT_GAIN), 50_000);
    assert_eq!(holding_of(&hifo, &instrument_id).cost_minor, 200_000);

    let wac = store
        .dispatch(&command("cmd-basis-wac", cost_basis_payload("wac", true)))
        .unwrap();
    assert_eq!(category_total(&wac, CAT_INVESTMENT_GAIN), 75_000);
    assert_eq!(holding_of(&wac, &instrument_id).cost_minor, 225_000);
}

#[test]
fn corporate_actions_adjust_quantity_cost_and_follow_fifo() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    store
        .dispatch(&command(
            "cmd-action-buy",
            trade_payload(
                &instrument_id,
                "buy",
                QUANTITY_SCALE * 10,
                10_000,
                0,
                "2026-01-01",
            ),
        ))
        .unwrap();
    let split = store
        .dispatch(&command(
            "cmd-action-split",
            corporate_action_payload(&instrument_id, "split", "", 2, 1, 0, 0, "2026-01-02"),
        ))
        .unwrap();
    let holding = holding_of(&split, &instrument_id);
    assert_eq!(holding.quantity_scaled, QUANTITY_SCALE * 20);
    assert_eq!(holding.cost_minor, 100_000);
    assert_eq!(holding.wac_scaled, 5_000_000_000);
    assert_eq!(split.lots[0].quantity_scaled, QUANTITY_SCALE * 20);
    assert_eq!(split.lots[0].remaining_scaled, QUANTITY_SCALE * 20);

    store
        .dispatch(&command(
            "cmd-action-fifo",
            cost_basis_payload("fifo", true),
        ))
        .unwrap();
    let sold = store
        .dispatch(&command(
            "cmd-action-sell",
            trade_payload(
                &instrument_id,
                "sell",
                QUANTITY_SCALE * 5,
                6_000,
                0,
                "2026-01-03",
            ),
        ))
        .unwrap();
    // After the 2:1 split the lot costs 50 per unit; 5 units cost 250.
    assert_eq!(category_total(&sold, CAT_INVESTMENT_GAIN), 5_000);
    assert_eq!(holding_of(&sold, &instrument_id).cost_minor, 75_000);

    // Bonus shares add units at zero cost; FIFO still consumes the paid lot.
    store
        .dispatch(&command(
            "cmd-action-bonus",
            corporate_action_payload(
                &instrument_id,
                "bonus",
                "",
                0,
                0,
                QUANTITY_SCALE * 5,
                0,
                "2026-01-04",
            ),
        ))
        .unwrap();
    let after_bonus = store.snapshot().unwrap();
    assert_eq!(
        holding_of(&after_bonus, &instrument_id).quantity_scaled,
        QUANTITY_SCALE * 20
    );
    assert_eq!(holding_of(&after_bonus, &instrument_id).cost_minor, 75_000);
    let bonus = after_bonus
        .lots
        .iter()
        .find(|lot| lot.transaction_id == "tx-cmd-action-bonus")
        .unwrap();
    assert_eq!(bonus.remaining_cost_minor, 0);

    // A rights issue adds paid units and takes cash out of the account.
    let rights = store
        .dispatch(&command(
            "cmd-action-rights",
            corporate_action_payload(
                &instrument_id,
                "rights",
                "",
                0,
                0,
                QUANTITY_SCALE * 5,
                5_000,
                "2026-01-05",
            ),
        ))
        .unwrap();
    assert_eq!(
        holding_of(&rights, &instrument_id).quantity_scaled,
        QUANTITY_SCALE * 25
    );
    assert_eq!(holding_of(&rights, &instrument_id).cost_minor, 100_000);
    let account = rights
        .accounts
        .iter()
        .find(|account| account.id == "acc-cmd-inv-account")
        .unwrap();
    assert_eq!(account.balances[0].amount_minor, -95_000);
    let rights_lot = rights
        .lots
        .iter()
        .find(|lot| lot.transaction_id == "tx-cmd-action-rights")
        .unwrap();
    assert_eq!(rights_lot.remaining_cost_minor, 25_000);

    let same = store.dispatch(&command(
        "cmd-action-bad-split",
        corporate_action_payload(&instrument_id, "split", "", 1, 1, 0, 0, "2026-01-06"),
    ));
    assert!(same.unwrap_err().contains("1:1"));
}

#[test]
fn conversion_moves_lots_and_cost_to_the_target_instrument() {
    let mut store = investment_store();
    let source_id = only_instrument(&store).id;
    store
        .dispatch(&command(
            "cmd-convert-source-buy",
            trade_payload(
                &source_id,
                "buy",
                QUANTITY_SCALE * 10,
                10_000,
                0,
                "2026-01-01",
            ),
        ))
        .unwrap();
    store
        .dispatch(&command(
            "cmd-convert-instrument",
            json!({
                "type": "create_instrument",
                "ticker": "MSFT",
                "mic": "XNAS",
                "name": "Microsoft",
                "instrument_type": "stock",
                "currency": "CNY",
            }),
        ))
        .unwrap();
    let target_id = store
        .snapshot()
        .unwrap()
        .instruments
        .into_iter()
        .find(|instrument| instrument.ticker == "MSFT")
        .unwrap()
        .id;
    let converted = store
        .dispatch(&command(
            "cmd-convert-action",
            corporate_action_payload(
                &source_id,
                "conversion",
                &target_id,
                2,
                1,
                0,
                0,
                "2026-01-02",
            ),
        ))
        .unwrap();
    assert!(
        converted
            .holdings
            .iter()
            .all(|holding| holding.instrument_id != source_id)
    );
    let target = holding_of(&converted, &target_id);
    assert_eq!(target.quantity_scaled, QUANTITY_SCALE * 20);
    assert_eq!(target.cost_minor, 100_000);
    let lot = converted
        .lots
        .iter()
        .find(|lot| lot.instrument_id == target_id)
        .unwrap();
    assert_eq!(lot.transaction_id, "tx-cmd-convert-source-buy");
    assert_eq!(lot.remaining_scaled, QUANTITY_SCALE * 20);
    assert_eq!(lot.remaining_cost_minor, 100_000);

    let missing = store.dispatch(&command(
        "cmd-convert-missing",
        corporate_action_payload(&target_id, "conversion", "", 1, 1, 0, 0, "2026-01-03"),
    ));
    assert!(missing.unwrap_err().contains("目标证券"));
}

#[test]
fn four_cost_methods_choose_different_lots() {
    let mut store = investment_store();
    let instrument_id = only_instrument(&store).id;
    for (id, price, day) in [
        ("cmd-four-buy-1", 10_000, "2026-01-01"),
        ("cmd-four-buy-2", 30_000, "2026-01-02"),
        ("cmd-four-buy-3", 25_000, "2026-01-03"),
    ] {
        store
            .dispatch(&command(
                id,
                trade_payload(&instrument_id, "buy", QUANTITY_SCALE * 10, price, 0, day),
            ))
            .unwrap();
    }
    let snapshot = store
        .dispatch(&command(
            "cmd-four-sell",
            trade_payload(
                &instrument_id,
                "sell",
                QUANTITY_SCALE * 6,
                40_000,
                0,
                "2026-01-04",
            ),
        ))
        .unwrap();
    // 30 units cost 6500; selling 6 at 4000.
    assert_eq!(category_total(&snapshot, CAT_INVESTMENT_GAIN), 110_000);
    assert_eq!(holding_of(&snapshot, &instrument_id).cost_minor, 520_000);

    for (method, gain, remaining_cost) in [
        ("fifo", 180_000, 590_000),
        ("lifo", 90_000, 500_000),
        ("hifo", 60_000, 470_000),
        ("wac", 110_000, 520_000),
    ] {
        let switched = store
            .dispatch(&command(
                &format!("cmd-four-{method}"),
                cost_basis_payload(method, true),
            ))
            .unwrap();
        assert_eq!(
            category_total(&switched, CAT_INVESTMENT_GAIN),
            gain,
            "{method}"
        );
        assert_eq!(
            holding_of(&switched, &instrument_id).cost_minor,
            remaining_cost,
            "{method}"
        );
    }
}
