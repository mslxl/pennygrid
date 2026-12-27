# Agents and the local API

Pennygrid on macOS, Windows and Linux can serve the open book to programs on the
same computer: to agents over MCP, and to scripts as a JSON API. Both are off
until you turn them on in **Settings › Agents and API**.

- The server listens on `127.0.0.1` only, by default on port 47821, and runs
  while the app is open. While the app is locked it answers `423`.
- Every request needs the access token from the settings page. Requests from web
  pages (a foreign `Origin` or `Host`) are refused.
- **What agents write waits for your review by default.** Nothing enters the
  ledger until you approve it on the **Review** page, in the sidebar (under More
  in a narrow window). You can turn the review off in the settings; requests
  already waiting still need your approval.

Whoever has the token can read the whole book, and what an agent reads may be
sent to its model provider. Replace the token to cut off every agent.

## Connect an agent

The settings page has these ready to copy, with the token filled in.

Claude Code:

```sh
claude mcp add --transport http pennygrid http://127.0.0.1:47821/mcp \
  --header "Authorization: Bearer $PENNYGRID_TOKEN"
```

Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.pennygrid]
url = "http://127.0.0.1:47821/mcp"
bearer_token_env_var = "PENNYGRID_TOKEN"
```

Other clients: the Streamable HTTP transport at `/mcp` with the same
`Authorization` header. MCP 2026-07-28 and the earlier revisions back to
2024-11-05 that begin with `initialize` are supported.

## Tools and endpoints

| MCP tool | JSON API | |
| --- | --- | --- |
| `get_book` | `GET /v1/book` | Totals, currencies, events, and whether writes need review |
| `list_accounts` | `GET /v1/accounts` | Accounts with balances |
| `list_categories` | `GET /v1/categories` | `type` |
| `list_transactions` | `GET /v1/transactions` | `query`, `type`, `account_id`, `category_id`, `payee`, `event_id`, `from`, `to`, `min_amount`, `max_amount`, `limit`, `offset` |
| `get_summary` | `GET /v1/summary` | `from`, `to`: income and spending by category |
| `list_budgets` | `GET /v1/budgets` | Budgets and what remains |
| `list_requests` | `GET /v1/requests`, `GET /v1/requests/{id}` | `status`, `limit`: what was asked for and what became of it |
| `record_transactions` | `POST /v1/transactions` | 1 to 50 expenses, incomes or transfers; one that is not valid stops them all |
| `update_transaction` | `PATCH /v1/transactions/{id}` | Changes an expense or income |
| `reverse_transaction` | `POST /v1/transactions/{id}/reverse` | Cancels an entry by recording its opposite |
| `create_category` | `POST /v1/categories` | |

Amounts are decimal strings in the currency's main unit (`"12.50"`), dates are
`YYYY-MM-DD`. `tools/list` has the full schema of every argument; the JSON API
takes the same ones, in the query for `GET` and in the body otherwise.

```sh
curl http://127.0.0.1:47821/v1/transactions \
  -H "Authorization: Bearer $PENNYGRID_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: receipt-2026-12-27-001" \
  -d '{
    "transactions": [
      {"type": "expense", "amount": "32.50", "category_id": "cat-food", "payee": "Noodle bar"}
    ],
    "reason": "From the receipt you sent"
  }'
```

## The review

A write answers `202` and `pending_review` with a `request_id` while it waits, or
`200` and `recorded` when the review is off. Ask `list_requests` for the outcome:

| Status | |
| --- | --- |
| `pending_review` | Not in the ledger yet |
| `recorded` | In the ledger, with its `transaction_id` or `category_id`; `edited_by_user` when you changed it first |
| `rejected` | You turned it down |
| `failed` | The ledger refused it (review off) |

At most 200 requests wait at a time. Send an `Idempotency-Key` header (or the
`idempotency_key` argument) to repeat a call safely: the same key returns the
first result, and the same key with other content is refused with `409`. Keys are
remembered with their requests, of which the last 200 decided ones are kept.

Errors have the shape `{"error": {"code": "...", "message": "..."}}`; over MCP
they come as a tool result with `isError`.
