//! Allocation targets, the benchmark, and an instrument's sector and region.

use super::*;

pub(super) fn set_benchmark(book: &LoroMap, instrument_id: &str) -> Result<(), String> {
    let instrument_id = instrument_id.trim();
    if !instrument_id.is_empty() {
        instrument_map(book, instrument_id)?;
    }
    let meta = book
        .ensure_mergeable_map("meta")
        .map_err(|error| error.to_string())?;
    meta.insert("benchmark_instrument_id", instrument_id)
        .map_err(|error| error.to_string())?;
    Ok(())
}

const SECTORS: &[&str] = &[
    "technology", "communication", "consumer_cyclical", "consumer_defensive", "healthcare",
    "financials", "industrials", "energy", "utilities", "materials", "real_estate", "diversified",
];
const REGIONS: &[&str] =
    &["us", "cn", "hk", "jp", "uk", "eu", "ca", "au", "sg", "emerging", "global"];

pub(super) fn set_instrument_class(
    book: &LoroMap,
    instrument_id: &str,
    sector: &str,
    region: &str,
) -> Result<(), String> {
    let instrument = instrument_map(book, instrument_id)?;
    for (key, value, known) in [("sector", sector, SECTORS), ("region", region, REGIONS)] {
        if !value.is_empty() && !known.contains(&value) {
            return Err(format!("unknown instrument {key} {value}"));
        }
        instrument.insert(key, value).map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// One target weight of `SetAllocationTargets`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct AllocationTargetInput {
    /// An instrument type or instrument id, or `cash`.
    pub(super) id: String,
    pub(super) weight_bps: i64,
}

#[derive(Serialize, Deserialize)]
struct StoredAllocation {
    dimension: String,
    tolerance_bps: i64,
    targets: Vec<AllocationTargetInput>,
}

/// The targets are one value, so two devices editing at once end with one
/// side's complete set rather than a mix that no longer adds up to 100%.
pub(super) fn set_allocation_targets(
    book: &LoroMap,
    dimension: &str,
    tolerance_bps: i64,
    targets: &[AllocationTargetInput],
) -> Result<(), String> {
    if !matches!(dimension, "type" | "instrument") {
        return Err("目标配置的维度只能是 type 或 instrument".into());
    }
    if !(0..=5_000).contains(&tolerance_bps) {
        return Err("允许偏离必须在 0% 到 50% 之间".into());
    }
    let mut seen = BTreeSet::new();
    let mut total = 0i64;
    for target in targets {
        if !(1..=10_000).contains(&target.weight_bps) {
            return Err("目标权重必须大于 0% 且不超过 100%".into());
        }
        if !seen.insert(target.id.as_str()) {
            return Err("目标配置里有重复的项目".into());
        }
        if target.id != "cash" {
            if dimension == "instrument" {
                instrument_map(book, &target.id)?;
            } else if !valid_instrument_type(&target.id) {
                return Err("目标配置里有未知的资产类型".into());
            }
        }
        total += target.weight_bps;
    }
    if !targets.is_empty() && total != 10_000 {
        return Err("目标权重合计必须是 100%".into());
    }
    let stored = serde_json::to_string(&StoredAllocation {
        dimension: dimension.into(),
        tolerance_bps,
        targets: targets.to_vec(),
    })
    .map_err(|error| error.to_string())?;
    book.ensure_mergeable_map("meta")
        .map_err(|error| error.to_string())?
        .insert("allocation_targets", stored)
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn read_allocation_targets(meta: Option<&LoroMapValue>) -> AllocationTargets {
    let stored = string_of(meta, "allocation_targets")
        .and_then(|raw| serde_json::from_str::<StoredAllocation>(&raw).ok())
        .unwrap_or(StoredAllocation {
            dimension: "type".into(),
            tolerance_bps: 500,
            targets: Vec::new(),
        });
    AllocationTargets {
        dimension: stored.dimension,
        tolerance_bps: stored.tolerance_bps,
        targets: stored
            .targets
            .into_iter()
            .map(|target| AllocationTarget {
                id: target.id,
                weight_bps: target.weight_bps,
            })
            .collect(),
    }
}
