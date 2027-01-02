# Adapters and Read-Only Account Sync

Accounts at brokers, exchanges, prediction markets and wallets are read through their
official APIs, with the user's own key or public address. What is certain is written into
the book; what came from or went to somewhere unknown waits until the user says what it
was. Entries the user made are never changed or removed. If a provider fails, manual
import and recording still work.

## Composition

| Part | Location | Purpose |
| --- | --- | --- |
| Contract | `src/adapters/adapter.ts` | The parts an adapter can have, and their types |
| Adapters | one file per source in `src/adapters/` | Turn one source's API into those types; no state, no ledger access |
| Registry | `src/adapters/registry.ts` | The list of adapters; the only way the rest of the app reaches one |
| Account engine | `src/brokers/brokerSync.tsx`, its card mounted in the account settings | Keeps settings and keys, asks the client, imports a broker's activities, caches prices, shows the result |
| Movements | `src/brokers/movements.ts` | Decides what of a history is certain, writes it, keeps the rest waiting, compares the result with what the account holds |
| Questions | `src/brokers/review.tsx`, on the Review page | Asks the user about what waits |
| Automatic sync | `src/brokers/autoSync.ts`, started by `App.tsx` | Syncs the accounts that are due while the app is open |
| Data engines | `src/quotes/`, `src/investments/assetCatalog.ts` | Quotes, closes, candles, and the directories assets are picked from |
| Import core | `ext/wealth-native/src/import.rs` | Generates broker CSV from activities, reusing the existing broker parser, account mapping, and signed submission |
| Book writing | `ext/wealth-native/src/ledger/` (`apply.rs`, `imports.rs`) | `broker_buy/sell/dividend/interest/cash_in/cash_out/fee` go through the existing signed command path |
| Network authorization | `capabilities.network.hosts` in `nsh.json` | The hosts of the adapters |

The split follows NautilusTrader's: its instrument provider and data client are `coins` and
`listed` here, its execution client is `account`, and what its custom data clients bring (news,
aggregates) is `keyed`. There are no orders: this app is a ledger,
and an account client only reads.

## Adapters

| Adapter | Directory, prices | Account sync | What the user enters |
| --- | --- | --- | --- |
| OKX | spot, candles | trading, funding and savings accounts | API key, secret, passphrase, region |
| Binance | spot, candles | spot and funding wallets, flexible and locked savings | API key, secret |
| Coinbase | spot | all wallets | API key name, ES256 private key |
| Kraken | spot | spot balances, earning ones included | API key, private key |
| Bybit | spot | unified and funding accounts | API key, secret |
| Deribit | spot, for its own accounts | balance of each currency | client ID, client secret |
| Hyperliquid | spot, for its own accounts | spot, perpetuals' collateral, staked HYPE | public address |
| dYdX | | collateral of all subaccounts | public address |
| Lighter | | spot and margin balances | public address |
| Derive | | collateral, perpetual futures | wallet address, a session key |
| Alpaca | | activities, positions, cash | API key, secret |
| IBKR | | Flex report: activities, positions | Flex token, query ID |
| AX Exchange | | money, perpetual futures | API key, secret |
| Polymarket | outcomes: prices, history, search | outcomes, cash | public address |
| Kalshi | outcomes: prices, history, lookup by ticker | outcomes, cash | API key ID, RSA or Ed25519 key |
| Betfair | | money, open bets at their stake | application key, username, password |
| Ethereum / L2 | | listed coins on Ethereum, Arbitrum, Base, Optimism, Polygon, for the wallets the app knows | public address; for its history, an Etherscan key |
| Yahoo Finance | securities, metals, currencies | | |
| Eastmoney | mainland funds | | |

Data providers, with the user's key from Settings → Market data:

| Provider | Asked for |
| --- | --- |
| CoinAPI | Prices and closes of coins no exchange above has |
| Databento | The last close of US listings Yahoo has no quote of |
| FinFeedAPI | Polymarket's and Kalshi's outcomes when those do not answer |
| GridNews | News on a stock's page |
| Aperiodic | Funding rate and open interest on a coin's page, by WebSocket; native platforms only, as browsers send no key with one |
| Tardis | A price a month of coins no exchange trades any more; free, without a key |

Every adapter of NautilusTrader has its counterpart, for what a ledger reads. Its order
entry, order books, tick streams and backtest files have none.

## Contracts

- `event` is a share in an outcome, priced between 0 and 1 in dollars. Its `mic` is the venue.
  One that is gone after its market closed is sold at what it paid, which may be nothing.
- `perp` is a perpetual future, held as if bought on credit: the position counts at its
  market value and the dollars beside it are less by as much (more, for a short). Both
  together are the account's equity, so the dollars of a leveraged account are negative.
  The charts take it off credit again (`investmentParts` in `analytics/reports.ts`):
  exposure shows the contract at its size beside the margin, and allocation, which asks
  where the money is, the margin alone. By region and industry both types are their own.
- Options, and Deribit's futures, are left out with a notice.

## From a history to the book

`history(fields, since)` of a client gives `Movement`s, each with an id of the venue's:

| Kind | What it is | Written by itself |
| --- | --- | --- |
| `trade` | One thing for another | yes: a trade, or a swap between two coins with the gain on the one given |
| `reward` | Interest, staking, airdrops, funding received | yes: investment income |
| `fee` | Gas, funding paid, a fee in a third coin | yes: an investment expense |
| `in`, `out` | Deposits and withdrawals | only as a transfer whose two sides are both the user's |

Both sides of a transfer are known when two synced accounts tell of the same transaction
hash, or when the address is the wallet address of another account of the book. It is then
one transfer: the coins take their cost along, and what did not arrive is the fee.

Everything else of `in` and `out` waits on the Review page and the dashboard says so. No
entry is made, not even a provisional one. The user picks one of:

- from or to an account of the book: a transfer;
- bought with, or sold for, an account's money: a trade that also moves that money, so money
  sent from a bank is not counted twice;
- income, or spending in a category;
- there before, or gone to where the book does not follow: a transfer with "no account" on
  the other side, which makes no gain;
- leave out: nothing is written, and it is not asked again.

A trade that uses coins still waiting cannot be written yet. It is held back, and follows
by itself once they are confirmed.

After that the account's holdings and money are compared with the book, with what waits and
with what was left out. What remains is asked about in the same way: as `opening`, there
before the history begins, on the first sync, and as `difference` later. Differences worth
less than a dollar are not shown.

- **Order.** Entries are written under `venue-<time>-<account>:<id>`, which the cost
  basis replays in order, and carry their ids, hash and address as `refs`. Any device knows
  them again by these, and a later sync asks from three days before the last one.
- **Fills** of an order on one day make one trade. A fee in one of its coins is part of it.
- **Worth.** A coin trade is valued by its money or stablecoin side, else at that day's price.
  Without a price it waits.
- **Accounts with entries.** In an account the user already kept by hand, the history is taken
  from the day after the last entry. A deposit that matches an entry made by hand a day
  around it is taken for that one.
- **Waiting items** stay in this device's `Storage`, sealed when local encryption is on, and
  are not synced between devices. What is written is, and is not asked about elsewhere.
- **Many at once.** Commands are written in batches (`ledger/batch.rs`), which read the
  positions once and derive the gains once.

How far back each goes:

| Source | History |
| --- | --- |
| Binance | Trades: all. Deposits, withdrawals, rewards, conversions: 3 years. P2P: 6 months |
| OKX | 3 months |
| Bybit | 2 years |
| Kraken, Coinbase, Deribit, Hyperliquid, dYdX, AX Exchange, Polymarket, Betfair | What the API still has |
| Derive | Trades only |
| Ethereum / L2 | 10,000 transactions a chain, with an Etherscan key; without one, balances only |
| Kalshi, Lighter | None: balances, and for Kalshi what settled |

Binance tells trades pair by pair. It is asked about the pairs of each coin that shows up
anywhere. On the first sync, if what is known of a dollar or another common quote does not
add up to what is held, all its pairs are asked about, which takes some minutes.

A wallet's sync sees only the coins it lists, and leaves the account's others alone.
Sub-accounts of an exchange are not read, nor are Hyperliquid's vaults and builder-deployed
perpetual markets or a dYdX wallet outside its subaccounts.

## Data flow

```
client.history + client.fetch
  → a broker's activities: broker CSV → importPreviewBytes → importCommit, deduplicated by activity id
  → takeIn: merge fills, drop what the book has, compare with the account
  → settle: dispatchAll(what is certain), again while that lets something else through
  → Review page: answer or ignore → settle
```

The broker CSV is only used to reuse the existing parsing and signing paths; it leaves no
file on disk or in the book and is released once the batch is committed.

## Configuration

1. Create an investment or crypto account and choose its institution.
2. In the account's settings, turn on its read-only sync and enter the key or address.
3. Press Read-Only Sync, then answer what waits on the Review page.

Alpaca's Paper and Live use different domains, so you need to sync again after switching. By
default the key only stays in the current app session; it is written to the local
`Storage` only after you check Remember Key on This Device, and always sealed (see
[security-lock-encryption.md](security-lock-encryption.md#keys-to-other-services)).
Responses are not cached, because the system's HTTP cache would keep the key and the
account on disk.

## Automatic sync

`src/brokers/autoSync.ts` syncs the accounts of the open book on their own: when the ledger
opens, on coming back to the app, and once a minute it looks for accounts that are due.

- An account is due an hour after its last sync, by hand or not, failed or not.
- It starts only after a sync by hand has succeeded with the current fields, and stops when
  the broker refuses them (401, 403, or an expired or invalid Flex token or query).
- It is on by default for accounts whose sync is on; the card has a switch for it.
- After a restart it continues only when the key is remembered. While the app is locked, and
  for viewers of a shared book, nothing is synced.
- It writes only what is certain, as a sync by hand does. Two devices that write the same
  entry offline count it once, as its id comes from the venue.

## Activity mapping

| Alpaca activity | Business type | Book write |
| --- | --- | --- |
| `FILL` (side=buy) | `买入` | Securities buy, negative cash |
| `FILL` (side=sell) | `卖出` | Securities sell, positive cash |
| `DIV` | `股息 DIV` | Dividend income; `tax` is recorded as withholding tax |
| `INT` | `利息 INT` | Interest income |
| `CSD`, `CSW` | | None: a movement that waits for the user |
| `FEE` | `费用 FEE` | Investment fee expense (`cat-investment-fee`) |

Options, cryptocurrency, and fills whose direction cannot be identified are skipped, and
the skipped count is shown in the status. The market for a US stock symbol comes from the
exchange field of `/v2/assets/{symbol}`; when unavailable, it falls back to `XNAS` with a
notice.

## Coexistence and reconciliation

- Fills are posted at price × quantity; fees embedded in Alpaca's fill net amount are not
  charged again on the fill line. If they disagree with the account's cash, the difference
  is asked about.
- Each activity uses Alpaca's activity id as `source_key`; the transaction id is generated
  deterministically from the book, the broker account, and `source_key`. Syncing the same
  activity again only records it as a duplicate.
- Manually entered transactions, manual prices, and adjustments are never deleted or
  rewritten by sync.
- Holdings are never set to the broker's. A position no activity explains is a question,
  with the broker's average price as its cost. So is one that the broker no longer returns:
  a fault cannot be told from an account that sold everything.
- A notice is also shown when the account status returned by the broker is not `ACTIVE`.
- Options and bonds need their terms, so a position in one is not created automatically.

## Adding an adapter

Write a file in `src/adapters/` with the parts the source has, add it to `registry.ts`, and
allow its hosts in `nsh.json`. An id in `history` must stay the same at every
sync. An account's institution in `institutions.tsx` has the adapter's `name`. `account.fetch` must throw when an answer cannot be read, never return an
empty list; the public functions throw too, and the engine goes on to the next source.

## Errors and rate limiting

- `401`: the Key ID/Secret is invalid; `403`: the key has no read permission.
- `429`: read `Retry-After` and tell the user how many seconds to wait before retrying;
  no automatic retry.
- Network errors, timeouts (20 seconds), non-2xx responses, and unparsable JSON each have
  their own notice.
- The status is written to the local `Storage`, so the last sync result remains visible
  after switching pages or restarting.
- If parsing or committing fails, the whole batch is cancelled and no partial batch of
  activity is written.

## Verification

- `ledger/tests/coins.rs`: transfers keep their cost when the past changes, coins from and to
  no account, fees and rewards in coins, and a batch makes the same book as its commands.
- `App.test.tsx`: a whole exchange history with a matched transfer to a second exchange, a swap's
  gain with its fee in a third coin, leaving something out, perpetuals, bets won and lost,
  a wallet's balances, and both brokers.

## Known limitations

- Account clients use official APIs, not unofficial scraping. Those of the exchanges were
  written from documentation and public answers, and have yet to run against a real key.
- Alpaca API Keys themselves have no read-only scope; this app only sends GET requests,
  but the key should still be kept safe—generate a dedicated one for Pennygrid and rotate it
  regularly.
- From Alpaca only US stock/ETF fills, dividends, interest, fees, and cash movements are
  handled; options and cryptocurrency fills are skipped.
- Activities are paginated at 100 per page with a maximum of 50 pages; very long histories
  (over 5,000 items) will need date-range or incremental cursor support later.
- Automatic sync runs only while the app is open; there is no background task, as
  background execution on mobile is inherently limited.
- The account mapping is reselected on each sync; the same broker account must be mapped
  to the same investment account on the second sync, otherwise everything will be treated
  as duplicate because the transaction ids already exist.
