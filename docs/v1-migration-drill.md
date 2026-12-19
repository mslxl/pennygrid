# v1 Migration Drill Report

Date: 2026-12-14
Version: Wealth 1.0.0 (build 1)
Code tree: baseline `ff30b22` plus this milestone's changes (uncommitted)
Samples: `.scratch/personal-finance/samples/`, **all synthetic data**

This report records the end-to-end migration drill results for four source types — third-party ledger, Alipay, WeChat, and brokerage — along with the list of differences retained while real export samples remain unavailable. The drill uses in-repo synthetic fixtures and does not represent any real account.

## 1. Conclusion

- All synthetic samples passed: 9 files (the same batch of 15 third-party ledger entries presented as JSON/CSV/XLSX), covering 46 unique bills and 2 ledger books; parsing, ingestion, opening-balance back-calculation, reconciliation, and idempotent duplicate import all have automated assertions.
- Real third-party ledger/Alipay/WeChat/brokerage exports remain unavailable, so **the exact headers, column order, encoding, and amount semantics have still not been verified against real files**. The recorded differences are in Section 4; the conclusion is that we cannot claim compatibility with all real versions on this basis.
- The migration path is "parse → preview → user mapping/correction → signed batch commit → reconciliation"; there is no silent balancing, silent row dropping, or accumulation of amounts via binary floating point.

## 2. Drill Matrix

| Source | Fixture | Parse assertions | Ingestion/reconciliation assertions | Result |
| --- | --- | --- | --- | --- |
| Third-party ledger JSON | `ledger-backup-2026-01.json` (15 rows, 2 books) | 15 rows, 2 books; large IDs kept as strings; refund `sourceid` linkage; transfer fee; `excluded from income/expense` ; installment/recurring warnings | UI flow imports 3 rows of JSON, back-calculates the opening balance and shows "balanced", net worth equals the source ending balance ¥1,000.00, second import recognizes 3 duplicate rows | Pass |
| Third-party ledger CSV | `ledger-export-2026-01.csv` (15 rows, 2 books) | 15 rows; two-level categories; transfer fee; `excluded from income/expense` ; unknown columns reported | UI maps 3 CSV rows, gross mode deducts the transfer fee from ¥100.00 to ¥98.00; mapping template saved; opening balance reconciles; re-import reuses the template | Pass |
| Third-party ledger XLSX | `ledger-export-2026-01.xlsx` (15 rows) | 15 rows; worksheet "Bills" ; amounts from numeric cells | XLSX parse result is isomorphic to CSV; commit/reconcile go through the same `commit_import_to_store` path (the CSV path is covered by `a_csv_batch_uses_the_same_commit_and_reconcile_path`) | Pass |
| Alipay | `alipay-bill-2026-01.csv` (9 rows, GB18030, multi-line preamble) | 9 rows; refund linked to original order number; withdrawal is an account transfer; `excluded from income/expense`  neutral rows | UI imports 2 rows; importing a WeChat statement overlapping with Alipay then shows "1 candidate duplicate"  instead of silently merging | Pass |
| WeChat Pay | `wechat-pay-bill-2026-01.csv` (9 rows, UTF-8 BOM, preamble) | 9 rows; `¥3,000.00` with thousands separators; credit-card repayment is a transfer; refund linkage; neutral transfer | Same UI flow as above; after commit, candidate duplicates enter the report | Pass |
| Brokerage A-shares | `broker-a-share-trades-2026-01.csv` (6 rows) | 6 rows; buy/sell direction; commission/stamp duty/transfer fee; dividends; bank-securities transfer in/out; exchange MIC | 6 rows committed, 0 failures; source ending balance ¥100,000 back-calculates to opening balance ¥24,281.84, difference 0 (matched); holdings 600519 100 shares, 000001 500 shares; dividends ¥300, investment fees ¥68.40; second import finds all 6 rows duplicated | Pass |
| Brokerage HK/US stocks | `broker-hk-us-trades-2026-01.csv` (7 rows, HKD/USD) | 7 rows; HK/US stock MIC; multi-currency fees; US dividend withholding tax | 7 rows committed, all matched; HKD bucket ¥6,861.98 and USD bucket ¥9,097.71 kept in separate buckets; AAPL 5 shares; Tencent 00700 is XHKG | Pass |
| Shared-book import | Third-party ledger shared-book companion fixtures | Source book split into 2; member roles come from companion files | UI re-scopes accounts and row counts by source book; Editor can submit the import, Viewer is rejected ("read-only") | Pass |

Synthetic sample validator:

```sh
python3 -I .scratch/personal-finance/samples/validate.py
# OK: 15 third-party ledger rows; 9 Alipay rows; 9 WeChat rows; 6 A-share rows; 7 HK/US rows; XLSX package valid
```

## 3. Key Semantics Verification

| Scenario | Expectation | Evidence |
| --- | --- | --- |
| Opening balance back-calculation | Derive the opening balance by subtracting imported activity from the source ending balance; do not treat the opening balance as income | `import_derives_opening_from_the_source_end_and_links_recoveries` |
| Reconciliation difference | When a row is skipped, report the difference; do not silently balance | `a_skipped_row_shows_up_as_a_reconciliation_difference` |
| Refund/reimbursement | Link to the original bill and offset it; do not count the income twice | Third-party ledger JSON/CSV tests, Alipay/WeChat refund linkage assertions |
| Repayment/withdrawal/bank-securities transfer | Treat as a transfer between accounts; do not count as spending or income | WeChat repayment, Alipay withdrawal, third-party ledger transfer, brokerage cash-flow assertions |
| Installment/recurring | Historical bills are posted; future plans are not auto-created and a warning is given | Third-party ledger JSON `warning` assertion |
| IDs greater than 2^53 | Strings throughout; never pass through JS number/f64 | Third-party ledger JSON `key` assertion |
| Multi-currency | Each currency in its own bucket; do not merge at 1:1 | HK/US HKD/USD balance assertion |
| Duplicate import | Detect by source fingerprint; a second import adds 0 | Third-party ledger UI, brokerage commit, WeChat candidate-duplicate assertions |
| Unknown columns | Reported in the preview; not silently dropped | `reads_gb18030_and_reports_unknown_columns` |
| Images | Images are not imported; rows only note "bill image not imported" | Third-party ledger parser |

## 4. Real-Sample Difference Log

As of 2026-12-14, no usable real redacted export is available yet; ticket
[18](../.scratch/personal-finance/issues/18-collect-import-samples.md) has recorded this limitation.
The following differences are the boundaries users must be told about when v1 ships:

| Item | Assumption in synthetic samples | Real files may differ | Impact and handling |
| --- | --- | --- | --- |
| Third-party ledger CSV/XLSX headers | 18 community candidate columns + book name, 19 columns total | Column names, column order, BOM, and XLSX cell types vary by version | Preview shows unknown columns and allows manual mapping; mapping templates can be saved and reused |
| Third-party ledger JSON extension fields | `username/billflag/bookid/bookname/tags/platform/extra` inferred from the internal model | Fields may be missing, renamed, or nested differently | On absence, fall back to account/book defaults; installment/recurring only guarantee historical rows are posted |
| Alipay/WeChat preamble | Several preamble lines synthesized per common versions | Line count, wording, and separators vary by app version | The parser scans for the header to locate it and assumes no fixed line count; unrecognized columns are reported |
| Refund representation | Both "original order status" and standalone refund rows appear | Only one may be present | Both are linked by original order number; duplicate rows are deduplicated by fingerprint |
| Multiple images | Covers only multiple comma-separated URLs in the same cell | iOS may split multiple images into multiple rows | The parser merges continuation rows with the same ID; the images themselves are not posted |
| Amount basis | Net/gross mode is chosen by the user, with fees and discounts handled separately | The "amount" in different exports may or may not include fees | Preview shows the converted result; a wrong basis is visible before commit |
| Brokerage columns and fee items | Synthesized per common A-share/HK/US fields | Column names, fee items, and whether markets are split into multiple files differ by broker | Alias matching + unknown-column reporting; unrecognizable rows block commit and are flagged as errors |
| Shared-book members/permissions | Structured companion files simulate owner/member | The real app may not be able to export a member table | Import only splits by source book; member invitations must still be completed in the app |

Once real samples are available: keep the synthetic fixtures, add `*-real-*` files, supplement this table with the actual differences, and re-run Sections 2 and 3 of this report; if there is a conflict, change the parser, not the public record of facts.

## 5. Known Limitations Related to Migration

- No support for scraping Chinese bank/brokerage credentials; only file import, Android accessibility capture confirmation, and the read-only Alpaca API are supported.
- Bill images are not imported or synced; historical installment/recurring bills only post historical rows, and future plans must be created manually.
- Import previews before commit, and users must confirm account/category mapping; before real samples are verified, we cannot promise "one-click import" for all versions.
- Shared-book import requires the target book to already exist; members and permissions cannot be restored from files.
- Android accessibility capture and iOS screenshot OCR are separate data-entry channels and are not part of this report's file-migration path.

## 6. Reproduction Commands

```sh
python3 -I .scratch/personal-finance/samples/validate.py
nix develop -c bash -lc 'cd app/ext/wealth-native && cargo test import::tests'
nix develop -c bash -lc 'cd app/ext/wealth-native && cargo test broker_import'
nix develop -c bash -lc 'cd app && nsh test --filter import'
```

The full regression results and four-platform smoke are in [release-checklist.md](release-checklist.md).
