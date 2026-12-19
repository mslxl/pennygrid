//! Parsing and normalizing Qianji's JSON export.
//!
//! The export is a flat array. Keys and account ids are read as text even when
//! the file writes them as numbers, because they are opaque 64-bit identifiers
//! and must never pass through an f64. Money is kept as its decimal text until
//! the target book's currency scale is known; conversion to integer minor units
//! is exact and rejects values that do not fit that scale.

use std::collections::BTreeMap;

use serde_json::Value;
use sha2::{Digest, Sha256};

/// One source book found in the file. Qianji's export can contain several.
#[derive(Debug, Clone)]
pub(crate) struct ParsedBook {
    pub id: String,
    pub name: String,
    pub rows: usize,
}

/// A normalized bill. `kind` is one of `expense`, `income`, `transfer`,
/// `refund`, `reimbursement`, `skip`; `error` and `warning` hold the first
/// problem found while parsing.
#[derive(Debug, Clone)]
pub(crate) struct ParsedRow {
    pub row_number: usize,
    pub book_id: String,
    pub book_name: String,
    pub source_key: String,
    pub occurred_on: String,
    pub source_type: String,
    pub kind: String,
    pub amount_text: String,
    pub currency: String,
    pub account_ref: String,
    pub target_ref: String,
    pub category_name: String,
    pub description: String,
    pub source_created_by: String,
    pub original_source_key: String,
    pub exclude_income_expense: bool,
    pub exclude_budget: bool,
    pub fee_text: String,
    pub platform: i64,
    pub has_images: bool,
    pub error: String,
    pub warning: String,
    /// Broker rows carry the security and trade details the generic bill
    /// fields cannot express.
    pub broker: Option<BrokerRow>,
}

/// One broker-statement row's security identity and per-unit values. Money is
/// kept as source text until the target currency scale is known.
#[derive(Debug, Clone, Default)]
pub(crate) struct BrokerRow {
    pub ticker: String,
    pub name: String,
    pub mic: String,
    pub instrument_type: String,
    pub quantity_text: String,
    pub price_text: String,
    pub withholding_text: String,
}

/// Everything the preview needs from one export file.
#[derive(Debug, Clone)]
pub(crate) struct ParsedFile {
    pub file_hash: String,
    pub format: String,
    pub books: Vec<ParsedBook>,
    pub rows: Vec<ParsedRow>,
    /// Raw header row of a CSV/XLSX file, in source order.
    pub headers: Vec<String>,
    /// Canonical field (`date`, `amount`, ...) to source header.
    pub mapping: std::collections::BTreeMap<String, String>,
    /// Headers no canonical field claims, so the preview can say so.
    pub unknown_columns: Vec<String>,
    /// `net`: the amount is what moved; `gross`: the amount includes fee or
    /// discount and is reduced before posting.
    pub amount_mode: String,
    /// File-level problem the preview should show (missing required columns).
    pub header_warning: String,
}

/// Parses the export. A malformed top-level file is fatal; a malformed row is
/// kept with `error` so the preview can show it instead of dropping it.
pub(crate) fn parse_qianji_json(raw: &str, default_currency: &str) -> Result<ParsedFile, String> {
    let text = raw.trim_start_matches('\u{feff}');
    let value: Value =
        serde_json::from_str(text).map_err(|error| format!("钱迹 JSON 解析失败：{error}"))?;
    let Value::Array(items) = value else {
        return Err("钱迹 JSON 顶层应是一个账单数组".into());
    };

    let file_hash = sha256_hex(text);
    let mut books: BTreeMap<String, ParsedBook> = BTreeMap::new();
    let mut rows = Vec::with_capacity(items.len());
    for (index, value) in items.iter().enumerate() {
        let Some(object) = value.as_object() else {
            rows.push(ParsedRow {
                row_number: index + 1,
                book_id: String::new(),
                book_name: String::new(),
                source_key: format!("row-{}", index + 1),
                occurred_on: String::new(),
                source_type: "未知".into(),
                kind: "skip".into(),
                amount_text: String::new(),
                currency: default_currency.to_uppercase(),
                account_ref: String::new(),
                target_ref: String::new(),
                category_name: String::new(),
                description: String::new(),
                source_created_by: String::new(),
                original_source_key: String::new(),
                exclude_income_expense: false,
                exclude_budget: false,
                fee_text: String::new(),
                platform: 0,
                has_images: false,
                error: "这一行不是 JSON 对象".into(),
                warning: String::new(),
                broker: None,
            });
            continue;
        };
        let row = parse_row(object, index + 1, &file_hash, default_currency);
        let book_id = row.book_id.clone();
        let book_name = row.book_name.clone();
        let entry = books.entry(book_id.clone()).or_insert_with(|| ParsedBook {
            id: book_id,
            name: if book_name.is_empty() {
                "未命名钱迹账本".into()
            } else {
                book_name
            },
            rows: 0,
        });
        entry.rows += 1;
        rows.push(row);
    }
    Ok(ParsedFile {
        file_hash,
        format: "json".into(),
        books: books.into_values().collect(),
        rows,
        headers: Vec::new(),
        mapping: std::collections::BTreeMap::new(),
        unknown_columns: Vec::new(),
        amount_mode: "net".into(),
        header_warning: String::new(),
    })
}

fn parse_row(
    object: &serde_json::Map<String, Value>,
    row_number: usize,
    file_hash: &str,
    default_currency: &str,
) -> ParsedRow {
    let source_type = text(object, "type").unwrap_or_default();
    let date_text = text(object, "date").unwrap_or_default();
    let occurred_on = date_text.get(..10).unwrap_or("").to_string();
    let source_key = text(object, "key")
        .filter(|key| !key.is_empty())
        .unwrap_or_else(|| {
            let normalized = format!(
                "{file_hash}|{row_number}|{date_text}|{}|{}|{source_type}",
                text(object, "money").unwrap_or_default(),
                text(object, "currency").unwrap_or_default(),
            );
            format!("row-{}", &sha256_hex(&normalized)[..20])
        });
    let book_id = text(object, "bookid").unwrap_or_default();
    let book_name = text(object, "bookname").unwrap_or_default();
    let currency = text(object, "currency")
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| default_currency.to_string())
        .to_uppercase();
    let amount_text = text(object, "money").unwrap_or_default();
    let extra = object.get("extra").and_then(Value::as_object);
    let transfee = extra
        .and_then(|extra| text(extra, "transfee"))
        .unwrap_or_default();
    let fee_text = match amount_minor(&transfee, 8) {
        Ok(value) if value > 0 => transfee.clone(),
        _ => String::new(),
    };
    let platform = extra
        .and_then(|extra| text(extra, "platform"))
        .and_then(|value| value.parse::<i64>().ok())
        .or_else(|| text(object, "platform").and_then(|value| value.parse::<i64>().ok()))
        .unwrap_or(0);
    let has_images = extra
        .and_then(|extra| extra.get("images"))
        .and_then(Value::as_array)
        .is_some_and(|images| !images.is_empty());
    let billflag = text(object, "billflag").unwrap_or_default();
    let (exclude_income_expense, exclude_budget) = bill_flags(&billflag);
    let original_source_key = text(object, "sourceid")
        .filter(|value| !value.is_empty())
        .or_else(|| {
            extra
                .and_then(|extra| text(extra, "bxsid"))
                .filter(|value| !value.is_empty())
        })
        .unwrap_or_default();

    let (kind, skip_warning) = kind_of(&source_type, &original_source_key);
    let mut row = ParsedRow {
        row_number,
        book_id,
        book_name,
        source_key,
        occurred_on: occurred_on.clone(),
        source_type,
        kind,
        amount_text,
        currency,
        account_ref: String::new(),
        target_ref: String::new(),
        category_name: text(object, "category").unwrap_or_default(),
        description: text(object, "remark").unwrap_or_default(),
        source_created_by: text(object, "username").unwrap_or_default(),
        original_source_key,
        exclude_income_expense,
        exclude_budget,
        fee_text,
        platform,
        has_images,
        error: String::new(),
        warning: skip_warning,
        broker: None,
    };

    if occurred_on.len() != 10
        || occurred_on.as_bytes()[4] != b'-'
        || occurred_on.as_bytes()[7] != b'-'
        || !occurred_on
            .bytes()
            .enumerate()
            .all(|(index, byte)| index == 4 || index == 7 || byte.is_ascii_digit())
    {
        row.error = format!("日期格式无法识别：{date_text}");
    }
    if row.amount_text.trim().is_empty() {
        row.error = "缺少金额".into();
    }
    if row.kind == "skip" {
        row.error.clear();
    } else {
        match row.kind.as_str() {
            "transfer" | "payment" => {
                row.account_ref = text(object, "from").unwrap_or_default();
                row.target_ref = text(object, "target").unwrap_or_default();
                if row.account_ref.is_empty() || row.target_ref.is_empty() {
                    row.error = "转账/还款缺少转出或转入账户".into();
                } else if row.account_ref == row.target_ref {
                    row.error = "转账的转出与转入账户相同".into();
                }
            }
            _ => {
                row.account_ref = text(object, "asset").unwrap_or_default();
                if row.account_ref.is_empty() {
                    row.error = "缺少账户".into();
                }
            }
        }
        if row.category_name.trim().is_empty() && matches!(row.kind.as_str(), "expense" | "income")
        {
            row.category_name = if row.kind == "expense" {
                "其他支出".into()
            } else {
                "其他收入".into()
            };
            row.warning = join_warning(&row.warning, "源行没有分类，归入其他分类");
        }
        if row.platform == 120 || row.platform == 121 {
            row.warning = join_warning(&row.warning, "历史分期/周期账单已导入；未来计划未自动创建");
        }
        if row.has_images {
            row.warning = join_warning(&row.warning, "账单图片未导入");
        }
        if matches!(row.kind.as_str(), "refund" | "reimbursement")
            && row.original_source_key.is_empty()
        {
            row.warning = join_warning(&row.warning, "没有原账单，将进入「待解释」调整");
        }
    }
    row
}

fn kind_of(source_type: &str, original_source_key: &str) -> (String, String) {
    let kind = match source_type.trim() {
        "支出" | "0" => "expense",
        "收入" | "1" => "income",
        "转账" | "2" => "transfer",
        "还款" | "3" => "payment",
        "退款" | "20" => "refund",
        "报销" | "5" => "reimbursement",
        "4" | "债务收款" => "transfer",
        "6" | "借入" => "transfer",
        "7" | "借出" => "transfer",
        "9" | "债务还款" => "transfer",
        "10" | "债务利息支出" => "expense",
        "11" | "债务利息收入" => "income",
        "21" | "22" | "61" | "62" | "报销包" | "额度报销" | "债务汇总" => {
            return ("skip".into(), "钱迹容器/汇总行不生成事务".into());
        }
        "已关闭" => {
            return ("skip".into(), "交易已关闭或失败，未入库".into());
        }
        "不计收支" => {
            return ("skip".into(), "不计收支且无法判断资金去向，已跳过".into());
        }
        other => {
            return (
                "skip".into(),
                format!("未识别的钱迹类型「{other}」，已跳过"),
            );
        }
    };
    let warning = if kind == "reimbursement" && original_source_key.is_empty() {
        "报销行没有关联原账单".to_string()
    } else {
        String::new()
    };
    (kind.into(), warning)
}

fn bill_flags(flag: &str) -> (bool, bool) {
    match flag.trim().to_lowercase().as_str() {
        "1" | "nc" | "不计收支" => (true, false),
        "2" | "nb" | "不计预算" => (false, true),
        "3" | "nc&nb" | "不计收支&预算" | "不计收支&不计预算" => (true, true),
        _ => (false, false),
    }
}

fn join_warning(current: &str, next: &str) -> String {
    if current.is_empty() {
        next.to_string()
    } else if current.contains(next) {
        current.to_string()
    } else {
        format!("{current}；{next}")
    }
}

fn text(object: &serde_json::Map<String, Value>, key: &str) -> Option<String> {
    match object.get(key)? {
        Value::String(value) => Some(value.clone()),
        Value::Number(value) => Some(value.to_string()),
        Value::Bool(value) => Some(value.to_string()),
        _ => None,
    }
}

/// Converts a decimal string to integer minor units exactly. Extra fractional
/// digits are rejected instead of rounded.
pub(crate) fn amount_minor(value: &str, scale: i64) -> Result<i64, String> {
    let cleaned = value.trim().replace([',', '，', '¥', '$', ' '], "");
    if cleaned.is_empty() {
        return Err("金额为空".into());
    }
    let (negative, digits) = match cleaned.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, cleaned.as_str()),
    };
    let mut parts = digits.split('.');
    let whole = parts.next().unwrap_or("");
    let fraction = parts.next().unwrap_or("");
    if whole.is_empty() || !whole.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(format!("金额格式不正确：{value}"));
    }
    if parts.next().is_some() || !fraction.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(format!("金额格式不正确：{value}"));
    }
    if fraction.len() > scale as usize {
        return Err(format!("金额小数位超过 {scale} 位：{value}"));
    }
    let whole: i64 = whole
        .parse()
        .map_err(|_| format!("金额超出范围：{value}"))?;
    let fraction_value: i64 = if scale == 0 {
        0
    } else {
        let padded = format!("{fraction:0<width$}", width = scale as usize);
        padded
            .parse()
            .map_err(|_| format!("金额超出范围：{value}"))?
    };
    let factor = 10i64
        .checked_pow(scale as u32)
        .ok_or_else(|| format!("币种精度超出范围：{scale}"))?;
    let minor = whole
        .checked_mul(factor)
        .and_then(|value| value.checked_add(fraction_value))
        .ok_or_else(|| format!("金额超出范围：{value}"))?;
    Ok(if negative { -minor } else { minor })
}

/// The canonical columns a CSV/XLSX header can fill, with their UI labels.
pub(crate) const COLUMN_FIELDS: &[(&str, &str)] = &[
    ("id", "ID"),
    ("date", "时间"),
    ("book", "账本"),
    ("category", "分类"),
    ("subcategory", "二级分类"),
    ("type", "类型"),
    ("amount", "金额"),
    ("currency", "币种"),
    ("account", "账户1"),
    ("target", "账户2"),
    ("remark", "备注"),
    ("fee", "手续费"),
    ("discount", "优惠券"),
    ("member", "记账者"),
    ("flag", "账单标记"),
    ("reimbursed", "已报销"),
    ("tags", "标签"),
    ("images", "账单图片"),
    ("link", "关联账单"),
];

pub(crate) fn column_label(field: &str) -> &str {
    COLUMN_FIELDS
        .iter()
        .find(|(key, _)| *key == field)
        .map(|(_, label)| *label)
        .unwrap_or(field)
}

fn aliases(field: &str) -> &'static [&'static str] {
    match field {
        "id" => &["id", "账单id", "编号", "账单编号", "key"],
        "date" => &["时间", "日期", "账单时间", "time", "date"],
        "book" => &["账本名称", "账本", "所属账本", "book", "bookname"],
        "category" => &["分类", "一级分类", "category"],
        "subcategory" => &["二级分类", "子分类", "subcategory"],
        "type" => &["类型", "账单类型", "type"],
        "amount" => &["金额", "money", "amount"],
        "currency" => &["币种", "货币", "currency"],
        "account" => &["账户1", "账户", "资产", "account", "asset"],
        "target" => &["账户2", "转入账户", "目标账户", "target"],
        "remark" => &["备注", "说明", "remark", "description"],
        "fee" => &["手续费", "服务费", "fee"],
        "discount" => &["优惠券", "优惠", "discount"],
        "member" => &["记账者", "成员", "username"],
        "flag" => &["账单标记", "标记", "billflag"],
        "reimbursed" => &["已报销", "报销状态", "hasbx"],
        "tags" => &["标签", "tags"],
        "images" => &["账单图片", "图片", "images"],
        "link" => &["关联账单", "原账单", "sourceid"],
        _ => &[],
    }
}

/// The canonical columns a broker statement can fill, with their UI labels.
/// Several fee columns coexist because A-share and HK/US statements split
/// commission, stamp duty and exchange charges differently.
pub(crate) const BROKER_COLUMN_FIELDS: &[(&str, &str)] = &[
    ("date", "成交日期"),
    ("time", "成交时间"),
    ("market", "市场"),
    ("code", "证券代码"),
    ("name", "证券名称"),
    ("action", "业务类型"),
    ("side", "买卖方向"),
    ("instrument_type", "证券类型"),
    ("price", "成交价格"),
    ("quantity", "成交数量"),
    ("amount", "成交金额"),
    ("cash_amount", "发生金额"),
    ("currency", "币种"),
    ("account", "资金账户"),
    ("commission", "佣金"),
    ("stamp_tax", "印花税"),
    ("transfer_fee", "过户费"),
    ("other_fee", "其他费用"),
    ("platform_fee", "平台使用费"),
    ("settlement_fee", "交收费"),
    ("trading_fee", "交易费"),
    ("exchange_fee", "交易征费"),
    ("withholding", "预扣税"),
    ("fee", "手续费"),
    ("id", "成交编号"),
];

fn broker_aliases(field: &str) -> &'static [&'static str] {
    match field {
        "date" => &["成交日期", "交易日期", "发生日期", "日期", "date"],
        "time" => &["成交时间", "交易时间", "时间", "time"],
        "market" => &["市场", "交易市场", "交易所", "market"],
        "code" => &["证券代码", "代码", "股票代码", "证券编号", "symbol", "code"],
        "name" => &["证券名称", "名称", "股票名称", "name"],
        "action" => &["业务类型", "交易类型", "业务名称", "业务", "action"],
        "side" => &["买卖方向", "方向", "买/卖", "side"],
        "instrument_type" => &["证券类型", "资产类型", "品种"],
        "price" => &["成交价格", "成交价", "价格", "price"],
        "quantity" => &["成交数量", "数量", "股数", "quantity", "qty"],
        "amount" => &["成交金额", "金额", "amount"],
        "cash_amount" => &["发生金额", "净金额", "现金金额", "net_amount"],
        "currency" => &["币种", "货币", "交易币种", "currency"],
        "account" => &["资金账户", "账户", "股东代码", "证券账户", "account"],
        "commission" => &["佣金", "经纪费", "commision", "commission"],
        "stamp_tax" => &["印花税", "stamp_tax"],
        "transfer_fee" => &["过户费", "transfer_fee"],
        "other_fee" => &["其他费用", "其它费用", "other_fee"],
        "platform_fee" => &["平台使用费", "平台费", "platform_fee"],
        "settlement_fee" => &["交收费", "结算费", "settlement_fee"],
        "trading_fee" => &["交易费", "经手费", "trading_fee"],
        "exchange_fee" => &["交易征费", "征费", "exchange_fee"],
        "withholding" => &["预扣税", "代扣税", "withholding_tax", "withholding"],
        "fee" => &["手续费", "费用", "fee"],
        "id" => &[
            "成交编号",
            "交易编号",
            "流水号",
            "成交序号",
            "委托编号",
            "id",
        ],
        _ => &[],
    }
}

fn broker_column_label(field: &str) -> &str {
    BROKER_COLUMN_FIELDS
        .iter()
        .find(|(key, _)| *key == field)
        .map(|(_, label)| *label)
        .unwrap_or(field)
}

fn normalize_header(header: &str) -> String {
    header
        .trim()
        .trim_start_matches('\u{feff}')
        .to_lowercase()
        .replace([' ', '\t', '\r', '\n'], "")
}

/// Parses one Qianji export regardless of whether it is JSON, CSV or XLSX.
/// The format comes from the file name, with a content sniff as fallback.
pub(crate) fn parse_qianji_file(
    file_name: &str,
    bytes: &[u8],
    default_currency: &str,
    mapping_json: &str,
    amount_mode: &str,
) -> Result<ParsedFile, String> {
    match detect_format(file_name, bytes) {
        "json" => {
            let text =
                std::str::from_utf8(bytes).map_err(|_| "钱迹 JSON 不是 UTF-8 编码".to_string())?;
            parse_qianji_json(text, default_currency)
        }
        "xlsx" => {
            let (headers, records) = xlsx_table(bytes)?;
            parse_table(
                &headers,
                &records,
                default_currency,
                mapping_json,
                amount_mode,
                "xlsx",
            )
        }
        _ => {
            let text = decode_text(bytes)?;
            let rows = csv_rows(&text)?;
            let (source, header_index) = table_source(&rows);
            let headers = rows
                .get(header_index)
                .cloned()
                .ok_or_else(|| "CSV 没有表头行".to_string())?;
            let records: Vec<Vec<String>> = rows
                .into_iter()
                .skip(header_index + 1)
                .filter(|row| row.iter().any(|cell| !cell.trim().is_empty()))
                .collect();
            match source {
                "alipay" => {
                    parse_external(&headers, &records, default_currency, ExternalSource::Alipay)
                }
                "wechat" => {
                    parse_external(&headers, &records, default_currency, ExternalSource::Wechat)
                }
                "broker" => parse_broker(&headers, &records, default_currency, mapping_json),
                _ => parse_table(
                    &headers,
                    &records,
                    default_currency,
                    mapping_json,
                    amount_mode,
                    "csv",
                ),
            }
        }
    }
}

fn detect_format(file_name: &str, bytes: &[u8]) -> &'static str {
    let extension = file_name
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match extension.as_str() {
        "json" | "txt" => "json",
        "csv" => "csv",
        "xlsx" | "xlsm" | "xls" => "xlsx",
        _ => {
            if bytes.starts_with(b"PK") {
                "xlsx"
            } else if bytes
                .iter()
                .copied()
                .find(|byte| !byte.is_ascii_whitespace())
                .is_some_and(|byte| byte == b'[' || byte == b'{')
            {
                "json"
            } else {
                "csv"
            }
        }
    }
}

/// UTF-8 first, then GB18030 (which covers the GBK exports Qianji writes).
/// A file that decodes with errors in both is fatal rather than guessed.
fn decode_text(bytes: &[u8]) -> Result<String, String> {
    let (text, _, had_errors) = encoding_rs::UTF_8.decode(bytes);
    if !had_errors {
        return Ok(text.into_owned());
    }
    let (text, _, had_errors) = encoding_rs::GB18030.decode(bytes);
    if !had_errors {
        return Ok(text.into_owned());
    }
    Err("文件既不是 UTF-8 也不是 GB18030 编码".into())
}

fn csv_rows(text: &str) -> Result<Vec<Vec<String>>, String> {
    let text = text.trim_start_matches('\u{feff}');
    let mut reader = csv::ReaderBuilder::new()
        .has_headers(false)
        .flexible(true)
        .from_reader(text.as_bytes());
    let mut rows = Vec::new();
    for record in reader.records() {
        let record = record.map_err(|error| format!("CSV 解析失败：{error}"))?;
        rows.push(
            record
                .iter()
                .map(|value| value.trim_start_matches('\u{feff}').trim().to_string())
                .collect::<Vec<_>>(),
        );
    }
    if rows.is_empty() {
        return Err("CSV 是空的".into());
    }
    Ok(rows)
}

/// Which service wrote the file, and where its header row starts. Alipay and
/// WeChat put several preamble lines before the CSV table.
fn table_source(rows: &[Vec<String>]) -> (&'static str, usize) {
    let has = |row: &[String], column: &str| row.iter().any(|cell| cell == column);
    for (index, row) in rows.iter().enumerate() {
        if has(row, "交易号") && has(row, "收/支") {
            return ("alipay", index);
        }
        if has(row, "交易单号") && has(row, "收/支") {
            return ("wechat", index);
        }
        if has(row, "类型") && has(row, "金额") && has(row, "账户1") {
            return ("qianji", index);
        }
        if has(row, "成交编号")
            || (has(row, "成交数量") && (has(row, "证券代码") || has(row, "代码")))
        {
            return ("broker", index);
        }
    }
    let index = rows
        .iter()
        .position(|row| row.iter().any(|cell| !cell.is_empty()))
        .unwrap_or(0);
    ("qianji", index)
}

fn xlsx_table(bytes: &[u8]) -> Result<(Vec<String>, Vec<Vec<String>>), String> {
    use calamine::Reader;
    let cursor = std::io::Cursor::new(bytes.to_vec());
    let mut workbook = calamine::open_workbook_auto_from_rs(cursor)
        .map_err(|error| format!("XLSX 打开失败：{error}"))?;
    let names = workbook.sheet_names().to_vec();
    let sheet = if names.iter().any(|name| name == "账单") {
        "账单".to_string()
    } else {
        names
            .first()
            .cloned()
            .ok_or_else(|| "工作簿没有工作表".to_string())?
    };
    let range = workbook
        .worksheet_range(&sheet)
        .map_err(|error| format!("读取工作表「{sheet}」失败：{error}"))?;
    let mut rows = range.rows().map(|row| {
        row.iter()
            .map(|cell| cell.to_string())
            .collect::<Vec<String>>()
    });
    let headers = rows.next().ok_or_else(|| "工作表是空的".to_string())?;
    let records = rows
        .filter(|row| row.iter().any(|cell| !cell.trim().is_empty()))
        .collect();
    Ok((headers, records))
}

#[derive(Clone, Copy)]
enum ExternalSource {
    Alipay,
    Wechat,
}

fn find_column(headers: &[String], names: &[&str]) -> Option<usize> {
    names.iter().find_map(|name| {
        let wanted = normalize_header(name);
        headers
            .iter()
            .position(|header| normalize_header(header) == wanted)
    })
}

fn extract_original_key(remark: &str) -> String {
    let Some(start) = remark.find("原单").or_else(|| remark.find("原 ")) else {
        return String::new();
    };
    let tail = &remark[start..];
    let tail = tail
        .trim_start_matches("原单")
        .trim_start_matches("原")
        .trim_start();
    tail.split_whitespace()
        .next()
        .map(|value| {
            value
                .trim_matches(|character: char| !character.is_ascii_alphanumeric())
                .to_string()
        })
        .filter(|value| value.len() >= 8)
        .unwrap_or_default()
}

/// Alipay and WeChat bills share a direction column but no account column, and
/// put the payer/payee in prose columns. The result is normalized into the same
/// `ParsedRow` the Qianji parser produces.
fn parse_external(
    headers: &[String],
    records: &[Vec<String>],
    default_currency: &str,
    source: ExternalSource,
) -> Result<ParsedFile, String> {
    let source_name = match source {
        ExternalSource::Alipay => "alipay",
        ExternalSource::Wechat => "wechat",
    };
    let book_name = match source {
        ExternalSource::Alipay => "支付宝",
        ExternalSource::Wechat => "微信支付",
    };
    let id = find_column(headers, &["交易号", "交易单号"]);
    let date = find_column(headers, &["付款时间", "交易创建时间", "交易时间"]);
    let kind = find_column(headers, &["类型", "交易类型"]);
    let counterparty = find_column(headers, &["交易对方"]);
    let product = find_column(headers, &["商品名称", "商品"]);
    let amount = find_column(headers, &["金额（元）", "金额(元)"]);
    let direction = find_column(headers, &["收/支"]);
    let status = find_column(headers, &["交易状态", "当前状态"]);
    let fee = find_column(headers, &["服务费（元）", "服务费(元)"]);
    let method = find_column(headers, &["支付方式"]);
    let remark = find_column(headers, &["备注"]);

    let file_hash = sha256_hex(
        &records
            .iter()
            .flat_map(|record| record.iter())
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join("\u{1}"),
    );

    let get = |record: &[String], column: Option<usize>| -> String {
        column
            .and_then(|index| record.get(index))
            .map(|value| value.trim().to_string())
            .unwrap_or_default()
    };

    let mut rows = Vec::with_capacity(records.len());
    for (index, record) in records.iter().enumerate() {
        let direction_text = get(record, direction);
        let status_text = get(record, status);
        let kind_text = get(record, kind);
        let counterparty_text = get(record, counterparty);
        let product_text = get(record, product);
        let remark_text = get(record, remark);
        let method_text = get(record, method);
        let account = match source {
            ExternalSource::Alipay => "支付宝".to_string(),
            ExternalSource::Wechat => {
                if method_text.is_empty() {
                    "微信零钱".to_string()
                } else {
                    method_text.clone()
                }
            }
        };

        let refund = status_text.contains("退款成功")
            || kind_text.contains("退款")
            || product_text.contains("退款");
        let closed = status_text.contains("关闭")
            || status_text.contains("失败")
            || status_text.contains("已撤销");
        let neutral = direction_text.contains("不计收支") || direction_text.contains("中性");
        let original = if refund {
            extract_original_key(&remark_text)
        } else {
            String::new()
        };

        let (qianji_type, target) = if closed {
            ("已关闭", String::new())
        } else if refund {
            ("退款", String::new())
        } else if neutral {
            let target = if kind_text.contains("还款")
                || kind_text.contains("提现")
                || kind_text.contains("转入")
                || kind_text.contains("转账")
                || kind_text.contains("余额宝")
            {
                if counterparty_text.is_empty() {
                    "余额宝".to_string()
                } else {
                    counterparty_text.clone()
                }
            } else {
                String::new()
            };
            if target.is_empty() {
                ("不计收支", String::new())
            } else {
                ("转账", target)
            }
        } else if direction_text == "支出" {
            ("支出", String::new())
        } else if direction_text == "收入" {
            ("收入", String::new())
        } else {
            ("不计收支", String::new())
        };

        let category = match qianji_type {
            "支出" | "收入" => {
                if kind_text.is_empty() {
                    String::new()
                } else {
                    kind_text.clone()
                }
            }
            "退款" => "退款".to_string(),
            _ => String::new(),
        };
        let description = if product_text.is_empty() {
            counterparty_text.clone()
        } else if counterparty_text.is_empty() {
            product_text.clone()
        } else {
            format!("{product_text} · {counterparty_text}")
        };
        let book_id = format!("{source_name}:{book_name}");

        let mut object = serde_json::Map::new();
        object.insert("key".into(), Value::String(get(record, id)));
        object.insert("type".into(), Value::String(qianji_type.to_string()));
        object.insert("date".into(), Value::String(get(record, date)));
        object.insert("money".into(), Value::String(get(record, amount)));
        object.insert(
            "currency".into(),
            Value::String(default_currency.to_string()),
        );
        object.insert("bookid".into(), Value::String(book_id));
        object.insert("bookname".into(), Value::String(book_name.to_string()));
        object.insert("category".into(), Value::String(category));
        object.insert(
            "asset".into(),
            Value::String(if qianji_type == "转账" {
                String::new()
            } else {
                account.clone()
            }),
        );
        object.insert(
            "from".into(),
            Value::String(if qianji_type == "转账" {
                account
            } else {
                String::new()
            }),
        );
        object.insert(
            "target".into(),
            Value::String(if qianji_type == "转账" {
                target
            } else {
                String::new()
            }),
        );
        object.insert("remark".into(), Value::String(description));
        object.insert("username".into(), Value::String(String::new()));
        object.insert(
            "billflag".into(),
            Value::String(if qianji_type == "不计收支" {
                "不计收支".to_string()
            } else {
                String::new()
            }),
        );
        object.insert("sourceid".into(), Value::String(original));
        let fee_text = get(record, fee);
        if !fee_text.is_empty() && amount_minor(&fee_text, 8).is_ok_and(|value| value > 0) {
            let mut extra = serde_json::Map::new();
            extra.insert("transfee".into(), Value::String(fee_text));
            object.insert("extra".into(), Value::Object(extra));
        }

        let mut row = parse_row(&object, index + 2, &file_hash, default_currency);
        if !status_text.is_empty() && status_text != "交易成功" && status_text != "支付成功"
        {
            row.warning = join_warning(&row.warning, &format!("源状态：{status_text}"));
        }
        rows.push(row);
    }

    let book = ParsedBook {
        id: format!("{source_name}:{book_name}"),
        name: book_name.to_string(),
        rows: rows.len(),
    };
    Ok(ParsedFile {
        file_hash,
        format: source_name.into(),
        books: vec![book],
        rows,
        headers: headers.to_vec(),
        mapping: BTreeMap::new(),
        unknown_columns: Vec::new(),
        amount_mode: "net".into(),
        header_warning: String::new(),
    })
}

const BROKER_FEE_FIELDS: &[&str] = &[
    "commission",
    "stamp_tax",
    "transfer_fee",
    "other_fee",
    "platform_fee",
    "settlement_fee",
    "trading_fee",
    "exchange_fee",
    "fee",
];

/// Parses a broker trade/statement CSV. The statement describes events, not
/// bills: buys and sells become trades, dividends become investment income,
/// and deposits/withdrawals stay capital flows rather than income.
fn parse_broker(
    headers: &[String],
    records: &[Vec<String>],
    default_currency: &str,
    mapping_json: &str,
) -> Result<ParsedFile, String> {
    if headers.iter().all(|header| header.trim().is_empty()) {
        return Err("表头行是空的".into());
    }
    let normalized: Vec<String> = headers
        .iter()
        .map(|header| normalize_header(header))
        .collect();
    let user: BTreeMap<String, String> = serde_json::from_str(mapping_json).unwrap_or_default();
    let mut used = vec![false; headers.len()];
    let mut columns: BTreeMap<String, usize> = BTreeMap::new();
    for (field, header) in &user {
        let wanted = normalize_header(header);
        if wanted.is_empty() {
            continue;
        }
        if let Some(index) = normalized.iter().position(|value| *value == wanted) {
            columns.insert(field.clone(), index);
            used[index] = true;
        }
    }
    for (field, _) in BROKER_COLUMN_FIELDS {
        if columns.contains_key(*field) {
            continue;
        }
        for alias in broker_aliases(field) {
            let wanted = normalize_header(alias);
            if let Some(index) = normalized
                .iter()
                .enumerate()
                .find(|(index, value)| **value == wanted && !used[*index])
                .map(|(index, _)| index)
            {
                columns.insert((*field).to_string(), index);
                used[index] = true;
                break;
            }
        }
    }
    let mut missing: Vec<&str> = Vec::new();
    if !columns.contains_key("date") && !columns.contains_key("time") {
        missing.push(broker_column_label("date"));
    }
    if !columns.contains_key("action") && !columns.contains_key("side") {
        missing.push(broker_column_label("action"));
    }
    if !columns.contains_key("amount") && !columns.contains_key("cash_amount") {
        missing.push("成交金额或发生金额");
    }
    let header_warning = if missing.is_empty() {
        String::new()
    } else {
        format!("表头缺少必需列：{}；可在列映射里改指", missing.join("、"))
    };
    let unknown_columns: Vec<String> = headers
        .iter()
        .enumerate()
        .filter(|(index, header)| !used[*index] && !header.trim().is_empty())
        .map(|(_, header)| header.clone())
        .collect();
    let file_hash = sha256_hex(
        &records
            .iter()
            .flat_map(|record| record.iter())
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join("\u{1}"),
    );
    let get = |record: &[String], field: &str| -> String {
        columns
            .get(field)
            .and_then(|index| record.get(*index))
            .map(|value| value.trim().to_string())
            .unwrap_or_default()
    };

    let mut books: BTreeMap<String, ParsedBook> = BTreeMap::new();
    let mut rows = Vec::with_capacity(records.len());
    for (index, record) in records.iter().enumerate() {
        let row_number = index + 2;
        let date_text = if get(record, "date").is_empty() {
            get(record, "time")
        } else {
            get(record, "date")
        };
        let occurred_on = date_text.get(..10).unwrap_or("").to_string();
        let action_text = [get(record, "action"), get(record, "side")]
            .into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        let lower = action_text.to_lowercase();
        let kind = if lower.contains("红利")
            || lower.contains("股息")
            || lower.contains("分红")
            || lower.contains("dividend")
        {
            "broker_dividend"
        } else if lower.contains("利息") || lower.contains("interest") {
            "broker_interest"
        } else if lower.contains("入金")
            || lower.contains("存入")
            || lower.contains("转入")
            || lower.contains("银行转证券")
            || lower.contains("deposit")
        {
            "broker_cash_in"
        } else if lower.contains("出金")
            || lower.contains("取出")
            || lower.contains("转出")
            || lower.contains("证券转银行")
            || lower.contains("withdraw")
        {
            "broker_cash_out"
        } else if lower.contains("卖出") || lower.contains("sell") || lower.contains("sld") {
            "broker_sell"
        } else if lower.contains("买入") || lower.contains("buy") || lower.contains("bot") {
            "broker_buy"
        } else if [
            "fee",
            "佣金",
            "手续费",
            "费用",
            "监管费",
            "过户费",
            "印花税",
            "交易税",
            "平台费",
            "结算费",
            "经手费",
            "证管费",
        ]
        .iter()
        .any(|word| lower.contains(word))
        {
            "broker_fee"
        } else {
            "skip"
        };
        let ticker = get(record, "code").to_uppercase();
        let name = get(record, "name");
        let market = get(record, "market");
        let instrument_type =
            broker_instrument_type(&get(record, "instrument_type"), &ticker, &name);
        // A token ticker can start with digits and has no implied stock exchange.
        let mic = broker_mic(
            &market,
            if instrument_type == "crypto" {
                ""
            } else {
                &ticker
            },
        );
        let explicit_currency = get(record, "currency");
        let currency = if explicit_currency.is_empty() {
            broker_currency(&mic, default_currency)
        } else {
            explicit_currency.to_uppercase()
        };
        let account = {
            let value = get(record, "account");
            if value.is_empty() {
                "券商账户".to_string()
            } else {
                value
            }
        };
        let book_id = format!("broker:{account}");

        let mut raw_amount = get(record, "amount");
        if raw_amount.is_empty() {
            raw_amount = get(record, "cash_amount");
        }
        let mut amount_warning = String::new();
        if matches!(kind, "broker_buy" | "broker_sell") {
            let price = get(record, "price");
            let quantity = get(record, "quantity");
            if !price.is_empty() && !quantity.is_empty() {
                if let Some(product) = trade_amount(&price, &quantity, &currency) {
                    if !raw_amount.is_empty()
                        && amount_minor(&raw_amount, 8).ok().map(i64::abs)
                            != amount_minor(&product, 8).ok().map(i64::abs)
                    {
                        amount_warning = "成交金额与价格×数量不一致；按价格×数量入账".into();
                    }
                    raw_amount = product;
                }
            }
        }
        let mut fee_minor = 0i64;
        let mut fee_broken = String::new();
        for field in BROKER_FEE_FIELDS {
            let value = get(record, *field);
            if value.is_empty() {
                continue;
            }
            match amount_minor(&value, 8) {
                Ok(amount) if amount >= 0 => fee_minor += amount,
                Ok(_) => fee_broken = format!("费用不能为负：{value}"),
                Err(error) => fee_broken = error,
            }
        }
        let withholding_text = get(record, "withholding");
        let mut withholding_minor = 0i64;
        let mut withholding_broken = String::new();
        if !withholding_text.is_empty() {
            match amount_minor(&withholding_text, 8) {
                Ok(amount) if amount >= 0 => withholding_minor = amount,
                Ok(_) => withholding_broken = format!("预扣税不能为负：{withholding_text}"),
                Err(error) => withholding_broken = error,
            }
        }
        let gross_minor = amount_minor(&raw_amount, 8).ok().map(i64::abs);
        let mut error = String::new();
        let mut warning = amount_warning;
        if occurred_on.len() != 10
            || occurred_on.as_bytes()[4] != b'-'
            || occurred_on.as_bytes()[7] != b'-'
            || !occurred_on.bytes().enumerate().all(|(byte_index, byte)| {
                byte_index == 4 || byte_index == 7 || byte.is_ascii_digit()
            })
        {
            error = format!("日期格式无法识别：{date_text}");
        } else if !fee_broken.is_empty() {
            error = fee_broken;
        } else if !withholding_broken.is_empty() {
            error = withholding_broken;
        } else if gross_minor.is_none() {
            error = if raw_amount.trim().is_empty() {
                "缺少成交金额".into()
            } else {
                format!("金额格式不正确：{raw_amount}")
            };
        } else if gross_minor == Some(0) && kind != "skip" {
            error = "金额必须大于零".into();
        } else if !ticker.is_empty() && mic.is_empty() && instrument_type != "crypto" {
            error = "无法识别证券交易市场（MIC）；请补充市场列".into();
        } else if matches!(kind, "broker_buy" | "broker_sell") {
            if ticker.is_empty() {
                error = "交易缺少证券代码".into();
            } else if !matches!(
                instrument_type.as_str(),
                "stock" | "etf" | "fund" | "crypto"
            ) {
                error = "券商 CSV 暂不支持导入期权或债券，请手动记录".into();
            } else {
                let price = get(record, "price");
                let quantity = get(record, "quantity");
                if amount_minor(&price, 8).is_err() || amount_minor(&price, 8).unwrap_or(0) <= 0 {
                    error = "交易缺少正数成交价格".into();
                } else if amount_minor(&quantity, 8).is_err()
                    || amount_minor(&quantity, 8).unwrap_or(0) <= 0
                {
                    error = "交易缺少正数成交数量".into();
                }
            }
        }
        let gross = gross_minor.unwrap_or(0);
        let mut withholding_total = withholding_minor;
        if matches!(
            kind,
            "broker_cash_in" | "broker_cash_out" | "broker_fee" | "skip"
        ) && fee_minor > 0
        {
            warning = join_warning(&warning, "该业务的费用未单独入账");
        }
        if matches!(kind, "broker_dividend" | "broker_interest") && fee_minor > 0 {
            warning = join_warning(&warning, "股息/利息费用并入预扣税");
            withholding_total += fee_minor;
        }
        let expected_cash = match kind {
            "broker_buy" => -gross - fee_minor,
            "broker_sell" => gross - fee_minor,
            "broker_dividend" | "broker_interest" => gross - withholding_total,
            "broker_cash_in" => gross,
            "broker_cash_out" => -gross,
            "broker_fee" => -gross,
            _ => 0,
        };
        if matches!(kind, "broker_sell" | "broker_buy") && gross < fee_minor {
            error = "费用超过了成交金额".into();
        }
        let cash_text = get(record, "cash_amount");
        if !cash_text.is_empty() && error.is_empty() {
            match amount_minor(&cash_text, 8) {
                Ok(cash) if cash != expected_cash => {
                    warning = join_warning(
                        &warning,
                        &format!(
                            "发生金额 {cash_text} 与价格×数量±费用不一致；按价格×数量±费用入账"
                        ),
                    );
                }
                Ok(_) => {}
                Err(error_text) => {
                    warning = join_warning(&warning, &error_text);
                }
            }
        }
        if kind == "skip" && error.is_empty() {
            warning = join_warning(
                &warning,
                &format!("暂不支持的券商业务：{}", action_text.trim()),
            );
        }
        let source_key = {
            let id = get(record, "id");
            if !id.is_empty() {
                id
            } else {
                let normalized = format!(
                    "{file_hash}|{row_number}|{date_text}|{action_text}|{ticker}|{}|{}|{raw_amount}",
                    get(record, "quantity"),
                    get(record, "price"),
                );
                format!("row-{}", &sha256_hex(&normalized)[..20])
            }
        };
        let description = {
            let label = match kind {
                "broker_buy" => "买入",
                "broker_sell" => "卖出",
                "broker_fee" => "费用",
                _ => action_text.trim(),
            };
            if ticker.is_empty() {
                if label.is_empty() {
                    "券商流水".to_string()
                } else {
                    label.to_string()
                }
            } else if name.is_empty() || name == ticker {
                format!("{label} {ticker}")
            } else {
                format!("{label} {ticker} {name}")
            }
        };
        let amount_text = if gross_minor.is_some() {
            format_minor(gross, 8)
        } else {
            raw_amount.clone()
        };
        let fee_text = if matches!(kind, "broker_buy" | "broker_sell") && fee_minor > 0 {
            format_minor(fee_minor, 8)
        } else {
            String::new()
        };
        let broker = BrokerRow {
            ticker: ticker.clone(),
            name: name.clone(),
            mic: mic.clone(),
            instrument_type: instrument_type.clone(),
            quantity_text: get(record, "quantity"),
            price_text: get(record, "price"),
            withholding_text: if withholding_total > 0 {
                format_minor(withholding_total, 8)
            } else {
                String::new()
            },
        };
        let row = ParsedRow {
            row_number,
            book_id: book_id.clone(),
            book_name: account.clone(),
            source_key,
            occurred_on,
            source_type: if action_text.trim().is_empty() {
                "未知".into()
            } else {
                action_text.trim().to_string()
            },
            kind: kind.into(),
            amount_text,
            currency,
            account_ref: account.clone(),
            target_ref: String::new(),
            category_name: String::new(),
            description,
            source_created_by: String::new(),
            original_source_key: String::new(),
            exclude_income_expense: false,
            exclude_budget: false,
            fee_text,
            platform: 0,
            has_images: false,
            error,
            warning,
            broker: Some(broker),
        };
        let entry = books.entry(book_id).or_insert_with(|| ParsedBook {
            id: format!("broker:{account}"),
            name: account,
            rows: 0,
        });
        entry.rows += 1;
        rows.push(row);
    }
    Ok(ParsedFile {
        file_hash,
        format: "broker".into(),
        books: books.into_values().collect(),
        rows,
        headers: headers.to_vec(),
        mapping: columns
            .iter()
            .map(|(field, index)| {
                (
                    field.clone(),
                    headers.get(*index).cloned().unwrap_or_default(),
                )
            })
            .collect(),
        unknown_columns,
        amount_mode: "net".into(),
        header_warning,
    })
}

/// Use the same single rounding as the ledger, including in the import preview.
fn trade_amount(price: &str, quantity: &str, currency: &str) -> Option<String> {
    let scale = crate::ledger::catalog_scale(currency);
    let price = amount_minor(price, 8).ok()?;
    let quantity = amount_minor(quantity, 8).ok()?;
    let amount = crate::ledger::trade_value(quantity, price, 1, scale).ok()?;
    Some(format_minor(amount, scale))
}

fn broker_mic(market: &str, ticker: &str) -> String {
    let market = market.trim().to_uppercase().replace(' ', "");
    let known = match market.as_str() {
        "SH" | "SSE" | "SHSE" | "上海" | "XSHG" => Some("XSHG"),
        "SZ" | "SZSE" | "深圳" | "XSHE" => Some("XSHE"),
        "HK" | "HKEX" | "香港" | "XHKG" => Some("XHKG"),
        "US" | "NASDAQ" | "纳斯达克" | "XNAS" => Some("XNAS"),
        "NYSE" | "纽交所" | "XNYS" => Some("XNYS"),
        "AMEX" | "XASE" => Some("XASE"),
        "BJ" | "BSE" | "北京" | "XBSE" => Some("XBSE"),
        _ => None,
    };
    if let Some(mic) = known {
        return mic.into();
    }
    if market.len() == 4 && market.bytes().all(|byte| byte.is_ascii_alphabetic()) {
        return market;
    }
    let ticker = ticker.trim();
    if ticker.starts_with('6') {
        "XSHG".into()
    } else if ticker.starts_with('0') || ticker.starts_with('3') {
        "XSHE".into()
    } else if ticker.starts_with('4') || ticker.starts_with('8') {
        "XBSE".into()
    } else {
        String::new()
    }
}

fn broker_currency(mic: &str, default_currency: &str) -> String {
    match mic {
        "XSHG" | "XSHE" | "XBSE" => "CNY".into(),
        "XHKG" => "HKD".into(),
        "XNAS" | "XNYS" | "XASE" => "USD".into(),
        _ => default_currency.to_uppercase(),
    }
}

fn broker_instrument_type(explicit: &str, ticker: &str, name: &str) -> String {
    let text = explicit.trim().to_lowercase();
    match text.as_str() {
        "股票" | "stock" | "equity" => return "stock".into(),
        "etf" | "交易所交易基金" => return "etf".into(),
        "基金" | "fund" | "mutualfund" => return "fund".into(),
        "债券" | "bond" | "转债" | "可转债" => return "bond".into(),
        "期权" | "option" => return "option".into(),
        "加密" | "加密货币" | "crypto" => return "crypto".into(),
        _ => {}
    }
    let name = name.to_uppercase();
    if name.contains("ETF") || ticker.starts_with('5') || ticker.starts_with("15") {
        "etf".into()
    } else if name.contains("基金") {
        "fund".into()
    } else {
        "stock".into()
    }
}

fn parse_table(
    headers: &[String],
    records: &[Vec<String>],
    default_currency: &str,
    mapping_json: &str,
    amount_mode: &str,
    format: &str,
) -> Result<ParsedFile, String> {
    if headers.iter().all(|header| header.trim().is_empty()) {
        return Err("表头行是空的".into());
    }
    let normalized: Vec<String> = headers
        .iter()
        .map(|header| normalize_header(header))
        .collect();
    let user: BTreeMap<String, String> = serde_json::from_str(mapping_json).unwrap_or_default();
    let mut used = vec![false; headers.len()];
    let mut columns: BTreeMap<String, usize> = BTreeMap::new();

    for (field, header) in &user {
        let wanted = normalize_header(header);
        if wanted.is_empty() {
            continue;
        }
        if let Some(index) = normalized.iter().position(|value| *value == wanted) {
            columns.insert(field.clone(), index);
            used[index] = true;
        }
    }
    for (field, _) in COLUMN_FIELDS {
        if columns.contains_key(*field) {
            continue;
        }
        for alias in aliases(field) {
            let wanted = normalize_header(alias);
            if let Some(index) = normalized
                .iter()
                .enumerate()
                .find(|(index, value)| **value == wanted && !used[*index])
                .map(|(index, _)| index)
            {
                columns.insert((*field).to_string(), index);
                used[index] = true;
                break;
            }
        }
    }

    let mut header_warning = String::new();
    let missing: Vec<&str> = ["date", "type", "amount", "account"]
        .into_iter()
        .filter(|field| !columns.contains_key(*field))
        .map(column_label)
        .collect();
    if !missing.is_empty() {
        header_warning = format!("表头缺少必需列：{}；可在列映射里改指", missing.join("、"));
    }
    let unknown_columns: Vec<String> = headers
        .iter()
        .enumerate()
        .filter(|(index, header)| !used[*index] && !header.trim().is_empty())
        .map(|(_, header)| header.clone())
        .collect();

    let file_hash = sha256_hex(
        &records
            .iter()
            .flat_map(|record| record.iter())
            .map(String::as_str)
            .collect::<Vec<_>>()
            .join("\u{1}"),
    );

    let get = |record: &[String], field: &str| -> String {
        columns
            .get(field)
            .and_then(|index| record.get(*index))
            .map(|value| value.trim().to_string())
            .unwrap_or_default()
    };

    let mut maps: Vec<(usize, serde_json::Map<String, Value>, String)> = Vec::new();
    let mut last_key = String::new();
    let mut last_index: Option<usize> = None;
    for (index, record) in records.iter().enumerate() {
        let row_number = index + 2;
        let source_key = get(record, "id");
        let source_type = get(record, "type");
        let date_text = get(record, "date");
        let amount_text = get(record, "amount");
        let images = get(record, "images");
        let remark = get(record, "remark");

        // Qianji splits one bill's several images into extra rows that repeat
        // the ID and leave type/date/amount empty. Merge them into the bill.
        if !source_key.is_empty()
            && source_key == last_key
            && source_type.is_empty()
            && date_text.is_empty()
            && amount_text.is_empty()
        {
            if let Some(last) = last_index {
                merge_continuation(&mut maps[last].1, &images, &remark);
            }
            continue;
        }

        let link = get(record, "link");
        let (kind, _) = kind_of(&source_type, &link);
        let fee = get(record, "fee");
        let discount = get(record, "discount");
        let (amount_text, adjustment) =
            adjust_amount(&amount_text, &kind, &discount, &fee, amount_mode);

        let category = get(record, "category");
        let subcategory = get(record, "subcategory");
        let category = match (category.is_empty(), subcategory.is_empty()) {
            (true, true) => String::new(),
            (true, false) => subcategory,
            (false, true) => category,
            (false, false) => format!("{category}/{subcategory}"),
        };
        let book_name = get(record, "book");
        let book_id = if book_name.is_empty() {
            format!("{format}:all")
        } else {
            format!("{format}:{book_name}")
        };
        let account = get(record, "account");
        let mut object = serde_json::Map::new();
        object.insert("key".into(), Value::String(source_key.clone()));
        object.insert("type".into(), Value::String(source_type));
        object.insert("date".into(), Value::String(date_text));
        object.insert("money".into(), Value::String(amount_text));
        object.insert("currency".into(), Value::String(get(record, "currency")));
        object.insert("bookid".into(), Value::String(book_id));
        object.insert("bookname".into(), Value::String(book_name));
        object.insert("category".into(), Value::String(category));
        object.insert("asset".into(), Value::String(account.clone()));
        object.insert("from".into(), Value::String(account));
        object.insert("target".into(), Value::String(get(record, "target")));
        object.insert("remark".into(), Value::String(remark));
        object.insert("username".into(), Value::String(get(record, "member")));
        object.insert("billflag".into(), Value::String(get(record, "flag")));
        object.insert("sourceid".into(), Value::String(link));
        let mut extra = serde_json::Map::new();
        if !fee.is_empty() {
            extra.insert("transfee".into(), Value::String(fee));
        }
        let images: Vec<Value> = images
            .split([',', '，', ';', '\n'])
            .map(str::trim)
            .filter(|image| !image.is_empty())
            .map(|image| Value::String(image.to_string()))
            .collect();
        if !images.is_empty() {
            extra.insert("images".into(), Value::Array(images));
        }
        if !extra.is_empty() {
            object.insert("extra".into(), Value::Object(extra));
        }

        last_key = source_key;
        last_index = Some(maps.len());
        maps.push((row_number, object, adjustment));
    }

    let mut books: BTreeMap<String, ParsedBook> = BTreeMap::new();
    let mut rows = Vec::with_capacity(maps.len());
    for (row_number, object, adjustment) in maps {
        let mut row = parse_row(&object, row_number, &file_hash, default_currency);
        if !adjustment.is_empty() {
            row.warning = join_warning(&row.warning, &adjustment);
        }
        let entry = books
            .entry(row.book_id.clone())
            .or_insert_with(|| ParsedBook {
                id: row.book_id.clone(),
                name: if row.book_name.is_empty() {
                    "未命名钱迹账本".into()
                } else {
                    row.book_name.clone()
                },
                rows: 0,
            });
        entry.rows += 1;
        rows.push(row);
    }

    Ok(ParsedFile {
        file_hash,
        format: format.into(),
        books: books.into_values().collect(),
        rows,
        headers: headers.to_vec(),
        mapping: columns
            .iter()
            .map(|(field, index)| {
                (
                    field.clone(),
                    headers.get(*index).cloned().unwrap_or_default(),
                )
            })
            .collect(),
        unknown_columns,
        amount_mode: if amount_mode == "gross" {
            "gross".into()
        } else {
            "net".into()
        },
        header_warning,
    })
}

fn merge_continuation(object: &mut serde_json::Map<String, Value>, images: &str, remark: &str) {
    if !images.is_empty() {
        let extra = object
            .entry("extra")
            .or_insert_with(|| Value::Object(serde_json::Map::new()));
        let Some(extra) = extra.as_object_mut() else {
            return;
        };
        let list = extra
            .entry("images")
            .or_insert_with(|| Value::Array(Vec::new()));
        if let Some(list) = list.as_array_mut() {
            for image in images.split([',', '，', ';', '\n']).map(str::trim) {
                if !image.is_empty() {
                    list.push(Value::String(image.to_string()));
                }
            }
        }
    }
    if !remark.is_empty() {
        let existing = object
            .get("remark")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        if !existing.contains(remark) {
            let merged = if existing.is_empty() {
                remark.to_string()
            } else {
                format!("{existing}；{remark}")
            };
            object.insert("remark".into(), Value::String(merged));
        }
    }
}

fn adjust_amount(
    amount: &str,
    kind: &str,
    discount: &str,
    fee: &str,
    amount_mode: &str,
) -> (String, String) {
    if amount_mode != "gross" {
        return (amount.to_string(), String::new());
    }
    let (subtract, label) = match kind {
        "expense" | "income" if !discount.is_empty() => (discount, "优惠券"),
        "transfer" | "payment" if !fee.is_empty() => (fee, "手续费"),
        _ => return (amount.to_string(), String::new()),
    };
    match decimal_sub(amount, subtract) {
        Some(value) => (value, format!("金额按含{label}总额解读，已减去{label}")),
        None => (amount.to_string(), String::new()),
    }
}

fn decimal_sub(left: &str, right: &str) -> Option<String> {
    let left = amount_minor(left, 8).ok()?;
    let right = amount_minor(right, 8).ok()?;
    Some(format_minor(left.checked_sub(right)?, 8))
}

fn format_minor(value: i64, scale: i64) -> String {
    let Some(factor) = 10i64.checked_pow(scale as u32) else {
        return value.to_string();
    };
    let sign = if value < 0 { "-" } else { "" };
    let value = value.unsigned_abs();
    let whole = value / factor as u64;
    let fraction = value % factor as u64;
    let mut fraction_text = format!("{fraction:0width$}", width = scale as usize);
    while fraction_text.ends_with('0') {
        fraction_text.pop();
    }
    if fraction_text.is_empty() {
        format!("{sign}{whole}")
    } else {
        format!("{sign}{whole}.{fraction_text}")
    }
}

pub(crate) fn sha256_hex(text: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(text.as_bytes());
    crate::ledger::hex(&hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = include_str!(
        "../../../../.scratch/personal-finance/samples/qianji/qianji-backup-2026-01.json"
    );

    #[test]
    fn normalizes_the_synthetic_qianji_export() {
        let parsed = parse_qianji_json(SAMPLE, "CNY").unwrap();
        assert_eq!(parsed.rows.len(), 15);
        assert_eq!(parsed.books.len(), 2);
        let expense = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "9007199254741001")
            .unwrap();
        assert_eq!(expense.kind, "expense");
        assert_eq!(expense.amount_text, "32.5");
        assert_eq!(expense.currency, "CNY");
        assert_eq!(expense.account_ref, "100000000000000001");
        assert_eq!(expense.book_id, "book_daily_cny");
        assert_eq!(expense.category_name, "餐饮");

        let refund = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "9007199254741008")
            .unwrap();
        assert_eq!(refund.kind, "refund");
        assert_eq!(refund.original_source_key, "9007199254741001");

        let fee = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "9007199254741005")
            .unwrap();
        assert_eq!(fee.kind, "transfer");
        assert_eq!(fee.account_ref, "100000000000000001");
        assert_eq!(fee.target_ref, "100000000000000004");
        assert_eq!(fee.fee_text, "2.0");

        let excluded = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "9007199254741012")
            .unwrap();
        assert!(excluded.exclude_income_expense);

        let installment = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "9007199254741007")
            .unwrap();
        assert!(installment.warning.contains("未来计划"));
    }

    #[test]
    fn decimal_money_is_exact_and_never_rounded() {
        assert_eq!(amount_minor("32.5", 2).unwrap(), 3250);
        assert_eq!(amount_minor("8.00", 2).unwrap(), 800);
        assert_eq!(amount_minor("-10", 2).unwrap(), -1000);
        assert!(amount_minor("1.234", 2).is_err());
        assert!(amount_minor("not money", 2).is_err());
    }

    const CSV_SAMPLE: &[u8] = include_bytes!(
        "../../../../.scratch/personal-finance/samples/qianji/qianji-export-2026-01.csv"
    );
    const XLSX_SAMPLE: &[u8] = include_bytes!(
        "../../../../.scratch/personal-finance/samples/qianji/qianji-export-2026-01.xlsx"
    );

    #[test]
    fn parses_the_synthetic_csv_export() {
        let parsed = parse_qianji_file("qianji.csv", CSV_SAMPLE, "CNY", "{}", "net").unwrap();
        assert_eq!(parsed.format, "csv");
        assert_eq!(parsed.rows.len(), 15);
        assert_eq!(parsed.books.len(), 2);
        assert!(parsed.unknown_columns.is_empty());
        let expense = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "9007199254741001")
            .unwrap();
        assert_eq!(expense.kind, "expense");
        assert_eq!(expense.amount_text, "32.50");
        assert_eq!(expense.account_ref, "支付宝");
        assert_eq!(expense.category_name, "餐饮/午餐");
        assert_eq!(expense.occurred_on, "2026-01-02");

        let transfer = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "9007199254741005")
            .unwrap();
        assert_eq!(transfer.kind, "transfer");
        assert_eq!(transfer.account_ref, "招商银行");
        assert_eq!(transfer.target_ref, "支付宝");
        assert_eq!(transfer.fee_text, "2.00");

        let excluded = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "9007199254741012")
            .unwrap();
        assert!(excluded.exclude_income_expense);
        assert_eq!(excluded.original_source_key, "");
    }

    #[test]
    fn parses_the_synthetic_xlsx_export() {
        let parsed = parse_qianji_file("qianji.xlsx", XLSX_SAMPLE, "CNY", "{}", "net").unwrap();
        assert_eq!(parsed.format, "xlsx");
        assert_eq!(parsed.rows.len(), 15);
        assert_eq!(parsed.books.len(), 2);
        assert_eq!(parsed.rows[0].source_key, "9007199254741001");
        assert_eq!(parsed.rows[0].amount_text, "32.5");
    }

    #[test]
    fn reads_gb18030_and_reports_unknown_columns() {
        let text = "ID,时间,类型,金额,账户1,神秘列\nk1,2026-01-02 08:00:00,支出,12.30,现金,x\n";
        let (encoded, _, had_errors) = encoding_rs::GB18030.encode(text);
        assert!(!had_errors);
        let parsed = parse_qianji_file("qianji.csv", &encoded, "CNY", "{}", "net").unwrap();
        assert_eq!(parsed.rows.len(), 1);
        assert_eq!(parsed.rows[0].description, "");
        assert_eq!(parsed.unknown_columns, vec!["神秘列"]);
    }

    #[test]
    fn merges_multi_image_continuation_rows() {
        let text = "ID,时间,类型,金额,账户1,账单图片\nk1,2026-01-02 08:00:00,支出,12.30,现金,\"a.jpg,b.jpg\"\nk1,,,,,c.jpg\n";
        let parsed = parse_qianji_file("qianji.csv", text.as_bytes(), "CNY", "{}", "net").unwrap();
        assert_eq!(parsed.rows.len(), 1);
        assert!(parsed.rows[0].has_images);
        assert_eq!(parsed.rows[0].amount_text, "12.30");
    }

    #[test]
    fn gross_mode_subtracts_discount_and_fee() {
        let text = "ID,时间,类型,金额,账户1,手续费,优惠券\n\
k1,2026-01-02 08:00:00,支出,100.00,现金,,10.00\n\
k2,2026-01-03 08:00:00,转账,100.00,现金,2.00,\n";
        let parsed =
            parse_qianji_file("qianji.csv", text.as_bytes(), "CNY", "{}", "gross").unwrap();
        assert_eq!(parsed.rows[0].amount_text, "90");
        assert!(parsed.rows[0].warning.contains("优惠券"));
        assert_eq!(parsed.rows[1].amount_text, "98");
        assert!(parsed.rows[1].warning.contains("手续费"));
    }

    #[test]
    fn a_user_mapping_overrides_an_alias() {
        let text = "编号,日期,类型,金额,账户\nk1,2026-01-02 08:00:00,支出,12.30,现金\n";
        let mapping = r#"{"id":"编号","date":"日期","amount":"金额","account":"账户"}"#;
        let parsed =
            parse_qianji_file("qianji.csv", text.as_bytes(), "CNY", mapping, "net").unwrap();
        assert_eq!(parsed.rows.len(), 1);
        assert_eq!(parsed.rows[0].source_key, "k1");
        assert!(parsed.header_warning.is_empty());
    }

    const ALIPAY_SAMPLE: &[u8] = include_bytes!(
        "../../../../.scratch/personal-finance/samples/alipay/alipay-bill-2026-01.csv"
    );
    const WECHAT_SAMPLE: &[u8] = include_bytes!(
        "../../../../.scratch/personal-finance/samples/wechat/wechat-pay-bill-2026-01.csv"
    );

    #[test]
    fn parses_the_alipay_gb18030_export() {
        let parsed = parse_qianji_file("alipay.csv", ALIPAY_SAMPLE, "CNY", "{}", "net").unwrap();
        assert_eq!(parsed.format, "alipay");
        assert_eq!(parsed.rows.len(), 9);
        assert_eq!(parsed.books.len(), 1);
        let refund = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "2026011222001000000000000006")
            .unwrap();
        assert_eq!(refund.kind, "refund");
        assert_eq!(refund.original_source_key, "2026010222001000000000000001");
        assert_eq!(refund.amount_text, "32.50");
        let withdraw = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "2026010722001000000000000004")
            .unwrap();
        assert_eq!(withdraw.kind, "transfer");
        assert_eq!(withdraw.account_ref, "支付宝");
        assert_eq!(withdraw.target_ref, "招商银行(1234)");
        let expense = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "2026010222001000000000000001")
            .unwrap();
        assert_eq!(expense.kind, "expense");
        assert_eq!(expense.category_name, "即时到账交易");
    }

    #[test]
    fn parses_the_wechat_utf8_bom_export() {
        let parsed = parse_qianji_file("wechat.csv", WECHAT_SAMPLE, "CNY", "{}", "net").unwrap();
        assert_eq!(parsed.format, "wechat");
        assert_eq!(parsed.rows.len(), 9);
        let repayment = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "1000050001202601080000000006")
            .unwrap();
        assert_eq!(repayment.kind, "transfer");
        assert_eq!(repayment.amount_text, "¥3,000.00");
        assert_eq!(repayment.account_ref, "招商银行(1234)");
        assert_eq!(repayment.target_ref, "招商银行信用卡");
        let refund = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "4200000000202601120000000008")
            .unwrap();
        assert_eq!(refund.kind, "refund");
        assert_eq!(refund.original_source_key, "4200000000202601040000000003");
        let neutral = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "1000050001202601050000000004")
            .unwrap();
        assert_eq!(neutral.kind, "transfer");
        assert_eq!(neutral.account_ref, "零钱");
    }

    const BROKER_A_SAMPLE: &[u8] = include_bytes!(
        "../../../../.scratch/personal-finance/samples/brokers/broker-a-share-trades-2026-01.csv"
    );
    const BROKER_HK_US_SAMPLE: &[u8] = include_bytes!(
        "../../../../.scratch/personal-finance/samples/brokers/broker-hk-us-trades-2026-01.csv"
    );

    #[test]
    fn parses_a_share_broker_trades_and_cash_flows() {
        let parsed = parse_qianji_file("broker.csv", BROKER_A_SAMPLE, "CNY", "{}", "net").unwrap();
        assert_eq!(parsed.format, "broker");
        assert_eq!(parsed.rows.len(), 6);
        assert!(
            parsed.header_warning.is_empty(),
            "{}",
            parsed.header_warning
        );
        assert!(parsed.unknown_columns.is_empty());
        let buy = &parsed.rows[0];
        assert_eq!(buy.kind, "broker_buy");
        assert_eq!(buy.amount_text, "168000");
        assert_eq!(buy.fee_text, "52.08");
        assert_eq!(buy.currency, "CNY");
        let broker = buy.broker.as_ref().unwrap();
        assert_eq!(broker.ticker, "600519");
        assert_eq!(broker.mic, "XSHG");
        assert_eq!(broker.instrument_type, "stock");
        assert_eq!(broker.quantity_text, "100");
        assert_eq!(broker.price_text, "1680.00");
        assert!(buy.warning.is_empty(), "{}", buy.warning);
        let sell = &parsed.rows[2];
        assert_eq!(sell.kind, "broker_sell");
        assert_eq!(sell.fee_text, "11.21");
        assert_eq!(sell.broker.as_ref().unwrap().mic, "XSHE");
        let dividend = &parsed.rows[3];
        assert_eq!(dividend.kind, "broker_dividend");
        assert_eq!(dividend.amount_text, "300");
        assert_eq!(dividend.broker.as_ref().unwrap().ticker, "");
        assert_eq!(parsed.rows[4].kind, "broker_cash_in");
        assert_eq!(parsed.rows[5].kind, "broker_cash_out");
        assert_eq!(parsed.rows[4].book_name, "券商账户");
    }

    #[test]
    fn parses_hk_and_us_broker_rows_with_multi_currency_fees() {
        let parsed =
            parse_qianji_file("broker-hk-us.csv", BROKER_HK_US_SAMPLE, "CNY", "{}", "net").unwrap();
        assert_eq!(parsed.format, "broker");
        assert_eq!(parsed.rows.len(), 7);
        assert!(
            parsed.header_warning.is_empty(),
            "{}",
            parsed.header_warning
        );
        assert!(parsed.unknown_columns.is_empty());
        let hk_buy = &parsed.rows[0];
        assert_eq!(hk_buy.currency, "HKD");
        let hk = hk_buy.broker.as_ref().unwrap();
        assert_eq!(hk.ticker, "00700");
        assert_eq!(hk.mic, "XHKG");
        assert_eq!(hk_buy.fee_text, "67.65");
        let us_dividend = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "US20260116000005")
            .unwrap();
        assert_eq!(us_dividend.kind, "broker_dividend");
        assert_eq!(us_dividend.currency, "USD");
        assert_eq!(us_dividend.amount_text, "2");
        assert_eq!(us_dividend.broker.as_ref().unwrap().withholding_text, "0.3");
        let us_buy = parsed
            .rows
            .iter()
            .find(|row| row.source_key == "US20260108000003")
            .unwrap();
        assert_eq!(us_buy.broker.as_ref().unwrap().mic, "XNAS");
        assert_eq!(us_buy.fee_text, "1.98");
    }

    #[test]
    fn parses_a_standalone_broker_fee_as_an_expense() {
        let csv = "成交日期,业务类型,发生金额,币种,成交编号\n\
                   2026-01-08,监管费,1.25,USD,FEE20260108000001\n";
        let parsed =
            parse_qianji_file("broker-fees.csv", csv.as_bytes(), "CNY", "{}", "net").unwrap();
        assert_eq!(parsed.format, "broker");
        assert_eq!(parsed.rows.len(), 1);
        let fee = &parsed.rows[0];
        assert_eq!(fee.kind, "broker_fee");
        assert_eq!(fee.amount_text, "1.25");
        assert_eq!(fee.currency, "USD");
        assert_eq!(fee.description, "费用");
        assert!(fee.error.is_empty(), "{}", fee.error);
    }

    #[test]
    fn parses_one_hundred_thousand_rows() {
        let mut items = Vec::new();
        for index in 0..100_000 {
            items.push(format!(
                "{{\"key\":\"k{index}\",\"type\":\"支出\",\"date\":\"2026-01-02 12:00:00\",\"money\":12.34,\"currency\":\"CNY\",\"category\":\"餐饮\",\"asset\":\"100000000000000001\",\"bookid\":\"b\",\"bookname\":\"源账本\"}}"
            ));
        }
        let raw = format!("[{}]", items.join(","));
        let parsed = parse_qianji_json(&raw, "CNY").unwrap();
        assert_eq!(parsed.rows.len(), 100_000);
        assert_eq!(parsed.books[0].rows, 100_000);
        assert!(parsed.rows.iter().all(|row| row.error.is_empty()));
    }
}
