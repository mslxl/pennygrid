use super::*;

#[test]
fn acl_revisions_are_signed_and_tamper_evident() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let seeded = store.snapshot().unwrap();
    assert_eq!(seeded.acl.rev, 1);
    assert_eq!(seeded.acl.role, ROLE_OWNER);
    assert_eq!(seeded.acl.epoch, 1);
    assert!(seeded.acl.key_id.starts_with("epoch-key-"));
    assert!(store.verify_acl().is_ok());

    let added = store.add_local_member("编辑者", ROLE_EDITOR).unwrap();
    assert_eq!(added.acl.rev, 2);
    assert_eq!(added.acl.members.len(), 2);

    // A forged revision signature fails even when the state hash matches.
    let mut forged = Store::new();
    forged.seed_for_test().unwrap();
    {
        let acl = forged.acl.get_map(ACL_ROOT);
        let revisions = acl.ensure_mergeable_map("revisions").unwrap();
        let mut first: Value = serde_json::from_value(
            serde_json::to_value(revisions.get("1").and_then(ValueExt::value).unwrap())
                .unwrap(),
        )
        .unwrap();
        first["signature"] = json!(base64_encode(&[0u8; 64]));
        revisions.insert("1", first).unwrap();
    }
    assert!(forged.verify_acl().is_err());

    // Changing signed ACL state without advancing a revision must fail.
    {
        let acl = store.acl.get_map(ACL_ROOT);
        let members = acl.ensure_mergeable_map("members").unwrap();
        let owner = members
            .ensure_mergeable_map(&added.acl.owner_user_id)
            .unwrap();
        owner.insert("role", ROLE_VIEWER).unwrap();
    }
    assert!(store.verify_acl().is_err());
    assert!(store.snapshot().is_err());
}

#[test]
fn commands_bind_to_the_acl_revision() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let old = store
        .sign(&command("cmd-before-acl", opening_payload(100)))
        .unwrap();
    store.add_local_member("编辑者", ROLE_EDITOR).unwrap();

    assert!(store.execute_signed(&old).is_err());

    let mut current: Value =
        serde_json::from_str(&command("cmd-after-acl", opening_payload(100))).unwrap();
    current["acl_rev"] = json!(store.verify_acl().unwrap().rev);
    let current = store.sign(&current.to_string()).unwrap();
    assert!(store.execute_signed(&current).is_ok());
}

#[test]
fn roles_limit_writes_and_acl_management() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let seeded = store.snapshot().unwrap();
    let owner_device = seeded.identity.device_id.clone();
    let owner_user = seeded.identity.user_id.clone();

    let added = store.add_local_member("编辑者", ROLE_EDITOR).unwrap();
    let editor_device = added
        .acl
        .members
        .iter()
        .find(|member| member.name == "编辑者")
        .and_then(|member| member.devices.first())
        .unwrap()
        .id
        .clone();

    store.switch_device(&editor_device).unwrap();
    let as_editor = store.snapshot().unwrap();
    assert_eq!(as_editor.acl.role, ROLE_EDITOR);
    let editor_user = added
        .acl
        .members
        .iter()
        .find(|member| member.name == "编辑者")
        .unwrap()
        .user_id
        .clone();
    assert_ne!(editor_user, owner_user);

    // An editor writes business data...
    let written = store
        .dispatch(&command("cmd-editor", opening_payload(100)))
        .unwrap();
    assert_eq!(written.totals.net_worth_minor, 100);
    // ...but cannot manage members or keys.
    assert!(store.add_local_member("另一个", ROLE_VIEWER).is_err());
    assert!(store.rotate_epoch().is_err());

    store.switch_device(&owner_device).unwrap();
    let added = store.add_local_member("只读", ROLE_VIEWER).unwrap();
    let viewer_device = added
        .acl
        .members
        .iter()
        .find(|member| member.name == "只读")
        .and_then(|member| member.devices.first())
        .unwrap()
        .id
        .clone();
    store.switch_device(&viewer_device).unwrap();
    let as_viewer = store.snapshot().unwrap();
    assert_eq!(as_viewer.acl.role, ROLE_VIEWER);
    assert_eq!(as_viewer.totals.net_worth_minor, 100);
    assert!(
        store
            .dispatch(&command("cmd-viewer", opening_payload(10)))
            .unwrap_err()
            .contains("viewer")
    );
    assert!(store.rotate_epoch().is_err());

    store.switch_device(&owner_device).unwrap();
    let rotated = store.rotate_epoch().unwrap();
    assert_eq!(rotated.acl.epoch, 2);
    assert_ne!(rotated.acl.key_id, as_viewer.acl.key_id);
}

#[test]
fn encrypted_export_hides_amounts_and_round_trips() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command("cmd-secret", opening_payload(1_234_567)))
        .unwrap();

    let exported = store.export().unwrap();
    assert!(exported.contains("\"schema\":2"));
    assert!(exported.contains("AES-256-GCM"));
    assert!(!exported.contains("12345.67"));
    assert!(!exported.contains("期初余额"));
    assert!(!exported.contains("post_opening"));

    let mut restored = Store::new();
    restored.import(&exported).unwrap();
    restored.ensure_default_categories().unwrap();
    restored.ensure_identity().unwrap();
    restored.ensure_acl().unwrap();
    let snapshot = restored.snapshot().unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 1_234_567);
}

#[test]
fn tampered_ciphertext_and_acl_are_rejected() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let exported = store.export().unwrap();

    let mut value: Value = serde_json::from_str(&exported).unwrap();
    let ciphertext = value["book"]["ciphertext"].as_str().unwrap().to_string();
    let mut bytes = base64_decode(&ciphertext).unwrap();
    bytes[0] ^= 1;
    value["book"]["ciphertext"] = json!(base64_encode(&bytes));
    let mut restored = Store::new();
    assert!(restored.import(&value.to_string()).is_err());

    // A signed ACL whose state was changed without a new revision fails
    // before the ciphertext is touched.
    let mut value: Value = serde_json::from_str(&exported).unwrap();
    let acl_bytes = base64_decode(value["acl"].as_str().unwrap()).unwrap();
    let acl_doc = LoroDoc::new();
    acl_doc.import(&acl_bytes).unwrap();
    {
        let acl = acl_doc.get_map(ACL_ROOT);
        let members = acl.ensure_mergeable_map("members").unwrap();
        let owner = members
            .ensure_mergeable_map(&store.snapshot().unwrap().acl.owner_user_id)
            .unwrap();
        owner.insert("name", "attacker").unwrap();
    }
    value["acl"] = json!(base64_encode(
        &acl_doc.export(ExportMode::Snapshot).unwrap()
    ));
    let mut restored = Store::new();
    assert!(restored.import(&value.to_string()).is_err());
}

#[test]
fn sync_package_shows_only_the_ciphertext_header() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command("cmd-package", opening_payload(12_300)))
        .unwrap();
    let package = store.sync_package().unwrap();
    let value: Value = serde_json::from_str(&package).unwrap();
    assert_eq!(value["book"]["alg"], "AES-256-GCM");
    assert_eq!(value["book"]["book_id"], BOOK_ID);
    assert!(value["book"]["ciphertext"].as_str().unwrap().len() > 32);
    assert_eq!(value["acl"]["rev"], 1);
    let owner = store.snapshot().unwrap().acl.owner_user_id;
    assert!(value["acl"]["members"].get(&owner).is_some());
    assert!(!package.contains("root_secret"));
    assert!(!package.contains("secret_key"));
    assert!(!package.contains("期初余额"));
    assert!(!package.contains("123.00"));
    assert!(!package.contains("post_opening"));
}

#[test]
fn epoch_rotation_keeps_old_ciphertext_readable() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command("cmd-before-rotate", opening_payload(500)))
        .unwrap();
    let before = store.export().unwrap();
    let old_key_id = store.snapshot().unwrap().acl.key_id;
    let rotated = store.rotate_epoch().unwrap();
    assert_eq!(rotated.acl.epoch, 2);
    assert_ne!(rotated.acl.key_id, old_key_id);
    assert!(!store.export().unwrap().contains(&old_key_id));

    let mut restored = Store::new();
    restored.import(&before).unwrap();
    restored.ensure_default_categories().unwrap();
    restored.ensure_identity().unwrap();
    restored.ensure_acl().unwrap();
    assert_eq!(restored.snapshot().unwrap().totals.net_worth_minor, 500);
}

#[test]
fn legacy_plaintext_acl_is_signed_and_encrypted_on_upgrade() {
    let mut legacy = Store::new();
    legacy.seed_for_test().unwrap();
    legacy
        .dispatch(&command("cmd-legacy", opening_payload(1_234_567)))
        .unwrap();
    let seeded = legacy.snapshot().unwrap();
    let profile = legacy.profile.export(ExportMode::Snapshot).unwrap();
    let book = legacy.book.export(ExportMode::Snapshot).unwrap();

    // The ticket-32 ACL had no revision chain, epoch keys or device
    // certificates. Rebuild that shape from the seeded identity.
    let acl_doc = LoroDoc::new();
    {
        let acl = acl_doc.get_map(ACL_ROOT);
        acl.insert("book_id", BOOK_ID).unwrap();
        acl.insert("rev", json!(1)).unwrap();
        acl.insert("prev_rev", json!(0)).unwrap();
        acl.insert("owner_user_id", seeded.acl.owner_user_id.as_str())
            .unwrap();
        acl.insert("updated_at", CREATED_AT).unwrap();
        let members = acl.ensure_mergeable_map("members").unwrap();
        let owner = members
            .ensure_mergeable_map(&seeded.acl.owner_user_id)
            .unwrap();
        owner.insert("role", ROLE_OWNER).unwrap();
        owner.insert("status", MEMBER_ACTIVE).unwrap();
    }
    let legacy_acl = acl_doc.export(ExportMode::Snapshot).unwrap();
    let raw = json!({
        "schema": 1,
        "profile": base64_encode(&profile),
        "book": base64_encode(&book),
        "acl": base64_encode(&legacy_acl),
    })
    .to_string();

    let mut upgraded = Store::new();
    upgraded.import(&raw).unwrap();
    upgraded.ensure_default_categories().unwrap();
    upgraded.ensure_identity().unwrap();
    upgraded.ensure_acl().unwrap();
    let snapshot = upgraded.snapshot().unwrap();
    assert_eq!(snapshot.acl.role, ROLE_OWNER);
    assert_eq!(snapshot.acl.rev, 1);
    assert_eq!(snapshot.acl.epoch, 1);
    assert_eq!(snapshot.totals.net_worth_minor, 1_234_567);

    let exported = upgraded.export().unwrap();
    assert!(exported.contains("\"schema\":2"));
    assert!(!exported.contains("12345.67"));
    let mut restored = Store::new();
    restored.import(&exported).unwrap();
    restored.ensure_default_categories().unwrap();
    restored.ensure_identity().unwrap();
    restored.ensure_acl().unwrap();
    assert_eq!(
        restored.snapshot().unwrap().totals.net_worth_minor,
        1_234_567
    );
}

#[test]
fn recovery_rejects_an_invalid_phrase() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    assert!(store.recover_identity("not a recovery code").is_err());
}

#[test]
fn recovery_rejects_another_users_phrase_on_a_nonempty_book() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    store
        .dispatch(&command("cmd-keep", opening_payload(100)))
        .unwrap();
    let before = store.snapshot().unwrap();

    let mut other = Store::new();
    other.seed_for_test().unwrap();
    let other_phrase = other.snapshot().unwrap().identity.recovery_phrase;

    assert!(store.recover_identity(&other_phrase).is_err());
    let after = store.snapshot().unwrap();
    assert_eq!(after.identity.user_id, before.identity.user_id);
    assert_eq!(after.totals.net_worth_minor, 100);
    assert_eq!(after.acl.role, ROLE_OWNER);
}

#[test]
fn revoking_a_member_rotates_the_epoch_and_denies_the_new_key() {
    let (mut owner, mut member) = join_member(ROLE_EDITOR);
    owner
        .record_invite_audit("invite_created", "member editor")
        .unwrap();
    let member_user = member.snapshot().unwrap().identity.user_id;
    let old_key = owner.snapshot().unwrap().acl.key_id;
    let revoked = owner.revoke_member(&member_user).unwrap();
    assert_eq!(revoked.acl.epoch, 2);
    assert_ne!(revoked.acl.key_id, old_key);
    assert!(revoked.acl.members.iter().any(|candidate| {
        candidate.user_id == member_user
            && candidate.status == MEMBER_REVOKED
            && candidate
                .devices
                .iter()
                .all(|device| device.status == DEVICE_REVOKED)
    }));
    assert!(
        revoked
            .audit
            .iter()
            .any(|entry| { entry.action == "member_revoked" && entry.target == member_user })
    );
    assert!(
        revoked
            .audit
            .iter()
            .any(|entry| entry.action == "epoch_rotated")
    );
    assert!(
        revoked
            .audit
            .iter()
            .any(|entry| entry.action == "invite_created")
    );

    member
        .apply_acl_exchange(&owner.acl_exchange().unwrap())
        .unwrap();
    assert_eq!(member.snapshot().unwrap().acl.role, "none");
    assert!(member.epoch_key(&old_key).is_ok());
    assert!(member.epoch_key(&revoked.acl.key_id).is_err());
    assert!(member.export().is_err());
}

#[test]
fn revoking_a_member_device_locks_it_out_of_the_next_epoch() {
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
    owner
        .apply_acl_exchange(&member.acl_exchange().unwrap())
        .unwrap();

    let revoked = owner.revoke_device("device-member-2").unwrap();
    assert_eq!(revoked.acl.epoch, 2);
    assert!(revoked.audit.iter().any(|entry| {
        entry.action == "device_revoked" && entry.target == "device-member-2"
    }));
    member
        .apply_acl_exchange(&owner.acl_exchange().unwrap())
        .unwrap();
    second
        .apply_acl_exchange(&owner.acl_exchange().unwrap())
        .unwrap();
    assert_eq!(second.snapshot().unwrap().acl.role, "none");
    let (epoch, key_id, key) = owner.current_epoch_key().unwrap();
    assert!(second.epoch_key(&key_id).is_err());
    // The remaining member device is still allowed; a paired session is
    // what hands it the new key.
    Store::write_profile_book_key(&member.profile, epoch, &key_id, &key).unwrap();
    assert!(member.epoch_key(&key_id).is_ok());
    assert!(second.epoch_key(&key_id).is_err());
    assert!(member.snapshot().unwrap().acl.role == ROLE_EDITOR);
}

#[test]
fn member_signed_audit_cannot_rewrite_history() {
    let previous = json!({
        "audit": {
            "2-1": {
                "rev": 2,
                "actor_user_id": "member-user",
                "action": "device_added",
                "target": "device-member",
            }
        }
    });
    let rewritten = json!({
        "audit": {
            "2-1": {
                "rev": 2,
                "actor_user_id": "member-user",
                "action": "member_revoked",
                "target": "device-member",
            }
        }
    });
    assert!(check_member_audit(&previous, &rewritten, "member-user", 3, &[]).is_err());
    assert!(check_member_audit(&previous, &previous, "member-user", 3, &[]).is_ok());
}
