use super::*;

#[test]
fn merging_a_stored_snapshot_keeps_changes_from_both_sides() {
    let account = |id: &str| {
        command(
            id,
            json!({
                "type": "create_account", "name": id, "kind": "bank", "subtype": "bank",
                "currency": "CNY",
            }),
        )
    };
    let mut ours = Ledger::new();
    ours.seed_for_test().unwrap();
    let stored = ours.export().unwrap();
    let mut theirs = Ledger::new();
    theirs.import(&stored).unwrap();
    ours.dispatch(&account("cmd-ours")).unwrap();
    theirs.dispatch(&account("cmd-theirs")).unwrap();

    // An older copy of the same ledger takes nothing away.
    ours.merge_export(&stored).unwrap();
    assert!(ours.snapshot().unwrap().accounts.iter().any(|item| item.id == "acc-cmd-ours"));
    ours.merge_export(&theirs.export().unwrap()).unwrap();
    let accounts = ours.snapshot().unwrap().accounts;
    assert!(accounts.iter().any(|item| item.id == "acc-cmd-ours"));
    assert!(accounts.iter().any(|item| item.id == "acc-cmd-theirs"));
}

#[test]
fn a_rejected_command_leaves_nothing_behind() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command(
            "cmd-bank-r",
            json!({ "type": "create_account", "name": "Bank", "kind": "bank", "subtype": "bank", "currency": "CNY" }),
        ))
        .unwrap();
    let transfer = |fee: i64| {
        command(
            "cmd-rejected",
            json!({
                "type": "post_transfer",
                "from_account_id": "acc-cash",
                "to_account_id": "acc-cmd-bank-r",
                "amount_minor": 1_000,
                "currency": "CNY",
                "fee_minor": fee,
                "occurred_on": "2026-12-07",
            }),
        )
    };
    // The fee is refused after the transfer's own legs are written.
    assert!(store.dispatch(&transfer(-1)).is_err());
    let snapshot = store.snapshot().unwrap();
    assert_eq!(account_balance(&snapshot, "acc-cash"), 0);
    assert!(snapshot.transactions.is_empty());
    // The same command can be applied once it is right (a peer's retry).
    let snapshot = store.dispatch(&transfer(0)).unwrap();
    assert_eq!(account_balance(&snapshot, "acc-cash"), -1_000);
    assert_eq!(snapshot.transactions.len(), 1);
    let mut restored = Store::new();
    restored.import(&store.export().unwrap()).unwrap();
    assert_eq!(account_balance(&restored.snapshot().unwrap(), "acc-cash"), -1_000);
}
