//! Spending and income categories.

use super::*;

/// The categories a new book starts with. An older book gets the missing ones
/// on load: `id`, `name`, `kind`, `sort_order`, and the `parent_id` of a
/// subcategory (empty for a top-level one). A subcategory's kind is its parent's.
pub(super) const DEFAULT_CATEGORIES: &[(&str, &str, &str, i64, &str)] = &[
    ("cat-food", "餐饮", "expense", 0, ""),
    ("cat-transport", "交通", "expense", 1, ""),
    ("cat-shopping", "购物", "expense", 2, ""),
    ("cat-housing", "居住", "expense", 3, ""),
    ("cat-entertainment", "娱乐", "expense", 4, ""),
    ("cat-health", "医疗", "expense", 5, ""),
    ("cat-other-expense", "其他支出", "expense", 6, ""),
    ("cat-salary", "工资", "income", 0, ""),
    ("cat-bonus", "奖金", "income", 1, ""),
    ("cat-interest", "利息", "income", 2, ""),
    ("cat-other-income", "其他收入", "income", 3, ""),
    ("cat-fx-loss", "汇兑损失", "expense", 7, ""),
    ("cat-fx-gain", "汇兑收益", "income", 4, ""),
    ("cat-transfer-fee", "手续费", "expense", 13, ""),
    ("cat-investment-fee", "投资费用", "expense", 8, ""),
    ("cat-investment-loss", "投资亏损", "expense", 9, ""),
    ("cat-investment-tax", "投资税", "expense", 10, ""),
    ("cat-investment-gain", "投资收益", "income", 5, ""),
    ("cat-dividend-income", "股息收入", "income", 6, ""),
    ("cat-opening", "期初余额", "adjustment", 0, ""),
    ("cat-suspense", "待解释", "adjustment", 1, ""),
    ("cat-valuation", "估值变动", "adjustment", 2, ""),
    ("cat-balance-adjust", "余额校正", "adjustment", 3, ""),
    ("cat-social", "人情", "expense", 11, ""),
    ("cat-family", "家庭", "expense", 12, ""),
    ("cat-food-meals", "三餐", "expense", 0, "cat-food"),
    ("cat-food-snacks", "零食", "expense", 1, "cat-food"),
    ("cat-food-drinks", "烟酒", "expense", 2, "cat-food"),
    ("cat-transport-transit", "公共交通", "expense", 0, "cat-transport"),
    ("cat-transport-fuel", "加油", "expense", 1, "cat-transport"),
    ("cat-transport-travel", "旅行", "expense", 2, "cat-transport"),
    ("cat-shopping-daily", "日用品", "expense", 0, "cat-shopping"),
    ("cat-shopping-clothes", "衣服", "expense", 1, "cat-shopping"),
    ("cat-shopping-digital", "数码", "expense", 2, "cat-shopping"),
    ("cat-shopping-beauty", "美妆", "expense", 3, "cat-shopping"),
    ("cat-housing-rent", "房租房贷", "expense", 0, "cat-housing"),
    ("cat-housing-utilities", "水电煤", "expense", 1, "cat-housing"),
    ("cat-housing-phone", "话费网费", "expense", 2, "cat-housing"),
    ("cat-entertainment-leisure", "休闲", "expense", 0, "cat-entertainment"),
    ("cat-entertainment-sports", "运动", "expense", 1, "cat-entertainment"),
    ("cat-entertainment-learning", "学习", "expense", 2, "cat-entertainment"),
    ("cat-social-gifts", "请客送礼", "expense", 0, "cat-social"),
    ("cat-social-red-packet", "发红包", "expense", 1, "cat-social"),
    ("cat-family-kids", "孩子", "expense", 0, "cat-family"),
    ("cat-family-pets", "宠物", "expense", 1, "cat-family"),
    ("cat-other-income-allowance", "生活费", "income", 0, "cat-other-income"),
    ("cat-other-income-red-packet", "收红包", "income", 1, "cat-other-income"),
    ("cat-other-income-side", "外快", "income", 2, "cat-other-income"),
];

pub(super) fn category_map(book: &LoroMap, id: &str) -> Result<LoroMap, String> {
    let categories = book
        .get("categories")
        .and_then(ValueExt::map)
        .ok_or("the book has no categories")?;
    categories
        .get(id)
        .and_then(ValueExt::map)
        .ok_or_else(|| format!("no category {id}"))
}

pub(super) fn category_kind(book: &LoroMap, id: &str) -> Result<String, String> {
    category_field(book, id, "kind")
}

pub(super) fn category_name(book: &LoroMap, id: &str) -> Result<String, String> {
    let name = category_field(book, id, "name")?;
    Ok(if name.is_empty() { id.to_owned() } else { name })
}

fn category_field(book: &LoroMap, id: &str, key: &str) -> Result<String, String> {
    let category = category_map(book, id)?;
    Ok(map_string(&category, key).unwrap_or_default())
}

pub(super) fn insert_categories(
    categories: &LoroMap,
    entries: &[(&str, &str, &str, i64, &str)],
) -> Result<(), String> {
    for &(id, name, kind, order, parent) in entries {
        let category = categories
            .ensure_mergeable_map(id)
            .map_err(|error| error.to_string())?;
        category
            .insert("name", name)
            .map_err(|error| error.to_string())?;
        category
            .insert("kind", kind)
            .map_err(|error| error.to_string())?;
        category
            .insert("sort_order", json!(order))
            .map_err(|error| error.to_string())?;
        category
            .insert("archived", json!(false))
            .map_err(|error| error.to_string())?;
        if !parent.is_empty() {
            category
                .insert("parent_id", parent)
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// Categories the app itself posts to or falls back on: they stay.
const PROTECTED_CATEGORIES: &[&str] = &[
    "cat-other-expense",
    "cat-other-income",
    "cat-fx-loss",
    "cat-fx-gain",
    "cat-transfer-fee",
    "cat-balance-adjust",
    "cat-investment-fee",
    "cat-investment-loss",
    "cat-investment-tax",
    "cat-investment-gain",
    "cat-dividend-income",
    "cat-opening",
    "cat-suspense",
    "cat-valuation",
];

fn category_name_checked(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("a category needs a name".into());
    }
    if name.chars().count() > 40 {
        return Err("the category's name is too long".into());
    }
    Ok(name)
}

/// An icon key: lowercase letters, digits and hyphens, or empty.
fn category_icon_checked(icon: &str) -> Result<&str, String> {
    let icon = icon.trim();
    if icon.len() > 32 || !icon.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
        return Err(format!("{icon} is not an icon"));
    }
    Ok(icon)
}

/// A color as `#rrggbb`, or empty.
fn category_color_checked(color: &str) -> Result<&str, String> {
    let color = color.trim();
    let valid = color.is_empty()
        || (color.len() == 7
            && color.starts_with('#')
            && color[1..].chars().all(|c| c.is_ascii_hexdigit()));
    if !valid {
        return Err(format!("{color} is not a color"));
    }
    Ok(color)
}

pub(super) fn create_category(
    book: &LoroMap,
    command_id: &str,
    name: &str,
    kind: &str,
    parent_id: &str,
    icon: &str,
    color: &str,
) -> Result<(), String> {
    let name = category_name_checked(name)?;
    let icon = category_icon_checked(icon)?;
    let color = category_color_checked(color)?;
    if kind != "expense" && kind != "income" {
        return Err(format!("a category is for expense or income, not {kind}"));
    }
    let parent_id = parent_id.trim();
    if !parent_id.is_empty() {
        let parent = category_map(book, parent_id)?;
        if map_string(&parent, "kind").as_deref() != Some(kind) {
            return Err("a subcategory has its parent's kind".into());
        }
        if !map_string(&parent, "parent_id").unwrap_or_default().is_empty() {
            return Err("a subcategory cannot have subcategories".into());
        }
    }
    let categories = book
        .ensure_mergeable_map("categories")
        .map_err(|error| error.to_string())?;
    let id = format!("cat-user-{command_id}");
    if categories.get(&id).is_some() {
        return Err("the category already exists".into());
    }
    // After the categories already there.
    let order = categories
        .get_value()
        .into_map()
        .ok()
        .map(|map| {
            map.values()
                .filter_map(LoroValue::as_map)
                .filter(|item| string_of(Some(item), "parent_id").unwrap_or_default() == parent_id)
                .map(|item| int_of(Some(item), "sort_order"))
                .max()
                .map_or(0, |max| max + 1)
        })
        .unwrap_or(0);
    let category = categories
        .ensure_mergeable_map(&id)
        .map_err(|error| error.to_string())?;
    for (key, value) in [("name", name), ("kind", kind), ("parent_id", parent_id), ("icon", icon), ("color", color)] {
        category.insert(key, value).map_err(|error| error.to_string())?;
    }
    category
        .insert("sort_order", json!(order))
        .map_err(|error| error.to_string())?;
    category
        .insert("archived", json!(false))
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub(super) fn update_category(
    book: &LoroMap,
    category_id: &str,
    name: Option<&str>,
    icon: Option<&str>,
    color: Option<&str>,
    archived: Option<bool>,
) -> Result<(), String> {
    let category = category_map(book, category_id)?;
    let kind = map_string(&category, "kind").unwrap_or_default();
    if kind != "expense" && kind != "income" {
        return Err("this category cannot be edited".into());
    }
    if let Some(name) = name {
        let name = category_name_checked(name)?;
        category.insert("name", name).map_err(|error| error.to_string())?;
    }
    if let Some(icon) = icon {
        let icon = category_icon_checked(icon)?;
        category.insert("icon", icon).map_err(|error| error.to_string())?;
    }
    if let Some(color) = color {
        let color = category_color_checked(color)?;
        category.insert("color", color).map_err(|error| error.to_string())?;
    }
    if let Some(archived) = archived {
        if archived && PROTECTED_CATEGORIES.contains(&category_id) {
            return Err("this category cannot be removed".into());
        }
        category
            .insert("archived", json!(archived))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn read_categories(book: &LoroMapValue, base_currency: &str, base_scale: i64) -> Vec<Category> {
    let Some(categories) = book.get("categories").and_then(LoroValue::as_map) else {
        return Vec::new();
    };
    let totals = category_totals(book, base_currency);
    let mut out: Vec<(u8, i64, Category)> = categories
        .iter()
        .map(|(id, value)| {
            let map = value.as_map();
            let kind = string_of(map, "kind").unwrap_or_default();
            let (raw, missing_fx) = totals.get(id).copied().unwrap_or((0, false));
            let total_minor = if kind == "income" { -raw } else { raw };
            let parent_id = string_of(map, "parent_id").unwrap_or_default();
            // Subcategories after every top-level one, so a kind's first
            // category stays a top-level one.
            let rank = match kind.as_str() {
                "expense" => 0,
                "income" => 1,
                _ => 2,
            } * 2
                + u8::from(!parent_id.is_empty());
            let category = Category {
                id: id.clone(),
                name: string_of(map, "name").unwrap_or_else(|| id.clone()),
                kind,
                parent_id,
                archived: bool_of(map, "archived"),
                icon: string_of(map, "icon").unwrap_or_default(),
                color: string_of(map, "color").unwrap_or_default(),
                total_minor,
                currency: base_currency.into(),
                scale: base_scale,
                missing_fx,
            };
            (rank, int_of(map, "sort_order"), category)
        })
        .collect();
    out.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| a.1.cmp(&b.1))
            .then_with(|| a.2.name.cmp(&b.2.name))
    });
    out.into_iter().map(|(_, _, category)| category).collect()
}

fn category_totals(book: &LoroMapValue, base_currency: &str) -> BTreeMap<String, (i64, bool)> {
    let mut totals: BTreeMap<String, (i64, bool)> = BTreeMap::new();
    let Some(postings) = book.get("postings").and_then(LoroValue::as_map) else {
        return totals;
    };
    let fx_rates = book.get("fx_rates").and_then(LoroValue::as_map);
    for posting in postings.values() {
        let Some(map) = posting.as_map() else {
            continue;
        };
        if string_of(Some(map), "target_type").as_deref() != Some("category") {
            continue;
        }
        let Some(category_id) = string_of(Some(map), "target_id") else {
            continue;
        };
        let currency = string_of(Some(map), "currency").unwrap_or_else(|| base_currency.into());
        let value = int_of(Some(map), "book_value_minor");
        let entry = totals.entry(category_id).or_insert((0, false));
        match convert_to_base(value, &currency, base_currency, fx_rates) {
            Some(converted) => entry.0 += converted,
            None => entry.1 = true,
        }
    }
    totals
}
