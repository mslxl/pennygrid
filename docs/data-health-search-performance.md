# Data Health, Search and Filtering, Bulk Operations, and Performance

This document describes the book's data health checks, activity search/filtering, bulk edits
and reversals, and the four performance gates of this milestone. All three build on the
existing three-document book and signed commands, without introducing bypass writes.

## Data Health

The Data Health card on the Overview page calls the native `dataHealth()`,
which performs a read-only scan of the current book. It reads deep values of the Book document
directly, does not modify any document, and does not write to the command log. The report
contains `checked_at`, `book_id`, `issues`, error/reminder counts, and `healthy`.

Issues are output in five categories, each with a title, details, and one concrete suggestion:

- **References**: postings, categories, accounts, securities, plans, goals, budgets, FX
  rates, etc. that point to non-existent objects; unknown goal types or currencies; activity
  missing the counterpart of `recovers` / `reverses` / `reversed_by`.
- **Balance**: an expense/income must have exactly one account leg and one category leg with
  opposite amounts; a transfer must have an outflow and an inflow leg; a transaction must have
  an account and a securities leg; postings in the same currency must sum to zero (except
  multi-currency transfers).
- **FX rate**: invalid FX rate values; missing FX rates for currencies required by account
  balances or activity. Each missing currency is reported only once.
- **Price**: held securities missing a price or with an invalid price; a manual price whose
  currency does not match the security; holdings missing a conversion FX rate.
- **Permissions**: ACL revision chain signature verification fails; the Owner member does not
  exist, is not activated, or has no available device; a non-Owner member has no available
  device; the `owner_user_id` in the Book metadata does not match the Owner in the ACL; the
  epoch or key identifier is missing; the current device role is abnormal.

Sorting puts errors before reminders, then sorts by category and id. The check is performed
on an in-memory snapshot; a book with 50,000 activity records is still sub-second. It is a
diagnostic, not an automatic fix: the suggestion text only says which reference, FX rate, or
price is missing; the actual change still goes through normal editing or import.

## Search and Filtering

The activity page filters on an in-memory snapshot without modifying the book. The search box
is always present; tapping Filter expands advanced conditions, and when collapsed a
badge shows the number of enabled conditions, keeping the activity list visible on the first
screen. Filter options can be combined:

- Text: fuzzy match on description, account, transfer-in account, category, date, currency,
  and amount (display unit);
- Type: expense, income, transfer, transaction, adjustment;
- Account: matches if any posting leg matches;
- Category;
- Start/end date (inclusive);
- Amount lower/upper bound (display unit).

The filtered results first compute the total count, then render 200 per page, avoiding 50,000
rows entering the UI tree at once. Load more increments the page size; Clear
filters restores the unfiltered state. The `live-search` shortcut also lands on
the same activity list.

## Bulk Edits and Reversals

After selecting multiple rows, you can bulk-edit the category, date, and description, or
perform bulk reversals. Both operations are ordinary signed commands, enter the same command
log, and can sync to other devices:

- `bulk_update_transactions`: `transaction_ids` plus optional
  `category_id` / `occurred_on` / `description`. The native side first validates all selected
  rows (not reversed, not a reversal entry, category income/expense direction consistent,
  refunds/reimbursements do not change the category), and only after all pass does it call the
  single-record update row by row. If any row is invalid, the whole batch is rejected,
  producing no partial write.
- `bulk_reverse_transactions`: generates a new activity record in the opposite direction for
  each original activity record, linking them to each other via `reverses` / `reversed_by`.
  The original activity is retained, so history remains traceable; activity that has already
  been reversed, is itself a reversal entry, or carries a recovery chain is rejected.

A single batch supports at most 5000 records; ids are deduplicated and trimmed of whitespace,
and empty batches are rejected outright. The UI requires a second confirmation before reversal
and shows the number of edits/reversals when done.

## Performance Gates

The four metrics are measured in `#[ignore]` benchmarks of a release build, with the local
development machine as the baseline device:

| Scenario | Target | This milestone |
| --- | --- | --- |
| Cold start with 50,000 activity records (import + snapshot) | ≤3s | 1.159s |
| 100,000-row import preview | Meets target (reuses the import target) | 0.610s |
| Two-device sync of 1,000 operations | ≤5s | 1.057s |
| Risk Lab (10,000 paths) | ≤2s | 0.063s |

How to run:

```sh
nix develop -c bash -lc 'cd app/ext/wealth-native && cargo test --release -- --ignored --nocapture'
```

Snapshot reads in `read_transactions` first build a posting index by `transaction_id`, avoiding
a `number of activity records × number of postings` scan; pagination on the UI side limits
rendering to 200 rows. Later milestones re-test with the same command, using this table as the
baseline, and treat a relative regression of more than 10% as a failure.

## Tests

- Rust: health checks cover a clean book, missing prices, and members missing devices; bulk
  edits/reversals retain the original activity and link the reversal entries; mixed selections
  are rejected before writing.
- UI: the book is unchanged after running the health check; text/type/date filters affect only
  the list; after a bulk edit and a two-step-confirmed bulk reversal, net worth returns to its
  original value.
