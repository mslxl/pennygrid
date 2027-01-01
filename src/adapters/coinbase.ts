// Coinbase: the exchange's markets and prices, and the balances of an account
// with the user's own API key (Advanced Trade).

import { accountKeys, type Adapter, type BrokerFields, type CoinBalance } from "./adapter";
import { coinAccount, marketList, priceList } from "./coins";
import { amountOf, amountOrZero, brokerFetch, listOf, publicJson, readJson, refused, unreadable } from "./http";
import { es256Jwt } from "./signing";

const PRODUCTS = "https://api.exchange.coinbase.com/products";
const HOST = "api.coinbase.com";
const ACCOUNTS = "/api/v3/brokerage/accounts";
const MAX_PAGES = 50;

type Product = { id?: string; base_currency?: string; quote_currency?: string; status?: string };

const products = async () =>
  (await publicJson<Product[]>(PRODUCTS)).filter((row) => !row.status || row.status === "online");

async function token(fields: BrokerFields): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  try {
    return await es256Jwt(
      fields.secret,
      { kid: fields.key, nonce: crypto.randomUUID() },
      { iss: "cdp", sub: fields.key, nbf: now, exp: now + 120, uri: `GET ${HOST}${ACCOUNTS}` },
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
  },
};
