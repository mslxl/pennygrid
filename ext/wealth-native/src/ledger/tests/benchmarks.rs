use super::*;

fn fill_benchmark_transactions(ledger: &mut Ledger, count: usize) {
    let book = ledger.active.book.get_map(BOOK_ROOT);
    let transactions = book.ensure_mergeable_map("transactions").unwrap();
    let postings = book.ensure_mergeable_map("postings").unwrap();
    for index in 0..count {
        let id = format!("tx-bench-{index:06}");
        let transaction = transactions.ensure_mergeable_map(&id).unwrap();
        for (key, value) in [
            ("primitive", "expense"),
            ("occurred_on", "2026-12-07"),
            ("description", "基准流水"),
            ("status", "posted"),
        ] {
            transaction.insert(key, value).unwrap();
        }
        insert_posting(&postings, &id, "-1", "account", "acc-cash", "CNY", -100).unwrap();
        insert_posting(&postings, &id, "-2", "category", "cat-food", "CNY", 100).unwrap();
    }
    ledger.active.book.commit();
}

#[test]
#[ignore = "release-mode performance gate"]
fn benchmark_cold_start_with_fifty_thousand_transactions() {
    let mut source = Ledger::new();
    source.seed_for_test().unwrap();
    fill_benchmark_transactions(&mut source, 50_000);
    let saved = source.export().unwrap();
    drop(source);

    let started = Instant::now();
    let mut fresh = Ledger::new();
    fresh.import(&saved).unwrap();
    let snapshot = fresh.snapshot().unwrap();
    let elapsed = started.elapsed();
    println!(
        "cold start with 50k transactions: {:.3}s ({} rows)",
        elapsed.as_secs_f64(),
        snapshot.transactions.len()
    );
    assert_eq!(snapshot.transactions.len(), 50_000);
    assert_eq!(snapshot.totals.net_worth_minor, -5_000_000);
    assert!(
        elapsed <= Duration::from_secs(3),
        "cold start took {elapsed:?}, target is 3s"
    );
}

#[test]
#[ignore = "release-mode performance gate"]
fn benchmark_import_preview_with_one_hundred_thousand_rows() {
    let mut items = Vec::with_capacity(100_000);
    for index in 0..100_000 {
        items.push(json!({
            "type": "支出",
            "date": "2026-12-07 08:00:00",
            "money": "10.00",
            "currency": "CNY",
            "asset": "现金",
            "category": "餐饮",
            "remark": format!("导入行 {index}"),
        }));
    }
    let raw = serde_json::to_vec(&items).unwrap();
    drop(items);

    let mut ledger = Ledger::new();
    ledger.seed_for_test().unwrap();
    let started = Instant::now();
    let preview = begin_import(
        &mut ledger,
        "benchmark-100k.json",
        raw,
        "{}",
        "net",
        BOOK_ID,
        "",
    )
    .unwrap();
    let elapsed = started.elapsed();
    println!(
        "100k-row import preview: {:.3}s ({} rows)",
        elapsed.as_secs_f64(),
        preview.total_rows
    );
    assert_eq!(preview.total_rows, 100_000);
    assert!(
        elapsed <= Duration::from_secs(3),
        "100k import preview took {elapsed:?}, target is 3s"
    );
    clear_import_batches();
}

#[test]
#[ignore = "release-mode performance gate"]
fn benchmark_sync_of_one_thousand_operations() {
    let (mut owner, mut sibling) = paired_stores();
    for (store, command_id, name) in [
        (&mut owner, "cmd-perf-a-account", "储蓄 A"),
        (&mut sibling, "cmd-perf-b-account", "储蓄 B"),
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
    let owner_savings = "acc-cmd-perf-a-account";
    let sibling_savings = "acc-cmd-perf-b-account";
    for index in 0..499 {
        owner
            .dispatch_quiet(&command(
                &format!("cmd-perf-a-{index}"),
                mixed_payload(index, 3, owner_savings),
            ))
            .unwrap();
        sibling
            .dispatch_quiet(&command(
                &format!("cmd-perf-b-{index}"),
                mixed_payload(index, 5, sibling_savings),
            ))
            .unwrap();
    }

    let started = Instant::now();
    let applied = sync_both(&mut owner, &mut sibling);
    let elapsed = started.elapsed();
    println!(
        "sync of {applied} operations: {:.3}s",
        elapsed.as_secs_f64()
    );
    assert_eq!(applied, 1_000);
    assert!(
        elapsed <= Duration::from_secs(5),
        "1000-operation sync took {elapsed:?}, target is 5s"
    );
}
