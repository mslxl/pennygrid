use super::*;

#[test]
fn first_launch_creates_a_device_key_and_a_24_word_recovery_code() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let snapshot = store.snapshot().unwrap();

    assert!(snapshot.identity.user_id.starts_with("user-"));
    assert_eq!(snapshot.device_id, snapshot.identity.device_id);
    assert_eq!(snapshot.identity.devices.len(), 1);
    let device = &snapshot.identity.devices[0];
    assert_eq!(device.id, snapshot.identity.device_id);
    assert_eq!(device.status, DEVICE_ACTIVE);
    assert_eq!(base64_decode(&device.public_key).unwrap().len(), 65);
    assert_eq!(
        snapshot.identity.recovery_phrase.split_whitespace().count(),
        24
    );
    assert!(!snapshot.identity.recovery_confirmed);
}

#[test]
fn rejects_unsigned_forged_and_tampered_commands() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let unsigned = command("cmd-security-1", opening_payload(100));
    assert!(store.execute_signed(&unsigned).is_err());

    let signed = store.sign(&unsigned).unwrap();
    let mut forged: Value = serde_json::from_str(&signed).unwrap();
    forged["signature"] = json!(base64_encode(&[0u8; 64]));
    assert!(store.execute_signed(&forged.to_string()).is_err());

    let mut tampered: Value = serde_json::from_str(&signed).unwrap();
    tampered["payload"]["amount_minor"] = json!(999_999);
    assert!(store.execute_signed(&tampered.to_string()).is_err());

    let mut unknown_device: Value = serde_json::from_str(&signed).unwrap();
    unknown_device["device_id"] = json!("device-unknown");
    assert!(store.execute_signed(&unknown_device.to_string()).is_err());

    let snapshot = store.execute_signed(&signed).unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 100);
}

#[test]
fn rejects_replayed_and_cross_book_commands() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let signed = store
        .sign(&command("cmd-replay-1", opening_payload(100)))
        .unwrap();
    store.execute_signed(&signed).unwrap();
    assert!(store.execute_signed(&signed).is_err());

    let cross_book = command_with("book-other", DEVICE_ID, "cmd-cross-1", opening_payload(200));
    let signed_cross_book = store.sign(&cross_book).unwrap();
    assert!(store.execute_signed(&signed_cross_book).is_err());
}

#[test]
fn recovery_keeps_the_user_and_retires_old_devices() {
    let mut store = Store::new();
    store.seed_for_test().unwrap();
    let before = store.snapshot().unwrap();
    let phrase = before.identity.recovery_phrase.clone();
    let old_device = before.identity.device_id.clone();

    let first = store
        .sign(&command("cmd-audit-1", opening_payload(100)))
        .unwrap();
    store.execute_signed(&first).unwrap();
    // Signed by the old device but not applied yet: after recovery this
    // must fail because the device is retired, not merely replayed.
    let stale = store
        .sign(&command("cmd-stale-1", opening_payload(50)))
        .unwrap();

    let confirmed = store.confirm_recovery().unwrap();
    assert!(confirmed.identity.recovery_confirmed);
    assert!(confirmed.identity.recovery_phrase.is_empty());

    let recovered = store.recover_identity(&phrase).unwrap();
    assert_eq!(recovered.identity.user_id, before.identity.user_id);
    assert_ne!(recovered.identity.device_id, old_device);
    assert!(recovered.identity.recovery_confirmed);
    assert!(recovered.identity.recovery_phrase.is_empty());
    assert_eq!(recovered.identity.devices.len(), 2);

    let old = recovered
        .identity
        .devices
        .iter()
        .find(|device| device.id == old_device)
        .unwrap();
    assert_eq!(old.status, DEVICE_REPLACED);
    assert_eq!(old.replaced_at, CREATED_AT);
    assert_eq!(old.last_command_at, "2026-12-07T00:00:00Z");
    let active = recovered
        .identity
        .devices
        .iter()
        .find(|device| device.id == recovered.identity.device_id)
        .unwrap();
    assert_eq!(active.status, DEVICE_ACTIVE);

    let audit = &recovered.commands[0];
    assert_eq!(audit.id, "cmd-audit-1");
    assert_eq!(audit.kind, "post_opening");
    assert_eq!(audit.device_id, old_device);
    assert_eq!(audit.issued_at, "2026-12-07T00:00:00Z");

    assert!(store.execute_signed(&stale).is_err());

    let next = command_with(
        BOOK_ID,
        &recovered.identity.device_id,
        "cmd-recovered-1",
        opening_payload(70),
    );
    let mut next: Value = serde_json::from_str(&next).unwrap();
    next["acl_rev"] = json!(store.verify_acl().unwrap().rev);
    let next = store.sign(&next.to_string()).unwrap();
    let snapshot = store.execute_signed(&next).unwrap();
    assert_eq!(snapshot.totals.net_worth_minor, 170);
    assert_eq!(snapshot.commands[0].device_id, recovered.identity.device_id);
}
