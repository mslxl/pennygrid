use super::*;

#[test]
fn paired_devices_share_the_book_and_exchange_offline_edits() {
    let (mut owner, mut sibling) = paired_stores();
    assert_eq!(sibling.snapshot().unwrap().acl.role, ROLE_OWNER);
    assert_eq!(
        sibling.snapshot().unwrap().identity.user_id,
        owner.snapshot().unwrap().identity.user_id
    );
    assert_ne!(
        sibling.snapshot().unwrap().identity.device_id,
        owner.snapshot().unwrap().identity.device_id
    );

    owner
        .dispatch(&command("cmd-owner-open", opening_payload(100)))
        .unwrap();
    sibling
        .dispatch(&command("cmd-sibling-open", opening_payload(50)))
        .unwrap();
    owner
        .dispatch(&command(
            "cmd-owner-expense",
            json!({
                "type": "post_expense",
                "account_id": "acc-cash",
                "category_id": "cat-food",
                "amount_minor": 10,
                "currency": "CNY",
                "occurred_on": "2026-12-08",
            }),
        ))
        .unwrap();
    sibling
        .dispatch(&command(
            "cmd-sibling-income",
            json!({
                "type": "post_income",
                "account_id": "acc-cash",
                "category_id": "cat-salary",
                "amount_minor": 20,
                "currency": "CNY",
                "occurred_on": "2026-12-08",
            }),
        ))
        .unwrap();

    assert!(sync_both(&mut owner, &mut sibling) > 0);
    let owner_snapshot = owner.snapshot().unwrap();
    let sibling_snapshot = sibling.snapshot().unwrap();
    assert_eq!(owner_snapshot.totals.net_worth_minor, 160);
    assert_eq!(sibling_snapshot.totals.net_worth_minor, 160);
    assert_eq!(owner_snapshot.commands.len(), 4);
    assert_eq!(sibling_snapshot.commands.len(), 4);

    // Replaying the same command set is a no-op, not a duplicate write.
    assert_eq!(sync_both(&mut owner, &mut sibling), 0);
    assert_eq!(owner.snapshot().unwrap().totals.net_worth_minor, 160);
}

#[test]
fn a_member_keeps_its_identity_and_shares_the_book() {
    let (mut owner, mut member) = join_member(ROLE_EDITOR);
    let owner_before = owner.snapshot().unwrap();
    let member_before = member.snapshot().unwrap();
    assert_eq!(member_before.acl.role, ROLE_EDITOR);
    let member_device = member_before
        .identity
        .devices
        .iter()
        .find(|device| device.id == "device-member")
        .unwrap();
    assert_eq!(member_before.identity.user_id, member_device.user_id);
    assert_ne!(
        member_before.identity.user_id,
        owner_before.identity.user_id
    );
    assert_eq!(
        member_before.acl.owner_user_id,
        owner_before.identity.user_id
    );

    owner
        .dispatch(&command("cmd-member-open", opening_payload(100)))
        .unwrap();
    assert!(sync_both(&mut owner, &mut member) > 0);
    assert_eq!(member.snapshot().unwrap().totals.net_worth_minor, 100);

    member
        .dispatch(&command(
            "cmd-member-expense",
            json!({
                "type": "post_expense",
                "account_id": "acc-cash",
                "category_id": "cat-food",
                "amount_minor": 10,
                "currency": "CNY",
                "occurred_on": "2026-12-08",
            }),
        ))
        .unwrap();
    assert!(sync_both(&mut owner, &mut member) > 0);
    assert_eq!(owner.snapshot().unwrap().totals.net_worth_minor, 90);
    assert_eq!(member.snapshot().unwrap().totals.net_worth_minor, 90);
}

#[test]
fn member_devices_join_and_extend_the_acl() {
    let (mut owner, mut member) = join_member(ROLE_EDITOR);
    let mut second = Store::new();
    second
        .seed_with_device("device-member-2", "成员第二台")
        .unwrap();
    let device = second
        .snapshot()
        .unwrap()
        .identity
        .devices
        .into_iter()
        .find(|device| device.id == "device-member-2")
        .unwrap();
    member
        .pair_member_device(&PeerDevice::from(device))
        .unwrap();
    let bootstrap = member.member_device_bootstrap_data().unwrap();
    second.install_bootstrap(&bootstrap).unwrap();

    let second_before = second.snapshot().unwrap();
    assert_eq!(second_before.acl.role, ROLE_EDITOR);
    assert_eq!(
        second_before.identity.user_id,
        member.snapshot().unwrap().identity.user_id
    );
    assert_ne!(
        second_before.identity.device_id,
        member.snapshot().unwrap().identity.device_id
    );

    owner
        .apply_acl_exchange(&member.acl_exchange().unwrap())
        .unwrap();
    owner
        .dispatch(&command("cmd-three-open", opening_payload(30)))
        .unwrap();
    member
        .dispatch(&command("cmd-three-a", opening_payload(2)))
        .unwrap();
    second
        .dispatch(&command("cmd-three-b", opening_payload(3)))
        .unwrap();
    sync_both(&mut owner, &mut member);
    sync_both(&mut member, &mut second);
    sync_both(&mut owner, &mut member);
    let net = owner.snapshot().unwrap().totals.net_worth_minor;
    assert_eq!(net, 35);
    assert_eq!(member.snapshot().unwrap().totals.net_worth_minor, net);
    assert_eq!(second.snapshot().unwrap().totals.net_worth_minor, net);
}

#[test]
fn a_member_signed_acl_can_only_add_its_own_devices() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let public = store.snapshot().unwrap().identity.devices[0]
        .public_key
        .clone();
    let member = json!({
        "name": "成员",
        "role": ROLE_EDITOR,
        "status": MEMBER_ACTIVE,
        "added_at_rev": 1,
        "devices": {
            "device-member": {
                "public_key": public,
                "status": DEVICE_ACTIVE,
                "added_at_rev": 1,
            }
        }
    });
    let previous = json!({
        "book_id": BOOK_ID,
        "owner_user_id": "owner-user",
        "members": {
            "owner-user": {
                "name": "所有者",
                "role": ROLE_OWNER,
                "status": MEMBER_ACTIVE,
                "added_at_rev": 1,
                "devices": {
                    "device-owner": {
                        "public_key": public,
                        "status": DEVICE_ACTIVE,
                        "added_at_rev": 1,
                    }
                }
            },
            "member-user": member,
        },
        "epochs": {
            "1": {
                "key_id": "key-1",
                "wrapped_key": "wrapped",
                "key_commitment": "commitment",
            }
        },
    });
    let mut added = previous.clone();
    added["members"]["member-user"]["devices"]["device-member-2"] = json!({
        "public_key": public,
        "status": DEVICE_ACTIVE,
        "added_at_rev": 2,
    });
    assert!(
        check_member_device_revision(&previous, &added, "member-user", "device-member", 2)
            .is_ok()
    );

    // The same revision may not escalate its own role...
    let mut role = added.clone();
    role["members"]["member-user"]["role"] = json!(ROLE_OWNER);
    assert!(
        check_member_device_revision(&previous, &role, "member-user", "device-member", 2)
            .is_err()
    );
    // ...rename itself...
    let mut name = added.clone();
    name["members"]["member-user"]["name"] = json!("新名字");
    assert!(
        check_member_device_revision(&previous, &name, "member-user", "device-member", 2)
            .is_err()
    );
    // ...touch another member...
    let mut other = added.clone();
    other["members"]["owner-user"]["devices"]["device-owner"]["status"] = json!("replaced");
    assert!(
        check_member_device_revision(&previous, &other, "member-user", "device-member", 2)
            .is_err()
    );
    // ...add a member...
    let mut membership = added.clone();
    membership["members"]["third-user"] = member.clone();
    assert!(
        check_member_device_revision(&previous, &membership, "member-user", "device-member", 2)
            .is_err()
    );
    // ...or rotate the epoch keys.
    let mut epochs = added.clone();
    epochs["epochs"] = json!({});
    assert!(
        check_member_device_revision(&previous, &epochs, "member-user", "device-member", 2)
            .is_err()
    );
    // A new device must be active, valid and tagged with this revision.
    let mut invalid = added.clone();
    invalid["members"]["member-user"]["devices"]["device-member-2"]["public_key"] =
        json!("not-base64");
    assert!(
        check_member_device_revision(&previous, &invalid, "member-user", "device-member", 2)
            .is_err()
    );
    let mut stale = added.clone();
    stale["members"]["member-user"]["devices"]["device-member-2"]["added_at_rev"] = json!(1);
    assert!(
        check_member_device_revision(&previous, &stale, "member-user", "device-member", 2)
            .is_err()
    );
    // Only an active editor or viewer device may sign.
    assert!(
        check_member_device_revision(&previous, &added, "owner-user", "device-owner", 2)
            .is_err()
    );
    assert!(
        check_member_device_revision(&previous, &added, "member-user", "unknown-device", 2)
            .is_err()
    );
}

#[test]
fn viewers_cannot_write_in_a_shared_book() {
    let (mut owner, mut viewer) = join_member(ROLE_VIEWER);
    owner
        .dispatch(&command("cmd-viewer-open", opening_payload(50)))
        .unwrap();
    sync_both(&mut owner, &mut viewer);
    assert_eq!(viewer.snapshot().unwrap().totals.net_worth_minor, 50);
    assert!(
        viewer
            .dispatch(&command("cmd-viewer-write", opening_payload(1)))
            .is_err()
    );
    assert!(viewer.add_local_member("不能", ROLE_EDITOR).is_err());
}

#[test]
fn two_devices_materialize_the_same_occurrences_without_duplicates() {
    let (mut owner, mut sibling) = paired_stores();
    owner
        .dispatch_quiet(&command(
            "salary",
            plan_payload("2026-01-01", "monthly", true),
        ))
        .unwrap();
    sync_both(&mut owner, &mut sibling);
    let materialize = |items: Value| {
        json!({
            "type": "materialize_occurrences",
            "plan_id": "plan-salary",
            "plan_rev": 1,
            "items": items,
        })
    };
    // Both devices were offline: each catches up on its own.
    owner
        .dispatch_quiet(&command(
            "mat-owner",
            materialize(json!([
                {"scheduled_on": "2026-01-01", "action": "post"},
                {"scheduled_on": "2026-02-01", "action": "post"},
            ])),
        ))
        .unwrap();
    sibling
        .dispatch_quiet(&command_with(
            BOOK_ID,
            "device-b",
            "mat-sibling",
            materialize(json!([
                {"scheduled_on": "2026-01-01", "action": "post"},
                {"scheduled_on": "2026-02-01", "action": "skip"},
            ])),
        ))
        .unwrap();
    sync_both(&mut owner, &mut sibling);
    for store in [&owner, &sibling] {
        let snapshot = store.snapshot().unwrap();
        let planned = snapshot
            .transactions
            .iter()
            .filter(|transaction| transaction.plan_id == "plan-salary")
            .count();
        assert_eq!(planned, 2);
        assert_eq!(snapshot.totals.net_worth_minor, 200);
        assert_eq!(snapshot.plans[0].posted_count, 2);
        assert_eq!(snapshot.plans[0].conflict_count, 1);
    }
}

/// Devices that sync a broker on their own name the same change alike.
#[test]
fn a_position_aligned_on_two_devices_counts_once() {
    let (mut owner, mut sibling) = paired_stores();
    for (id, payload) in [
        ("inv", json!({"type": "create_account", "name": "Broker", "kind": "investment", "subtype": "investment", "currency": "CNY"})),
        ("aapl", json!({"type": "create_instrument", "ticker": "AAPL", "mic": "XNAS", "instrument_type": "stock", "currency": "CNY"})),
    ] {
        owner.dispatch_quiet(&command(id, payload)).unwrap();
    }
    sync_both(&mut owner, &mut sibling);
    let instrument_id = only_instrument(&owner).id;
    let align = json!({
        "type": "sync_position",
        "account_id": "acc-inv",
        "instrument_id": instrument_id,
        "target_quantity_scaled": 12 * QUANTITY_SCALE,
        "cost_price_scaled": 100 * QUANTITY_SCALE,
        "occurred_on": "2026-01-02",
    });
    owner.dispatch_quiet(&command("align-same", align.clone())).unwrap();
    sibling.dispatch_quiet(&command_with(BOOK_ID, "device-b", "align-same", align)).unwrap();
    sync_both(&mut owner, &mut sibling);
    for store in [&owner, &sibling] {
        let holdings = store.snapshot().unwrap().holdings;
        assert_eq!(holdings.len(), 1);
        assert_eq!(holdings[0].quantity_scaled, 12 * QUANTITY_SCALE);
    }
}

#[test]
fn a_thousand_mixed_operations_converge() {
    let (mut owner, mut sibling) = paired_stores();
    // Each side first makes the savings account its transfers use, then
    // writes 499 mixed commands, for 1000 commands in all.
    for (store, command_id, name) in [
        (&mut owner, "cmd-a-account", "储蓄 A"),
        (&mut sibling, "cmd-b-account", "储蓄 B"),
    ] {
        store
            .dispatch_quiet(&command(
                command_id,
                json!({
                    "type": "create_account",
                    "name": name,
                    "kind": "bank",
                    "subtype": "bank",
                    "currency": "CNY",
                }),
            ))
            .unwrap();
    }
    let owner_savings = "acc-cmd-a-account";
    let sibling_savings = "acc-cmd-b-account";
    for index in 0..499 {
        owner
            .dispatch_quiet(&command(
                &format!("cmd-a-{index}"),
                mixed_payload(index, 3, owner_savings),
            ))
            .unwrap();
        sibling
            .dispatch_quiet(&command(
                &format!("cmd-b-{index}"),
                mixed_payload(index, 5, sibling_savings),
            ))
            .unwrap();
    }
    sync_both(&mut owner, &mut sibling);
    let owner_snapshot = owner.snapshot().unwrap();
    let sibling_snapshot = sibling.snapshot().unwrap();
    assert_eq!(owner_snapshot.commands.len(), 1000);
    assert_eq!(sibling_snapshot.commands.len(), 1000);
    // 250 incomes and 199 expenses each (the other 50 are transfers):
    // owner 250×3−199, sibling 250×5−199.
    assert_eq!(owner_snapshot.totals.net_worth_minor, 1602);
    assert_eq!(sibling_snapshot.totals.net_worth_minor, 1602);
}

#[test]
fn a_new_book_with_the_days_rates_is_still_empty() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    run(
        &mut store,
        "cmd-rate",
        json!({
            "type": "set_fx_rate", "from_currency": "USD", "to_currency": "CNY",
            "rate_scaled": 700_000_000, "occurred_on": "2026-12-08",
        }),
    );
    assert!(!store.book_has_data());
    run(&mut store, "cmd-lunch", expense(1));
    assert!(store.book_has_data());
}

#[test]
fn paired_devices_exchange_only_what_is_new() {
    let (mut owner, mut sibling) = paired_stores();
    for index in 0..100 {
        run(&mut owner, &format!("cmd-{index}"), expense(1));
    }
    sync_both(&mut owner, &mut sibling);
    assert_same_book(&owner, &sibling);

    run(&mut sibling, "cmd-new", expense(5));
    let (reply, behind) = sibling.book_reply(&owner.book_pull().unwrap()).unwrap();
    assert!(!behind);
    let size = serde_json::to_vec(&reply).unwrap().len();
    let whole = sibling.book_update(&VersionVector::new()).unwrap().update.len();
    assert!(size * 3 < whole, "{size} bytes for one change of {whole}");
    assert!(owner.apply_book_reply(&reply).unwrap());
    assert_same_book(&owner, &sibling);
    assert!(!owner.apply_book_reply(&reply).unwrap());
}

#[test]
fn concurrent_edits_of_one_transaction_end_the_same_everywhere() {
    let (mut owner, mut sibling) = paired_stores();
    run(&mut owner, "cmd-lunch", expense(10));
    sync_both(&mut owner, &mut sibling);
    let edit = |amount: i64| {
        json!({
            "type": "update_transaction",
            "transaction_id": "tx-cmd-lunch",
            "amount_minor": amount,
        })
    };
    run(&mut owner, "cmd-a-before", expense(1));
    run(&mut owner, "cmd-a", edit(30));
    run(&mut sibling, "cmd-b", edit(40));
    sync_both(&mut owner, &mut sibling);
    assert_same_book(&owner, &sibling);
    let total = owner.snapshot().unwrap().totals.net_worth_minor;
    assert!(total == -31 || total == -41, "{total}");
}

#[test]
fn a_reversal_wins_over_a_concurrent_edit() {
    let (mut owner, mut sibling) = paired_stores();
    run(&mut owner, "cmd-lunch", expense(10));
    sync_both(&mut owner, &mut sibling);
    run(
        &mut owner,
        "cmd-reverse",
        json!({
            "type": "reverse_transaction",
            "transaction_id": "tx-cmd-lunch",
            "occurred_on": "2026-12-08",
        }),
    );
    run(
        &mut sibling,
        "cmd-edit",
        json!({
            "type": "update_transaction",
            "transaction_id": "tx-cmd-lunch",
            "amount_minor": 40,
            "category_id": "cat-transport",
        }),
    );
    sync_both(&mut owner, &mut sibling);
    assert_same_book(&owner, &sibling);
    assert_eq!(owner.snapshot().unwrap().totals.net_worth_minor, 0);
    // The two go on as before.
    run(&mut owner, "cmd-next", expense(3));
    run(&mut sibling, "cmd-next-too", expense(4));
    sync_both(&mut owner, &mut sibling);
    assert_same_book(&owner, &sibling);
    assert_eq!(sibling.snapshot().unwrap().totals.net_worth_minor, -7);
}

#[test]
fn a_refund_of_an_expense_reversed_meanwhile_is_reported() {
    let (mut owner, mut sibling) = paired_stores();
    run(&mut owner, "cmd-lunch", expense(10));
    sync_both(&mut owner, &mut sibling);
    run(
        &mut owner,
        "cmd-reverse",
        json!({
            "type": "reverse_transaction",
            "transaction_id": "tx-cmd-lunch",
            "occurred_on": "2026-12-08",
        }),
    );
    run(
        &mut sibling,
        "cmd-refund",
        json!({
            "type": "post_refund",
            "expense_id": "tx-cmd-lunch",
            "account_id": "acc-cash",
            "amount_minor": 4,
            "currency": "CNY",
            "occurred_on": "2026-12-08",
        }),
    );
    sync_both(&mut owner, &mut sibling);
    assert_same_book(&owner, &sibling);
    let issues = sibling.health_report().issues;
    assert!(issues.iter().any(|issue| issue.title == "退款或报销对应的支出已删除"), "{issues:?}");
}

#[test]
fn a_transaction_reversed_on_two_devices_is_reversed_once() {
    let (mut owner, mut sibling) = paired_stores();
    run(&mut owner, "cmd-lunch", expense(10));
    sync_both(&mut owner, &mut sibling);
    for (store, id) in [(&mut owner, "cmd-ra"), (&mut sibling, "cmd-rb")] {
        run(
            store,
            id,
            json!({
                "type": "reverse_transaction",
                "transaction_id": "tx-cmd-lunch",
                "occurred_on": "2026-12-08",
            }),
        );
    }
    sync_both(&mut owner, &mut sibling);
    assert_same_book(&owner, &sibling);
    let snapshot = owner.snapshot().unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 0);
    assert_eq!(snapshot.transactions.len(), 2);
}

#[test]
fn a_revoked_member_keeps_its_history_for_others() {
    let (mut owner, mut member) = join_member(ROLE_EDITOR);
    run(&mut member, "cmd-member", expense(7));
    sync_both(&mut owner, &mut member);
    let user = member.snapshot().unwrap().identity.user_id;
    owner.revoke_member(&user).unwrap();

    // A device that joins now starts from history the member wrote.
    let mut sibling = Store::new();
    sibling.seed_with_device("device-b", "第二台").unwrap();
    let device = sibling.device("device-b").unwrap();
    owner.pair_device(&PeerDevice::from(device)).unwrap();
    sibling.install_bootstrap(&owner.bootstrap_data().unwrap()).unwrap();
    assert_same_book(&owner, &sibling);
    assert_eq!(sibling.snapshot().unwrap().totals.net_worth_minor, -7);

    // What it writes from now on is refused.
    member.apply_acl_exchange(&owner.acl_exchange().unwrap()).unwrap();
    assert!(member.dispatch_quiet(&command("cmd-late", expense(9))).is_err());
    assert!(!member.can_write());
}

/// The update `from` would send, after `change` altered it.
fn altered(
    store: &mut Store,
    from: &Store,
    change: impl FnOnce(&mut BookUpdate),
) -> Result<bool, String> {
    let mut update = from.book_update(&store.signatures.version()).unwrap();
    change(&mut update);
    let before = store.book.oplog_vv();
    let result = store.apply_book_update(&update);
    if result.is_err() {
        assert_eq!(store.book.oplog_vv(), before, "a refused update left a trace");
    }
    result
}

#[test]
fn updates_reject_forgeries_and_viewers() {
    let (mut owner, mut sibling) = paired_stores();
    run(&mut owner, "cmd-1", expense(100));

    // Nothing signed, and signatures of something else.
    let refused = altered(&mut sibling, &owner, |update| update.signatures.clear());
    assert!(refused.unwrap_err().contains("not signed"));
    let mut other = owner.book.fork();
    other.set_peer_id(owner.book.peer_id()).unwrap();
    other.get_map(BOOK_ROOT).ensure_mergeable_map("tags").unwrap().insert("x", 1).unwrap();
    other.commit();
    let forged = other.export(ExportMode::updates(&sibling.book.oplog_vv())).unwrap();
    assert!(altered(&mut sibling, &owner, |update| update.update = forged).is_err());
    other = LoroDoc::new();
    other.get_map("elsewhere").insert("x", 1).unwrap();
    other.commit();
    let stray = other.export(ExportMode::all_updates()).unwrap();
    assert!(altered(&mut sibling, &owner, |update| update.update = stray).is_err());

    // A device's own key does not let it write outside the rules.
    let honest = (owner.book.fork(), owner.signatures.clone());
    let rev = owner.verify_acl().unwrap().rev;
    let cheats: [(&str, fn(&LoroMap)); 4] = [
        ("outside", |_| {}),
        ("removes part", |book| book.delete("postings").unwrap()),
        ("cannot be changed", |book| {
            let commands = book.ensure_mergeable_map("commands").unwrap();
            commands.delete("cmd-1").unwrap();
        }),
        ("signature is invalid", |book| {
            let commands = book.ensure_mergeable_map("commands").unwrap();
            let mut record =
                serde_json::to_value(commands.get("cmd-1").unwrap().get_deep_value()).unwrap();
            record["payload"]["amount_minor"] = json!(1);
            commands.insert("cmd-1", record).unwrap();
        }),
    ];
    for (reason, cheat) in cheats {
        owner.book = honest.0.fork();
        owner.signatures = honest.1.clone();
        if reason == "outside" {
            owner.book.get_map("elsewhere").insert("x", 1).unwrap();
        }
        cheat(&owner.book.get_map(BOOK_ROOT));
        owner.sign_history(rev).unwrap();
        let refused = altered(&mut sibling, &owner, |_| {}).unwrap_err();
        assert!(refused.contains(reason), "{reason}: {refused}");
    }
    owner.book = honest.0;
    owner.signatures = honest.1;
    assert!(altered(&mut sibling, &owner, |_| {}).unwrap());
    assert_same_book(&owner, &sibling);

    // A viewer can sign, but no peer accepts what it wrote.
    let (mut owner, mut viewer) = join_member(ROLE_VIEWER);
    assert!(viewer.dispatch_quiet(&command("cmd-v", expense(5))).is_err());
    viewer.book.get_map(BOOK_ROOT).ensure_mergeable_map("tags").unwrap().insert("x", 1).unwrap();
    viewer.sign_history(viewer.verify_acl().unwrap().rev).unwrap();
    assert!(altered(&mut owner, &viewer, |_| {}).unwrap_err().contains("viewer"));
}

#[test]
fn acl_conflicts_are_rejected_and_extensions_apply() {
    let (mut owner, mut sibling) = paired_stores();
    owner.add_local_member("编辑者", ROLE_EDITOR).unwrap();
    assert!(
        sibling
            .apply_acl_exchange(&owner.acl_exchange().unwrap())
            .unwrap()
    );
    assert_eq!(sibling.snapshot().unwrap().acl.rev, 3);

    // Both branches advance from the same revision: neither may win.
    owner.add_local_member("甲", ROLE_VIEWER).unwrap();
    sibling.add_local_member("乙", ROLE_VIEWER).unwrap();
    assert!(
        sibling
            .apply_acl_exchange(&owner.acl_exchange().unwrap())
            .unwrap_err()
            .contains("conflict")
    );
}
