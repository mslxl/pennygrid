use super::*;

#[test]
fn allocation_targets_must_add_up_and_can_be_cleared() {
    let mut store = investment_store();
    let targets = |id: &str, list: Value| {
        command(
            id,
            json!({
                "type": "set_allocation_targets",
                "dimension": "type",
                "tolerance_bps": 300,
                "targets": list,
            }),
        )
    };
    assert!(store
        .dispatch(&targets("cmd-target-short", json!([{"id": "stock", "weight_bps": 9_000}])))
        .is_err());
    assert!(store
        .dispatch(&targets("cmd-target-unknown", json!([{"id": "house", "weight_bps": 10_000}])))
        .is_err());
    let set = store
        .dispatch(&targets(
            "cmd-target-set",
            json!([{"id": "stock", "weight_bps": 6_000}, {"id": "cash", "weight_bps": 4_000}]),
        ))
        .unwrap()
        .allocation_targets;
    assert_eq!(set.tolerance_bps, 300);
    assert_eq!(set.targets.len(), 2);
    let cleared = store.dispatch(&targets("cmd-target-clear", json!([]))).unwrap();
    assert!(cleared.allocation_targets.targets.is_empty());
}

#[test]
fn instruments_take_a_known_sector_and_region() {
    let mut store = investment_store();
    let id = only_instrument(&store).id;
    let class = |command_id: &str, sector: &str, region: &str| {
        command(
            command_id,
            json!({
                "type": "set_instrument_class", "instrument_id": id.as_str(),
                "sector": sector, "region": region,
            }),
        )
    };
    store.dispatch(&class("cmd-class", "technology", "us")).unwrap();
    assert!(store.dispatch(&class("cmd-class-unknown", "technology", "mars")).is_err());
    let item = only_instrument(&store);
    assert_eq!((item.sector.as_str(), item.region.as_str()), ("technology", "us"));
    store.dispatch(&class("cmd-class-clear", "", "")).unwrap();
    assert_eq!(only_instrument(&store).sector, "");
}
