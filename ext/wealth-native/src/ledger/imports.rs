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
    /// The source accounts the user decided on; the others follow the defaults.
    pub(super) account_targets: AccountTargets,
    /// The user's choice by `category_key`; empty: a new category.
    pub(super) category_targets: BTreeMap<String, String>,
    pub(super) row_include: BTreeMap<i64, bool>,
    /// Daily rates and prices for amounts the file only has one side of.
    pub(super) rates: ImportRates,
    /// The confirmed import under way.
    pub(super) writing: Option<ImportWriting>,
    pub(super) committed: Option<ImportReport>,
}

static IMPORT_BATCHES: OnceLock<Mutex<BTreeMap<String, ImportBatchState>>> = OnceLock::new();

fn import_batches() -> &'static Mutex<BTreeMap<String, ImportBatchState>> {
    IMPORT_BATCHES.get_or_init(|| Mutex::new(BTreeMap::new()))
}

pub(super) fn import_hash(parts: &[&str]) -> String {
    import::sha256_hex(&parts.join("|"))
}

pub(super) fn import_tx_id(book_id: &str, source_book: &str, source_key: &str) -> String {
    let hash = import_hash(&["qianji-json", book_id, source_book, source_key]);
    format!("tx-imp-{}", &hash[..24])
}

pub(super) fn import_account_id(book_id: &str, source_id: &str) -> String {
    let hash = import_hash(&["qianji-account", book_id, source_id]);
    format!("acc-imp-{}", &hash[..20])
}

pub(super) fn import_category_id(book_id: &str, kind: &str, name: &str) -> String {
    let hash = import_hash(&["qianji-category", book_id, kind, name]);
    format!("cat-imp-{}", &hash[..20])
}

pub(super) fn import_label(source_id: &str) -> String {
    if source_id == import::NO_ACCOUNT {
        return "无账户".into();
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

fn existing_account_name(book: &LoroMap, id: &str) -> Option<String> {
    account_map(book, id)
        .ok()
        .and_then(|account| map_string(&account, "name"))
}

pub(super) fn source_book_rows<'a>(
    batch: &'a ImportBatchState,
) -> impl Iterator<Item = &'a import::ParsedRow> {
    batch
        .parsed
        .rows
        .iter()
        .filter(move |row| row.book_id == batch.source_book_id)
}

pub(super) fn row_amount_minor(row: &import::ParsedRow, scale: i64) -> Result<i64, String> {
    if row.amount_text.trim().is_empty() {
        return Err("缺少金额".into());
    }
    import::amount_minor(&row.amount_text, scale)
}

pub(super) fn row_fee_minor(row: &import::ParsedRow, scale: i64) -> Result<i64, String> {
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

pub(super) fn broker_details(row: &import::ParsedRow, scale: i64) -> Result<ImportBrokerDetails, String> {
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

/// Same-day, same-amount transactions already in the book. Used only to flag
/// candidates when a bill arrives from another source; nothing is merged.
pub(super) fn existing_amount_index(book: &LoroMap) -> BTreeSet<(String, i64)> {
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
    status: &str,
    offset: i64,
    limit: i64,
) -> Result<ImportPreview, String> {
    let plan = plan_import(book, batch, &ImportEnds::default())?;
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
    let available_accounts = book
        .get("accounts")
        .and_then(ValueExt::map)
        .map(|accounts| {
            accounts
                .keys()
                .map(|key| key.to_string())
                .filter(|id| !is_internal_account(id))
                .filter_map(|id| {
                    let account = accounts.get(&id).and_then(ValueExt::map)?;
                    (!map_bool(&account, "archived")).then(|| ImportAccountOption {
                        name: map_string(&account, "name").unwrap_or_default(),
                        kind: map_string(&account, "kind").unwrap_or_default(),
                        subtype: map_string(&account, "subtype").unwrap_or_default(),
                        institution: map_string(&account, "institution").unwrap_or_default(),
                        website: map_string(&account, "website").unwrap_or_default(),
                        currency: map_string(&account, "primary_currency").unwrap_or_default(),
                        id,
                    })
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let mut available_categories: Vec<(i64, ImportCategoryOption)> = book
        .get("categories")
        .and_then(ValueExt::map)
        .map(|categories| {
            categories
                .keys()
                .filter_map(|key| {
                    let id = key.to_string();
                    let category = categories.get(&id).and_then(ValueExt::map)?;
                    let option = ImportCategoryOption {
                        id,
                        name: map_string(&category, "name").unwrap_or_default(),
                        kind: map_string(&category, "kind").unwrap_or_default(),
                        parent_id: map_string(&category, "parent_id").unwrap_or_default(),
                        archived: map_bool(&category, "archived"),
                    };
                    Some((map_int(&category, "sort_order"), option))
                })
                .collect()
        })
        .unwrap_or_default();
    available_categories.sort_by(|left, right| left.0.cmp(&right.0).then_with(|| left.1.name.cmp(&right.1.name)));
    let available_categories = available_categories.into_iter().map(|(_, option)| option).collect();
    let offset = offset.max(0);
    let limit = limit.clamp(1, 500);
    let rows = plan.preview_rows(status, offset as usize, limit as usize);
    let listed = if status.is_empty() { plan.rows.len() as i64 } else { plan.count(status) };
    let total = plan.rows.len() as i64;
    let next = offset + rows.len() as i64;
    let (warnings, duplicates, skipped, errors) =
        (plan.count("warning"), plan.count("duplicate"), plan.count("skipped"), plan.count("error"));
    let ready = plan.count("ready") + warnings;
    let candidates = plan.rows.iter().filter(|row| row.candidate).count() as i64;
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
    if candidates > 0 {
        message = format!("{message}；候选重复 {candidates}，未自动合并");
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
            // Bills of a known service name their columns themselves.
            required: matches!(batch.parsed.format.as_str(), "csv" | "xlsx")
                && matches!(*field, "date" | "type" | "amount" | "account"),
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
        candidate_rows: candidates,
        accounts: plan.preview_accounts(book),
        categories: plan.preview_categories(),
        available_accounts,
        available_categories,
        balances: plan.preview_balances(book),
        missing_rates: plan
            .missing_rates
            .iter()
            .map(|(code, first_on)| ImportRateNeed { code: code.clone(), first_on: first_on.clone() })
            .collect(),
        rows,
        row_offset: offset,
        row_limit: limit,
        next_offset: if next < listed { next } else { -1 },
        can_commit: ready > 0 && errors == 0,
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
    status: &str,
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
        build_import_preview(&book, batch, status, offset, limit)
    })
}

/// Parses a picked file into an in-memory batch. Nothing is written.
pub(crate) fn import_preview(
    file_name: &str,
    bytes: Vec<u8>,
    mapping_json: &str,
    amount_mode: &str,
    target_book_id: &str,
    source_book_id: &str,
) -> Result<ImportPreview, String> {
    begin_import(
        &mut store(),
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
        rates: ImportRates::new(),
        writing: None,
        committed: None,
    };
    let preview = store.with_book(&batch.target_book_id, |store| {
        let book = store.book.get_map(BOOK_ROOT);
        build_import_preview(&book, &batch, "", 0, 100)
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
    preview_for_batch(&mut store, batch_id, "", 0, 100)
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
    preview_for_batch(&mut store, batch_id, "", 0, 100)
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
    preview_for_batch(&mut store, batch_id, "", 0, 100)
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
    status: &str,
    offset: i64,
    limit: i64,
) -> Result<ImportPreview, String> {
    let mut store = store();
    preview_for_batch(&mut store, batch_id, status, offset, limit)
}

pub(crate) fn import_select_book(
    batch_id: &str,
    source_book_id: &str,
) -> Result<ImportPreview, String> {
    change_batch(batch_id, |_, batch| {
        if !batch.parsed.books.iter().any(|book| book.id == source_book_id) {
            return Err("这个钱迹账本不在文件中".into());
        }
        batch.source_book_id = source_book_id.to_string();
        Ok(())
    })
}

/// Changes the batch against its target book and previews it again.
fn change_batch(
    batch_id: &str,
    change: impl FnOnce(&LoroMap, &mut ImportBatchState) -> Result<(), String>,
) -> Result<ImportPreview, String> {
    with_batch(batch_id, |store, batch| {
        if batch.writing.is_some() || batch.committed.is_some() {
            return Err("这个批次已确认导入，不能再修改".into());
        }
        let book = store.book.get_map(BOOK_ROOT);
        change(&book, batch)?;
        build_import_preview(&book, batch, "", 0, 100)
    })
}

/// Decides where a source account goes. `target_json` has the fields of
/// `AccountTarget` to change; the others stay.
pub(crate) fn import_set_account(
    batch_id: &str,
    source_id: &str,
    target_json: &str,
) -> Result<ImportPreview, String> {
    change_batch(batch_id, |book, batch| set_import_account(book, batch, source_id, target_json))
}

pub(super) fn set_import_account(
    book: &LoroMap,
    batch: &mut ImportBatchState,
    source_id: &str,
    target_json: &str,
) -> Result<(), String> {
    let targets = account_targets(book, batch);
    let current = targets.get(source_id).ok_or("文件中没有这个账户")?;
    let mut fields = serde_json::to_value(current).map_err(|error| error.to_string())?;
    let changes: serde_json::Map<String, Value> =
        serde_json::from_str(target_json).map_err(|error| error.to_string())?;
    if let Some(fields) = fields.as_object_mut() {
        fields.extend(changes);
    }
    let target: AccountTarget = serde_json::from_value(fields).map_err(|error| error.to_string())?;
    match target.mode.as_str() {
        "new" => {
            if target.name.trim().is_empty() {
                return Err("an account needs a name".into());
            }
            if !valid_account_kind(&target.kind) {
                return Err(format!("unknown account kind {}", target.kind));
            }
        }
        "existing" => require_account(book, &target.target)?,
        "merge" => {
            if target.target == source_id || !targets.contains_key(&target.target) {
                return Err("请选择要合并到的账户".into());
            }
        }
        other => return Err(format!("unknown account target {other}")),
    }
    if !target.coin.is_empty() && target.mode != "merge" {
        let kind = match target.mode.as_str() {
            "existing" => map_string(&account_map(book, &target.target)?, "kind").unwrap_or_default(),
            _ => target.kind.clone(),
        };
        if kind != "investment" {
            return Err("加密货币要导入投资账户".into());
        }
    }
    if target.mode == "merge" && targets.get(&target.target).is_some_and(|other| other.mode == "merge") {
        return Err("这个账户已合并到别的账户，请直接选那个账户".into());
    }
    // Only this source account goes elsewhere: the new account it leaves
    // stays as it is for the others, carried on by the first of them.
    if current.mode == "new" && target.mode != "new" {
        let mut others = targets.iter().filter(|(_, item)| item.mode == "merge" && item.target == source_id);
        if let Some((heir, own)) = others.next() {
            let account = AccountTarget { currency: own.currency.clone(), coin: own.coin.clone(), ..current.clone() };
            batch.account_targets.insert(heir.clone(), account);
            for (other, item) in others {
                batch.account_targets.insert(other.clone(), AccountTarget { target: heir.clone(), ..item.clone() });
            }
        }
    }
    batch.account_targets.insert(source_id.to_string(), target);
    Ok(())
}

/// Gives the batch daily values in US dollars: `{"fiat:CNY": [["2026-01-02", 0.14], …]}`.
pub(crate) fn import_set_rates(batch_id: &str, rates_json: &str) -> Result<ImportPreview, String> {
    let rates: ImportRates = serde_json::from_str(rates_json).map_err(|error| error.to_string())?;
    change_batch(batch_id, |_, batch| {
        for (code, mut points) in rates {
            points.sort_by(|left, right| left.0.cmp(&right.0));
            batch.rates.insert(code, points);
        }
        Ok(())
    })
}

pub(crate) fn import_map_category(
    batch_id: &str,
    parent: &str,
    name: &str,
    kind: &str,
    target_category_id: &str,
) -> Result<ImportPreview, String> {
    let target = target_category_id.trim();
    change_batch(batch_id, |book, batch| {
        if !target.is_empty() {
            let mapped_kind = category_kind(book, target)?;
            if mapped_kind != kind {
                return Err(format!("分类方向是 {mapped_kind}，不是 {kind}"));
            }
        }
        batch
            .category_targets
            .insert(category_key(kind, parent, name), target.to_string());
        Ok(())
    })
}

pub(crate) fn import_set_row(
    batch_id: &str,
    row_number: i64,
    included: bool,
) -> Result<ImportPreview, String> {
    change_batch(batch_id, |_, batch| {
        if !source_book_rows(batch).any(|row| row.row_number as i64 == row_number) {
            return Err("没有这一行".into());
        }
        batch.row_include.insert(row_number, included);
        Ok(())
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

/// How many entries one step writes: short enough to keep the app responsive,
/// and one signed command.
const IMPORT_BLOCK: usize = 200;

/// A confirmed import on its way into the book, block by block.
#[derive(Debug)]
pub(super) struct ImportWriting {
    accounts: Vec<ImportAccountCommand>,
    categories: Vec<ImportCategoryCommand>,
    commands: Vec<ImportRowCommand>,
    next: usize,
    groups: BTreeMap<(String, String), ImportGroup>,
    rows: Vec<WrittenRow>,
    skipped: i64,
    duplicates: i64,
    cutoff_on: String,
    difference_mode: String,
    issues: Vec<ImportIssue>,
}

/// What the report needs to know about a row once it is written.
#[derive(Debug)]
struct WrittenRow {
    row_number: i64,
    tx_id: String,
    included: bool,
    candidate: bool,
    linked: bool,
    warning: String,
    error: String,
}

/// Imports the whole batch at once.
#[cfg(test)]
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
    start_writing(store, batch, balances_json, cutoff_on, difference_mode)?;
    loop {
        if let Some(report) = write_block(store, batch)? {
            return Ok(report);
        }
    }
}

/// Settles what will be written. Nothing is yet.
fn start_writing(
    store: &mut Store,
    batch: &mut ImportBatchState,
    balances_json: &str,
    cutoff_on: &str,
    difference_mode: &str,
) -> Result<(), String> {
    if !matches!(difference_mode, "suspense" | "opening" | "leave") {
        return Err("差异处理方式只能是 suspense、opening 或 leave".into());
    }
    require_date(cutoff_on)?;
    let role = store.snapshot()?.acl.role;
    if !matches!(role.as_str(), ROLE_OWNER | ROLE_EDITOR) {
        return Err("当前角色是只读，不能导入共享账本".into());
    }
    let book = store.book.get_map(BOOK_ROOT);
    let ends = ImportEnds {
        balances: parse_balance_inputs(balances_json)?,
        cutoff_on: cutoff_on.to_string(),
    };
    let plan = plan_import(&book, batch, &ends)?;

    // The source flow includes rows the user skipped: that is what makes a
    // skipped row show up as a reconciliation difference instead of being
    // quietly folded into the opening balance.
    let mut groups: BTreeMap<(String, String), ImportGroup> = BTreeMap::new();
    for item in &plan.rows {
        for flow in item.flows.iter().filter(|flow| !flow.coin && flow.account_id != ACC_NONE) {
            let group = group_for(&mut groups, &book, &flow.account_id, &flow.unit);
            group.source_flow_minor += flow.amount;
            if item.included {
                group.imported_flow_minor += flow.amount;
            }
            let label = import_label(&flow.source);
            if !group.source_labels.contains(&label) {
                group.source_labels.push(label);
            }
        }
    }
    let known = plan.preview_accounts(&book);
    for (key, text) in &ends.balances {
        let (source_id, currency) = key
            .rsplit_once('|')
            .ok_or_else(|| format!("期末余额键应为 sourceId|CURRENCY：{key}"))?;
        let account = known
            .iter()
            .find(|account| account.source_id == source_id)
            .ok_or_else(|| format!("期末余额 {key}：文件中没有这个账户"))?;
        if account.coin == currency {
            continue;
        }
        let amount = import::amount_minor(text, currency_scale_in(&book, currency))
            .map_err(|error| format!("期末余额 {key}：{error}"))?;
        let group = group_for(&mut groups, &book, &account.account_id, currency);
        group.source_end_minor = Some(group.source_end_minor.unwrap_or(0) + amount);
        let label = import_label(source_id);
        if !group.source_labels.contains(&label) {
            group.source_labels.push(label);
        }
    }
    for (id, _) in groups.keys().cloned().collect::<Vec<_>>() {
        if let Some(account) = plan.accounts.iter().find(|account| account.id == id) {
            for ((_, _), group) in groups.iter_mut().filter(|((other, _), _)| *other == id) {
                group.account_name = account.name.clone();
            }
        }
    }

    let commands = plan
        .openings
        .iter()
        .chain(plan.rows.iter().filter(|row| row.included).flat_map(|row| &row.commands))
        .chain(&plan.closings)
        .cloned()
        .collect();
    let rows = plan
        .rows
        .iter()
        .map(|item| WrittenRow {
            row_number: item.row.row_number as i64,
            tx_id: item.tx_id.clone(),
            included: item.included,
            candidate: item.candidate,
            linked: item.linked,
            warning: item.row.warning.clone(),
            error: if item.status == "error" { item.message.clone() } else { String::new() },
        })
        .collect();
    let (skipped, duplicates) = (plan.count("skipped"), plan.count("duplicate"));
    let (accounts, categories) = (plan.accounts, plan.categories);
    batch.writing = Some(ImportWriting {
        accounts,
        categories,
        commands,
        next: 0,
        groups,
        rows,
        skipped,
        duplicates,
        cutoff_on: cutoff_on.to_string(),
        difference_mode: difference_mode.to_string(),
        issues: Vec::new(),
    });
    Ok(())
}

/// Writes the next block; the report once all of them are.
fn write_block(store: &mut Store, batch: &mut ImportBatchState) -> Result<Option<ImportReport>, String> {
    let mut writing = batch.writing.take().ok_or("这个批次还没有确认导入")?;
    if writing.next >= writing.commands.len() {
        let report = finish_writing(store, batch, writing);
        batch.committed = Some(report.clone());
        return Ok(Some(report));
    }
    let end = (writing.next + IMPORT_BLOCK).min(writing.commands.len());
    let block = &writing.commands[writing.next..end];
    let command_id = format!(
        "imp-{}-{}",
        &import_hash(&[&batch.batch_id, &writing.cutoff_on])[..16],
        writing.next
    );
    let mut post = |id: &str, rows: &[ImportRowCommand]| {
        run_import_command(store, &batch.batch_id, id, &writing.accounts, &writing.categories, rows)
    };
    let failure = |row: &ImportRowCommand, message: String| ImportIssue {
        row_number: row.source_row,
        level: "error".into(),
        message,
    };
    if let Err(error) = post(&command_id, block) {
        writing.issues.push(failure(&block[0], format!("分块提交失败，已改为逐行提交：{error}")));
    }
    // What the block could not write is tried alone, which tells why.
    let written: BTreeSet<String> = store
        .book
        .get_map(BOOK_ROOT)
        .get("transactions")
        .and_then(ValueExt::map)
        .map(|map| block.iter().map(|row| row.id.clone()).filter(|id| map.get(&format!("tx-{id}")).is_some()).collect())
        .unwrap_or_default();
    for row in block.iter().filter(|row| !written.contains(&row.id)) {
        let id = format!("{command_id}-{}", row.id);
        let alone = run_import_command(store, &batch.batch_id, &id, &writing.accounts, &writing.categories, std::slice::from_ref(row));
        if let Err(error) = alone {
            writing.issues.push(failure(row, format!("这一行导入失败：{error}")));
        }
    }
    writing.next = end;
    batch.writing = Some(writing);
    Ok(None)
}

/// Reconciles the accounts and reports what landed.
fn finish_writing(store: &mut Store, batch: &ImportBatchState, writing: ImportWriting) -> ImportReport {
    let ImportWriting { commands, groups, rows, skipped, duplicates, cutoff_on, difference_mode, mut issues, .. } = writing;
    let has_new_rows = !commands.is_empty();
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
                amount_minor: amount,
                currency: currency.to_string(),
                occurred_on: cutoff_on.clone(),
                description: description.to_string(),
                ..ImportRowCommand::default()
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
            match difference_mode.as_str() {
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
    let (mut imported, mut failed, mut pending, mut candidates) = (0i64, 0i64, 0i64, 0i64);
    for item in &rows {
        let row_number = item.row_number;
        let issue = |level: &str, message: String| ImportIssue { row_number, level: level.into(), message };
        if !item.error.is_empty() {
            failed += 1;
            issues.push(issue("error", item.error.clone()));
        }
        if !item.included {
            continue;
        }
        if !transactions.as_ref().is_some_and(|map| map.get(&item.tx_id).is_some()) {
            failed += 1;
            if !issues.iter().any(|known| known.row_number == row_number) {
                issues.push(issue("error", "未能写入目标账本".into()));
            }
            continue;
        }
        imported += 1;
        candidates += i64::from(item.candidate);
        if !item.linked {
            pending += 1;
            issues.push(issue("pending", "退款/报销没有关联到原账单，已进入「待解释」调整".into()));
        } else if !item.warning.is_empty() {
            issues.push(issue("warning", item.warning.clone()));
        }
    }
    issues.truncate(200);
    let total_rows = rows.len() as i64;
    let message = format!(
        "导入完成：成功 {imported}，跳过 {skipped}，重复 {duplicates}，候选重复 {candidates}，待解释 {pending}，失败 {failed}"
    );
    ImportReport {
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
    }
}

/// Everything a commit would write, so a confirmation is only good for it.
fn plan_digest(plan: &ImportPlan, balances_json: &str, cutoff_on: &str, difference_mode: &str) -> Result<String, String> {
    let rows: Vec<&ImportRowCommand> = plan.rows.iter().filter(|row| row.included).flat_map(|row| &row.commands).collect();
    let content = json!([
        plan.accounts, plan.categories, plan.openings, rows, plan.closings, balances_json, cutoff_on, difference_mode,
    ]);
    Ok(import::sha256_hex(&content.to_string()))
}

fn review_import(
    book: &LoroMap,
    batch: &ImportBatchState,
    balances_json: &str,
    cutoff_on: &str,
    difference_mode: &str,
) -> Result<ImportReview, String> {
    require_date(cutoff_on)?;
    let ends = ImportEnds {
        balances: parse_balance_inputs(balances_json)?,
        cutoff_on: cutoff_on.to_string(),
    };
    let plan = plan_import(book, batch, &ends)?;
    if plan.count("error") > 0 {
        return Err("还有不能导入的行，请先处理或跳过".into());
    }
    let digest = plan_digest(&plan, balances_json, cutoff_on, difference_mode)?;
    Ok(plan.review(book, digest))
}

/// What a commit with these inputs changes, for the user to confirm.
pub(crate) fn import_review(
    batch_id: &str,
    balances_json: &str,
    cutoff_on: &str,
    difference_mode: &str,
) -> Result<ImportReview, String> {
    with_batch(batch_id, |store, batch| {
        review_import(&store.book.get_map(BOOK_ROOT), batch, balances_json, cutoff_on, difference_mode)
    })
}

/// Starts writing the batch. `confirmed` is the digest of the review the user
/// agreed to: when anything it depends on changed since, nothing is written.
/// `import_step` then writes it.
pub(crate) fn import_commit(
    batch_id: &str,
    balances_json: &str,
    cutoff_on: &str,
    difference_mode: &str,
    confirmed: &str,
) -> Result<ImportProgress, String> {
    with_batch(batch_id, |store, batch| {
        if batch.committed.is_none() && batch.writing.is_none() {
            let book = store.book.get_map(BOOK_ROOT);
            if review_import(&book, batch, balances_json, cutoff_on, difference_mode)?.digest != confirmed {
                return Err("要导入的内容已经变化，请重新确认".into());
            }
            start_writing(store, batch, balances_json, cutoff_on, difference_mode)?;
        }
        Ok(progress_of(batch))
    })
}

/// Writes the next block of a started import.
pub(crate) fn import_step(batch_id: &str) -> Result<ImportProgress, String> {
    with_batch(batch_id, |store, batch| {
        if batch.committed.is_none() {
            write_block(store, batch)?;
        }
        Ok(progress_of(batch))
    })
}

fn progress_of(batch: &ImportBatchState) -> ImportProgress {
    let total = |writing: &ImportWriting| writing.commands.len() as i64;
    ImportProgress {
        done: batch.writing.as_ref().map_or(0, |writing| writing.next as i64),
        total: batch.writing.as_ref().map_or(0, total),
        report: batch.committed.clone(),
    }
}

/// Runs `act` on a batch with its target book open.
fn with_batch<T>(
    batch_id: &str,
    act: impl FnOnce(&mut Store, &mut ImportBatchState) -> Result<T, String>,
) -> Result<T, String> {
    let mut store = store();
    let mut batches = import_batches()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let batch = batches
        .get_mut(batch_id)
        .ok_or("导入批次不存在；请重新选择文件")?;
    let target = batch.target_book_id.clone();
    store.with_book(&target, |store| act(store, batch))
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
                // A coin has no currency of its own.
                if instrument_type != "crypto" && existing_currency != currency {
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
        for code in [&row.currency, &row.to_currency, &row.price_currency] {
            if !code.is_empty() {
                ensure_currency(book, code)?;
            }
        }
    }
    for command in accounts {
        apply_import_account(book, command)?;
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
            .insert("parent_id", command.parent_id.as_str())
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
                    price_minor: row.price_minor,
                    price_currency: row.price_currency.clone(),
                    reimbursable: row.reimbursable,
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
            )
            .and_then(|()| post_transfer_fee(book, &tx_id, &row.account_id, row.fee_minor, &row.currency)),
            "refund" | "reimbursement" => post_recovery(
                book,
                &row.id,
                issued_at,
                &row.kind,
                &row.account_id,
                &row.expense_id,
                row.amount_minor,
                &row.currency,
                row.covers_minor,
                &row.occurred_on,
                &row.description,
            )
            .and_then(|()| if row.closes { close_reimbursement(book, &row.expense_id) } else { Ok(()) }),
            "coin_buy" | "coin_sell" | "coin_swap" | "coin_move" | "coin_set" => apply_coin_row(book, issued_at, row),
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
        if let Err(error) = result {
            // One bad row must not stop its block; alone, it says why.
            if rows.len() == 1 {
                return Err(error);
            }
            continue;
        }
        if !row.occurred_time.is_empty() {
            set_occurred_time(book, &tx_id, &row.occurred_time)?;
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
