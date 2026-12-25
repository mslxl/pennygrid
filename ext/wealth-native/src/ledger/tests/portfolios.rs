use super::*;

#[test]
fn a_portfolio_returns_what_its_accounts_do() {
    let mut store = investment_store();
    let account = "acc-cmd-inv-account";
    opening(&mut store, "cmd-core-cash", account, 100_000, "CNY");
    let save = |id: &str, accounts: Value| {
        command(id, json!({"type": "create_portfolio", "name": "Core", "account_ids": accounts}))
    };
    assert!(store.dispatch(&save("empty", json!([]))).is_err());
    assert!(store.dispatch(&save("cash", json!(["acc-cash"]))).is_err());
    assert!(store.snapshot().unwrap().portfolios.is_empty());
    let saved = store.dispatch(&save("core", json!([account]))).unwrap();
    assert_eq!(saved.portfolios[0].account_ids, [account]);
    assert_eq!(
        store.return_history("portfolio-core").unwrap(),
        store.return_history(account).unwrap()
    );
    assert!(!store.return_history(account).unwrap().is_empty());
    let deleted = store
        .dispatch(&command("drop", json!({"type": "delete_portfolio", "portfolio_id": "portfolio-core"})))
        .unwrap();
    assert!(deleted.portfolios.is_empty());
}
