//! Import batches, from a parsed file to the Book.

use super::*;

/// An in-memory import batch. It is local to this app run: the raw file never
/// enters the shared Book, and the templates/mappings stay on this device.
#[derive(Debug)]
pub(super) struct ImportBatchState {
    pub(super) batch_id: String,
    pub(super) file_name: String,
    pub(super) raw: Vec<u8>,
    pub(super) mapping_json: String,
    pub(super) amount_mode: String,
    pub(super) target_book_id: String,
    pub(super) source_book_id: String,
    pub(super) parsed: ParsedFile,
    pub(super) account_targets: BTreeMap<String, String>,
    pub(super) category_targets: BTreeMap<String, String>,
    pub(super) row_include: BTreeMap<i64, bool>,
    pub(super) committed: Option<ImportReport>,
}

static IMPORT_BATCHES: OnceLock<Mutex<BTreeMap<String, ImportBatchState>>> = OnceLock::new();

fn import_batches() -> &'static Mutex<BTreeMap<String, ImportBatchState>> {
    IMPORT_BATCHES.get_or_init(|| Mutex::new(BTreeMap::new()))
}

pub(super) fn import_hash(parts: &[&str]) -> String {
    import::sha256_hex(&parts.join("|"))
}

fn import_tx_id(book_id: &str, source_book: &str, source_key: &str) -> String {
    let hash = import_hash(&["qianji-json", book_id, source_book, source_key]);
    format!("tx-imp-{}", &hash[..24])
}

fn import_account_id(book_id: &str, source_id: &str) -> String {
    let hash = import_hash(&["qianji-account", book_id, source_id]);
    format!("acc-imp-{}", &hash[..20])
}

fn import_category_id(book_id: &str, kind: &str, name: &str) -> String {
    let hash = import_hash(&["qianji-category", book_id, kind, name]);
    format!("cat-imp-{}", &hash[..20])
}

fn import_label(source_id: &str) -> String {
    if source_id.is_empty() {
        return "未知账户".into();
    }
    // CSV/XLSX exports use account names; JSON uses opaque numeric ids.
    let opaque = source_id.chars().all(|value| value.is_ascii_digit())
        || (source_id.len() > 16 && source_id.chars().all(|value| value.is_ascii_alphanumeric()));
    if !opaque {
        return source_id.to_string();
    }
    let tail: String = source_id
        .chars()
        .rev()
        .take(6)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("钱迹账户 …{tail}")
}

pub(super) fn currency_scale_in(book: &LoroMap, currency: &str) -> i64 {
    book.get("currencies")
        .and_then(ValueExt::map)
        .and_then(|currencies| currencies.get(currency))
        .and_then(ValueExt::map)
        .map(|currency| map_int(&currency, "scale"))
        .unwrap_or_else(|| catalog_scale(currency))
}

fn existing_category_id(book: &LoroMap, name: &str, kind: &str) -> Option<String> {
    let categories = book.get("categories").and_then(ValueExt::map)?;
    for key in categories.keys() {
        let key = key.to_string();
        let Some(category) = categories.get(&key).and_then(ValueExt::map) else {
            continue;
        };
        if map_string(&category, "name").as_deref() == Some(name)
            && map_string(&category, "kind").as_deref() == Some(kind)
        {
            return Some(key);
        }
    }
    None
}

fn existing_account_name(book: &LoroMap, id: &str) -> Option<String> {
    account_map(book, id)
        .ok()
        .and_then(|account| map_string(&account, "name"))
}

fn target_account_id(batch: &ImportBatchState, source_id: &str) -> String {
    batch
        .account_targets
        .get(source_id)
        .filter(|id| !id.is_empty())
        .cloned()
        .unwrap_or_else(|| import_account_id(&batch.target_book_id, source_id))
}

fn target_category_id(book: &LoroMap, batch: &ImportBatchState, kind: &str, name: &str) -> String {
    if let Some(id) = batch
        .category_targets
        .get(&format!("{kind}|{name}"))
        .filter(|id| !id.is_empty())
    {
        return id.clone();
    }
    existing_category_id(book, name, kind)
        .unwrap_or_else(|| import_category_id(&batch.target_book_id, kind, name))
}

fn source_book_rows<'a>(
    batch: &'a ImportBatchState,
) -> impl Iterator<Item = &'a import::ParsedRow> {
    batch
        .parsed
        .rows
        .iter()
        .filter(move |row| row.book_id == batch.source_book_id)
}

/// The currency most rows use for one source account; preview and commit use
/// the same rule so a multi-currency broker account does not change shape
/// between the two.
fn account_currency(rows: &[import::ParsedRow], source_id: &str) -> Option<String> {
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for row in rows {
        if row.account_ref == source_id || row.target_ref == source_id {
            *counts.entry(row.currency.clone()).or_insert(0) += 1;
        }
    }
    counts
        .into_iter()
        .max_by_key(|(_, count)| *count)
        .map(|(currency, _)| currency)
}

fn inferred_account_kind(rows: &[&import::ParsedRow], source_id: &str) -> String {
    if rows.iter().any(|row| row.kind.starts_with("broker_")) {
        return "investment".into();
    }
    if rows
        .iter()
        .any(|row| row.kind == "payment" && row.target_ref == source_id)
    {
        return "credit".into();
    }
    if rows.iter().any(|row| {
        row.kind == "transfer"
            && row.target_ref == source_id
            && (row.description.contains("证券")
                || row.description.contains("股票")
                || row.description.contains("基金"))
    }) {
        return "investment".into();
    }
    "cash".into()
}

fn row_amount_minor(row: &import::ParsedRow, scale: i64) -> Result<i64, String> {
    if row.amount_text.trim().is_empty() {
        return Err("缺少金额".into());
    }
    import::amount_minor(&row.amount_text, scale)
}

fn row_fee_minor(row: &import::ParsedRow, scale: i64) -> Result<i64, String> {
    if row.fee_text.trim().is_empty() {
        return Ok(0);
    }
    import::amount_minor(&row.fee_text, scale)
}

fn row_withholding_minor(row: &import::ParsedRow, scale: i64) -> Result<i64, String> {
    let Some(broker) = &row.broker else {
        return Ok(0);
    };
    if broker.withholding_text.trim().is_empty() {
        return Ok(0);
    }
    import::amount_minor(&broker.withholding_text, scale)
}

fn broker_details(row: &import::ParsedRow, scale: i64) -> Result<ImportBrokerDetails, String> {
    let Some(broker) = &row.broker else {
        return Ok(ImportBrokerDetails::default());
    };
    let quantity_scaled = if broker.quantity_text.trim().is_empty() {
        0
    } else {
        import::amount_minor(&broker.quantity_text, 8)?
    };
    let price_scaled = if broker.price_text.trim().is_empty() {
        0
    } else {
        import::amount_minor(&broker.price_text, PRICE_DECIMALS)?
    };
    Ok(ImportBrokerDetails {
        ticker: broker.ticker.clone(),
        name: broker.name.clone(),
        mic: broker.mic.clone(),
        instrument_type: broker.instrument_type.clone(),
        quantity_scaled,
        price_scaled,
        fee_minor: row_fee_minor(row, scale)?,
        withholding_minor: row_withholding_minor(row, scale)?,
    })
}

fn row_exists(book: &LoroMap, batch: &ImportBatchState, row: &import::ParsedRow) -> bool {
    let tx_id = import_tx_id(
        &batch.target_book_id,
        &batch.source_book_id,
        &row.source_key,
    );
    book.get("transactions")
        .and_then(ValueExt::map)
        .is_some_and(|transactions| transactions.get(&tx_id).is_some())
}

/// Same-day, same-amount transactions already in the book. Used only to flag
/// candidates when a bill arrives from another source; nothing is merged.
fn existing_amount_index(book: &LoroMap) -> BTreeSet<(String, i64)> {
    let mut amounts: BTreeMap<String, i64> = BTreeMap::new();
    if let Some(postings) = book.get("postings").and_then(ValueExt::map) {
        for key in postings.keys() {
            let Some(posting) = postings.get(&key.to_string()).and_then(ValueExt::map) else {
                continue;
            };
            if map_string(&posting, "target_type").as_deref() != Some("account") {
                continue;
            }
            let transaction = map_string(&posting, "transaction_id").unwrap_or_default();
            if transaction.is_empty() {
                continue;
            }
            let amount = map_int(&posting, "amount_minor").abs();
            let entry = amounts.entry(transaction).or_insert(0);
            *entry = (*entry).max(amount);
        }
    }
    let mut out = BTreeSet::new();
    if let Some(transactions) = book.get("transactions").and_then(ValueExt::map) {
        for key in transactions.keys() {
            let id = key.to_string();
            let Some(transaction) = transactions.get(&id).and_then(ValueExt::map) else {
                continue;
            };
            let date = map_string(&transaction, "occurred_on").unwrap_or_default();
            let Some(amount) = amounts.get(&id) else {
                continue;
            };
            if !date.is_empty() && *amount > 0 {
                out.insert((date, *amount));
            }
        }
    }
    out
}

fn build_import_preview(
    book: &LoroMap,
    batch: &ImportBatchState,
    offset: i64,
    limit: i64,
) -> Result<ImportPreview, String> {
    let source_rows: Vec<&import::ParsedRow> = source_book_rows(batch).collect();
    let source_books: Vec<ImportSourceBook> = batch
        .parsed
        .books
        .iter()
        .map(|source| ImportSourceBook {
            id: source.id.clone(),
            name: source.name.clone(),
            rows: source.rows as i64,
            selected: source.id == batch.source_book_id,
        })
        .collect();

    let mut by_account: BTreeMap<String, Vec<&import::ParsedRow>> = BTreeMap::new();
    for row in &source_rows {
        if row.kind != "skip" && !row.account_ref.is_empty() {
            by_account
                .entry(row.account_ref.clone())
                .or_default()
                .push(row);
        }
        if matches!(row.kind.as_str(), "transfer" | "payment") && !row.target_ref.is_empty() {
            by_account
                .entry(row.target_ref.clone())
                .or_default()
                .push(row);
        }
    }

    let mut accounts = Vec::new();
    let mut balances = Vec::new();
    for (source_id, rows) in &by_account {
        let mut currencies: BTreeMap<String, usize> = BTreeMap::new();
        for row in rows {
            *currencies.entry(row.currency.clone()).or_insert(0) += 1;
        }
        let currency = currencies
            .iter()
            .max_by_key(|(_, count)| **count)
            .map(|(currency, _)| currency.clone())
            .unwrap_or_else(|| book_base_currency(book));
        let mapped_id = batch
            .account_targets
            .get(source_id)
            .filter(|id| !id.is_empty())
            .cloned()
            .unwrap_or_default();
        let create_new = mapped_id.is_empty();
        let effective_id = target_account_id(batch, source_id);
        let mapped_account_name = if create_new {
            format!("新建：{}", import_label(source_id))
        } else {
            existing_account_name(book, &effective_id)
                .unwrap_or_else(|| format!("已删除：{effective_id}"))
        };
        let scale = currency_scale_in(book, &currency);
        let current = if create_new {
            0
        } else {
            account_bucket_balances(book, &effective_id)
                .get(&currency)
                .copied()
                .unwrap_or(0)
        };
        accounts.push(ImportAccount {
            source_id: source_id.to_string(),
            label: import_label(source_id),
            rows: rows.len() as i64,
            currency: currency.clone(),
            kind: inferred_account_kind(rows, source_id),
            mapped_account_id: mapped_id,
            mapped_account_name,
            create_new,
            current_minor: current,
            scale,
        });
        for (bucket_currency, count) in currencies {
            let bucket_scale = currency_scale_in(book, &bucket_currency);
            let bucket_current = if create_new {
                0
            } else {
                account_bucket_balances(book, &effective_id)
                    .get(&bucket_currency)
                    .copied()
                    .unwrap_or(0)
            };
            balances.push(ImportBalance {
                source_id: source_id.to_string(),
                account_label: import_label(source_id),
                currency: bucket_currency,
                scale: bucket_scale,
                rows: count as i64,
                current_minor: bucket_current,
            });
        }
    }

    let mut by_category: BTreeMap<(String, String), usize> = BTreeMap::new();
    for row in &source_rows {
        if matches!(row.kind.as_str(), "expense" | "income") {
            let name = if row.category_name.trim().is_empty() {
                if row.kind == "expense" {
                    "其他支出"
                } else {
                    "其他收入"
                }
            } else {
                row.category_name.as_str()
            };
            *by_category
                .entry((row.kind.clone(), name.to_string()))
                .or_insert(0) += 1;
        }
    }
    let mut categories = Vec::new();
    for ((kind, name), rows) in &by_category {
        let mapped = batch
            .category_targets
            .get(&format!("{kind}|{name}"))
            .filter(|id| !id.is_empty())
            .cloned()
            .unwrap_or_default();
        let create_new = mapped.is_empty() && existing_category_id(book, name, kind).is_none();
        let effective_id = if mapped.is_empty() {
            existing_category_id(book, name, kind)
                .unwrap_or_else(|| import_category_id(&batch.target_book_id, kind, name))
        } else {
            mapped.clone()
        };
        let mapped_name = category_name(book, &effective_id).unwrap_or_else(|_| name.clone());
        let mapped_category_id = if create_new {
            String::new()
        } else {
            effective_id
        };
        categories.push(ImportCategory {
            name: name.clone(),
            kind: kind.clone(),
            rows: *rows as i64,
            mapped_category_id,
            mapped_category_name: if create_new {
                format!("新建：{name}")
            } else {
                mapped_name
            },
            create_new,
        });
    }

    let available_accounts = book
        .get("accounts")
        .and_then(ValueExt::map)
        .map(|accounts| {
            accounts
                .keys()
                .filter_map(|key| {
                    let key = key.to_string();
                    let account = accounts.get(&key).and_then(ValueExt::map)?;
                    let kind = map_string(&account, "kind").unwrap_or_default();
                    if kind == "clearing" {
                        return None;
                    }
                    Some(ImportAccountOption {
                        id: key,
                        name: map_string(&account, "name").unwrap_or_default(),
                        kind,
                        currency: map_string(&account, "primary_currency").unwrap_or_default(),
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let available_categories = book
        .get("categories")
        .and_then(ValueExt::map)
        .map(|categories| {
            categories
                .keys()
                .filter_map(|key| {
                    let key = key.to_string();
                    let category = categories.get(&key).and_then(ValueExt::map)?;
                    Some(ImportCategoryOption {
                        id: key,
                        name: map_string(&category, "name").unwrap_or_default(),
                        kind: map_string(&category, "kind").unwrap_or_default(),
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let existing_amounts = if matches!(batch.parsed.format.as_str(), "alipay" | "wechat") {
        existing_amount_index(book)
    } else {
        BTreeSet::new()
    };
    let mut candidate_rows = 0i64;
    let mut counts = (0i64, 0i64, 0i64, 0i64, 0i64);
    let mut rows = Vec::new();
    let start = offset.max(0) as usize;
    let limit = limit.clamp(1, 500) as usize;
    for (index, row) in source_rows.iter().enumerate() {
        let scale = currency_scale_in(book, &row.currency);
        let amount = row_amount_minor(row, scale).unwrap_or(0);
        let duplicate = row_exists(book, batch, row);
        let user_skipped = batch.row_include.get(&(row.row_number as i64)).copied() == Some(false);
        let included = batch
            .row_include
            .get(&(row.row_number as i64))
            .copied()
            .unwrap_or(true)
            && !duplicate
            && row.kind != "skip"
            && row.error.is_empty();
        let (status, message, included) = if !row.error.is_empty() {
            if user_skipped {
                (
                    "skipped".to_string(),
                    format!("已跳过：{}", row.error),
                    false,
                )
            } else {
                ("error".to_string(), row.error.clone(), false)
            }
        } else if row.kind == "skip" {
            ("skipped".to_string(), row.warning.clone(), false)
        } else if duplicate {
            (
                "duplicate".to_string(),
                "已导入过：同一源 key 已在目标账本".into(),
                false,
            )
        } else if !included {
            ("skipped".to_string(), "已取消勾选".into(), false)
        } else if !row.warning.is_empty() {
            ("warning".to_string(), row.warning.clone(), true)
        } else {
            ("ready".to_string(), String::new(), true)
        };
        let candidate = included
            && matches!(status.as_str(), "ready" | "warning")
            && existing_amounts.contains(&(row.occurred_on.clone(), amount.abs()));
        let message = if candidate {
            candidate_rows += 1;
            if message.is_empty() {
                "可能与已有流水重复（同日期同金额），未自动合并".to_string()
            } else {
                format!("{message}；可能与已有流水重复（同日期同金额），未自动合并")
            }
        } else {
            message
        };
        counts.0 += 1;
        match status.as_str() {
            "ready" | "warning" => counts.1 += 1,
            "duplicate" => counts.2 += 1,
            "skipped" => counts.3 += 1,
            "error" => counts.4 += 1,
            _ => {}
        }
        if status == "warning" {
            // The warning count is carried separately from ready.
        }
        if index >= start && rows.len() < limit {
            let account_label = if matches!(row.kind.as_str(), "transfer" | "payment") {
                format!(
                    "{} → {}",
                    import_label(&row.account_ref),
                    import_label(&row.target_ref)
                )
            } else {
                import_label(&row.account_ref)
            };
            let target_account_name = if matches!(row.kind.as_str(), "transfer" | "payment") {
                format!(
                    "{} → {}",
                    existing_account_name(book, &target_account_id(batch, &row.account_ref))
                        .unwrap_or_else(|| format!("新建：{}", import_label(&row.account_ref))),
                    existing_account_name(book, &target_account_id(batch, &row.target_ref))
                        .unwrap_or_else(|| format!("新建：{}", import_label(&row.target_ref)))
                )
            } else {
                existing_account_name(book, &target_account_id(batch, &row.account_ref))
                    .unwrap_or_else(|| format!("新建：{}", import_label(&row.account_ref)))
            };
            let category_label = if matches!(row.kind.as_str(), "expense" | "income") {
                let name = if row.category_name.trim().is_empty() {
                    if row.kind == "expense" {
                        "其他支出"
                    } else {
                        "其他收入"
                    }
                } else {
                    row.category_name.as_str()
                };
                category_name(book, &target_category_id(book, batch, &row.kind, name))
                    .unwrap_or_else(|_| format!("新建：{name}"))
            } else if matches!(row.kind.as_str(), "refund" | "reimbursement") {
                if row.original_source_key.is_empty() {
                    "待解释".into()
                } else {
                    "关联原支出".into()
                }
            } else {
                String::new()
            };
            rows.push(ImportRow {
                row_number: row.row_number as i64,
                occurred_on: row.occurred_on.clone(),
                source_type: row.source_type.clone(),
                description: row.description.clone(),
                amount_minor: amount,
                currency: row.currency.clone(),
                scale,
                account_label,
                target_account_name,
                category_label,
                status,
                message,
                included,
            });
        }
    }
    let total = counts.0;
    let ready = counts.1;
    let duplicates = counts.2;
    let skipped = counts.3;
    let errors = counts.4;
    let warnings = source_rows
        .iter()
        .filter(|row| !row.warning.is_empty() && row.error.is_empty() && row.kind != "skip")
        .count() as i64;
    let next = start + rows.len();
    let next_offset = if next < source_rows.len() {
        next as i64
    } else {
        -1
    };
    let can_commit = ready > 0 && errors == 0;
    let mut message =
        format!("共 {total} 行：可导入 {ready}，重复 {duplicates}，跳过 {skipped}，错误 {errors}");
    if !batch.parsed.header_warning.is_empty() {
        message = format!("{}；{message}", batch.parsed.header_warning);
    }
    if !batch.parsed.unknown_columns.is_empty() {
        message = format!(
            "未识别列：{}；{message}",
            batch.parsed.unknown_columns.join("、")
        );
    }
    if candidate_rows > 0 {
        message = format!("{message}；候选重复 {candidate_rows}，未自动合并");
    }
    let columns = if batch.parsed.format == "broker" {
        import::BROKER_COLUMN_FIELDS
    } else {
        import::COLUMN_FIELDS
    };
    let mapping = columns
        .iter()
        .map(|(field, label)| ImportMappingField {
            field: (*field).to_string(),
            label: (*label).to_string(),
            header: batch
                .parsed
                .mapping
                .get(*field)
                .cloned()
                .unwrap_or_default(),
            required: matches!(*field, "date" | "type" | "amount" | "account"),
        })
        .collect();
    Ok(ImportPreview {
        batch_id: batch.batch_id.clone(),
        file_name: batch.file_name.clone(),
        book_id: batch.target_book_id.clone(),
        book_name: book_name_of(book),
        base_currency: book_base_currency(book),
        base_scale: currency_scale_in(book, &book_base_currency(book)),
        source_books,
        source_book_id: batch.source_book_id.clone(),
        total_rows: total,
        ready_rows: ready,
        duplicate_rows: duplicates,
        skipped_rows: skipped,
        error_rows: errors,
        warning_rows: warnings,
        candidate_rows,
        accounts,
        categories,
        available_accounts,
        available_categories,
        balances,
        rows,
        row_offset: offset.max(0),
        row_limit: limit as i64,
        next_offset,
        can_commit,
        message,
        format: batch.parsed.format.clone(),
        headers: batch.parsed.headers.clone(),
        mapping,
        unknown_columns: batch.parsed.unknown_columns.clone(),
        amount_mode: batch.parsed.amount_mode.clone(),
    })
}

fn book_name_of(book: &LoroMap) -> String {
    book.get("meta")
        .and_then(ValueExt::map)
        .and_then(|meta| map_string(&meta, "name"))
        .unwrap_or_else(|| "我的账本".into())
}

fn preview_for_batch(
    store: &mut Ledger,
    batch_id: &str,
    offset: i64,
    limit: i64,
) -> Result<ImportPreview, String> {
    let batches = import_batches()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let batch = batches
        .get(batch_id)
        .ok_or("导入批次不存在；请重新选择文件")?;
    let target = batch.target_book_id.clone();
    store.with_book(&target, |store| {
        let book = store.book.get_map(BOOK_ROOT);
        build_import_preview(&book, batch, offset, limit)
    })
}

pub(crate) fn import_preview(
    file_name: &str,
    raw: &str,
    target_book_id: &str,
    source_book_id: &str,
) -> Result<ImportPreview, String> {
    let mut store = store();
    begin_import(
        &mut store,
        file_name,
        raw.as_bytes().to_vec(),
        "{}",
        "net",
        target_book_id,
        source_book_id,
    )
}

/// The same preview for a picked file's bytes, so CSV/XLSX and non-UTF-8
/// files keep their original encoding. `content_base64` is the file itself.
pub(crate) fn import_preview_bytes(
    file_name: &str,
    content_base64: &str,
    mapping_json: &str,
    amount_mode: &str,
    target_book_id: &str,
    source_book_id: &str,
) -> Result<ImportPreview, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(content_base64.trim())
        .map_err(|error| format!("文件内容解码失败：{error}"))?;
    let mut store = store();
    begin_import(
        &mut store,
        file_name,
        bytes,
        mapping_json,
        amount_mode,
        target_book_id,
        source_book_id,
    )
}

pub(super) fn begin_import(
    store: &mut Ledger,
    file_name: &str,
    raw: Vec<u8>,
    mapping_json: &str,
    amount_mode: &str,
    target_book_id: &str,
    source_book_id: &str,
) -> Result<ImportPreview, String> {
    let target = if target_book_id.trim().is_empty() {
        store.book_id.clone()
    } else {
        target_book_id.trim().to_string()
    };
    let base_currency = store.with_book(&target, |store| {
        Ok(book_base_currency(&store.book.get_map(BOOK_ROOT)))
    })?;
    let mut mapping_json = mapping_json.trim().to_string();
    let mut amount_mode = if amount_mode == "gross" {
        "gross"
    } else {
        "net"
    }
    .to_string();
    let mut parsed =
        import::parse_qianji_file(file_name, &raw, &base_currency, &mapping_json, &amount_mode)?;

    // A saved template for the same format and header row applies itself, so
    // a repeated export needs no remapping.
    if !parsed.headers.is_empty() && mapping_json == "{}" {
        let signature = headers_signature(&parsed.format, &parsed.headers);
        let template = read_import_templates(&store.profile)
            .into_iter()
            .find(|template| {
                template.format == parsed.format && template.headers_signature == signature
            });
        if let Some(template) = template {
            mapping_json = serde_json::to_string(&template.mapping).unwrap_or_else(|_| "{}".into());
            amount_mode = template.amount_mode.clone();
            parsed = import::parse_qianji_file(
                file_name,
                &raw,
                &base_currency,
                &mapping_json,
                &amount_mode,
            )?;
        }
    }

    let source_book_id = if source_book_id.trim().is_empty() {
        parsed
            .books
            .first()
            .map(|book| book.id.clone())
            .unwrap_or_default()
    } else {
        source_book_id.trim().to_string()
    };
    if !parsed.books.iter().any(|book| book.id == source_book_id) {
        return Err("这个钱迹账本不在文件中；请重新选择来源账本".into());
    }
    let batch_id = format!(
        "imp-{}",
        &import_hash(&[
            &parsed.file_hash,
            &target,
            &source_book_id,
            &(nsh_core::time::unix_ms() as i64).to_string(),
        ])[..20]
    );
    let batch = ImportBatchState {
        batch_id: batch_id.clone(),
        file_name: file_name.trim().to_string(),
        raw,
        mapping_json,
        amount_mode,
        target_book_id: target,
        source_book_id,
        parsed,
        account_targets: BTreeMap::new(),
        category_targets: BTreeMap::new(),
        row_include: BTreeMap::new(),
        committed: None,
    };
    let preview = store.with_book(&batch.target_book_id, |store| {
        let book = store.book.get_map(BOOK_ROOT);
        build_import_preview(&book, &batch, 0, 100)
    })?;
    import_batches()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .insert(batch_id, batch);
    Ok(preview)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredImportTemplate {
    id: String,
    name: String,
    format: String,
    headers_signature: String,
    mapping: BTreeMap<String, String>,
    amount_mode: String,
    updated_at: String,
}

fn headers_signature(format: &str, headers: &[String]) -> String {
    let normalized: Vec<String> = headers
        .iter()
        .map(|header| header.trim().trim_start_matches('\u{feff}').to_lowercase())
        .collect();
    import::sha256_hex(&format!("{format}|{}", normalized.join("\u{1}")))[..16].to_string()
}

fn read_import_templates(profile: &LoroDoc) -> Vec<StoredImportTemplate> {
    let Some(templates) = profile
        .get_map(PROFILE_ROOT)
        .get("import_templates")
        .and_then(ValueExt::map)
    else {
        return Vec::new();
    };
    templates
        .keys()
        .filter_map(|key| map_string(&templates, &key.to_string()))
        .filter_map(|value| serde_json::from_str(&value).ok())
        .collect()
}

pub(crate) fn import_templates() -> Vec<ImportTemplate> {
    let store = store();
    read_import_templates(&store.profile)
        .into_iter()
        .map(|template| ImportTemplate {
            id: template.id,
            name: template.name,
            format: template.format,
            mapping_json: serde_json::to_string(&template.mapping).unwrap_or_else(|_| "{}".into()),
            amount_mode: template.amount_mode,
            updated_at: template.updated_at,
        })
        .collect()
}

pub(crate) fn import_save_template(batch_id: &str, name: &str) -> Result<ImportTemplate, String> {
    if name.trim().is_empty() {
        return Err("模板名称不能为空".into());
    }
    let store = store();
    let (format, headers, mapping, amount_mode) = {
        let batches = import_batches()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let batch = batches
            .get(batch_id)
            .ok_or_else(|| "导入批次不存在或已结束".to_string())?;
        if batch.parsed.headers.is_empty() {
            return Err("JSON 导入不需要列映射模板".into());
        }
        let mapping: BTreeMap<String, String> =
            serde_json::from_str(&batch.mapping_json).unwrap_or_default();
        (
            batch.parsed.format.clone(),
            batch.parsed.headers.clone(),
            mapping,
            batch.amount_mode.clone(),
        )
    };
    let signature = headers_signature(&format, &headers);
    let id = format!(
        "tpl-{}",
        &import_hash(&[&format, &signature, name.trim()])[..16]
    );
    let template = StoredImportTemplate {
        id: id.clone(),
        name: name.trim().to_string(),
        format,
        headers_signature: signature,
        mapping: mapping.clone(),
        amount_mode: amount_mode.clone(),
        updated_at: (nsh_core::time::unix_ms() as i64).to_string(),
    };
    commit_message(&store.profile, "Save import template");
    {
        let profile = store.profile.get_map(PROFILE_ROOT);
        let templates = profile
            .ensure_mergeable_map("import_templates")
            .map_err(|error| error.to_string())?;
        templates
            .insert(
                &id,
                serde_json::to_string(&template).map_err(|error| error.to_string())?,
            )
            .map_err(|error| error.to_string())?;
    }
    store.profile.commit();
    Ok(ImportTemplate {
        id,
        name: template.name,
        format: template.format,
        mapping_json: serde_json::to_string(&mapping).unwrap_or_else(|_| "{}".into()),
        amount_mode,
        updated_at: template.updated_at,
    })
}

pub(crate) fn import_apply_template(
    batch_id: &str,
    template_id: &str,
) -> Result<ImportPreview, String> {
    let mut store = store();
    let template = read_import_templates(&store.profile)
        .into_iter()
        .find(|template| template.id == template_id)
        .ok_or_else(|| "这个映射模板不存在".to_string())?;
    {
        let mut batches = import_batches()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let batch = batches
            .get_mut(batch_id)
            .ok_or_else(|| "导入批次不存在或已结束".to_string())?;
        batch.mapping_json =
            serde_json::to_string(&template.mapping).unwrap_or_else(|_| "{}".into());
        batch.amount_mode = template.amount_mode;
        reparse_batch(&mut store, batch)?;
    }
    preview_for_batch(&mut store, batch_id, 0, 100)
}

pub(crate) fn import_set_mapping(
    batch_id: &str,
    field: &str,
    header: &str,
) -> Result<ImportPreview, String> {
    let mut store = store();
    {
        let mut batches = import_batches()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let batch = batches
            .get_mut(batch_id)
            .ok_or_else(|| "导入批次不存在或已结束".to_string())?;
        let mut mapping: BTreeMap<String, String> =
            serde_json::from_str(&batch.mapping_json).unwrap_or_default();
        if header.trim().is_empty() {
            mapping.remove(field);
        } else {
            mapping.insert(field.to_string(), header.trim().to_string());
        }
        batch.mapping_json = serde_json::to_string(&mapping).unwrap_or_else(|_| "{}".into());
        reparse_batch(&mut store, batch)?;
    }
    preview_for_batch(&mut store, batch_id, 0, 100)
}

pub(crate) fn import_set_amount_mode(
    batch_id: &str,
    amount_mode: &str,
) -> Result<ImportPreview, String> {
    let mut store = store();
    {
        let mut batches = import_batches()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let batch = batches
            .get_mut(batch_id)
            .ok_or_else(|| "导入批次不存在或已结束".to_string())?;
        batch.amount_mode = if amount_mode == "gross" {
            "gross"
        } else {
            "net"
        }
        .to_string();
        reparse_batch(&mut store, batch)?;
    }
    preview_for_batch(&mut store, batch_id, 0, 100)
}

/// Re-reads the batch's original bytes after a mapping or amount-mode change.
fn reparse_batch(store: &mut Ledger, batch: &mut ImportBatchState) -> Result<(), String> {
    let base_currency = store.with_book(&batch.target_book_id, |store| {
        Ok(book_base_currency(&store.book.get_map(BOOK_ROOT)))
    })?;
    batch.parsed = import::parse_qianji_file(
        &batch.file_name,
        &batch.raw,
        &base_currency,
        &batch.mapping_json,
        &batch.amount_mode,
    )?;
    if !batch
        .parsed
        .books
        .iter()
        .any(|book| book.id == batch.source_book_id)
    {
        batch.source_book_id = batch
            .parsed
            .books
            .first()
            .map(|book| book.id.clone())
            .unwrap_or_default();
    }
    Ok(())
}

pub(crate) fn import_rows(
    batch_id: &str,
    offset: i64,
    limit: i64,
) -> Result<ImportPreview, String> {
    let mut store = store();
    preview_for_batch(&mut store, batch_id, offset, limit)
}

pub(crate) fn import_select_book(
    batch_id: &str,
    source_book_id: &str,
) -> Result<ImportPreview, String> {
    let mut store = store();
    let mut batches = import_batches()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let batch = batches
        .get_mut(batch_id)
        .ok_or("导入批次不存在；请重新选择文件")?;
    if !batch
        .parsed
        .books
        .iter()
        .any(|book| book.id == source_book_id)
    {
        return Err("这个钱迹账本不在文件中".into());
    }
    batch.source_book_id = source_book_id.to_string();
    let target = batch.target_book_id.clone();
    store.with_book(&target, |store| {
        let book = store.book.get_map(BOOK_ROOT);
        build_import_preview(&book, batch, 0, 100)
    })
}

pub(crate) fn import_map_account(
    batch_id: &str,
    source_id: &str,
    target_account_id: &str,
) -> Result<ImportPreview, String> {
    let mut store = store();
    let mut batches = import_batches()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let batch = batches
        .get_mut(batch_id)
        .ok_or("导入批次不存在；请重新选择文件")?;
    let target = batch.target_book_id.clone();
    store.with_book(&target, |store| {
        let book = store.book.get_map(BOOK_ROOT);
        if !target_account_id.trim().is_empty() {
            require_account(&book, target_account_id.trim())?;
        }
        batch
            .account_targets
            .insert(source_id.to_string(), target_account_id.trim().to_string());
        build_import_preview(&book, batch, 0, 100)
    })
}

pub(crate) fn import_map_category(
    batch_id: &str,
    category_name: &str,
    kind: &str,
    target_category_id: &str,
) -> Result<ImportPreview, String> {
    let mut store = store();
    let mut batches = import_batches()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let batch = batches
        .get_mut(batch_id)
        .ok_or("导入批次不存在；请重新选择文件")?;
    let target = batch.target_book_id.clone();
    store.with_book(&target, |store| {
        let book = store.book.get_map(BOOK_ROOT);
        if !target_category_id.trim().is_empty() {
            let category = category_map(&book, target_category_id.trim())?;
            let mapped_kind = map_string(&category, "kind").unwrap_or_default();
            if mapped_kind != kind {
                return Err(format!("分类方向是 {mapped_kind}，不是 {kind}"));
            }
        }
        batch.category_targets.insert(
            format!("{kind}|{category_name}"),
            target_category_id.trim().to_string(),
        );
        build_import_preview(&book, batch, 0, 100)
    })
}

pub(crate) fn import_set_row(
    batch_id: &str,
    row_number: i64,
    included: bool,
) -> Result<ImportPreview, String> {
    let mut store = store();
    let mut batches = import_batches()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let batch = batches
        .get_mut(batch_id)
        .ok_or("导入批次不存在；请重新选择文件")?;
    if !batch
        .parsed
        .rows
        .iter()
        .any(|row| row.row_number as i64 == row_number && row.book_id == batch.source_book_id)
    {
        return Err("没有这一行".into());
    }
    batch.row_include.insert(row_number, included);
    let target = batch.target_book_id.clone();
    store.with_book(&target, |store| {
        let book = store.book.get_map(BOOK_ROOT);
        build_import_preview(&book, batch, 0, 100)
    })
}

pub(crate) fn import_cancel(batch_id: &str) -> Result<(), String> {
    import_batches()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .remove(batch_id)
        .map(|_| ())
        .ok_or_else(|| "导入批次不存在".into())
}

#[derive(Debug, Default)]
struct ImportGroup {
    account_name: String,
    currency: String,
    scale: i64,
    current_minor: i64,
    source_flow_minor: i64,
    imported_flow_minor: i64,
    source_end_minor: Option<i64>,
    source_labels: Vec<String>,
}

fn import_now() -> String {
    format!("{}", nsh_core::time::unix_ms() as i64 / 1000)
}

fn parse_balance_inputs(raw: &str) -> Result<BTreeMap<String, String>, String> {
    if raw.trim().is_empty() {
        return Ok(BTreeMap::new());
    }
    let value: Value =
        serde_json::from_str(raw).map_err(|error| format!("期末余额格式不正确：{error}"))?;
    let Value::Object(map) = value else {
        return Err("期末余额应是一个 JSON 对象".into());
    };
    let mut out = BTreeMap::new();
    for (key, value) in map {
        let text = match value {
            Value::String(text) => text,
            Value::Number(number) => number.to_string(),
            _ => return Err(format!("期末余额 {key} 不是数字")),
        };
        out.insert(key, text);
    }
    Ok(out)
}

fn group_for<'a>(
    groups: &'a mut BTreeMap<(String, String), ImportGroup>,
    book: &LoroMap,
    account_id: &str,
    currency: &str,
) -> &'a mut ImportGroup {
    groups
        .entry((account_id.to_string(), currency.to_string()))
        .or_insert_with(|| ImportGroup {
            account_name: existing_account_name(book, account_id)
                .unwrap_or_else(|| account_id.to_string()),
            currency: currency.to_string(),
            scale: currency_scale_in(book, currency),
            current_minor: account_bucket_balances(book, account_id)
                .get(currency)
                .copied()
                .unwrap_or(0),
            source_flow_minor: 0,
            imported_flow_minor: 0,
            source_end_minor: None,
            source_labels: Vec::new(),
        })
}

fn run_import_command(
    store: &mut Store,
    batch_id: &str,
    command_id: &str,
    accounts: &[ImportAccountCommand],
    categories: &[ImportCategoryCommand],
    rows: &[ImportRowCommand],
) -> Result<(), String> {
    let device = store.active_device()?.id;
    let rev = store.verify_acl()?.rev;
    let command = json!({
        "command_id": command_id,
        "book_id": store.book_id,
        "device_id": device,
        "acl_rev": rev,
        "issued_at": import_now(),
        "payload": {
            "type": "import_batch",
            "batch_id": batch_id,
            "accounts": accounts,
            "categories": categories,
            "rows": rows,
        },
    });
    let signed = store.sign(&command.to_string())?;
    store.execute_signed_inner(&signed)
}

pub(super) fn commit_import_to_store(
    store: &mut Store,
    batch: &mut ImportBatchState,
    balances_json: &str,
    cutoff_on: &str,
    difference_mode: &str,
) -> Result<ImportReport, String> {
    if let Some(report) = &batch.committed {
        return Ok(report.clone());
    }
    if !matches!(difference_mode, "suspense" | "opening" | "leave") {
        return Err("差异处理方式只能是 suspense、opening 或 leave".into());
    }
    require_date(cutoff_on)?;
    let role = store.snapshot()?.acl.role;
    if !matches!(role.as_str(), ROLE_OWNER | ROLE_EDITOR) {
        return Err("当前角色是只读，不能导入共享账本".into());
    }
    let book = store.book.get_map(BOOK_ROOT);
    let source_end_inputs = parse_balance_inputs(balances_json)?;
    let mut source_rows: Vec<import::ParsedRow> = source_book_rows(batch).cloned().collect();
    if batch.parsed.format == "broker" {
        source_rows.sort_by(|left, right| left.occurred_on.cmp(&right.occurred_on));
    }
    let duplicate_before: BTreeMap<i64, bool> = source_rows
        .iter()
        .map(|row| (row.row_number as i64, row_exists(&book, batch, row)))
        .collect();
    let existing_amounts = if matches!(batch.parsed.format.as_str(), "alipay" | "wechat") {
        existing_amount_index(&book)
    } else {
        BTreeSet::new()
    };

    let mut groups: BTreeMap<(String, String), ImportGroup> = BTreeMap::new();
    let mut accounts_by_id: BTreeMap<String, ImportAccountCommand> = BTreeMap::new();
    let mut categories_by_id: BTreeMap<String, ImportCategoryCommand> = BTreeMap::new();
    let mut row_commands = Vec::new();

    for row in &source_rows {
        if row.kind == "skip" || !row.error.is_empty() {
            continue;
        }
        let scale = currency_scale_in(&book, &row.currency);
        let amount = match row_amount_minor(row, scale) {
            Ok(amount) => amount,
            Err(_) => continue,
        };
        let fee = row_fee_minor(row, scale).unwrap_or(0);
        let withholding = row_withholding_minor(row, scale).unwrap_or(0);
        let broker = match broker_details(row, scale) {
            Ok(details) => details,
            Err(_) => continue,
        };
        let account_id = target_account_id(batch, &row.account_ref);
        let account_currency = if row.kind.starts_with("broker_") {
            account_currency(&source_rows, &row.account_ref).unwrap_or_else(|| row.currency.clone())
        } else {
            row.currency.clone()
        };
        if !batch
            .account_targets
            .get(&row.account_ref)
            .is_some_and(|id| !id.is_empty())
        {
            accounts_by_id
                .entry(account_id.clone())
                .or_insert_with(|| ImportAccountCommand {
                    id: account_id.clone(),
                    name: import_label(&row.account_ref),
                    kind: inferred_account_kind(
                        &source_rows
                            .iter()
                            .filter(|candidate| {
                                candidate.account_ref == row.account_ref
                                    || candidate.target_ref == row.account_ref
                            })
                            .collect::<Vec<_>>(),
                        &row.account_ref,
                    ),
                    currency: account_currency.clone(),
                    currencies: Vec::new(),
                    group_id: String::new(),
                });
        }

        // Source flow includes rows the user skipped: that is what makes a
        // skipped row show up as a reconciliation difference instead of being
        // quietly folded into the opening balance.
        let mut add_source_flow = |account: &str, currency: &str, value: i64| {
            let group = group_for(&mut groups, &book, account, currency);
            group.source_flow_minor += value;
            let label = import_label(&row.account_ref);
            if !group.source_labels.contains(&label) {
                group.source_labels.push(label);
            }
        };
        match row.kind.as_str() {
            "expense" => {
                add_source_flow(&account_id, &row.currency, -amount);
                if fee > 0 {
                    add_source_flow(&account_id, &row.currency, -fee);
                }
            }
            "income" => add_source_flow(&account_id, &row.currency, amount),
            "refund" | "reimbursement" => add_source_flow(&account_id, &row.currency, amount),
            "broker_buy" => add_source_flow(&account_id, &row.currency, -(amount + fee)),
            "broker_sell" => add_source_flow(&account_id, &row.currency, amount - fee),
            "broker_dividend" | "broker_interest" => {
                add_source_flow(&account_id, &row.currency, amount - withholding)
            }
            "broker_cash_in" => add_source_flow(&account_id, &row.currency, amount),
            "broker_cash_out" => add_source_flow(&account_id, &row.currency, -amount),
            "broker_fee" => add_source_flow(&account_id, &row.currency, -amount),
            "transfer" | "payment" => {
                add_source_flow(&account_id, &row.currency, -amount);
                let to_currency = if row.target_ref.is_empty() {
                    row.currency.as_str()
                } else {
                    row.currency.as_str()
                };
                let to_amount = amount;
                let to_account = target_account_id(batch, &row.target_ref);
                if !batch
                    .account_targets
                    .get(&row.target_ref)
                    .is_some_and(|id| !id.is_empty())
                {
                    accounts_by_id.entry(to_account.clone()).or_insert_with(|| {
                        ImportAccountCommand {
                            id: to_account.clone(),
                            name: import_label(&row.target_ref),
                            kind: inferred_account_kind(
                                &source_rows
                                    .iter()
                                    .filter(|candidate| {
                                        candidate.account_ref == row.target_ref
                                            || candidate.target_ref == row.target_ref
                                    })
                                    .collect::<Vec<_>>(),
                                &row.target_ref,
                            ),
                            currency: to_currency.to_string(),
                            currencies: Vec::new(),
                            group_id: String::new(),
                        }
                    });
                }
                add_source_flow(&to_account, to_currency, to_amount);
                if fee > 0 {
                    add_source_flow(&account_id, &row.currency, -fee);
                }
            }
            _ => {}
        }

        let included = batch
            .row_include
            .get(&(row.row_number as i64))
            .copied()
            .unwrap_or(true)
            && !duplicate_before
                .get(&(row.row_number as i64))
                .copied()
                .unwrap_or(false);
        if !included {
            continue;
        }

        let category_id = if matches!(row.kind.as_str(), "expense" | "income") {
            let name = if row.category_name.trim().is_empty() {
                if row.kind == "expense" {
                    "其他支出"
                } else {
                    "其他收入"
                }
            } else {
                row.category_name.as_str()
            };
            let category_id = target_category_id(&book, batch, &row.kind, name);
            if category_map(&book, &category_id).is_err() {
                categories_by_id
                    .entry(category_id.clone())
                    .or_insert_with(|| ImportCategoryCommand {
                        id: category_id.clone(),
                        name: name.to_string(),
                        kind: row.kind.clone(),
                    });
            }
            category_id
        } else {
            String::new()
        };
        if fee > 0 && !row.kind.starts_with("broker_") {
            let fee_category = target_category_id(&book, batch, "expense", "手续费");
            if category_map(&book, &fee_category).is_err() {
                categories_by_id
                    .entry(fee_category.clone())
                    .or_insert_with(|| ImportCategoryCommand {
                        id: fee_category.clone(),
                        name: "手续费".into(),
                        kind: "expense".into(),
                    });
            }
        }
        let command_id = import_tx_id(
            &batch.target_book_id,
            &batch.source_book_id,
            &row.source_key,
        );
        let command_id = command_id.trim_start_matches("tx-").to_string();
        let expense_id = if row.original_source_key.is_empty() {
            String::new()
        } else {
            let candidate = import_tx_id(
                &batch.target_book_id,
                &batch.source_book_id,
                &row.original_source_key,
            );
            let original_in_batch = source_rows.iter().any(|original| {
                original.source_key == row.original_source_key
                    && original.kind == "expense"
                    && original.error.is_empty()
                    && batch
                        .row_include
                        .get(&(original.row_number as i64))
                        .copied()
                        .unwrap_or(true)
                    && !duplicate_before
                        .get(&(original.row_number as i64))
                        .copied()
                        .unwrap_or(false)
            });
            if original_in_batch
                || book
                    .get("transactions")
                    .and_then(ValueExt::map)
                    .is_some_and(|transactions| transactions.get(&candidate).is_some())
            {
                candidate
            } else {
                String::new()
            }
        };
        row_commands.push(ImportRowCommand {
            id: command_id.clone(),
            kind: row.kind.clone(),
            account_id: account_id.clone(),
            category_id,
            to_account_id: if matches!(row.kind.as_str(), "transfer" | "payment") {
                target_account_id(batch, &row.target_ref)
            } else {
                String::new()
            },
            amount_minor: amount,
            currency: row.currency.clone(),
            to_currency: row.currency.clone(),
            to_amount_minor: 0,
            occurred_on: row.occurred_on.clone(),
            description: row.description.clone(),
            expense_id,
            exclude_from_income_expense: row.exclude_income_expense,
            exclude_from_budget: row.exclude_budget,
            source_key: row.source_key.clone(),
            source_row: row.row_number as i64,
            source_created_by: row.source_created_by.clone(),
            broker,
            payee: row.payee.clone(),
        });
        if matches!(row.kind.as_str(), "expense" | "income") {
            group_for(&mut groups, &book, &account_id, &row.currency).imported_flow_minor +=
                if row.kind == "expense" {
                    -amount
                } else {
                    amount
                };
        } else if matches!(row.kind.as_str(), "refund" | "reimbursement") {
            group_for(&mut groups, &book, &account_id, &row.currency).imported_flow_minor += amount;
        } else if matches!(row.kind.as_str(), "transfer" | "payment") {
            group_for(&mut groups, &book, &account_id, &row.currency).imported_flow_minor -= amount;
            group_for(
                &mut groups,
                &book,
                &target_account_id(batch, &row.target_ref),
                &row.currency,
            )
            .imported_flow_minor += amount;
        } else if matches!(row.kind.as_str(), "broker_buy") {
            group_for(&mut groups, &book, &account_id, &row.currency).imported_flow_minor -=
                amount + fee;
        } else if matches!(row.kind.as_str(), "broker_sell") {
            group_for(&mut groups, &book, &account_id, &row.currency).imported_flow_minor +=
                amount - fee;
        } else if matches!(row.kind.as_str(), "broker_dividend" | "broker_interest") {
            group_for(&mut groups, &book, &account_id, &row.currency).imported_flow_minor +=
                amount - withholding;
        } else if matches!(row.kind.as_str(), "broker_cash_in") {
            group_for(&mut groups, &book, &account_id, &row.currency).imported_flow_minor += amount;
        } else if matches!(row.kind.as_str(), "broker_cash_out") {
            group_for(&mut groups, &book, &account_id, &row.currency).imported_flow_minor -= amount;
        } else if matches!(row.kind.as_str(), "broker_fee") {
            group_for(&mut groups, &book, &account_id, &row.currency).imported_flow_minor -= amount;
        }
        if fee > 0 && !row.kind.starts_with("broker_") {
            let fee_category = target_category_id(&book, batch, "expense", "手续费");
            let fee_command_id = format!("{command_id}-fee");
            row_commands.push(ImportRowCommand {
                id: fee_command_id,
                kind: "expense".into(),
                account_id: account_id.clone(),
                category_id: fee_category,
                to_account_id: String::new(),
                amount_minor: fee,
                currency: row.currency.clone(),
                to_currency: row.currency.clone(),
                to_amount_minor: 0,
                occurred_on: row.occurred_on.clone(),
                description: format!("手续费 · {}", row.description),
                expense_id: String::new(),
                exclude_from_income_expense: false,
                exclude_from_budget: false,
                source_key: format!("{}-fee", row.source_key),
                source_row: row.row_number as i64,
                source_created_by: row.source_created_by.clone(),
                broker: ImportBrokerDetails::default(),
                payee: String::new(),
            });
            group_for(&mut groups, &book, &account_id, &row.currency).imported_flow_minor -= fee;
        }
    }

    // Resolve the source ending balances after all source accounts are known.
    for (key, text) in &source_end_inputs {
        let (source_id, currency) = key
            .split_once('|')
            .ok_or_else(|| format!("期末余额键应为 sourceId|CURRENCY：{key}"))?;
        let account_id = target_account_id(batch, source_id);
        let scale = currency_scale_in(&book, currency);
        let amount = import::amount_minor(text, scale)
            .map_err(|error| format!("期末余额 {key}：{error}"))?;
        let group = group_for(&mut groups, &book, &account_id, currency);
        let previous = group.source_end_minor.unwrap_or(0);
        group.source_end_minor = Some(previous + amount);
        let label = import_label(source_id);
        if !group.source_labels.contains(&label) {
            group.source_labels.push(label);
        }
    }

    let has_new_rows = !row_commands.is_empty();
    // Configure each imported account from the whole file before chunking.
    for (id, code) in groups.keys() {
        if let Some(account) = accounts_by_id.get_mut(id) {
            if code != &account.currency {
                account.currencies.push(code.clone());
            }
        }
    }
    let accounts: Vec<ImportAccountCommand> = accounts_by_id.into_values().collect();
    let categories: Vec<ImportCategoryCommand> = categories_by_id.into_values().collect();
    let mut issues: Vec<ImportIssue> = Vec::new();
    let mut chunk_errors = 0i64;
    for (chunk_index, chunk) in row_commands.chunks(500).enumerate() {
        let command_id = format!(
            "imp-{}-{}",
            &import_hash(&[&batch.batch_id, cutoff_on])[..16],
            chunk_index
        );
        if let Err(error) = run_import_command(
            store,
            &batch.batch_id,
            &command_id,
            &accounts,
            &categories,
            chunk,
        ) {
            chunk_errors += 1;
            issues.push(ImportIssue {
                row_number: chunk.first().map(|row| row.source_row).unwrap_or(0),
                level: "error".into(),
                message: format!("分块提交失败，已改为逐行提交：{error}"),
            });
            for row in chunk {
                let row_command_id = format!("{command_id}-{}", row.id);
                if let Err(error) = run_import_command(
                    store,
                    &batch.batch_id,
                    &row_command_id,
                    &accounts,
                    &categories,
                    std::slice::from_ref(row),
                ) {
                    issues.push(ImportIssue {
                        row_number: row.source_row,
                        level: "error".into(),
                        message: format!("这一行导入失败：{error}"),
                    });
                }
            }
        }
    }

    let opening_command = |store: &mut Store,
                           command_id: &str,
                           account_id: &str,
                           amount: i64,
                           currency: &str,
                           description: &str,
                           category_id: &str| {
        run_import_command(
            store,
            &batch.batch_id,
            command_id,
            &[],
            &[],
            &[ImportRowCommand {
                id: command_id.to_string(),
                kind: if category_id.is_empty() {
                    "opening"
                } else {
                    "adjustment"
                }
                .into(),
                account_id: account_id.to_string(),
                category_id: category_id.to_string(),
                to_account_id: String::new(),
                amount_minor: amount,
                currency: currency.to_string(),
                to_currency: String::new(),
                to_amount_minor: 0,
                occurred_on: cutoff_on.to_string(),
                description: description.to_string(),
                expense_id: String::new(),
                exclude_from_income_expense: false,
                exclude_from_budget: false,
                source_key: String::new(),
                source_row: 0,
                source_created_by: String::new(),
                broker: ImportBrokerDetails::default(),
                payee: String::new(),
            }],
        )
    };

    let mut reconcile = Vec::new();
    for ((account_id, currency), group) in groups {
        if group.source_flow_minor == 0
            && group.imported_flow_minor == 0
            && group.source_end_minor.is_none()
        {
            continue;
        }
        let mut opening = 0i64;
        if let Some(source_end) = group.source_end_minor {
            if group.current_minor == 0 && group.imported_flow_minor != 0 {
                opening = source_end - group.source_flow_minor;
            }
        }
        if opening != 0 {
            let command_id = format!(
                "impopen-{}",
                &import_hash(&[&batch.batch_id, &account_id, &currency])[..20]
            );
            let description = format!(
                "导入期初 · {}",
                group.source_labels.first().cloned().unwrap_or_default()
            );
            if let Err(error) = opening_command(
                store,
                &command_id,
                &account_id,
                opening,
                &currency,
                &description,
                "",
            ) {
                issues.push(ImportIssue {
                    row_number: 0,
                    level: "error".into(),
                    message: format!("期初余额写入失败：{error}"),
                });
                opening = 0;
            }
        }
        let difference = group
            .source_end_minor
            .map(|source_end| {
                source_end - (group.current_minor + opening + group.imported_flow_minor)
            })
            .unwrap_or(0);
        if difference != 0 && has_new_rows {
            match difference_mode {
                "suspense" => {
                    let command_id = format!(
                        "impdiff-{}",
                        &import_hash(&[&batch.batch_id, &account_id, &currency, "suspense"])[..20]
                    );
                    let description = format!(
                        "导入对账差异 · {}",
                        group.source_labels.first().cloned().unwrap_or_default()
                    );
                    if let Err(error) = opening_command(
                        store,
                        &command_id,
                        &account_id,
                        difference,
                        &currency,
                        &description,
                        "cat-suspense",
                    ) {
                        issues.push(ImportIssue {
                            row_number: 0,
                            level: "error".into(),
                            message: format!("对账差异写入失败：{error}"),
                        });
                    }
                }
                "opening" => {
                    let command_id = format!(
                        "impdiff-{}",
                        &import_hash(&[&batch.batch_id, &account_id, &currency, "opening"])[..20]
                    );
                    let description = format!(
                        "导入对账差异 · {}",
                        group.source_labels.first().cloned().unwrap_or_default()
                    );
                    if let Err(error) = opening_command(
                        store,
                        &command_id,
                        &account_id,
                        difference,
                        &currency,
                        &description,
                        "",
                    ) {
                        issues.push(ImportIssue {
                            row_number: 0,
                            level: "error".into(),
                            message: format!("对账差异写入失败：{error}"),
                        });
                    } else {
                        opening += difference;
                    }
                }
                _ => {}
            }
        }
        let status = if group.source_end_minor.is_none() {
            "unreconciled"
        } else if difference == 0 {
            "matched"
        } else {
            "difference"
        };
        reconcile.push(ImportReconcile {
            account_name: group.account_name,
            currency: group.currency,
            scale: group.scale,
            opening_minor: opening,
            imported_flow_minor: group.imported_flow_minor,
            source_end_minor: group.source_end_minor.unwrap_or(0),
            difference_minor: difference,
            status: status.into(),
        });
    }

    // Count what actually landed, row by row, after all chunks.
    let book = store.book.get_map(BOOK_ROOT);
    let transactions = book.get("transactions").and_then(ValueExt::map);
    let mut imported = 0i64;
    let mut skipped = 0i64;
    let mut duplicates = 0i64;
    let mut failed = 0i64;
    let mut pending = 0i64;
    let mut candidates = 0i64;
    for row in &source_rows {
        let user_skipped = batch.row_include.get(&(row.row_number as i64)).copied() == Some(false);
        if !row.error.is_empty() {
            if user_skipped {
                skipped += 1;
            } else {
                failed += 1;
                issues.push(ImportIssue {
                    row_number: row.row_number as i64,
                    level: "error".into(),
                    message: row.error.clone(),
                });
            }
            continue;
        }
        if row.kind == "skip" {
            skipped += 1;
            continue;
        }
        if duplicate_before
            .get(&(row.row_number as i64))
            .copied()
            .unwrap_or(false)
        {
            duplicates += 1;
            continue;
        }
        let included = batch
            .row_include
            .get(&(row.row_number as i64))
            .copied()
            .unwrap_or(true);
        if !included {
            skipped += 1;
            continue;
        }
        let tx_id = import_tx_id(
            &batch.target_book_id,
            &batch.source_book_id,
            &row.source_key,
        );
        let landed = transactions
            .as_ref()
            .is_some_and(|map| map.get(&tx_id).is_some());
        if !landed {
            failed += 1;
            issues.push(ImportIssue {
                row_number: row.row_number as i64,
                level: "error".into(),
                message: "未能写入目标账本".into(),
            });
            continue;
        }
        imported += 1;
        let scale = currency_scale_in(&book, &row.currency);
        if existing_amounts.contains(&(
            row.occurred_on.clone(),
            row_amount_minor(row, scale).unwrap_or(0).abs(),
        )) {
            candidates += 1;
        }
        if matches!(row.kind.as_str(), "refund" | "reimbursement") {
            let linked = !row.original_source_key.is_empty()
                && transactions.as_ref().is_some_and(|map| {
                    let original = import_tx_id(
                        &batch.target_book_id,
                        &batch.source_book_id,
                        &row.original_source_key,
                    );
                    map.get(&original).is_some()
                });
            if !linked {
                pending += 1;
                issues.push(ImportIssue {
                    row_number: row.row_number as i64,
                    level: "pending".into(),
                    message: "退款/报销没有关联到原账单，已进入「待解释」调整".into(),
                });
                continue;
            }
        }
        if !row.warning.is_empty() {
            issues.push(ImportIssue {
                row_number: row.row_number as i64,
                level: "warning".into(),
                message: row.warning.clone(),
            });
        }
    }
    issues.truncate(200);
    let total_rows = source_rows.len() as i64;
    let message = format!(
        "导入完成：成功 {imported}，跳过 {skipped}，重复 {duplicates}，候选重复 {candidates}，待解释 {pending}，失败 {failed}"
    );
    let report = ImportReport {
        batch_id: batch.batch_id.clone(),
        file_name: batch.file_name.clone(),
        book_id: batch.target_book_id.clone(),
        book_name: book_name_of(&book),
        total_rows,
        imported_rows: imported,
        skipped_rows: skipped,
        duplicate_rows: duplicates,
        candidate_rows: candidates,
        pending_rows: pending,
        failed_rows: failed,
        reconcile,
        issues,
        message,
        finished_at: import_now(),
    };
    let _ = chunk_errors;
    batch.committed = Some(report.clone());
    Ok(report)
}

pub(crate) fn import_commit(
    batch_id: &str,
    balances_json: &str,
    cutoff_on: &str,
    difference_mode: &str,
) -> Result<ImportReport, String> {
    let mut store = store();
    let mut batches = import_batches()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let batch = batches
        .get_mut(batch_id)
        .ok_or("导入批次不存在；请重新选择文件")?;
    let target = batch.target_book_id.clone();
    store.with_book(&target, |store| {
        commit_import_to_store(store, batch, balances_json, cutoff_on, difference_mode)
    })
}

pub(super) fn clear_import_batches() {
    import_batches()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clear();
}

/// Finds or creates the instrument a broker row names. The deterministic id
/// keeps two devices importing the same statement on the same instrument.
fn import_security_id(
    book: &LoroMap,
    details: &ImportBrokerDetails,
    currency: &str,
) -> Result<String, String> {
    let ticker = details.ticker.trim().to_uppercase();
    if ticker.is_empty() {
        return Ok(String::new());
    }
    let mic = details.mic.trim().to_uppercase();
    let instrument_type = if details.instrument_type.trim().is_empty() {
        "stock"
    } else {
        details.instrument_type.trim()
    };
    if let Some(instruments) = book.get("instruments").and_then(ValueExt::map) {
        for key in instruments.keys() {
            let key = key.to_string();
            let Some(instrument) = instruments.get(&key).and_then(ValueExt::map) else {
                continue;
            };
            if map_string(&instrument, "ticker")
                .map(|value| value.to_uppercase())
                .as_deref()
                == Some(ticker.as_str())
                && map_string(&instrument, "mic")
                    .map(|value| value.to_uppercase())
                    .unwrap_or_default()
                    .as_str()
                    == mic
                && map_string(&instrument, "instrument_type").as_deref() == Some(instrument_type)
            {
                let existing_currency =
                    map_string(&instrument, "currency").unwrap_or_else(|| BASE_CURRENCY.into());
                if existing_currency != currency {
                    return Err(format!(
                        "证券 {ticker} 的币种是 {existing_currency}，与流水币种 {currency} 不一致"
                    ));
                }
                return Ok(key);
            }
        }
    }
    create_instrument(
        book,
        &ticker,
        &mic,
        &details.name,
        instrument_type,
        currency,
        1,
        "",
        "",
        0,
        "",
        0,
        0,
        0,
        "",
        "",
        0,
        0,
    )
}

pub(super) fn apply_import_batch(
    book: &LoroMap,
    issued_at: &str,
    batch_id: &str,
    accounts: &[ImportAccountCommand],
    categories: &[ImportCategoryCommand],
    rows: &[ImportRowCommand],
) -> Result<(), String> {
    for command in accounts {
        ensure_currency(book, &command.currency)?;
        for code in &command.currencies {
            ensure_currency(book, code)?;
        }
    }
    for row in rows {
        ensure_currency(book, &row.currency)?;
    }
    let account_maps = book
        .ensure_mergeable_map("accounts")
        .map_err(|error| error.to_string())?;
    for command in accounts {
        if account_maps.get(&command.id).is_some() {
            continue;
        }
        if command.name.trim().is_empty() {
            return Err("an imported account needs a name".into());
        }
        if !valid_account_kind(&command.kind) {
            return Err(format!("unknown account kind {}", command.kind));
        }
        require_currency(book, &command.currency)?;
        if !command.group_id.trim().is_empty() {
            require_group(book, &command.group_id)?;
        }
        let account = account_maps
            .ensure_mergeable_map(&command.id)
            .map_err(|error| error.to_string())?;
        account
            .insert("name", command.name.trim())
            .map_err(|error| error.to_string())?;
        account
            .insert("kind", command.kind.as_str())
            .map_err(|error| error.to_string())?;
        account
            .insert("subtype", command.kind.as_str())
            .map_err(|error| error.to_string())?;
        account
            .insert("primary_currency", command.currency.as_str())
            .map_err(|error| error.to_string())?;
        if !command.currencies.is_empty() {
            write_account_currencies(book, &command.id, &AccountCurrencySettings {
                multi_currency: true,
                currencies: command.currencies.clone(),
                settle_mode: "spend".into(),
                ..Default::default()
            })?;
        }
        account
            .insert("group_id", command.group_id.trim())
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
    }

    let category_maps = book
        .ensure_mergeable_map("categories")
        .map_err(|error| error.to_string())?;
    for command in categories {
        if category_maps.get(&command.id).is_some() {
            continue;
        }
        if command.name.trim().is_empty() {
            return Err("an imported category needs a name".into());
        }
        if !matches!(command.kind.as_str(), "expense" | "income" | "adjustment") {
            return Err(format!("unknown category kind {}", command.kind));
        }
        let category = category_maps
            .ensure_mergeable_map(&command.id)
            .map_err(|error| error.to_string())?;
        category
            .insert("name", command.name.trim())
            .map_err(|error| error.to_string())?;
        category
            .insert("kind", command.kind.as_str())
            .map_err(|error| error.to_string())?;
        category
            .insert("sort_order", json!(0))
            .map_err(|error| error.to_string())?;
        category
            .insert("archived", json!(false))
            .map_err(|error| error.to_string())?;
    }

    let transactions = book
        .get("transactions")
        .and_then(ValueExt::map)
        .ok_or("the book has no transactions")?;
    for row in rows {
        let tx_id = format!("tx-{}", row.id);
        if transactions.get(&tx_id).is_some() {
            continue;
        }
        let result = match row.kind.as_str() {
            "expense" | "income" => post_entry(
                book,
                &row.id,
                issued_at,
                row.kind.as_str(),
                &row.account_id,
                &row.category_id,
                row.amount_minor,
                &row.currency,
                &row.occurred_on,
                &row.description,
                &EntryExtras {
                    // A name longer than a payee may be is cut, not refused.
                    payee: row.payee.trim().chars().take(80).collect(),
                    ..EntryExtras::default()
                },
            ),
            "transfer" | "payment" => post_transfer(
                book,
                &row.id,
                issued_at,
                &row.account_id,
                &row.to_account_id,
                row.amount_minor,
                &row.currency,
                &row.to_currency,
                (row.to_amount_minor > 0).then_some(row.to_amount_minor),
                &row.occurred_on,
                &row.description,
            ),
            "refund" => post_recovery(
                book,
                &row.id,
                issued_at,
                "refund",
                &row.account_id,
                &row.expense_id,
                row.amount_minor,
                &row.currency,
                0,
                &row.occurred_on,
                &row.description,
            ),
            "reimbursement" => post_recovery(
                book,
                &row.id,
                issued_at,
                "reimbursement",
                &row.account_id,
                &row.expense_id,
                row.amount_minor,
                &row.currency,
                0,
                &row.occurred_on,
                &row.description,
            ),
            "opening" => post_opening(
                book,
                &row.id,
                issued_at,
                &row.account_id,
                row.amount_minor,
                &row.currency,
                &row.occurred_on,
                &row.description,
            ),
            "adjustment" => post_adjustment(
                book,
                &row.id,
                issued_at,
                &row.account_id,
                row.amount_minor,
                &row.currency,
                &row.occurred_on,
                &row.category_id,
                &row.description,
            ),
            "broker_buy" | "broker_sell" => {
                let instrument_id = import_security_id(book, &row.broker, &row.currency)?;
                if instrument_id.is_empty() {
                    return Err("券商交易缺少证券".into());
                }
                record_trade(
                    book,
                    &row.id,
                    issued_at,
                    &row.account_id,
                    &instrument_id,
                    if row.kind == "broker_buy" {
                        "buy"
                    } else {
                        "sell"
                    },
                    row.broker.quantity_scaled,
                    row.broker.price_scaled,
                    row.broker.fee_minor,
                    "",
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    &row.occurred_on,
                    &row.description,
                )
            }
            "broker_dividend" | "broker_interest" => {
                let instrument_id = import_security_id(book, &row.broker, &row.currency)?;
                record_investment_income(
                    book,
                    &row.id,
                    issued_at,
                    &row.account_id,
                    &instrument_id,
                    if row.kind == "broker_dividend" {
                        "dividend"
                    } else {
                        "interest"
                    },
                    row.amount_minor,
                    row.broker.withholding_minor,
                    0,
                    &row.currency,
                    &row.occurred_on,
                    &row.description,
                )
            }
            "broker_fee" => post_entry(
                book,
                &row.id,
                issued_at,
                "expense",
                &row.account_id,
                CAT_INVESTMENT_FEE,
                row.amount_minor,
                &row.currency,
                &row.occurred_on,
                &row.description,
                &EntryExtras::default(),
            ),
            "broker_cash_in" | "broker_cash_out" => post_opening(
                book,
                &row.id,
                issued_at,
                &row.account_id,
                if row.kind == "broker_cash_in" {
                    row.amount_minor
                } else {
                    -row.amount_minor
                },
                &row.currency,
                &row.occurred_on,
                &row.description,
            ),
            _ => Err(format!("unknown import row kind {}", row.kind)),
        };
        if result.is_err() {
            continue;
        }
        if let Some(transaction) = transactions.get(&tx_id).and_then(ValueExt::map) {
            mark_imported(
                &transaction,
                batch_id,
                &row.source_key,
                row.source_row,
                &row.source_created_by,
                row.exclude_from_income_expense,
                row.exclude_from_budget,
                if row.kind.starts_with("broker_") {
                    "broker"
                } else {
                    "qianji-json"
                },
            )?;
        }
    }
    Ok(())
}

/// Writes the import audit fields on a transaction. They travel with the Book
/// so another device can tell an imported row from a hand-entered one.
#[allow(clippy::too_many_arguments)]
fn mark_imported(
    transaction: &LoroMap,
    batch_id: &str,
    source_key: &str,
    source_row: i64,
    source_created_by: &str,
    exclude_from_income_expense: bool,
    exclude_from_budget: bool,
    import_source: &str,
) -> Result<(), String> {
    transaction
        .insert("import_source", import_source)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("import_batch", batch_id)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("import_source_key", source_key)
        .map_err(|error| error.to_string())?;
    transaction
        .insert("import_source_row", json!(source_row))
        .map_err(|error| error.to_string())?;
    transaction
        .insert("import_original_created_by", source_created_by)
        .map_err(|error| error.to_string())?;
    if exclude_from_income_expense {
        transaction
            .insert("exclude_from_income_expense", json!(true))
            .map_err(|error| error.to_string())?;
    }
    if exclude_from_budget {
        transaction
            .insert("exclude_from_budget", json!(true))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}
