// Coinbase: the exchange's markets and prices, and the balances of an account
// with the user's own API key (Advanced Trade).

import { accountKeys, type Adapter, type BrokerFields, type CoinBalance, type History, type Movement } from "./adapter";
import { chainHash, coinAccount, inTurn, marketList, priceList } from "./coins";
import { amountOf, amountOrZero, brokerFetch, listOf, publicJson, readJson, refused, unreadable } from "./http";
import { es256Jwt } from "./signing";

const PRODUCTS = "https://api.exchange.coinbase.com/products";
const HOST = "api.coinbase.com";
const ACCOUNTS = "/api/v3/brokerage/accounts";
const MAX_PAGES = 50;

type Product = { id?: string; base_currency?: string; quote_currency?: string; status?: string };

const products = async () =>
  (await publicJson<Product[]>(PRODUCTS)).filter((row) => !row.status || row.status === "online");

async function token(fields: BrokerFields, path = ACCOUNTS): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  try {
    return await es256Jwt(
      fields.secret,
      { kid: fields.key, nonce: crypto.randomUUID() },
      { iss: "cdp", sub: fields.key, nbf: now, exp: now + 120, uri: `GET ${HOST}${path}` },
    );
  } catch {
    // Not an ES256 key in PEM: it was not copied whole, or is of the other kind.
    throw refused();
  }
}

async function fetchAccount(fields: BrokerFields) {
  const balances: CoinBalance[] = [];
  let cursor = "";
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const body = await readJson<{ accounts?: unknown; has_next?: boolean; cursor?: string }>(
      await brokerFetch(`https://${HOST}${ACCOUNTS}?limit=250${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, {
        Authorization: `Bearer ${await token(fields)}`,
      }),
    );
    for (const item of listOf<{ currency: string; available_balance?: { value: string }; hold?: { value: string } }>(
      body.accounts,
    )) {
      balances.push({ code: item.currency, amount: amountOf(item.available_balance?.value) + amountOrZero(item.hold?.value) });
    }
    if (!body.has_next) return coinAccount(balances);
    cursor = body.cursor ?? "";
    if (!cursor) break;
  }
  // Part of an account must not pass for all of it.
  throw unreadable();
}

interface Money { amount: string; currency: string }
interface Transaction {
  id: string; type: string; status: string; amount: Money; native_amount?: Money; created_at: string; details?: { title?: string };
  network?: { hash?: string }; to?: { address?: string }; from?: { address?: string };
  advanced_trade_fill?: { order_id?: string }; trade?: { id?: string };
}

async function pages<T>(fields: BrokerFields, path: string, enough: (rows: T[]) => boolean = () => false): Promise<T[]> {
  const out: T[] = [];
  let next: string | null = `${path}?limit=100`;
  while (next) {
    const body: { data?: unknown; pagination?: { next_uri?: string | null } } = await readJson(
      await brokerFetch(`https://${HOST}${next}`, { Authorization: `Bearer ${await token(fields, next.split("?")[0])}` }),
    );
    const rows = listOf<T>(body.data);
    out.push(...rows);
    next = enough(rows) ? null : body.pagination?.next_uri || null;
  }
  return out;
}

/** What only moves between the wallets that are read together. */
const INSIDE = ["pro_deposit", "pro_withdrawal", "exchange_deposit", "exchange_withdrawal", "transfer", "vault_withdrawal", "intx_deposit", "intx_withdrawal"];

/** Every wallet has its own list, a trade being in both of its coins'. */
async function history(fields: BrokerFields, since: number | null): Promise<History> {
  const from = since ?? 0;
  const wallets = (await pages<{ id: string; created_at?: string | null; updated_at?: string | null }>(fields, "/v2/accounts")).filter(
    (wallet) => wallet.updated_at !== wallet.created_at && (!wallet.updated_at || Date.parse(wallet.updated_at) >= from),
  );
  const lists = await inTurn(wallets, (wallet) =>
    pages<Transaction>(fields, `/v2/accounts/${encodeURIComponent(wallet.id)}/transactions`, (rows) => rows.some((row) => Date.parse(row.created_at) < from)),
  );
  const movements: Movement[] = [];
  for (const item of lists.flat()) {
    const at = Date.parse(item.created_at);
    const amount = amountOf(item.amount.amount);
    if (at < from || item.status !== "completed" || amount === 0 || INSIDE.includes(item.type)) continue;
    const common = { id: item.id, at, legs: [{ code: item.amount.currency, amount }] };
    const order = item.advanced_trade_fill?.order_id ?? item.trade?.id;
    if (order) movements.push({ ...common, kind: "trade", order });
    else if (/reward|interest|staking|inflation|learning|incentive/.test(item.type) && amount > 0) movements.push({ ...common, kind: "reward" });
    else {
      // Bought by card or bank, or sold to one: what that took or gave is told.
      const paid = ["buy", "sell"].includes(item.type) && item.native_amount ? { code: item.native_amount.currency, amount: Math.abs(amountOf(item.native_amount.amount)) } : undefined;
      movements.push({
        ...common, kind: amount > 0 ? "in" : "out", paid, hash: chainHash(item.network?.hash),
        address: (amount > 0 ? item.from : item.to)?.address, note: item.details?.title,
      });
    }
  }
  return { movements, from: since ?? Math.min(Date.now(), ...movements.map((item) => item.at)) };
}

export const COINBASE: Adapter = {
  id: "coinbase",
  name: "Coinbase",
  coins: {
    markets: async () =>
      marketList((await products()).map((row) => ({ base: row.base_currency, quote: row.quote_currency, symbol: row.id }))),
    // There is no list of all prices.
    prices: async (wanted) => {
      if (wanted.length === 0) return {};
      const asked = (await products()).filter(
        (row) => wanted.includes(row.base_currency ?? "") || wanted.includes(row.quote_currency ?? ""),
      );
      const rows = await Promise.all(
        asked.map(async (row) => {
          const ticker = await publicJson<{ price?: string }>(`${PRODUCTS}/${encodeURIComponent(row.id ?? "")}/ticker`).catch(
            () => null,
          );
          return [`${row.base_currency}/${row.quote_currency}`, ticker?.price] as const;
        }),
      );
      return priceList(rows);
    },
  },
  account: {
    ...accountKeys("coinbase"),
    service: "Coinbase",
    settings: {},
    credentials: ["key", "secret"],
    inputs: [
      { field: "key", testID: "key", placeholder: () => "organizations/…/apiKeys/…" },
      { field: "secret", testID: "secret", placeholder: () => "-----BEGIN EC PRIVATE KEY-----…", masked: true },
    ],
    tracks: ["crypto"],
    fetch: fetchAccount,
    history,
  },
};
