//! Portfolios: investment accounts looked at together. An account may be in
//! several; a portfolio changes no balance.

use super::*;

fn write_portfolio(
    book: &LoroMap,
    portfolio: &LoroMap,
    name: &str,
    account_ids: &[String],
) -> Result<(), String> {
    let name = checked_name(name)?;
    let ids: BTreeSet<&str> = account_ids.iter().map(String::as_str).collect();
    if ids.is_empty() {
        return Err("a portfolio needs an account".into());
    }
    for id in &ids {
        if map_string(&account_map(book, id)?, "kind").as_deref() != Some("investment") {
            return Err("a portfolio holds investment accounts only".into());
        }
    }
    let ids = serde_json::to_string(&ids).map_err(|error| error.to_string())?;
    portfolio.insert("name", name).map_err(|error| error.to_string())?;
    portfolio
        .insert("account_ids", ids)
        .map_err(|error| error.to_string())
}

pub(super) fn create_portfolio(
    book: &LoroMap,
    command_id: &str,
    name: &str,
    account_ids: &[String],
) -> Result<(), String> {
    let portfolio = book
        .ensure_mergeable_map("portfolios")
        .and_then(|portfolios| portfolios.ensure_mergeable_map(&format!("portfolio-{command_id}")))
        .map_err(|error| error.to_string())?;
    write_portfolio(book, &portfolio, name, account_ids)
}

pub(super) fn update_portfolio(
    book: &LoroMap,
    portfolio_id: &str,
    name: &str,
    account_ids: &[String],
) -> Result<(), String> {
    let portfolio = book
        .get("portfolios")
        .and_then(ValueExt::map)
        .and_then(|portfolios| portfolios.get(portfolio_id))
        .and_then(ValueExt::map)
        .ok_or_else(|| format!("no portfolio {portfolio_id}"))?;
    write_portfolio(book, &portfolio, name, account_ids)
}

pub(super) fn delete_portfolio(book: &LoroMap, portfolio_id: &str) -> Result<(), String> {
    let portfolios = book
        .get("portfolios")
        .and_then(ValueExt::map)
        .ok_or("the book has no portfolios")?;
    if portfolios.get(portfolio_id).is_none() {
        return Err(format!("no portfolio {portfolio_id}"));
    }
    portfolios.delete(portfolio_id).map_err(|error| error.to_string())
}

pub(super) fn read_portfolios(book: &LoroMapValue) -> Vec<Portfolio> {
    let mut out: Vec<Portfolio> = book
        .get("portfolios")
        .and_then(LoroValue::as_map)
        .into_iter()
        .flat_map(|portfolios| portfolios.iter())
        .filter_map(|(id, value)| {
            let map = value.as_map()?;
            Some(Portfolio {
                id: id.clone(),
                name: string_of(Some(map), "name").unwrap_or_default(),
                account_ids: goal_id_list(map, "account_ids"),
            })
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.id.cmp(&b.id)));
    out
}
