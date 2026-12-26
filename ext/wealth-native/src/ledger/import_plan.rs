//! What an import would write, worked out once: its preview, the two
//! confirmations and the commit all read the same plan, so what the user
//! confirms is what is written.

use super::*;
use crate::import::{NO_ACCOUNT, ParsedRow};

/// Where the entries of one source account go.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub(super) struct AccountTarget {
    /// `new`, `existing` (`target` is an account of the book) or `merge`
    /// (`target` is another source account, whose target it shares).
    pub(super) mode: String,
    pub(super) target: String,
    /// The new account's name and type.
    pub(super) name: String,
    pub(super) kind: String,
    pub(super) subtype: String,
    /// The currency the source account is in. An entry in another one is
    /// settled in it, as the bank does.
    pub(super) currency: String,
    /// The coin whose market value the source account keeps, or empty. Its
    /// amounts become quantities at the day's price.
    pub(super) coin: String,
    /// The new account stays out of the total assets.
    pub(super) outside_net_worth: bool,
}

pub(super) type AccountTargets = BTreeMap<String, AccountTarget>;

/// Daily values in US dollars by code (`fiat:CNY`, `coin:BTC`), oldest first.
pub(super) type ImportRates = BTreeMap<String, Vec<(String, f64)>>;

/// How the file uses one source account.
#[derive(Debug, Default)]
struct SourceUse {
    rows: usize,
    first_on: String,
    last_on: String,
    /// Rows by currency, those the account pays or is paid by first.
    own: BTreeMap<String, usize>,
    any: BTreeMap<String, usize>,
    broker: bool,
    repaid: bool,
    invests: bool,
    debt: String,
}

fn source_uses<'a>(rows: impl Iterator<Item = &'a ParsedRow>) -> BTreeMap<String, SourceUse> {
    let mut uses: BTreeMap<String, SourceUse> = BTreeMap::new();
    for row in rows.filter(|row| row.kind != "skip") {
        let incoming = matches!(row.kind.as_str(), "transfer" | "payment");
        for (source, target) in [(&row.account_ref, false), (&row.target_ref, true)] {
            if source.is_empty() || (target && !incoming) {
                continue;
            }
            let usage = uses.entry(source.clone()).or_default();
            usage.rows += 1;
            if usage.first_on.is_empty() || row.occurred_on < usage.first_on {
                usage.first_on = row.occurred_on.clone();
            }
            if row.occurred_on > usage.last_on {
                usage.last_on = row.occurred_on.clone();
            }
            *usage.any.entry(row.currency.clone()).or_default() += 1;
            if !target {
                *usage.own.entry(row.currency.clone()).or_default() += 1;
            }
            usage.broker |= row.kind.starts_with("broker_");
            usage.repaid |= target && row.kind == "payment";
            usage.invests |= target && ["证券", "股票", "基金"].iter().any(|word| row.description.contains(word));
            let person_is_target = matches!(row.source_type.trim(), "7" | "9")
                || row.source_type.contains("借出")
                || row.source_type.contains("还款");
            if !row.debt.is_empty() && target == person_is_target {
                usage.debt = row.debt.clone();
            }
        }
    }
    uses
}

/// The coin a source account is named after.
fn coin_of(name: &str) -> &'static str {
    match name.trim().to_lowercase().as_str() {
        "bitcoin" | "btc" | "比特币" => "BTC",
        "ethereum" | "eth" | "以太坊" => "ETH",
        "ethereum classic" | "etc" | "以太经典" => "ETC",
        "tether" | "usdt" | "泰达币" => "USDT",
        "usd coin" | "usdc" => "USDC",
        "solana" | "sol" => "SOL",
        "bnb" | "币安币" => "BNB",
        "ripple" | "xrp" | "瑞波币" => "XRP",
        "dogecoin" | "doge" | "狗狗币" => "DOGE",
        "litecoin" | "ltc" | "莱特币" => "LTC",
        _ => "",
    }
}

/// The likeliest type of a source account, as (kind, type).
fn account_type_of(name: &str, usage: &SourceUse) -> (&'static str, &'static str) {
    let name = name.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|word| name.contains(word));
    if usage.broker {
        return ("investment", "investment");
    }
    match usage.debt.as_str() {
        "lent" => return ("receivable", "receivable"),
        "borrowed" => return ("payable", "payable"),
        _ => {}
    }
    if usage.repaid || has(&["信用卡", "花呗", "借呗", "白条", "credit card"]) {
        return match () {
            _ if has(&["花呗"]) => ("credit", "huabei"),
            _ if has(&["借呗"]) => ("credit", "jiebei"),
            _ if has(&["白条"]) => ("credit", "baitiao"),
            _ => ("credit", "credit"),
        };
    }
    if has(&["零钱通"]) {
        ("saving", "lingqiantong")
    } else if has(&["余额宝"]) {
        ("saving", "yuebao")
    } else if has(&["荷包"]) {
        ("saving", "xiaohebao")
    } else if has(&["支付宝", "alipay"]) {
        ("wallet", "alipay")
    } else if has(&["微信", "零钱", "wechat"]) {
        ("wallet", "wechat")
    } else if has(&["云闪付"]) {
        ("wallet", "unionpay")
    } else if has(&["paypal"]) {
        ("wallet", "paypal")
    } else if has(&["校园", "饭卡"]) {
        ("prepaid", "meal")
    } else if has(&["公交", "地铁", "交通卡", "智慧通"]) {
        ("prepaid", "transit")
    } else if has(&["binance", "okx", "bitget", "加密", "crypto"]) {
        ("investment", "crypto")
    } else if usage.invests || has(&["证券", "券商", "schwab", "ibkr"]) {
        ("investment", "investment")
    } else if has(&[
        "银行", "借记", "储蓄卡", "普卡", "cmb", "icbc", "boc", "ccb", "abc -", "cib", "psbc", "wise", "revolut",
        "ifast", "bank",
    ]) {
        ("bank", "bank")
    } else {
        ("cash", "cash")
    }
}

/// `招商银行 - 普卡（7686）` as its name and the card number's end.
fn card_name(name: &str) -> (String, String) {
    let trimmed = name.trim();
    if let Some(open) = trimmed.rfind(['(', '（']) {
        let tail: String = trimmed[open..].chars().skip(1).collect();
        let digits = tail.trim_end_matches([')', '）']);
        if digits.len() >= 3 && digits.len() < tail.len() && digits.bytes().all(|byte| byte.is_ascii_digit()) {
            return (trimmed[..open].trim().to_string(), digits.to_string());
        }
    }
    (trimmed.to_string(), String::new())
}

/// `Wise/EUR` as its name and currency.
fn currency_name(name: &str) -> Option<(String, String)> {
    let (family, code) = name.rsplit_once('/')?;
    let code = code.trim().to_uppercase();
    CURRENCY_CATALOG
        .iter()
        .any(|(known, _, _)| *known == code)
        .then(|| (family.trim().to_string(), code))
}

fn most_used(counts: &BTreeMap<String, usize>, base: &str) -> Option<String> {
    counts
        .iter()
        .max_by_key(|(code, count)| (**count, code.as_str() == base))
        .map(|(code, _)| code.clone())
}

/// Remembered by a book account: the source accounts imported into it, each
/// with its coin.
fn account_sources(account: &LoroMap) -> BTreeMap<String, String> {
    map_string(account, "import_sources")
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn remember_sources(account: &LoroMap, sources: &BTreeMap<String, String>) -> Result<(), String> {
    let mut known = account_sources(account);
    known.extend(sources.clone());
    let text = serde_json::to_string(&known).map_err(|error| error.to_string())?;
    account.insert("import_sources", text).map(|_| ()).map_err(|error| error.to_string())
}

/// Where each source account goes until the user says otherwise, and why it
/// shares another's target (`renamed`, `currencies`, `coins`) or `remembered`.
fn default_targets(
    book: &LoroMap,
    book_id: &str,
    uses: &BTreeMap<String, SourceUse>,
) -> BTreeMap<String, (AccountTarget, &'static str)> {
    let base = book_base_currency(book);
    let mut remembered: BTreeMap<String, (String, String)> = BTreeMap::new();
    if let Some(accounts) = book.get("accounts").and_then(ValueExt::map) {
        for id in accounts.keys().map(|key| key.to_string()) {
            if let Some(account) = accounts.get(&id).and_then(ValueExt::map) {
                for (source, coin) in account_sources(&account) {
                    remembered.insert(source, (id.clone(), coin));
                }
            }
        }
    }
    let mut targets: BTreeMap<String, (AccountTarget, &'static str)> = BTreeMap::new();
    for (source, usage) in uses {
        let (kind, subtype) = account_type_of(source, usage);
        // These wallets are in yuan, whatever was bought with them.
        let yuan = matches!(
            subtype,
            "wechat" | "alipay" | "unionpay" | "lingqiantong" | "yuebao" | "xiaohebao" | "huabei" | "jiebei" | "baitiao"
        );
        let named = currency_name(source).map(|(_, code)| code).or_else(|| yuan.then(|| "CNY".to_string()));
        let mut target = AccountTarget {
            mode: "new".into(),
            name: import_label(source),
            kind: kind.into(),
            subtype: subtype.into(),
            currency: named
                .or_else(|| most_used(&usage.own, &base))
                .or_else(|| most_used(&usage.any, &base))
                .unwrap_or_else(|| base.clone()),
            coin: if usage.broker { "" } else { coin_of(source) }.into(),
            ..AccountTarget::default()
        };
        // Wherever a coin goes, it takes an account that can hold one.
        if !target.coin.is_empty() {
            (target.kind, target.subtype) = ("investment".into(), "crypto".into());
        }
        let mut hint = "";
        let imported = import_account_id(book_id, source);
        if source == NO_ACCOUNT {
            (target.mode, target.target) = ("existing".into(), ACC_NONE.into());
        } else if let Some((id, coin)) = remembered.get(source) {
            (target.mode, target.target, target.coin) = ("existing".into(), id.clone(), coin.clone());
            hint = "remembered";
        } else if account_map(book, &imported).is_ok() {
            (target.mode, target.target) = ("existing".into(), imported);
            hint = "remembered";
        }
        targets.insert(source.clone(), (target, hint));
    }

    let fresh = |targets: &BTreeMap<String, (AccountTarget, &'static str)>, source: &str| {
        targets.get(source).is_some_and(|(target, _)| target.mode == "new")
    };
    let merge = |targets: &mut BTreeMap<String, (AccountTarget, &'static str)>, group: Vec<String>, owner: &str, hint| {
        for source in group.iter().filter(|source| *source != owner) {
            if let Some((target, why)) = targets.get_mut(source) {
                (target.mode, target.target) = ("merge".into(), owner.to_string());
                *why = hint;
            }
        }
    };
    let latest = |group: &[String]| group.iter().max_by_key(|source| &uses[*source].last_on).cloned().unwrap_or_default();

    // Coins trade against each other inside one account.
    let coins: Vec<String> = targets
        .iter()
        .filter(|(_, (target, _))| target.mode == "new" && !target.coin.is_empty())
        .map(|(source, _)| source.clone())
        .collect();
    if let Some(owner) = coins.iter().max_by_key(|source| uses[*source].rows).cloned() {
        if let Some((target, _)) = targets.get_mut(&owner) {
            target.name = starter_name(["加密货币", "Crypto"]).into();
        }
        merge(&mut targets, coins, &owner, "coins");
    }

    // The export keeps the name an account had when the entry was made: the
    // same card number, or the same name without one, is one renamed account.
    let mut groups: Vec<BTreeSet<String>> = Vec::new();
    for source in uses.keys().filter(|source| fresh(&targets, source) && targets[*source].0.coin.is_empty()) {
        let (name, number) = card_name(source);
        let mut group = BTreeSet::from([source.clone()]);
        groups.retain(|other| {
            let same = other.iter().any(|known| {
                let (known_name, known_number) = card_name(known);
                (!number.is_empty() && number == known_number)
                    || (name == known_name && (number.is_empty() || known_number.is_empty()))
            });
            if same {
                group.extend(other.iter().cloned());
            }
            !same
        });
        groups.push(group);
    }
    for group in groups.into_iter().filter(|group| group.len() > 1) {
        let group: Vec<String> = group.into_iter().collect();
        let owner = latest(&group);
        let credit = group.iter().any(|source| targets[source].0.kind == "credit");
        if let Some((target, _)) = targets.get_mut(&owner).filter(|_| credit) {
            (target.kind, target.subtype) = ("credit".into(), "credit".into());
        }
        merge(&mut targets, group, &owner, "renamed");
    }

    // One account kept as one source account per currency.
    let mut families: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for source in uses.keys().filter(|source| fresh(&targets, source)) {
        if let Some((family, _)) = currency_name(source) {
            families.entry(family).or_default().push(source.clone());
        }
    }
    for (family, group) in families.into_iter().filter(|(_, group)| group.len() > 1) {
        let owner = group.iter().max_by_key(|source| uses[*source].rows).cloned().unwrap_or_default();
        if let Some((target, _)) = targets.get_mut(&owner) {
            target.name = family;
            if !supports_multi_currency(&target.kind, &target.subtype) {
                (target.kind, target.subtype) = ("bank".into(), "bank".into());
            }
        }
        merge(&mut targets, group, &owner, "currencies");
    }
    targets
}

/// The source account whose target `source` shares, itself when none.
fn owner_of<'a>(targets: &'a AccountTargets, source: &'a str) -> &'a str {
    let mut at = source;
    for _ in 0..targets.len() {
        match targets.get(at) {
            Some(target) if target.mode == "merge" && targets.contains_key(&target.target) => at = &target.target,
            _ => break,
        }
    }
    at
}

/// The account a source account's entries post to.
#[derive(Debug, Clone)]
struct Destination {
    id: String,
    exists: bool,
    name: String,
    kind: String,
    subtype: String,
    primary: String,
    /// It can keep a balance in more than one currency.
    multi: bool,
    held: BTreeSet<String>,
    outside_net_worth: bool,
}

impl Destination {
    fn can_hold(&self, code: &str) -> bool {
        self.id == ACC_NONE || self.multi || self.primary == code
    }
}

fn destination_of(book: &LoroMap, book_id: &str, targets: &AccountTargets, source: &str) -> Destination {
    let owner = owner_of(targets, source);
    let target = targets.get(owner).cloned().unwrap_or_default();
    let id = if target.mode == "existing" {
        target.target.clone()
    } else {
        import_account_id(book_id, owner)
    };
    if let Ok(account) = account_map(book, &id) {
        let settings = account_currency_settings(&account);
        return Destination {
            exists: true,
            name: map_string(&account, "name").unwrap_or_default(),
            kind: map_string(&account, "kind").unwrap_or_default(),
            subtype: map_string(&account, "subtype").unwrap_or_default(),
            multi: account_supports_multi_currency(&account),
            held: settings.currencies.into_iter().chain([settings.primary_currency.clone()]).collect(),
            primary: settings.primary_currency,
            outside_net_worth: map_bool(&account, "outside_net_worth"),
            id,
        };
    }
    let multi = supports_multi_currency(&target.kind, &target.subtype);
    let held = targets
        .iter()
        .filter(|(other, item)| (multi || *other == owner) && item.coin.is_empty() && owner_of(targets, other) == owner)
        .map(|(_, item)| item.currency.clone())
        .chain([target.currency.clone()])
        .collect();
    Destination {
        id,
        exists: false,
        name: target.name,
        kind: target.kind,
        subtype: target.subtype,
        primary: target.currency,
        multi,
        held,
        outside_net_worth: target.outside_net_worth,
    }
}

/// Where a category's rows go.
#[derive(Debug, Clone)]
pub(super) struct CategoryTarget {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) parent_id: String,
    pub(super) exists: bool,
}

/// `kind|parent|name`, how a source category is told apart.
pub(super) fn category_key(kind: &str, parent: &str, name: &str) -> String {
    format!("{kind}|{parent}|{name}")
}

/// The source category of an expense or income, as (parent, name).
fn row_category(row: &ParsedRow) -> (String, String) {
    if row.category_name.trim().is_empty() {
        let name = if row.kind == "expense" { "其他支出" } else { "其他收入" };
        return (String::new(), name.into());
    }
    (row.category_parent.trim().into(), row.category_name.trim().into())
}

struct Categories<'a> {
    book: &'a LoroMap,
    batch: &'a ImportBatchState,
    /// Source categories (`kind|name`) with subcategories in the file.
    parents: BTreeSet<String>,
    found: std::cell::RefCell<HashMap<String, CategoryTarget>>,
}

impl Categories<'_> {
    fn stored(&self, id: &str) -> Option<CategoryTarget> {
        let category = category_map(self.book, id).ok()?;
        Some(CategoryTarget {
            id: id.to_string(),
            name: map_string(&category, "name").unwrap_or_default(),
            parent_id: map_string(&category, "parent_id").unwrap_or_default(),
            exists: true,
        })
    }

    /// The book's category of that name, under `parent_id` when one is given.
    fn named(&self, kind: &str, name: &str, parent_id: Option<&str>) -> Option<CategoryTarget> {
        let categories = self.book.get("categories").and_then(ValueExt::map)?;
        let mut keys: Vec<String> = categories.keys().map(|key| key.to_string()).collect();
        keys.sort();
        keys.into_iter().find_map(|key| {
            let category = categories.get(&key).and_then(ValueExt::map)?;
            let matches = map_string(&category, "name").as_deref() == Some(name)
                && map_string(&category, "kind").as_deref() == Some(kind)
                && !map_bool(&category, "archived")
                && parent_id.is_none_or(|id| map_string(&category, "parent_id").unwrap_or_default() == id);
            matches.then(|| self.stored(&key)).flatten()
        })
    }

    fn target(&self, kind: &str, parent: &str, name: &str) -> CategoryTarget {
        let key = category_key(kind, parent, name);
        if let Some(target) = self.found.borrow().get(&key) {
            return target.clone();
        }
        let target = self.find(&key, kind, parent, name);
        self.found.borrow_mut().insert(key, target.clone());
        target
    }

    fn find(&self, key: &str, kind: &str, parent: &str, name: &str) -> CategoryTarget {
        let chosen = self.batch.category_targets.get(key);
        if let Some(target) = chosen.filter(|id| !id.is_empty()).and_then(|id| self.stored(id)) {
            return target;
        }
        // The user asked for a new one where a match was offered.
        let matching = chosen.is_none();
        let book_id = &self.batch.target_book_id;
        if parent.is_empty() {
            let id = import_category_id(book_id, kind, name);
            let found = matching
                .then(|| {
                    self.named(kind, name, Some(""))
                        .or_else(|| self.named(kind, name, None).filter(|_| !self.parents.contains(&format!("{kind}|{name}"))))
                })
                .flatten();
            return found.or_else(|| self.stored(&id)).unwrap_or(CategoryTarget {
                id,
                name: name.into(),
                parent_id: String::new(),
                exists: false,
            });
        }
        let above = self.target(kind, "", parent);
        // Two levels are all there are: under a subcategory goes beside it.
        let parent_id = if above.parent_id.is_empty() { above.id } else { above.parent_id };
        let id = import_category_id(book_id, kind, &format!("{parent}/{name}"));
        let found = (matching && above.exists).then(|| self.named(kind, name, Some(&parent_id))).flatten();
        found.or_else(|| self.stored(&id)).unwrap_or(CategoryTarget { id, name: name.into(), parent_id, exists: false })
    }
}

/// Money entering (or leaving, negative) one bucket of an account.
#[derive(Debug, Clone)]
pub(super) struct Flow {
    pub(super) source: String,
    pub(super) account_id: String,
    /// A currency, or a coin's ticker when `coin`.
    pub(super) unit: String,
    pub(super) coin: bool,
    pub(super) amount: i64,
}

#[derive(Debug)]
pub(super) struct PlannedRow<'a> {
    pub(super) row: &'a ParsedRow,
    pub(super) amount_minor: i64,
    pub(super) scale: i64,
    /// `ready`, `warning`, `duplicate`, `skipped` or `error`.
    pub(super) status: &'static str,
    pub(super) message: String,
    pub(super) included: bool,
    pub(super) candidate: bool,
    /// Converted at the day's rate or price, as the file only has one side.
    pub(super) estimated: bool,
    /// What it is imported as, for the review.
    pub(super) becomes: &'static str,
    pub(super) tx_id: String,
    /// The category it goes to, for an expense or income.
    pub(super) category: Option<CategoryTarget>,
    /// Whether a recovery found the expense it is for.
    pub(super) linked: bool,
    pub(super) commands: Vec<ImportRowCommand>,
    pub(super) flows: Vec<Flow>,
}

pub(super) struct ImportPlan<'a> {
    pub(super) targets: AccountTargets,
    pub(super) hints: BTreeMap<String, &'static str>,
    uses: BTreeMap<String, SourceUse>,
    destinations: BTreeMap<String, Destination>,
    /// From the oldest row to the newest: a refund follows its expense.
    pub(super) rows: Vec<PlannedRow<'a>>,
    pub(super) accounts: Vec<ImportAccountCommand>,
    pub(super) categories: Vec<ImportCategoryCommand>,
    /// Holdings the file sells without having bought, and what makes them end
    /// where the user says.
    pub(super) openings: Vec<ImportRowCommand>,
    pub(super) closings: Vec<ImportRowCommand>,
    pub(super) missing_rates: BTreeMap<String, String>,
    preview_categories: Vec<ImportCategory>,
}

/// What the user typed about how the accounts end.
#[derive(Debug, Default)]
pub(super) struct ImportEnds {
    /// `source|CURRENCY` or `source|TICKER` to the ending balance.
    pub(super) balances: BTreeMap<String, String>,
    pub(super) cutoff_on: String,
}

struct Planner<'a> {
    book: &'a LoroMap,
    batch: &'a ImportBatchState,
    base: String,
    targets: AccountTargets,
    destinations: BTreeMap<String, Destination>,
    by_key: HashMap<&'a str, &'a ParsedRow>,
    /// The last thing that came back for each expense, by row number.
    last_recovery: HashMap<&'a str, usize>,
    categories: Categories<'a>,
    missing: std::cell::RefCell<BTreeMap<String, String>>,
    scales: std::cell::RefCell<HashMap<String, i64>>,
}

/// One side of a transfer.
enum Leg {
    Cash { account_id: String, currency: String, amount: i64 },
    Coin { account_id: String, ticker: String, quantity: i64 },
}

enum Outcome {
    Skip(String),
    Write { commands: Vec<ImportRowCommand>, flows: Vec<Flow>, estimated: bool, linked: bool, tx_id: String },
}

fn clock(row: &ParsedRow) -> String {
    row.occurred_time.chars().take(5).collect()
}

/// Holdings of one day are read by transaction id, so the id of an entry that
/// moves one starts with its time.
fn holding_command_id(batch: &ImportBatchState, row: &ParsedRow) -> String {
    let digits: String = format!("{}{}", row.occurred_on, row.occurred_time)
        .chars()
        .filter(char::is_ascii_digit)
        .collect();
    let tx = import_tx_id(&batch.target_book_id, &batch.source_book_id, &row.source_key);
    format!("imp-{digits:0<14}-{}", tx.trim_start_matches("tx-imp-"))
}

/// A coin's rising or falling value, which a quantity already follows.
fn is_revaluation(row: &ParsedRow) -> bool {
    row.description.contains("平账")
        || [&row.category_parent, &row.category_name]
            .iter()
            .any(|name| ["股票基金", "加密货币", "投资"].iter().any(|word| name.contains(word)))
}

impl<'a> Planner<'a> {
    fn scale(&self, code: &str) -> i64 {
        if let Some(scale) = self.scales.borrow().get(code) {
            return *scale;
        }
        let scale = currency_scale_in(self.book, code);
        self.scales.borrow_mut().insert(code.into(), scale);
        scale
    }

    /// The value of one unit in US dollars on `day`: that day's or the last
    /// before it, else the first after.
    fn usd(&self, code: &str, day: &str) -> Option<f64> {
        if code == "fiat:USD" {
            return Some(1.0);
        }
        let points = self.batch.rates.get(code)?;
        let next = points.partition_point(|(on, _)| on.as_str() <= day);
        points.get(next.saturating_sub(1)).map(|(_, value)| *value).filter(|value| *value > 0.0)
    }

    fn need(&self, code: String, day: &str) {
        if code == "fiat:USD" || self.batch.rates.contains_key(&code) {
            return;
        }
        let mut missing = self.missing.borrow_mut();
        let first = missing.entry(code).or_insert_with(|| day.to_string());
        if day < first.as_str() {
            *first = day.to_string();
        }
    }

    /// `amount` of `from` in `to` at the day's rate, else at the book's.
    fn convert(&self, amount: i64, from: &str, to: &str, day: &str) -> Result<i64, String> {
        if from == to {
            return Ok(amount);
        }
        let (a, b) = (format!("fiat:{from}"), format!("fiat:{to}"));
        self.need(a.clone(), day);
        self.need(b.clone(), day);
        let rescale = 10f64.powi((self.scale(to) - self.scale(from)) as i32);
        if let (Some(a), Some(b)) = (self.usd(&a, day), self.usd(&b, day)) {
            return Ok((amount as f64 * a / b * rescale).round() as i64);
        }
        let deep = self.book.get_deep_value();
        let rates = deep.as_map().and_then(|map| map.get("fx_rates")).and_then(LoroValue::as_map);
        convert_rate_fiat(amount, from, to, &self.base, rates)
            .map(|value| (value as f64 * rescale).round() as i64)
            .ok_or_else(|| format!("缺少 {from} 兑 {to} 的汇率"))
    }

    /// How much of a coin `amount` of `currency` was on `day`, scaled by 1e8.
    fn quantity(&self, amount: i64, currency: &str, coin: &str, day: &str) -> Result<i64, String> {
        let code = format!("coin:{coin}");
        self.need(code.clone(), day);
        let price = self.usd(&code, day).ok_or_else(|| format!("缺少 {coin} 的历史价格"))?;
        // Through US dollars at eight decimals, so a small amount keeps its digits.
        let units = amount as f64 / 10f64.powi(self.scale(currency) as i32);
        let fiat = format!("fiat:{currency}");
        self.need(fiat.clone(), day);
        let dollars = match self.usd(&fiat, day) {
            Some(rate) => units * rate,
            None => self.convert(amount, currency, "USD", day)? as f64 / 10f64.powi(self.scale("USD") as i32),
        };
        Ok((dollars / price * QUANTITY_SCALE as f64).round() as i64)
    }

    /// A coin's price in the book's currency, scaled.
    fn coin_price(&self, coin: &str, day: &str) -> Result<i64, String> {
        let price = self.usd(&format!("coin:{coin}"), day).ok_or_else(|| format!("缺少 {coin} 的历史价格"))?;
        let million = self.convert(1_000_000, "USD", &self.base, day)? as f64
            / 10f64.powi((self.scale(&self.base) - self.scale("USD")) as i32);
        Ok((price * million / 1_000_000.0 * PRICE_SCALE as f64).round() as i64)
    }

    fn target(&self, source: &str) -> &AccountTarget {
        &self.targets[source]
    }

    fn destination(&self, source: &str) -> &Destination {
        &self.destinations[source]
    }

    /// The currency an entry of `row` settles in on `source`'s account.
    fn settles_in(&self, row: &ParsedRow, source: &str, incoming: bool) -> String {
        let destination = self.destination(source);
        let own = &self.target(source).currency;
        if destination.id == ACC_NONE || row.kind.starts_with("broker_") {
            return row.currency.clone();
        }
        // The other side of a transfer names its own currency, not this one's.
        if !incoming && destination.exists && destination.held.contains(&row.currency) {
            return row.currency.clone();
        }
        if self.target(source).coin.is_empty() && destination.can_hold(own) {
            own.clone()
        } else {
            destination.primary.clone()
        }
    }

    fn leg(&self, row: &ParsedRow, source: &str, amount: i64, incoming: bool) -> Result<Leg, String> {
        let account_id = self.destination(source).id.clone();
        let coin = &self.target(source).coin;
        if !coin.is_empty() {
            let quantity = self.quantity(amount, &row.currency, coin, &row.occurred_on)?;
            return Ok(Leg::Coin { account_id, ticker: coin.clone(), quantity });
        }
        let currency = self.settles_in(row, source, incoming);
        let amount = self.convert(amount, &row.currency, &currency, &row.occurred_on)?;
        Ok(Leg::Cash { account_id, currency, amount })
    }

    fn command(&self, row: &ParsedRow, id: String, kind: &str) -> ImportRowCommand {
        ImportRowCommand {
            id,
            kind: kind.into(),
            occurred_on: row.occurred_on.clone(),
            occurred_time: clock(row),
            description: row.description.clone(),
            exclude_from_income_expense: row.exclude_income_expense,
            exclude_from_budget: row.exclude_budget && row.kind == "expense",
            source_key: row.source_key.clone(),
            source_row: row.row_number as i64,
            source_created_by: row.source_created_by.clone(),
            ..ImportRowCommand::default()
        }
    }

    fn tx_id(&self, row: &ParsedRow) -> String {
        import_tx_id(&self.batch.target_book_id, &self.batch.source_book_id, &row.source_key)
    }

    fn plan(&self, row: &'a ParsedRow, amount: i64) -> Result<Outcome, String> {
        let day = row.occurred_on.as_str();
        let source = row.account_ref.as_str();
        let destination = self.destination(source);
        let tx_id = self.tx_id(row);
        let id = tx_id.trim_start_matches("tx-").to_string();
        let flow = |account_id: &str, unit: &str, coin: bool, amount: i64, source: &str| Flow {
            source: source.into(),
            account_id: account_id.into(),
            unit: unit.into(),
            coin,
            amount,
        };
        if row.kind.starts_with("broker_") {
            return self.plan_broker(row, amount, id, tx_id);
        }
        let fee_minor = row_fee_minor(row, self.scale(&row.currency)).unwrap_or(0);
        match row.kind.as_str() {
            "expense" | "income" => {
                let coin = &self.target(source).coin;
                if !coin.is_empty() && is_revaluation(row) {
                    return Ok(Outcome::Skip(format!("{coin} 的涨跌已由数量和价格体现，不作为收支导入")));
                }
                let spends = row.kind == "expense";
                let sign = if spends { -1 } else { 1 };
                let currency = self.settles_in(row, source, false);
                let paid = self.convert(amount, &row.currency, &currency, day)?;
                let (parent, name) = row_category(row);
                let mut entry = self.command(row, id.clone(), &row.kind);
                entry.account_id = destination.id.clone();
                entry.category_id = self.categories.target(&row.kind, &parent, &name).id;
                entry.amount_minor = paid;
                entry.currency = currency.clone();
                entry.payee = row.payee.clone();
                entry.reimbursable = row.reimbursable && !(row.reimbursed && !self.last_recovery.contains_key(row.source_key.as_str()));
                if currency != row.currency {
                    (entry.price_minor, entry.price_currency) = (amount, row.currency.clone());
                }
                let mut flows = vec![flow(&destination.id, &currency, false, sign * paid, source)];
                let mut commands = vec![entry];
                if fee_minor > 0 && spends {
                    let fee = self.convert(fee_minor, &row.currency, &currency, day)?;
                    let mut command = self.command(row, format!("{id}-fee"), "expense");
                    command.account_id = destination.id.clone();
                    command.category_id = "cat-transfer-fee".into();
                    (command.amount_minor, command.currency) = (fee, currency.clone());
                    command.description = format!("手续费 · {}", row.description);
                    command.source_key = format!("{}-fee", row.source_key);
                    flows.push(flow(&destination.id, &currency, false, -fee, source));
                    commands.push(command);
                }
                if !coin.is_empty() {
                    // Spent out of the coin: sold for the money first.
                    let quantity = self.quantity(amount, &row.currency, coin, day)?;
                    let mut trade = self.command(row, format!("{}-coin", holding_command_id(self.batch, row)), if spends { "coin_sell" } else { "coin_buy" });
                    trade.source_key = format!("{}-coin", row.source_key);
                    (trade.account_id, trade.to_account_id) = (destination.id.clone(), destination.id.clone());
                    (trade.amount_minor, trade.currency) = (paid, currency.clone());
                    trade.coin = self.coin_trade(coin, quantity, amount, row)?;
                    flows.push(flow(&destination.id, &currency, false, -sign * paid, source));
                    flows.push(flow(&destination.id, coin, true, sign * quantity, source));
                    commands.insert(if spends { 0 } else { commands.len() }, trade);
                }
                let estimated = currency != row.currency || !coin.is_empty();
                Ok(Outcome::Write { commands, flows, estimated, linked: true, tx_id })
            }
            "refund" | "reimbursement" => {
                let mut currency = self.settles_in(row, source, false);
                let mut received = self.convert(amount, &row.currency, &currency, day)?;
                let mut command = self.command(row, id, &row.kind);
                command.account_id = destination.id.clone();
                let mut linked = false;
                if let Some((original, paid_in, paid)) = self.original_of(row) {
                    let whole = row_amount_minor(original, self.scale(&original.currency)).unwrap_or(0);
                    // What came back in the price's currency is the same part
                    // of what was paid, whatever the rate is by now.
                    let part = if original.currency == row.currency && whole > 0 {
                        (paid as f64 * amount as f64 / whole as f64).round() as i64
                    } else {
                        self.convert(amount, &row.currency, &paid_in, day)?
                    };
                    linked = true;
                    if currency == paid_in {
                        received = part;
                    } else if row.kind == "reimbursement" {
                        command.covers_minor = part.clamp(1, paid);
                    } else if destination.can_hold(&paid_in) {
                        (currency, received) = (paid_in, part);
                    } else {
                        linked = false;
                    }
                    if linked {
                        command.expense_id = self.tx_id(original);
                        command.closes = original.reimbursed
                            && self.last_recovery.get(original.source_key.as_str()) == Some(&row.row_number);
                    }
                }
                (command.amount_minor, command.currency) = (received, currency.clone());
                Ok(Outcome::Write {
                    flows: vec![flow(&destination.id, &currency, false, received, source)],
                    estimated: currency != row.currency,
                    commands: vec![command],
                    linked,
                    tx_id,
                })
            }
            _ => self.plan_transfer(row, amount, fee_minor, id, tx_id),
        }
    }

    /// The expense a recovery is for, with the currency and amount it was paid
    /// in, when it is imported too or was before.
    fn original_of(&self, row: &ParsedRow) -> Option<(&'a ParsedRow, String, i64)> {
        let original = *self.by_key.get(row.original_source_key.as_str())?;
        let written = self
            .book
            .get("transactions")
            .and_then(ValueExt::map)
            .is_some_and(|map| map.get(&self.tx_id(original)).is_some());
        let skipped = self.batch.row_include.get(&(original.row_number as i64)) == Some(&false);
        if original.kind != "expense" || !original.error.is_empty() || (skipped && !written) {
            return None;
        }
        let whole = row_amount_minor(original, self.scale(&original.currency)).ok()?;
        let currency = self.settles_in(original, &original.account_ref, false);
        let paid = self.convert(whole, &original.currency, &currency, &original.occurred_on).ok()?;
        Some((original, currency, paid))
    }

    fn coin_trade(&self, coin: &str, quantity: i64, amount: i64, row: &ParsedRow) -> Result<ImportCoinTrade, String> {
        Ok(ImportCoinTrade {
            ticker: coin.into(),
            quantity_scaled: quantity,
            price_scaled: self.coin_price(coin, &row.occurred_on)?,
            value_minor: self.convert(amount, &row.currency, &self.base, &row.occurred_on)?,
            ..ImportCoinTrade::default()
        })
    }

    fn plan_transfer(&self, row: &ParsedRow, amount: i64, fee_minor: i64, id: String, tx_id: String) -> Result<Outcome, String> {
        let day = row.occurred_on.as_str();
        let (from_source, to_source) = (row.account_ref.as_str(), row.target_ref.as_str());
        let from = self.leg(row, from_source, amount, false)?;
        let to = self.leg(row, to_source, amount, true)?;
        let flow = |source: &str, account_id: &str, unit: &str, coin: bool, amount: i64| Flow {
            source: source.into(),
            account_id: account_id.into(),
            unit: unit.into(),
            coin,
            amount,
        };
        let holding_id = holding_command_id(self.batch, row);
        let holding_tx = format!("tx-{holding_id}");
        let write = |command: ImportRowCommand, flows: Vec<Flow>, estimated: bool, tx_id: String| {
            Ok(Outcome::Write { commands: vec![command], flows, estimated, linked: true, tx_id })
        };
        match (from, to) {
            (
                Leg::Cash { account_id: from_id, currency, amount: sent },
                Leg::Cash { account_id: to_id, currency: to_currency, amount: received },
            ) => {
                if from_id == to_id && currency == to_currency {
                    return Ok(Outcome::Skip("转出与转入是同一个账户，不需要转账".into()));
                }
                let mut command = self.command(row, id, &row.kind);
                command.fee_minor = self.convert(fee_minor, &row.currency, &currency, day)?;
                let mut flows = vec![
                    flow(from_source, &from_id, &currency, false, -sent),
                    flow(to_source, &to_id, &to_currency, false, received),
                ];
                if command.fee_minor > 0 {
                    flows.push(flow(from_source, &from_id, &currency, false, -command.fee_minor));
                }
                let estimated = currency != row.currency || to_currency != row.currency;
                (command.account_id, command.to_account_id) = (from_id, to_id);
                (command.amount_minor, command.currency) = (sent, currency);
                (command.to_amount_minor, command.to_currency) = (received, to_currency);
                write(command, flows, estimated, tx_id)
            }
            (Leg::Cash { account_id, currency, amount: sent }, Leg::Coin { account_id: holder, ticker, quantity }) => {
                let flows = vec![
                    flow(from_source, &account_id, &currency, false, -sent),
                    flow(to_source, &holder, &ticker, true, quantity),
                ];
                let mut command = self.command(row, holding_id, "coin_buy");
                (command.account_id, command.to_account_id) = (account_id, holder);
                (command.amount_minor, command.currency) = (sent, currency);
                command.coin = self.coin_trade(&ticker, quantity, amount, row)?;
                write(command, flows, true, holding_tx)
            }
            (Leg::Coin { account_id: holder, ticker, quantity }, Leg::Cash { account_id, currency, amount: received }) => {
                let flows = vec![
                    flow(from_source, &holder, &ticker, true, -quantity),
                    flow(to_source, &account_id, &currency, false, received),
                ];
                let mut command = self.command(row, holding_id, "coin_sell");
                (command.account_id, command.to_account_id) = (holder, account_id);
                (command.amount_minor, command.currency) = (received, currency);
                command.coin = self.coin_trade(&ticker, quantity, amount, row)?;
                write(command, flows, true, holding_tx)
            }
            (
                Leg::Coin { account_id: from_id, ticker: sold, quantity: sold_quantity },
                Leg::Coin { account_id: to_id, ticker, quantity },
            ) => {
                if from_id == to_id && sold == ticker {
                    return Ok(Outcome::Skip("转出与转入是同一个账户，不需要转账".into()));
                }
                if from_id != to_id && sold != ticker {
                    return Err(format!("{sold} 与 {ticker} 的兑换要导入到同一个投资账户"));
                }
                let flows = vec![
                    flow(from_source, &from_id, &sold, true, -sold_quantity),
                    flow(to_source, &to_id, &ticker, true, quantity),
                ];
                let mut command = self.command(row, holding_id, if sold == ticker { "coin_move" } else { "coin_swap" });
                (command.account_id, command.to_account_id) = (from_id, to_id);
                command.currency = self.base.clone();
                command.coin = self.coin_trade(&ticker, quantity, amount, row)?;
                (command.coin.sold_ticker, command.coin.sold_quantity_scaled) = (sold, sold_quantity);
                write(command, flows, true, holding_tx)
            }
        }
    }

    fn plan_broker(&self, row: &ParsedRow, amount: i64, id: String, tx_id: String) -> Result<Outcome, String> {
        let scale = self.scale(&row.currency);
        let broker = broker_details(row, scale)?;
        let account_id = self.destination(&row.account_ref).id.clone();
        let change = match row.kind.as_str() {
            "broker_buy" => -(amount + broker.fee_minor),
            "broker_sell" => amount - broker.fee_minor,
            "broker_dividend" | "broker_interest" => amount - broker.withholding_minor,
            "broker_cash_in" => amount,
            _ => -amount,
        };
        let mut command = self.command(row, id, &row.kind);
        command.account_id = account_id.clone();
        (command.amount_minor, command.currency) = (amount, row.currency.clone());
        command.payee = row.payee.clone();
        command.broker = broker;
        Ok(Outcome::Write {
            commands: vec![command],
            flows: vec![Flow { source: row.account_ref.clone(), account_id, unit: row.currency.clone(), coin: false, amount: change }],
            estimated: false,
            linked: true,
            tx_id,
        })
    }
}

/// Oldest first, whichever way the file runs, and what came back for an
/// expense after it.
fn in_order(mut rows: Vec<&ParsedRow>) -> Vec<&ParsedRow> {
    if let (Some(first), Some(last)) = (rows.first(), rows.last()) {
        if (&first.occurred_on, &first.occurred_time) > (&last.occurred_on, &last.occurred_time) {
            rows.reverse();
        }
    }
    let moments: HashMap<&str, (String, String)> = rows
        .iter()
        .map(|row| (row.source_key.as_str(), (row.occurred_on.clone(), row.occurred_time.clone())))
        .collect();
    rows.sort_by_cached_key(|row| {
        let own = (row.occurred_on.clone(), row.occurred_time.clone());
        let original = moments.get(row.original_source_key.as_str());
        let after = matches!(row.kind.as_str(), "refund" | "reimbursement");
        (original.filter(|_| after).map_or(own.clone(), |moment| moment.clone().max(own)), after)
    });
    rows
}

/// What the user chose for every source account, defaults included.
pub(super) fn account_targets(book: &LoroMap, batch: &ImportBatchState) -> AccountTargets {
    chosen_targets(default_targets(book, &batch.target_book_id, &source_uses(source_book_rows(batch))), batch)
}

fn chosen_targets(defaults: BTreeMap<String, (AccountTarget, &'static str)>, batch: &ImportBatchState) -> AccountTargets {
    defaults
        .into_iter()
        .map(|(source, (target, _))| {
            let target = batch.account_targets.get(&source).cloned().unwrap_or(target);
            (source, target)
        })
        .collect()
}

pub(super) fn plan_import<'a>(book: &'a LoroMap, batch: &'a ImportBatchState, ends: &ImportEnds) -> Result<ImportPlan<'a>, String> {
    let rows = in_order(source_book_rows(batch).collect());
    let uses = source_uses(rows.iter().copied());
    let defaults = default_targets(book, &batch.target_book_id, &uses);
    let hints = defaults
        .iter()
        .filter(|(source, (target, _))| batch.account_targets.get(*source).is_none_or(|chosen| chosen.mode == target.mode && chosen.target == target.target))
        .map(|(source, (_, hint))| (source.clone(), *hint))
        .collect();
    let targets = chosen_targets(defaults, batch);
    let destinations: BTreeMap<String, Destination> = targets
        .keys()
        .map(|source| (source.clone(), destination_of(book, &batch.target_book_id, &targets, source)))
        .collect();
    let parents: BTreeSet<String> = rows
        .iter()
        .filter(|row| !row.category_parent.is_empty())
        .map(|row| format!("{}|{}", row.kind, row.category_parent.trim()))
        .collect();
    let recoveries = || rows.iter().filter(|row| row.kind == "reimbursement" && !row.original_source_key.is_empty());
    let planner = Planner {
        book,
        batch,
        base: book_base_currency(book),
        targets,
        destinations,
        by_key: rows.iter().map(|row| (row.source_key.as_str(), *row)).collect(),
        last_recovery: recoveries().map(|row| (row.original_source_key.as_str(), row.row_number)).collect(),
        categories: Categories { book, batch, parents, found: Default::default() },
        missing: Default::default(),
        scales: Default::default(),
    };
    let transactions = book.get("transactions").and_then(ValueExt::map);
    let written = |id: &str| transactions.as_ref().is_some_and(|map| map.get(id).is_some());
    let existing_amounts = if matches!(batch.parsed.format.as_str(), "alipay" | "wechat") {
        existing_amount_index(book)
    } else {
        BTreeSet::new()
    };

    let mut planned = Vec::with_capacity(rows.len());
    for row in rows {
        let scale = planner.scale(&row.currency);
        let mut item = PlannedRow {
            row,
            amount_minor: 0,
            scale,
            status: "ready",
            message: row.warning.clone(),
            included: false,
            candidate: false,
            estimated: false,
            becomes: "",
            tx_id: planner.tx_id(row),
            category: None,
            linked: true,
            commands: Vec::new(),
            flows: Vec::new(),
        };
        let user_skipped = batch.row_include.get(&(row.row_number as i64)) == Some(&false);
        let amount = row_amount_minor(row, scale);
        item.amount_minor = amount.clone().unwrap_or(0);
        if matches!(row.kind.as_str(), "expense" | "income") {
            let (parent, name) = row_category(row);
            item.category = Some(planner.categories.target(&row.kind, &parent, &name));
        }
        item.becomes = match row.kind.as_str() {
            "expense" if row.reimbursable => "to_reimburse",
            "transfer" if !row.debt.is_empty() => "debt",
            "expense" => "expense",
            "income" => "income",
            "transfer" => "transfer",
            "payment" => "repayment",
            "refund" => "refund",
            "reimbursement" => "reimbursement",
            _ => "trade",
        };
        let duplicate = row.kind != "skip"
            && (written(&planner.tx_id(row)) || written(&format!("tx-{}", holding_command_id(batch, row))));
        let needed = planner.missing.borrow().clone();
        let outcome = if row.kind == "skip" {
            Ok(Outcome::Skip(row.warning.clone()))
        } else if !row.error.is_empty() {
            Err(row.error.clone())
        } else {
            amount.and_then(|amount| {
                if amount <= 0 && !row.kind.starts_with("broker_") {
                    return Err("金额必须大于零".into());
                }
                planner.plan(row, amount)
            })
        };
        if duplicate {
            // Already in the book: only its flow still counts, and no rate is
            // worth looking up for it.
            *planner.missing.borrow_mut() = needed;
            (item.status, item.message) = ("duplicate", "已导入过：同一源 key 已在目标账本".into());
            if let Ok(Outcome::Write { flows, .. }) = outcome {
                item.flows = flows;
            }
            planned.push(item);
            continue;
        }
        match outcome {
            Ok(Outcome::Skip(reason)) => (item.status, item.message) = ("skipped", reason),
            Err(error) if user_skipped => (item.status, item.message) = ("skipped", format!("已跳过：{error}")),
            Err(error) => (item.status, item.message) = ("error", error),
            Ok(Outcome::Write { commands, flows, estimated, linked, tx_id }) => {
                (item.commands, item.flows, item.estimated, item.linked, item.tx_id) = (commands, flows, estimated, linked, tx_id);
                if item.commands.iter().any(|command| command.kind.starts_with("coin_")) && row.kind != "expense" && row.kind != "income" {
                    item.becomes = "trade";
                }
                if user_skipped {
                    (item.status, item.message) = ("skipped", "已取消勾选".into());
                } else {
                    item.included = true;
                    let mut notes: Vec<String> = Vec::new();
                    if !row.warning.is_empty() {
                        notes.push(row.warning.clone());
                    }
                    if !item.linked {
                        notes.push("没有原账单，将进入「待解释」调整".into());
                    }
                    if item.estimated {
                        notes.push("按当天汇率或价格换算".into());
                    }
                    if notes.len() > usize::from(item.estimated) {
                        item.status = "warning";
                    }
                    if existing_amounts.contains(&(row.occurred_on.clone(), item.amount_minor.abs())) {
                        item.candidate = true;
                        notes.push("可能与已有流水重复（同日期同金额），未自动合并".into());
                    }
                    item.message = notes.join("；");
                }
            }
        }
        planned.push(item);
    }

    let mut plan = ImportPlan {
        hints,
        uses,
        accounts: planned_accounts(&planner, &planned),
        categories: Vec::new(),
        preview_categories: Vec::new(),
        openings: Vec::new(),
        closings: Vec::new(),
        missing_rates: BTreeMap::new(),
        rows: planned,
        targets: planner.targets.clone(),
        destinations: planner.destinations.clone(),
    };
    plan_categories(&planner, &mut plan);
    plan_holdings(&planner, &mut plan, ends)?;
    plan.missing_rates = planner.missing.take();
    Ok(plan)
}

/// The accounts the included rows post to: created, or given the currencies
/// they lack.
fn planned_accounts(planner: &Planner, rows: &[PlannedRow]) -> Vec<ImportAccountCommand> {
    let mut accounts: BTreeMap<String, ImportAccountCommand> = BTreeMap::new();
    for flow in rows.iter().filter(|row| row.included).flat_map(|row| &row.flows) {
        let destination = &planner.destinations[&flow.source];
        if destination.id == ACC_NONE {
            continue;
        }
        let account = accounts.entry(destination.id.clone()).or_insert_with(|| ImportAccountCommand {
            id: destination.id.clone(),
            name: destination.name.clone(),
            kind: destination.kind.clone(),
            subtype: destination.subtype.clone(),
            currency: destination.primary.clone(),
            currencies: Vec::new(),
            sources: BTreeMap::new(),
            outside_net_worth: destination.outside_net_worth,
        });
        account.sources.insert(flow.source.clone(), planner.target(&flow.source).coin.clone());
        if !flow.coin && flow.unit != account.currency && !account.currencies.contains(&flow.unit) {
            account.currencies.push(flow.unit.clone());
        }
    }
    accounts.into_values().collect()
}

fn plan_categories(planner: &Planner, plan: &mut ImportPlan) {
    let mut counts: BTreeMap<(String, String, String), (usize, usize, bool)> = BTreeMap::new();
    for item in plan.rows.iter().filter(|item| item.category.is_some() && item.row.error.is_empty()) {
        let (parent, name) = row_category(item.row);
        let kind = item.row.kind.clone();
        if !parent.is_empty() {
            let above = counts.entry((kind.clone(), parent.clone(), String::new())).or_default();
            above.2 |= item.included;
        }
        let key = if parent.is_empty() { (kind, name, String::new()) } else { (kind, parent, name) };
        let count = counts.entry(key).or_default();
        count.0 += 1;
        count.1 += usize::from(item.included);
        count.2 |= item.included;
    }
    // A category sorts before its subcategories, so it is there for them.
    for ((kind, top, sub), (rows, included, used)) in counts {
        let (parent, name) = if sub.is_empty() { (String::new(), top) } else { (top, sub) };
        let target = planner.categories.target(&kind, &parent, &name);
        let parent_name = planner.categories.stored(&target.parent_id).map(|category| category.name).unwrap_or_else(|| {
            if target.parent_id.is_empty() { String::new() } else { parent.clone() }
        });
        if !target.exists && used {
            plan.categories.push(ImportCategoryCommand {
                id: target.id.clone(),
                name: target.name.clone(),
                kind: kind.clone(),
                parent_id: target.parent_id.clone(),
            });
        }
        plan.preview_categories.push(ImportCategory {
            name,
            parent,
            kind,
            rows: rows as i64,
            included_rows: included as i64,
            used,
            target_id: target.id.clone(),
            mapped_category_id: if target.exists { target.id } else { String::new() },
            mapped_category_name: target.name,
            mapped_parent_id: target.parent_id,
            mapped_parent_name: parent_name,
            create_new: !target.exists,
        });
    }
}

/// Quantities have to be there before they are sold. What the file sells but
/// never bought was held before it starts.
fn plan_holdings(planner: &Planner, plan: &mut ImportPlan, ends: &ImportEnds) -> Result<(), String> {
    struct Position {
        source: String,
        first_on: String,
        held: i64,
        lowest: i64,
    }
    let mut positions: BTreeMap<(String, String), Position> = BTreeMap::new();
    for item in plan.rows.iter().filter(|item| item.included) {
        for flow in item.flows.iter().filter(|flow| flow.coin) {
            let held = || holding_quantity(planner.book, &flow.account_id, &flow.unit);
            let position = positions.entry((flow.account_id.clone(), flow.unit.clone())).or_insert_with(|| {
                let held = held();
                Position { source: flow.source.clone(), first_on: item.row.occurred_on.clone(), held, lowest: held.min(0) }
            });
            position.held += flow.amount;
            position.lowest = position.lowest.min(position.held);
        }
    }
    for ((account_id, ticker), position) in positions {
        let ending = ends
            .balances
            .iter()
            .filter(|(key, _)| {
                key.rsplit_once('|').is_some_and(|(source, unit)| {
                    unit == ticker && planner.destinations.get(source).is_some_and(|item| item.id == account_id)
                })
            })
            .map(|(key, text)| import::amount_minor(text, 8).map_err(|error| format!("期末余额 {key}：{error}")))
            .sum::<Result<i64, String>>()
            .map(|total| ends.balances.keys().any(|key| key.ends_with(&format!("|{ticker}"))).then_some(total))?;
        let opening = (-position.lowest).max(ending.map_or(0, |ending| ending - position.held));
        let set = |name: &str, day: &str, quantity: i64, description: &str| -> Result<ImportRowCommand, String> {
            Ok(ImportRowCommand {
                id: format!("imp-{name}-{}", &import_hash(&[&planner.batch.batch_id, &account_id, &ticker])[..20]),
                kind: "coin_set".into(),
                account_id: account_id.clone(),
                currency: planner.base.clone(),
                occurred_on: day.into(),
                description: format!("{description} · {ticker}"),
                source_key: format!("{name}|{}|{ticker}", position.source),
                coin: ImportCoinTrade {
                    ticker: ticker.clone(),
                    quantity_scaled: quantity,
                    price_scaled: planner.coin_price(&ticker, day)?,
                    ..ImportCoinTrade::default()
                },
                ..ImportRowCommand::default()
            })
        };
        if opening > 0 {
            let held = holding_quantity(planner.book, &account_id, &ticker);
            let command = set("00000000", &position.first_on, held + opening, "导入期初")?;
            plan.openings.push(command);
        }
        if let Some(ending) = ending.filter(|ending| *ending != position.held + opening) {
            let command = set("99999999", &ends.cutoff_on, ending, "导入对账差异")?;
            plan.closings.push(command);
        }
    }
    Ok(())
}

fn holding_quantity(book: &LoroMap, account_id: &str, ticker: &str) -> i64 {
    let Some(instrument) = crypto_instrument(book, ticker) else {
        return 0;
    };
    let deep = book.get_deep_value();
    deep.as_map()
        .and_then(|map| replay_cost(map).positions.get(&(account_id.to_string(), instrument)).copied())
        .map_or(0, |(quantity, _)| quantity)
}

pub(super) fn crypto_instrument(book: &LoroMap, ticker: &str) -> Option<String> {
    let instruments = book.get("instruments").and_then(ValueExt::map)?;
    instruments.keys().map(|key| key.to_string()).find(|key| {
        instruments.get(key).and_then(ValueExt::map).is_some_and(|instrument| {
            map_string(&instrument, "instrument_type").as_deref() == Some("crypto")
                && map_string(&instrument, "ticker").is_some_and(|value| value.eq_ignore_ascii_case(ticker))
        })
    })
}

impl ImportPlan<'_> {
    fn account_label(&self, source: &str) -> String {
        let name = &self.destinations[source].name;
        match self.targets[source].coin.as_str() {
            "" => name.clone(),
            coin => format!("{name} · {coin}"),
        }
    }

    fn labels(&self, row: &ParsedRow) -> (String, String) {
        if row.kind == "skip" {
            return (import_label(&row.account_ref), String::new());
        }
        let (from, to) = (import_label(&row.account_ref), self.account_label(&row.account_ref));
        if !matches!(row.kind.as_str(), "transfer" | "payment") {
            return (from, to);
        }
        (
            format!("{from} → {}", import_label(&row.target_ref)),
            format!("{to} → {}", self.account_label(&row.target_ref)),
        )
    }

    pub(super) fn count(&self, status: &str) -> i64 {
        self.rows.iter().filter(|row| row.status == status).count() as i64
    }

    pub(super) fn preview_accounts(&self, book: &LoroMap) -> Vec<ImportAccount> {
        self.uses
            .iter()
            .map(|(source, usage)| {
                let (target, destination) = (&self.targets[source], &self.destinations[source]);
                ImportAccount {
                    source_id: source.clone(),
                    label: import_label(source),
                    rows: usage.rows as i64,
                    first_on: usage.first_on.clone(),
                    last_on: usage.last_on.clone(),
                    mode: target.mode.clone(),
                    target: target.target.clone(),
                    name: target.name.clone(),
                    kind: target.kind.clone(),
                    subtype: target.subtype.clone(),
                    currency: target.currency.clone(),
                    coin: target.coin.clone(),
                    outside_net_worth: destination.outside_net_worth,
                    hint: self.hints.get(source).copied().unwrap_or_default().into(),
                    account_id: destination.id.clone(),
                    account_name: destination.name.clone(),
                    create_new: !destination.exists,
                    current_minor: account_bucket_balances(book, &destination.id).get(&target.currency).copied().unwrap_or(0),
                    scale: currency_scale_in(book, &target.currency),
                }
            })
            .collect()
    }

    /// The buckets a source account's rows move, for the ending balances.
    pub(super) fn preview_balances(&self, book: &LoroMap) -> Vec<ImportBalance> {
        let mut buckets: BTreeMap<(String, String), (i64, bool, String, i64)> = BTreeMap::new();
        for (included, flow) in self.rows.iter().flat_map(|row| row.flows.iter().map(|flow| (row.included, flow))) {
            if flow.account_id == ACC_NONE {
                continue;
            }
            let bucket = buckets
                .entry((flow.source.clone(), flow.unit.clone()))
                .or_insert((0, flow.coin, flow.account_id.clone(), 0));
            bucket.0 += 1;
            bucket.3 += if included { flow.amount } else { 0 };
        }
        // The money a coin was spent through starts and ends at nothing.
        buckets.retain(|(source, _), (_, coin, _, _)| *coin || self.targets[source].coin.is_empty());
        buckets
            .into_iter()
            .map(|((source_id, unit), (rows, coin, account_id, flow_minor))| ImportBalance {
                account_label: import_label(&source_id),
                source_id,
                scale: if coin { 8 } else { currency_scale_in(book, &unit) },
                rows,
                coin,
                current_minor: if coin {
                    holding_quantity(book, &account_id, &unit)
                } else {
                    account_bucket_balances(book, &account_id).get(&unit).copied().unwrap_or(0)
                },
                account_id,
                flow_minor,
                currency: unit,
            })
            .collect()
    }

    pub(super) fn preview_categories(&self) -> Vec<ImportCategory> {
        self.preview_categories.clone()
    }

    /// One page of rows, in the file's order: those of a status, or all.
    pub(super) fn preview_rows(&self, status: &str, offset: usize, limit: usize) -> Vec<ImportRow> {
        let mut rows: Vec<&PlannedRow> = self.rows.iter().filter(|row| status.is_empty() || row.status == status).collect();
        rows.sort_by_key(|item| item.row.row_number);
        rows.into_iter()
            .skip(offset)
            .take(limit)
            .map(|item| {
                let (account_label, target_account_name) = self.labels(item.row);
                ImportRow {
                    row_number: item.row.row_number as i64,
                    occurred_on: item.row.occurred_on.clone(),
                    source_type: item.row.source_type.clone(),
                    description: item.row.description.clone(),
                    amount_minor: item.amount_minor,
                    currency: item.row.currency.clone(),
                    scale: item.scale,
                    account_label,
                    target_account_name,
                    category_label: match (&item.category, item.row.kind.as_str()) {
                        (Some(category), _) => category.name.clone(),
                        (None, "refund" | "reimbursement") if item.linked => "关联原支出".into(),
                        (None, "refund" | "reimbursement") => "待解释".into(),
                        _ => String::new(),
                    },
                    status: item.status.into(),
                    message: item.message.clone(),
                    included: item.included,
                }
            })
            .collect()
    }

    /// What the two confirmations show.
    pub(super) fn review(&self, book: &LoroMap, digest: String) -> ImportReview {
        let mut accounts: Vec<ImportAccountChange> = self
            .accounts
            .iter()
            .map(|account| {
                let rows = self
                    .rows
                    .iter()
                    .filter(|row| row.included && row.flows.iter().any(|flow| flow.account_id == account.id))
                    .count() as i64;
                let held = account_map(book, &account.id)
                    .map(|map| account_currency_settings(&map))
                    .map(|settings| settings.currencies.into_iter().chain([settings.primary_currency]).collect::<BTreeSet<_>>())
                    .unwrap_or_default();
                ImportAccountChange {
                    id: account.id.clone(),
                    name: account.name.clone(),
                    kind: account.kind.clone(),
                    subtype: account.subtype.clone(),
                    create_new: held.is_empty(),
                    currency: account.currency.clone(),
                    currencies: account.currencies.clone(),
                    added_currencies: if held.is_empty() {
                        Vec::new()
                    } else {
                        account.currencies.iter().filter(|code| !held.contains(*code)).cloned().collect()
                    },
                    sources: account.sources.keys().map(|source| import_label(source)).collect(),
                    coins: account.sources.values().filter(|coin| !coin.is_empty()).cloned().collect::<BTreeSet<_>>().into_iter().collect(),
                    rows,
                    outside_net_worth: account.outside_net_worth,
                }
            })
            .collect();
        accounts.sort_by(|left, right| right.rows.cmp(&left.rows).then_with(|| left.name.cmp(&right.name)));
        let mut kinds: BTreeMap<&str, i64> = BTreeMap::new();
        for row in self.rows.iter().filter(|row| row.included) {
            *kinds.entry(row.becomes).or_default() += 1;
        }
        let included = |test: &dyn Fn(&PlannedRow) -> bool| self.rows.iter().filter(|row| row.included && test(row)).count() as i64;
        ImportReview {
            digest,
            accounts,
            unassigned_rows: included(&|row| row.flows.iter().any(|flow| flow.account_id == ACC_NONE)),
            categories: self.preview_categories.iter().filter(|category| category.used).cloned().collect(),
            kinds: kinds.into_iter().map(|(kind, rows)| ImportKindCount { kind: kind.into(), rows }).collect(),
            rows: included(&|_| true),
            first_on: self.rows.iter().filter(|row| row.included).map(|row| row.row.occurred_on.clone()).min().unwrap_or_default(),
            last_on: self.rows.iter().filter(|row| row.included).map(|row| row.row.occurred_on.clone()).max().unwrap_or_default(),
            estimated_rows: included(&|row| row.estimated),
            unlinked_rows: included(&|row| !row.linked),
            opening_holdings: self.openings.len() as i64,
            skipped_rows: self.count("skipped"),
            duplicate_rows: self.count("duplicate"),
        }
    }
}

/// Creates the account, or gives the one there the currencies it lacks, and
/// remembers the source accounts it takes.
pub(super) fn apply_import_account(book: &LoroMap, command: &ImportAccountCommand) -> Result<(), String> {
    match account_map(book, &command.id) {
        Err(_) => create_account(
            book,
            &command.id,
            NewAccount {
                name: &command.name,
                kind: &command.kind,
                currency: &command.currency,
                group_id: "",
                institution: "",
                website: "",
                currency_settings: Some(&AccountCurrencySettings {
                    multi_currency: !command.currencies.is_empty(),
                    currencies: command.currencies.clone(),
                    settle_mode: "spend".into(),
                    ..AccountCurrencySettings::default()
                }),
                subtype: &command.subtype,
                tax_treatment: if command.subtype == "retirement" { "taxable" } else { "" },
                display_crypto: "",
            },
        )
        .and_then(|()| {
            if command.outside_net_worth { set_outside_net_worth(book, &command.id, true) } else { Ok(()) }
        })?,
        Ok(account) => {
            let mut settings = account_currency_settings(&account);
            let lacks = |code: &&String| **code != settings.primary_currency && !settings.currencies.contains(code);
            let added: Vec<String> = command.currencies.iter().filter(lacks).cloned().collect();
            if !added.is_empty() && account_supports_multi_currency(&account) {
                if !settings.multi_currency {
                    (settings.multi_currency, settings.settle_mode) = (true, "spend".into());
                }
                settings.currencies.extend(added);
                write_account_currencies(book, &command.id, &settings)?;
            }
        }
    }
    remember_sources(&account_map(book, &command.id)?, &command.sources)
}

/// Posts one coin row: bought, sold, swapped, moved, or set to a quantity.
pub(super) fn apply_coin_row(book: &LoroMap, issued_at: &str, row: &ImportRowCommand) -> Result<(), String> {
    let coin = &row.coin;
    let instrument = import_coin(book, &coin.ticker)?;
    let trade = |holder: &str, side: &str, price: i64, paid: Option<i64>, settlement: Option<&TokenSettlement>, cash: Option<&str>| {
        record_trade(
            book,
            &row.id,
            issued_at,
            holder,
            &instrument,
            side,
            coin.quantity_scaled,
            price,
            0,
            "",
            paid,
            settlement,
            None,
            None,
            cash,
            cash.map(|_| row.currency.as_str()),
            cash.map(|_| row.amount_minor),
            &row.occurred_on,
            &row.description,
        )
    };
    // The price follows from what was paid, so cost and cash agree.
    let value = if row.currency == book_base_currency(book) { row.amount_minor } else { coin.value_minor };
    match row.kind.as_str() {
        "coin_buy" => trade(&row.to_account_id, "buy", 0, Some(value), None, Some(&row.account_id)),
        "coin_sell" => trade(&row.account_id, "sell", 0, Some(value), None, Some(&row.to_account_id)),
        "coin_swap" => {
            let sold = TokenSettlement {
                instrument_id: import_coin(book, &coin.sold_ticker)?,
                quantity_scaled: coin.sold_quantity_scaled,
            };
            trade(&row.account_id, "buy", coin.price_scaled, None, Some(&sold), None)
        }
        "coin_move" => transfer_holding(
            book,
            &row.id,
            issued_at,
            &row.account_id,
            &row.to_account_id,
            &instrument,
            coin.quantity_scaled,
            0,
            &row.occurred_on,
            &row.description,
        ),
        _ => sync_position(
            book,
            &row.id,
            issued_at,
            &row.account_id,
            &instrument,
            coin.quantity_scaled,
            coin.price_scaled,
            &row.occurred_on,
            &row.description,
        ),
    }
}

fn import_coin(book: &LoroMap, ticker: &str) -> Result<String, String> {
    if let Some(id) = crypto_instrument(book, ticker) {
        return Ok(id);
    }
    create_instrument(book, ticker, "", ticker, "crypto", "", 1, "", "", 0, "", 0, 0, 0, "", "", 0, 0)
}
