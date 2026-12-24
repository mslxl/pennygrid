use super::*;

#[test]
fn books_live_side_by_side_and_round_trip() {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    ledger
        .dispatch(&command("cmd-main-open", opening_payload(100)))
        .unwrap();
    let travel = ledger.create_book("旅行").unwrap();
    assert_eq!(travel.books.len(), 2);
    assert_eq!(travel.totals.net_worth_minor, 0);
    assert_ne!(travel.book_id, BOOK_ID);
    let travel_id = travel.book_id.clone();
    ledger
        .dispatch(&command_with(
            &travel_id,
            DEVICE_ID,
            "cmd-travel-open",
            opening_payload(50),
        ))
        .unwrap();
    assert_eq!(ledger.snapshot().unwrap().totals.net_worth_minor, 50);

    let main = ledger.switch_book(BOOK_ID).unwrap();
    assert_eq!(main.totals.net_worth_minor, 100);
    assert!(
        main.books
            .iter()
            .any(|book| book.id == BOOK_ID && book.active)
    );
    assert!(main.books.iter().any(|book| book.id == travel_id));

    let exported = ledger.export().unwrap();
    assert!(exported.contains("\"schema\":3"));
    let mut restored = Ledger::new();
    restored.import(&exported).unwrap();
    assert_eq!(restored.snapshot().unwrap().books.len(), 2);
    assert_eq!(restored.snapshot().unwrap().totals.net_worth_minor, 100);
    let travel = restored.switch_book(&travel_id).unwrap();
    assert_eq!(travel.totals.net_worth_minor, 50);

}

/// Opens files as the app does, in the order given.
fn open_files(files: &[Vec<u8>]) -> Result<Ledger, String> {
    let mut ledger = Ledger::new();
    ledger.restore(None, &decode_files(files)?)?;
    ledger.stored = Some(ledger.versions());
    Ok(ledger)
}

fn write_next(ledger: &mut Ledger, whole: bool) -> Option<NextFile> {
    let file = ledger.next_file(whole).unwrap();
    ledger.file_written();
    file
}

#[test]
fn each_save_adds_a_small_file_and_any_order_opens() {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    for index in 0..100 {
        run(&mut ledger, &format!("cmd-{index}"), expense(1));
    }
    let first = write_next(&mut ledger, false).unwrap();
    assert!(first.whole && !first.replaces);
    assert!(write_next(&mut ledger, false).is_none());
    let mut files = vec![first.bytes];

    run(&mut ledger, "cmd-main", expense(5));
    // A write that failed is made up for by the next one.
    ledger.next_file(false).unwrap().unwrap();
    let next = write_next(&mut ledger, false).unwrap();
    assert!(!next.whole);
    assert!(next.bytes.len() * 3 < files[0].len(), "{} bytes", next.bytes.len());
    files.push(next.bytes);
    let travel_id = ledger.create_book("旅行").unwrap().book_id;
    ledger
        .dispatch(&command_with(&travel_id, DEVICE_ID, "cmd-travel", opening_payload(50)))
        .unwrap();
    files.push(write_next(&mut ledger, false).unwrap().bytes);
    ledger.rotate_epoch().unwrap();
    run_in(&mut ledger, &travel_id, "cmd-travel-2", expense(8));
    files.push(write_next(&mut ledger, false).unwrap().bytes);

    for _ in 0..files.len() {
        files.rotate_left(1);
        let mut opened = open_files(&files).unwrap();
        assert_eq!(opened.versions(), ledger.versions());
        assert_eq!(opened.snapshot().unwrap().totals.net_worth_minor, 42);
        let main = opened.switch_book(BOOK_ID).unwrap();
        assert_eq!(main.totals.net_worth_minor, -105);
    }

    // One file with everything opens on its own; a missing, cut or changed
    // file is an error, not an older ledger.
    let whole = write_next(&mut ledger, true).unwrap();
    assert!(whole.whole && !whole.replaces);
    assert_eq!(open_files(&[whole.bytes.clone()]).unwrap().versions(), ledger.versions());
    assert!(open_files(&files[1..]).is_err());
    for end in [0, 7, 30, whole.bytes.len() / 2, whole.bytes.len() - 1] {
        assert!(open_files(&[whole.bytes[..end].to_vec()]).is_err());
    }
    let mut changed = ledger.saved(None).unwrap();
    changed.books[0].ciphertext[0] ^= 1;
    assert!(ledger.merge(&[changed]).is_err());

    // A deleted book is not left behind in an older file.
    ledger.delete_local_book(&travel_id).unwrap();
    let after = write_next(&mut ledger, false).unwrap();
    assert!(after.whole && after.replaces);
    assert_eq!(open_files(&[after.bytes]).unwrap().snapshot().unwrap().books.len(), 1);
}

fn run_in(ledger: &mut Ledger, book_id: &str, id: &str, payload: Value) {
    ledger.with_book(book_id, |store| {
        store.dispatch_quiet(&command_with(book_id, DEVICE_ID, id, payload))
    })
    .unwrap();
}

#[test]
fn two_windows_add_files_without_losing_each_other() {
    let mut one = Ledger::new();
    one.seed_for_test().unwrap();
    run(&mut one, "cmd-lunch", expense(10));
    let first = write_next(&mut one, false).unwrap().bytes;
    let mut two = open_files(&[first.clone()]).unwrap();
    run(&mut one, "cmd-one", expense(1));
    run(&mut two, "cmd-two", expense(2));
    let from_one = write_next(&mut one, false).unwrap().bytes;
    let from_two = write_next(&mut two, false).unwrap().bytes;
    one.merge(&decode_files(&[from_two.clone()]).unwrap()).unwrap();
    two.merge(&decode_files(&[from_one.clone()]).unwrap()).unwrap();
    // Neither writes the other's change again.
    assert!(one.next_file(false).unwrap().is_none());
    assert_same_book(&one, &two);
    let opened = open_files(&[from_two, first, from_one]).unwrap();
    assert_same_book(&opened, &one);
    assert_eq!(opened.snapshot().unwrap().totals.net_worth_minor, -13);
}

#[test]
fn cross_book_transfer_posts_two_linked_legs() {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    ledger
        .dispatch(&command("cmd-cross-open", opening_payload(100)))
        .unwrap();
    let travel = ledger.create_book("旅行").unwrap();
    let travel_id = travel.book_id.clone();
    ledger.switch_book(BOOK_ID).unwrap();

    let snapshot = ledger
        .post_cross_book_transfer(
            "acc-cash",
            &travel_id,
            "acc-cash",
            30,
            "CNY",
            "CNY",
            0,
            "2026-12-08",
            "旅行",
        )
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 70);
    assert!(snapshot.orphans.is_empty());
    let leg = snapshot
        .transactions
        .iter()
        .find(|transaction| !transaction.cross_book_group_id.is_empty())
        .unwrap();
    assert_eq!(leg.peer_book_id, travel_id);
    assert_eq!(leg.amount_minor, 30);

    let travel_snapshot = ledger.switch_book(&travel_id).unwrap();
    assert_eq!(travel_snapshot.totals.net_worth_minor, 30);
    assert!(travel_snapshot.orphans.is_empty());
    assert!(
        !travel_snapshot
            .accounts
            .iter()
            .any(|account| account.kind == "clearing")
    );
    let target_leg = travel_snapshot
        .transactions
        .iter()
        .find(|transaction| !transaction.cross_book_group_id.is_empty())
        .unwrap();
    assert_eq!(target_leg.peer_book_id, BOOK_ID);

    ledger.switch_book(BOOK_ID).unwrap();
    ledger
        .dispatch(&command_with(
            BOOK_ID,
            DEVICE_ID,
            "cmd-orphan",
            json!({
                "type": "post_cross_book_transfer",
                "group_id": "group-orphan",
                "peer_book_id": "book-gone",
                "account_id": "acc-cash",
                "amount_minor": 5,
                "currency": "CNY",
                "occurred_on": "2026-12-08",
                "direction": "out",
                "description": "孤儿",
            }),
        ))
        .unwrap();
    let orphaned = ledger.snapshot().unwrap();
    assert_eq!(orphaned.totals.net_worth_minor, 65);
    assert_eq!(orphaned.orphans.len(), 1);
    assert_eq!(orphaned.orphans[0].transaction_id, "tx-cmd-orphan");

    let repaired = ledger.repair_cross_book_transfer("tx-cmd-orphan").unwrap();
    assert!(repaired.orphans.is_empty());
    assert_eq!(repaired.totals.net_worth_minor, 70);
}

#[test]
fn wealth_export_round_trips_and_stays_ciphertext() {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    ledger
        .dispatch(&command(
            "cmd-opening-export",
            json!({
                "type": "post_opening",
                "account_id": "acc-cash",
                "amount_minor": 1_234_567,
                "currency": "CNY",
                "occurred_on": "2026-12-07",
                "description": "期初余额",
            }),
        ))
        .unwrap();
    let package = ledger.export_wealth("correct horse").unwrap();
    assert!(package.contains("\"format\":\"wealth-export-v1\""));
    assert!(!package.contains("1234567"));
    assert!(!package.contains("期初余额"));
    assert!(!package.contains("root_secret"));

    let mut restored = Ledger::new();
    restored.seed_for_test().unwrap();
    let snapshot = restored
        .import_wealth("correct horse", "", &package)
        .unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 1_234_567);
    assert_eq!(snapshot.transactions.len(), 1);
    assert!(restored
        .import_wealth("wrong horse", "", &package)
        .is_err());
    assert!(restored.import_wealth("", "", &package).is_err());
    assert!(restored
        .import_wealth("correct horse", "", "{\"format\":\"other\"}")
        .is_err());
}

#[test]
fn wealth_export_opens_with_the_recovery_code() {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    ledger
        .dispatch(&command("cmd-opening-seed", opening_payload(42_000)))
        .unwrap();
    let phrase = read_identity(&ledger.active.profile).recovery_phrase;
    assert_eq!(phrase.split_whitespace().count(), 24);
    let package = ledger.export_wealth("").unwrap();
    assert!(!package.contains(&phrase));
    assert!(package.contains("\"passphrase\":\"\""));

    let mut restored = Ledger::new();
    restored.seed_for_test().unwrap();
    let snapshot = restored.import_wealth("", &phrase, &package).unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 42_000);
}

/// Another device refuses history that carries no signature.
#[test]
fn localized_starter_names_are_signed() {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    let book = ledger.book.get_map(BOOK_ROOT);
    account_map(&book, "acc-cash").unwrap().insert("name", CASH_NAMES[1]).unwrap();
    ledger.sign_rest().unwrap();
    assert!(ledger.localize_starter_names().unwrap());
    assert_eq!(ledger.signatures.version(), ledger.book.oplog_vv());

    // A book others have too keeps its names.
    ledger.add_local_member("张三", ROLE_EDITOR).unwrap();
    let book = ledger.book.get_map(BOOK_ROOT);
    account_map(&book, "acc-cash").unwrap().insert("name", CASH_NAMES[1]).unwrap();
    ledger.sign_rest().unwrap();
    assert!(!ledger.localize_starter_names().unwrap());
}

#[test]
fn owner_transfer_demotes_the_old_owner_and_rotates_the_epoch() {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    let added = ledger.add_local_member("张三", ROLE_EDITOR).unwrap();
    let epoch = added.acl.epoch;
    let target = added
        .acl
        .members
        .iter()
        .find(|member| member.role == ROLE_EDITOR)
        .unwrap()
        .user_id
        .clone();
    let snapshot = ledger.transfer_owner(&target, ROLE_EDITOR).unwrap();
    assert_eq!(snapshot.acl.owner_user_id, target);
    assert_eq!(snapshot.acl.epoch, epoch + 1);
    assert_eq!(snapshot.acl.role, ROLE_EDITOR);

    let error = ledger.add_local_member("李四", ROLE_VIEWER).unwrap_err();
    assert!(error.contains("owner"));
    // The old owner is no longer allowed to manage the ACL at all.
    assert!(ledger.transfer_owner(&target, "nonsense").is_err());
}

#[test]
fn deleting_a_local_copy_switches_books_and_owner_delete_needs_the_name() {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    let created = ledger.create_book("第二本").unwrap();
    assert_eq!(created.books.len(), 2);
    let second = created.book_id.clone();
    let snapshot = ledger.delete_local_book(&second).unwrap();
    assert_eq!(snapshot.books.len(), 1);
    assert_ne!(snapshot.book_id, second);

    let wrong = ledger
        .delete_book(&snapshot.book_id, "另一个名字")
        .unwrap_err();
    assert!(wrong.contains("名称"));
    let receipt = ledger
        .delete_book(&snapshot.book_id, &snapshot.book_name)
        .unwrap();
    assert!(receipt.tombstone.contains("\"deleted_at_rev\""));
    assert_eq!(receipt.snapshot.book_name, "新的账本");
    assert_eq!(receipt.snapshot.books.len(), 1);
}

#[test]
fn a_signed_leave_request_lets_the_owner_revoke_the_member() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let added = store.add_local_member("张三", ROLE_EDITOR).unwrap();
    let member_user = added
        .acl
        .members
        .iter()
        .find(|member| member.role == ROLE_EDITOR)
        .unwrap()
        .user_id
        .clone();
    let member_device = added
        .acl
        .members
        .iter()
        .find(|member| member.user_id == member_user)
        .and_then(|member| member.devices.first())
        .unwrap()
        .id
        .clone();
    store.switch_device(&member_device).unwrap();
    let active = store.active_device().unwrap();
    let signature = crypto::sign_bytes(
        &base64_decode(&active.secret_key.unwrap()).unwrap(),
        leave_request_bytes(BOOK_ID, &member_user, &member_device, CREATED_AT).as_bytes(),
    )
    .unwrap();
    store.switch_device(DEVICE_ID).unwrap();
    let request = json!({
        "kind": "leave_book",
        "book_id": BOOK_ID,
        "user_id": member_user,
        "device_id": member_device,
        "created_at": CREATED_AT,
        "signature": signature,
    })
    .to_string();
    let snapshot = store.accept_leave_request(&request).unwrap();
    let member = snapshot
        .acl
        .members
        .iter()
        .find(|member| member.user_id == member_user)
        .unwrap();
    assert_eq!(member.status, MEMBER_REVOKED);
    assert!(snapshot.acl.epoch >= 2);
    assert!(store.accept_leave_request(&request).is_err());
}

#[test]
fn destroying_a_profile_needs_its_books_to_be_personal_and_empty() {
    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    ledger
        .dispatch(&command("cmd-opening-destroy", opening_payload(100)))
        .unwrap();
    assert!(ledger.destroy_profile().is_err());

    let mut empty = Ledger::new();
    empty.seed_for_test().unwrap();
    let before = empty.snapshot().unwrap().identity.user_id;
    let after = empty.destroy_profile().unwrap();
    assert_ne!(after.identity.user_id, before);
    assert_eq!(after.books.len(), 1);
    assert_eq!(after.totals.net_worth_minor, 0);
}
