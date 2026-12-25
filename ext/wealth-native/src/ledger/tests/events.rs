use super::*;

fn expense(id: &str, extras: Value) -> String {
    let mut payload = json!({
        "type": "post_expense", "account_id": "acc-cash", "category_id": "cat-food",
        "amount_minor": 1_000, "currency": "CNY", "occurred_on": "2026-12-07",
    });
    for (key, value) in extras.as_object().unwrap() {
        payload[key] = value.clone();
    }
    command(id, payload)
}

fn entry(snapshot: &Snapshot, id: &str) -> Transaction {
    snapshot.transactions.iter().find(|item| item.id == id).unwrap().clone()
}

#[test]
fn renaming_a_payee_to_one_in_use_merges_them_in_entries_and_plans() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store.dispatch(&expense("a", json!({"payee": " Starbucks "}))).unwrap();
    store.dispatch(&expense("b", json!({"payee": "星巴克"}))).unwrap();
    store
        .dispatch(&command("p", json!({
            "type": "create_plan", "name": "Coffee", "kind": "expense", "account_id": "acc-cash",
            "category_id": "cat-food", "amount_minor": 500, "currency": "CNY",
            "frequency": "monthly", "start_on": "2026-12-01", "payee": "Starbucks",
        })))
        .unwrap();
    store
        .dispatch(&command("r", json!({"type": "rename_payee", "from": "Starbucks", "to": "星巴克"})))
        .unwrap();
    let after = store
        .dispatch(&command("m", json!({
            "type": "materialize_occurrences", "plan_id": "plan-p", "plan_rev": 1,
            "items": [{"scheduled_on": "2026-12-01", "action": "post"}],
        })))
        .unwrap();
    assert_eq!(after.plans[0].payee, "星巴克");
    let schedule = scheduled_occurrences(&store.book.get_map(BOOK_ROOT), "2027-01-31");
    let statuses: Vec<&str> = schedule.iter().map(|(item, _, _)| item.status.as_str()).collect();
    assert_eq!(statuses, ["posted", "planned"]);
    assert_eq!(after.transactions.len(), 3);
    assert!(after.transactions.iter().all(|item| item.payee == "星巴克"));
    assert!(store
        .dispatch(&command("r2", json!({"type": "rename_payee", "from": "Starbucks", "to": "x"})))
        .is_err());
}

#[test]
fn entries_join_and_leave_an_event() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    assert!(store.dispatch(&expense("bad", json!({"event_id": "event-none"}))).is_err());
    assert!(store
        .dispatch(&command("backwards", json!({
            "type": "create_event", "name": "Trip", "start_on": "2026-12-08", "end_on": "2026-12-01",
        })))
        .is_err());
    store
        .dispatch(&command("trip", json!({"type": "create_event", "name": "Trip", "start_on": "2026-12-01"})))
        .unwrap();
    store.dispatch(&expense("a", json!({"event_id": "event-trip"}))).unwrap();
    let joined = store.dispatch(&expense("b", json!({}))).unwrap();
    assert_eq!(joined.events.len(), 1);
    assert_eq!(entry(&joined, "tx-a").event_id, "event-trip");
    let bulk = store
        .dispatch(&command("bulk", json!({
            "type": "bulk_update_transactions", "transaction_ids": ["tx-a", "tx-b"], "event_id": "event-trip",
        })))
        .unwrap();
    assert_eq!(entry(&bulk, "tx-b").event_id, "event-trip");
    let left = store
        .dispatch(&command("leave", json!({
            "type": "update_transaction", "transaction_id": "tx-a", "event_id": "",
        })))
        .unwrap();
    assert_eq!(entry(&left, "tx-a").event_id, "");
    assert_eq!(entry(&left, "tx-a").amount_minor, 1_000);
}
