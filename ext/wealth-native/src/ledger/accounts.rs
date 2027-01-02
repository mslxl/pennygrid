//! Accounts, their groups, currencies and balances.

use super::*;

/// The account of entries that name none. It takes part in entries like any
/// other, in every currency, but holds nothing: no list, balance or net worth
/// shows it.
pub(super) const ACC_NONE: &str = import::NO_ACCOUNT;
const ACC_CLEARING: &str = "acc-clearing";

/// The accounts every book has for its own use, by id, name and kind.
const INTERNAL_ACCOUNTS: &[(&str, &str, &str)] = &[
    (ACC_CLEARING, "跨账本清算", "clearing"),
    (ACC_NONE, "无账户", "none"),
];

pub(super) fn is_internal_account(id: &str) -> bool {
    INTERNAL_ACCOUNTS.iter().any(|(internal, _, _)| *internal == id)
}

pub(super) fn valid_account_kind(kind: &str) -> bool {
    matches!(
        kind,
        "cash"
            | "bank"
            | "credit"
            | "loan"
            | "investment"
            | "property"
            | "vehicle"
            | "collectible"
            | "receivable"
            | "payable"
            | "saving"
            | "wallet"
            | "prepaid"
            | "social"
            | "other"
    )
}

/// Separate balances depend on the product, even within a ledger kind.
pub(crate) fn supports_multi_currency(kind: &str, subtype: &str) -> bool {
    matches!(
        (kind, subtype),
        ("cash", "cash" | "funds-other")
            | ("bank", "bank")
            | ("saving", "saving")
            | ("wallet", "paypal")
            | ("credit", "credit" | "credit-other")
            | (
                "investment",
                "investment" | "fund" | "gold" | "futures" | "crypto" | "retirement" | "invest-other"
            )
    )
}

pub(super) fn account_supports_multi_currency(account: &LoroMap) -> bool {
    let kind = map_string(account, "kind").unwrap_or_default();
    let subtype = map_string(account, "subtype").unwrap_or_default();
    supports_multi_currency(&kind, &subtype)
        && (kind != "investment"
            || institution_supports_multi_currency(
                &map_string(account, "institution").unwrap_or_default(),
            ))
}

pub(super) fn check_posting_currency(book: &LoroMap, id: &str, code: &str) -> Result<(), String> {
    if id == ACC_NONE {
        return Ok(());
    }
    let account = account_map(book, id)?;
    let primary = map_string(&account, "primary_currency").unwrap_or_else(|| BASE_CURRENCY.into());
    if code == primary || account_supports_multi_currency(&account) {
        return Ok(());
    }
    Err(format!("this account settles in {primary}"))
}

pub(super) fn check_plan_currencies(book: &LoroMap, plan: &LoroMap) -> Result<(), String> {
    let currency = map_string(plan, "currency").unwrap_or_default();
    for field in ["account_id", "to_account_id"] {
        if let Some(id) = map_string(plan, field).filter(|id| !id.is_empty()) {
            check_posting_currency(book, &id, &currency)?;
        }
    }
    Ok(())
}

pub(super) fn require_account(book: &LoroMap, id: &str) -> Result<(), String> {
    let accounts = book
        .get("accounts")
        .and_then(ValueExt::map)
        .ok_or("the book has no accounts")?;
    if accounts.get(id).is_none() {
        return Err(format!("no account {id}"));
    }
    Ok(())
}

pub(super) fn require_group(book: &LoroMap, id: &str) -> Result<(), String> {
    let groups = book
        .get("account_groups")
        .and_then(ValueExt::map)
        .ok_or("the book has no account groups")?;
    if groups.get(id).is_none() {
        return Err(format!("no account group {id}"));
    }
    Ok(())
}

pub(super) fn account_map(book: &LoroMap, id: &str) -> Result<LoroMap, String> {
    let accounts = book
        .get("accounts")
        .and_then(ValueExt::map)
        .ok_or("the book has no accounts")?;
    accounts
        .get(id)
        .and_then(ValueExt::map)
        .ok_or_else(|| format!("no account {id}"))
}

/// Adds the accounts of `INTERNAL_ACCOUNTS` the book lacks. Whether it did.
pub(super) fn insert_internal_accounts(accounts: &LoroMap) -> Result<bool, String> {
    let mut added = false;
    for (id, name, kind) in INTERNAL_ACCOUNTS {
        if accounts.get(id).is_some() {
            continue;
        }
        added = true;
        let account = accounts
            .ensure_mergeable_map(id)
            .map_err(|error| error.to_string())?;
        for (key, value) in [
            ("name", json!(name)),
            ("kind", json!(kind)),
            ("primary_currency", json!(BASE_CURRENCY)),
            ("sort_order", json!(9999)),
            ("archived", json!(false)),
            ("hidden", json!(true)),
        ] {
            account.insert(key, value).map_err(|error| error.to_string())?;
        }
    }
    Ok(added)
}

/// What an account holds and how it pays, as `write_account_currencies` takes it.
pub(super) fn account_currency_settings(account: &LoroMap) -> AccountCurrencySettings {
    let text = |key: &str| map_string(account, key).unwrap_or_default();
    AccountCurrencySettings {
        primary_currency: map_string(account, "primary_currency").unwrap_or_else(|| BASE_CURRENCY.into()),
        multi_currency: map_bool(account, "multi_currency"),
        currencies: text("currencies").split(',').filter(|code| !code.is_empty()).map(String::from).collect(),
        settle_mode: text("settle_mode"),
        display_currency: text("display_currency"),
        credit_limit_minor: map_int(account, "credit_limit_minor"),
    }
}

/// A lowercase host name such as `bank.example.com`: letters, digits and
/// hyphens in dot-separated labels, at least two of them. No scheme, port,
/// path, credentials or IP address, so only the host ever leaves the device.
pub(super) fn valid_website_host(host: &str) -> bool {
    let labels: Vec<&str> = host.split('.').collect();
    host.len() <= 253
        && labels.len() >= 2
        && labels.iter().all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        })
        && labels
            .last()
            .is_some_and(|tld| tld.chars().any(|c| c.is_ascii_lowercase()))
}

/// Sets an account's group, visibility and archival state. Archiving needs a
/// zero balance in every currency bucket, so an archived account cannot keep
/// hiding value in the net-worth total.
pub(super) fn check_tax_treatment(subtype: &str, treatment: &str) -> Result<(), String> {
    if subtype == "retirement" {
        if !matches!(treatment, "taxable" | "deferred" | "exempt") {
            return Err("请选择退休账户的税务属性".into());
        }
    } else if !treatment.is_empty() {
        return Err("仅退休账户支持税务属性".into());
    }
    Ok(())
}

/// What a new account starts with.
pub(super) struct NewAccount<'a> {
    pub(super) name: &'a str,
    pub(super) kind: &'a str,
    pub(super) currency: &'a str,
    pub(super) group_id: &'a str,
    pub(super) institution: &'a str,
    pub(super) website: &'a str,
    pub(super) currency_settings: Option<&'a AccountCurrencySettings>,
    pub(super) subtype: &'a str,
    pub(super) tax_treatment: &'a str,
    pub(super) display_crypto: &'a str,
}

pub(super) fn create_account(book: &LoroMap, id: &str, fields: NewAccount) -> Result<(), String> {
    let NewAccount {
        name,
        kind,
        currency,
        group_id,
        institution,
        website,
        currency_settings,
        subtype,
        tax_treatment,
        display_crypto,
    } = fields;
    let name = name.trim();
    if name.is_empty() {
        return Err("an account needs a name".into());
    }
    if !valid_account_kind(kind) {
        return Err(format!("unknown account kind {kind}"));
    }
    let subtype = subtype.trim();
    check_tax_treatment(subtype, tax_treatment)?;
    if subtype.is_empty() || subtype.chars().count() > 40 {
        return Err("invalid account type".into());
    }
    require_currency(book, currency)?;
    let group_id = group_id.trim();
    if !group_id.is_empty() {
        require_group(book, group_id)?;
    }
    let institution = institution.trim();
    if institution.chars().count() > 80 {
        return Err("the institution's name is too long".into());
    }
    let website = website.trim();
    if !website.is_empty() && !valid_website_host(website) {
        return Err(format!("{website} is not a website host"));
    }
    let accounts = book
        .ensure_mergeable_map("accounts")
        .map_err(|error| error.to_string())?;
    if accounts.get(id).is_some() {
        return Err("the account already exists".into());
    }
    let account = accounts
        .ensure_mergeable_map(id)
        .map_err(|error| error.to_string())?;
    account
        .insert("name", name)
        .map_err(|error| error.to_string())?;
    account
        .insert("kind", kind)
        .map_err(|error| error.to_string())?;
    account
        .insert("primary_currency", currency)
        .map_err(|error| error.to_string())?;
    account
        .insert("group_id", group_id)
        .map_err(|error| error.to_string())?;
    account
        .insert("institution", institution)
        .map_err(|error| error.to_string())?;
    account
        .insert("website", website)
        .map_err(|error| error.to_string())?;
    account
        .insert("sort_order", json!(0))
        .map_err(|error| error.to_string())?;
    account
        .insert("archived", json!(false))
        .map_err(|error| error.to_string())?;
    account
        .insert("hidden", json!(false))
        .map_err(|error| error.to_string())?;
    account
        .insert("subtype", subtype)
        .map_err(|error| error.to_string())?;
    account
        .insert("tax_treatment", tax_treatment)
        .map_err(|error| error.to_string())?;
    account
        .insert("display_crypto", display_crypto.trim().to_uppercase().as_str())
        .map_err(|error| error.to_string())?;
    let mut settings = currency_settings.cloned().unwrap_or_default();
    settings.primary_currency = currency.to_owned();
    write_account_currencies(book, id, &settings)?;
    Ok(())
}

pub(super) fn create_account_group(book: &LoroMap, command_id: &str, name: &str) -> Result<(), String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("a group needs a name".into());
    }
    let groups = book
        .ensure_mergeable_map("account_groups")
        .map_err(|error| error.to_string())?;
    let id = format!("grp-{}", command_id);
    if groups.get(&id).is_some() {
        return Err("the group already exists".into());
    }
    let group = groups
        .ensure_mergeable_map(&id)
        .map_err(|error| error.to_string())?;
    group
        .insert("name", name)
        .map_err(|error| error.to_string())?;
    group
        .insert("sort_order", json!(0))
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// Whether assets, liabilities and net worth leave the account out.
pub(super) fn set_outside_net_worth(book: &LoroMap, account_id: &str, outside: bool) -> Result<(), String> {
    account_map(book, account_id)?
        .insert("outside_net_worth", json!(outside))
        .map(|_| ())
        .map_err(|error| error.to_string())
}

pub(super) fn update_account(
    book: &LoroMap,
    account_id: &str,
    group_id: Option<&str>,
    hidden: Option<bool>,
    archived: Option<bool>,
) -> Result<(), String> {
    let account = account_map(book, account_id)?;
    if let Some(group_id) = group_id {
        let group_id = group_id.trim();
        if !group_id.is_empty() {
            require_group(book, group_id)?;
        }
        account
            .insert("group_id", group_id)
            .map_err(|error| error.to_string())?;
    }
    if let Some(hidden) = hidden {
        account
            .insert("hidden", json!(hidden))
            .map_err(|error| error.to_string())?;
    }
    if let Some(archived) = archived {
        if archived && map_string(&account, "kind").as_deref() == Some("investment") {
            let deep = book.get_deep_value();
            if replay_cost(deep.as_map().ok_or("the book is not a map")?)
                .positions
                .keys()
                .any(|(owner, _)| owner == account_id)
            {
                return Err("请先清空账户中的持仓".into());
            }
        }
        if archived
            && account_bucket_balances(book, account_id)
                .values()
                .any(|value| *value != 0)
        {
            return Err("an account can only be archived at a zero balance".into());
        }
        account
            .insert("archived", json!(archived))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// How an account holds currencies: one (its primary), or several, and which
/// one an entry is paid in.
#[derive(Debug, Default, Clone, Deserialize)]
pub(super) struct AccountCurrencySettings {
    /// The currency it pays in when it cannot pay in the spend's own: always
    /// (`fixed`) or as the fallback (`spend`). Empty: keep the current one.
    #[serde(default)]
    pub(super) primary_currency: String,
    /// It keeps balances in `currencies`; else only in the primary one.
    #[serde(default)]
    pub(super) multi_currency: bool,
    /// The currencies a multi-currency account holds.
    #[serde(default)]
    pub(super) currencies: Vec<String>,
    /// `fixed` (default): every entry is paid in the primary currency.
    /// `spend`: in the spend's currency when the account holds it.
    #[serde(default)]
    pub(super) settle_mode: String,
    /// The currency its total shows in; empty: the app's default.
    #[serde(default)]
    pub(super) display_currency: String,
    /// A credit card's one limit, in the primary currency; 0: none.
    #[serde(default)]
    pub(super) credit_limit_minor: i64,
}

/// Checks and stores an account's currencies. A balance in a currency it
/// would no longer hold has to be cleared first.
pub(super) fn write_account_currencies(
    book: &LoroMap,
    account_id: &str,
    settings: &AccountCurrencySettings,
) -> Result<(), String> {
    let account = account_map(book, account_id)?;
    let institution = map_string(&account, "institution").unwrap_or_default();
    let account_kind = map_string(&account, "kind").unwrap_or_default();
    let primary = if settings.primary_currency.trim().is_empty() {
        map_string(&account, "primary_currency").unwrap_or_else(|| BASE_CURRENCY.into())
    } else {
        settings.primary_currency.trim().to_string()
    };
    require_currency(book, &primary)?;
    let mut currencies = vec![primary.clone()];
    let requested_multi = settings.multi_currency
        && (account_kind != "investment" || institution_supports_multi_currency(&institution));
    if settings.multi_currency && account_kind == "investment" && !requested_multi {
        return Err("该投资账户不支持多币种现金，请选择支持多币种现金的账户产品".into());
    }
    if requested_multi {
        for code in &settings.currencies {
            let code = code.trim();
            require_currency(book, code)?;
            if !currencies.iter().any(|known| known == code) {
                currencies.push(code.to_string());
            }
        }
        if currencies.len() < 2 {
            return Err("a multi-currency account holds at least two currencies".into());
        }
    }
    if let Some((code, _)) = account_bucket_balances(book, account_id)
        .into_iter()
        .find(|(code, amount)| *amount != 0 && !currencies.contains(code))
    {
        return Err(format!("the account still has a {code} balance"));
    }
    let settle_mode = match settings.settle_mode.as_str() {
        "" | "fixed" => "fixed",
        "spend" => "spend",
        other => return Err(format!("unknown settle mode {other}")),
    };
    let display = settings.display_currency.trim();
    if !display.is_empty() && !currencies.iter().any(|code| code == display) {
        return Err(format!("the account does not hold {display}"));
    }
    if settings.credit_limit_minor < 0 {
        return Err("a credit limit cannot be negative".into());
    }
    if settings.credit_limit_minor > 0 && map_string(&account, "kind").as_deref() != Some("credit") {
        return Err("only a credit card has a credit limit".into());
    }
    let insert = |key: &str, value: Value| account.insert(key, value).map(|_| ()).map_err(|error| error.to_string());
    insert("primary_currency", json!(primary))?;
    insert("multi_currency", json!(requested_multi))?;
    insert("currencies", json!(currencies.join(",")))?;
    insert("settle_mode", json!(if requested_multi { settle_mode } else { "fixed" }))?;
    insert("display_currency", json!(if requested_multi { display } else { "" }))?;
    insert("credit_limit_minor", json!(settings.credit_limit_minor))?;
    Ok(())
}

fn institution_supports_multi_currency(institution: &str) -> bool {
    matches!(
        institution.trim(),
        "IBKR"
            | "富途牛牛"
            | "Charles Schwab Global Account"
            // They keep money in several currencies beside the coins.
            | "Binance"
            | "OKX"
            | "Coinbase"
            | "Kraken"
            | "Bybit"
            | "Betfair"
            | "Deribit"
            | "Hyperliquid"
            | "dYdX"
            | "Lighter"
            | "Derive"
            | "AX Exchange"
    )
}

pub(super) fn account_bucket_balances(book: &LoroMap, account_id: &str) -> BTreeMap<String, i64> {
    let mut balances = BTreeMap::new();
    let Some(postings) = book.get("postings").and_then(ValueExt::map) else {
        return balances;
    };
    for key in postings.keys() {
        let Some(posting) = postings.get(&key).and_then(ValueExt::map) else {
            continue;
        };
        if map_string(&posting, "target_type").as_deref() != Some("account")
            || map_string(&posting, "target_id").as_deref() != Some(account_id)
        {
            continue;
        }
        let currency = map_string(&posting, "currency").unwrap_or_default();
        *balances.entry(currency).or_insert(0) += map_int(&posting, "amount_minor");
    }
    balances
}

/// Rewrites a manually valued account (property, vehicle, collectible) to a new
/// value. The difference becomes an adjustment against Valuation change, so the
/// account balance always equals the last valuation and net worth follows.
pub(super) fn post_valuation(
    book: &LoroMap,
    command_id: &str,
    issued_at: &str,
    account_id: &str,
    amount_minor: i64,
    currency: &str,
    occurred_on: &str,
    description: &str,
) -> Result<(), String> {
    if amount_minor < 0 {
        return Err("a valuation must not be negative".into());
    }
    let account = account_map(book, account_id)?;
    if map_bool(&account, "archived") {
        return Err("the account is archived".into());
    }
    let kind = map_string(&account, "kind").unwrap_or_default();
    if !matches!(kind.as_str(), "property" | "vehicle" | "collectible")
        && map_string(&account, "subtype").as_deref() != Some("insurance")
    {
        return Err("only property, vehicles and collectibles are manually valued".into());
    }
    require_currency(book, currency)?;
    require_date(occurred_on)?;
    let current = account_bucket_balances(book, account_id)
        .get(currency)
        .copied()
        .unwrap_or(0);
    let delta = amount_minor
        .checked_sub(current)
        .ok_or("the valuation is out of range")?;
    if delta == 0 {
        return Err("the valuation is unchanged".into());
    }
    let description = description.trim();
    let description = if description.is_empty() {
        "手工估值"
    } else {
        description
    };

    let transactions = book
        .ensure_mergeable_map("transactions")
        .map_err(|error| error.to_string())?;
    let tx_id = format!("tx-{command_id}");
    if transactions.get(&tx_id).is_some() {
        return Err("the transaction already exists".into());
    }
    let transaction = transactions
        .ensure_mergeable_map(&tx_id)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("primitive", "adjustment")
        .map_err(|error| error.to_string())?;
    transaction
        .insert("occurred_on", occurred_on.trim())
        .map_err(|error| error.to_string())?;
    transaction
        .insert("description", description)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("status", "posted")
        .map_err(|error| error.to_string())?;
    transaction
        .insert("created_by", book_user_id(book).as_str())
        .map_err(|error| error.to_string())?;
    transaction
        .insert("created_at", issued_at.trim())
        .map_err(|error| error.to_string())?;

    let postings = book
        .ensure_mergeable_map("postings")
        .map_err(|error| error.to_string())?;
    for (suffix, target_type, target_id, amount) in [
        ("-1", "account", account_id, delta),
        ("-2", "category", "cat-valuation", -delta),
    ] {
        let posting = postings
            .ensure_mergeable_map(&format!("{tx_id}{suffix}"))
            .map_err(|error| error.to_string())?;
        posting
            .insert("transaction_id", tx_id.as_str())
            .map_err(|error| error.to_string())?;
        posting
            .insert("target_type", target_type)
            .map_err(|error| error.to_string())?;
        posting
            .insert("target_id", target_id)
            .map_err(|error| error.to_string())?;
        posting
            .insert("currency", currency)
            .map_err(|error| error.to_string())?;
        posting
            .insert("amount_minor", json!(amount))
            .map_err(|error| error.to_string())?;
        posting
            .insert("book_value_minor", json!(amount))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn is_liability_kind(kind: &str) -> bool {
    matches!(kind, "credit" | "loan" | "payable")
}

pub(super) fn account_balances(book: &LoroMapValue) -> BTreeMap<(String, String), i64> {
    let mut balances = BTreeMap::new();
    let Some(postings) = book.get("postings").and_then(LoroValue::as_map) else {
        return balances;
    };
    for posting in postings.values() {
        let Some(map) = posting.as_map() else {
            continue;
        };
        if string_of(Some(map), "target_type").as_deref() != Some("account") {
            continue;
        }
        let Some(account_id) = string_of(Some(map), "target_id") else {
            continue;
        };
        let Some(currency) = string_of(Some(map), "currency") else {
            continue;
        };
        *balances.entry((account_id, currency)).or_insert(0) += int_of(Some(map), "amount_minor");
    }
    balances
}

pub(super) fn read_accounts(
    book: &LoroMapValue,
    currencies: Option<&LoroMapValue>,
    balances: &BTreeMap<(String, String), i64>,
) -> Vec<Account> {
    let Some(accounts) = book.get("accounts").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let mut out: Vec<Account> = accounts
        .iter()
        .filter(|(id, _)| !is_internal_account(id))
        .map(|(id, value)| {
            let map = value.as_map();
            let primary =
                string_of(map, "primary_currency").unwrap_or_else(|| BASE_CURRENCY.into());
            let primary_scale = currency_scale(currencies, &primary).unwrap_or(BASE_SCALE);
            let mut account_balances: Vec<Balance> = balances
                .iter()
                .filter(|((account_id, _), _)| account_id == id)
                .map(|((_, currency), amount_minor)| Balance {
                    currency: currency.clone(),
                    amount_minor: *amount_minor,
                    scale: currency_scale(currencies, currency).unwrap_or(BASE_SCALE),
                })
                .collect();
            let kind = string_of(map, "kind").unwrap_or_else(|| "other".into());
            let subtype = string_of(map, "subtype").unwrap_or_default();
            let institution = string_of(map, "institution").unwrap_or_default();
            let multi_currency = bool_of(map, "multi_currency")
                && supports_multi_currency(&kind, &subtype)
                && (kind != "investment" || institution_supports_multi_currency(&institution));
            let mut held_codes = vec![primary.clone()];
            if multi_currency {
                let stored = string_of(map, "currencies").unwrap_or_default();
                held_codes.extend(stored.split(',').filter(|code| !code.is_empty() && *code != primary).map(String::from));
            }
            // A broker sync can supply just one cash balance in the broker's
            // currency. Keep it as the visible balance for a single account.
            if multi_currency || account_balances.is_empty() {
                for code in &held_codes {
                    if !account_balances.iter().any(|balance| &balance.currency == code) {
                        account_balances.push(Balance {
                            currency: code.clone(),
                            amount_minor: 0,
                            scale: currency_scale(currencies, code).unwrap_or(BASE_SCALE),
                        });
                    }
                }
            }
            account_balances.sort_by(|a, b| a.currency.cmp(&b.currency));
            Account {
                id: id.clone(),
                name: string_of(map, "name").unwrap_or_else(|| id.clone()),
                kind,
                subtype,
                tax_treatment: string_of(map, "tax_treatment").unwrap_or_default(),
                multi_currency,
                currencies: held_codes,
                settle_mode: string_of(map, "settle_mode").unwrap_or_else(|| "fixed".into()),
                display_currency: string_of(map, "display_currency").unwrap_or_default(),
                display_crypto: string_of(map, "display_crypto").unwrap_or_default(),
                credit_limit_minor: int_of(map, "credit_limit_minor"),
                primary_currency: primary,
                primary_scale,
                balances: account_balances,
                group_id: string_of(map, "group_id").unwrap_or_default(),
                institution,
                website: string_of(map, "website").unwrap_or_default(),
                archived: bool_of(map, "archived"),
                hidden: bool_of(map, "hidden"),
                outside_net_worth: bool_of(map, "outside_net_worth"),
                statement_day: int_of(map, "statement_day"),
                due_day: int_of(map, "due_day"),
                grace_days: int_of(map, "grace_days"),
                cost_basis: {
                    let method = string_of(map, "cost_basis").unwrap_or_default();
                    if method.is_empty() {
                        "wac".into()
                    } else {
                        method
                    }
                },
            }
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

pub(super) fn read_groups(book: &LoroMapValue) -> Vec<AccountGroup> {
    let Some(groups) = book.get("account_groups").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let mut out: Vec<(i64, AccountGroup)> = groups
        .iter()
        .map(|(id, value)| {
            let map = value.as_map();
            (
                int_of(map, "sort_order"),
                AccountGroup {
                    id: id.clone(),
                    name: string_of(map, "name").unwrap_or_else(|| id.clone()),
                },
            )
        })
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.name.cmp(&b.1.name)));
    out.into_iter().map(|(_, group)| group).collect()
}
