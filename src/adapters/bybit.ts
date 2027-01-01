// Bybit: spot markets and prices, and the unified and funding accounts with
// the user's own API key.

import { accountKeys, type Adapter, type BrokerFields } from "./adapter";
import { coinAccount, marketList, priceList } from "./coins";
import { amountOf, amountOrZero, brokerFetch, listOf, publicJson, readJson, refused, venueError } from "./http";
import { hmac, toHex, utf8 } from "./signing";

const API = "https://api.bybit.com/v5";
const WINDOW = "20000";

interface Answer<T> {
  retCode?: number;
  retMsg?: string;
  result?: T;
}

async function markets() {
  const body = await publicJson<Answer<{ list: { symbol: string; baseCoin?: string; quoteCoin?: string; status?: string }[] }>>(
    `${API}/market/instruments-info?category=spot`,
  );
  return marketList(
    (body.result?.list ?? [])
      .filter((row) => !row.status || row.status === "Trading")
      .map((row) => ({ base: row.baseCoin, quote: row.quoteCoin, symbol: row.symbol })),
  );
}

async function read<T>(fields: BrokerFields, path: string, query: string): Promise<T> {
  const at = String(Date.now());
  const signature = toHex(await hmac("SHA-256", utf8(fields.secret), utf8(`${at}${fields.key}${WINDOW}${query}`)));
  const body = await readJson<Answer<T>>(
    await brokerFetch(`${API}${path}?${query}`, {
      "X-BAPI-API-KEY": fields.key,
      "X-BAPI-TIMESTAMP": at,
      "X-BAPI-RECV-WINDOW": WINDOW,
      "X-BAPI-SIGN": signature,
    }),
  );
  if (body.retCode === 0 && body.result) return body.result;
  // An invalid or expired key, a wrong signature; a key that may not read this.
  if ([10003, 10004, 33004].includes(body.retCode ?? 0)) throw refused();
  if (body.retCode === 10005) throw refused(403);
  throw venueError(`${body.retCode} ${body.retMsg ?? ""}`);
}

async function fetchAccount(fields: BrokerFields) {
  const unified = await read<{ list?: unknown }>(fields, "/account/wallet-balance", "accountType=UNIFIED");
  const funding = await read<{ balance?: unknown }>(
    fields,
    "/asset/transfer/query-account-coins-balance",
    "accountType=FUND",
  );
  return coinAccount([
    ...listOf<{ coin?: unknown }>(unified.list)
      .flatMap((account) => listOf<{ coin: string; walletBalance: string; spotBorrow?: string }>(account.coin))
      .map((item) => ({ code: item.coin, amount: amountOf(item.walletBalance) - amountOrZero(item.spotBorrow) })),
    ...listOf<{ coin: string; walletBalance: string }>(funding.balance ?? []).map((item) => ({
      code: item.coin,
      amount: amountOf(item.walletBalance),
    })),
  ]);
}

export const BYBIT: Adapter = {
  id: "bybit",
  name: "Bybit",
  coins: {
    markets,
    prices: async () => {
      const [body, listed] = await Promise.all([
        publicJson<Answer<{ list: { symbol: string; lastPrice: string }[] }>>(`${API}/market/tickers?category=spot`),
        markets(),
      ]);
      const pairs = new Map(listed.map((market) => [market.symbol, `${market.base}/${market.quote}`]));
      return priceList((body.result?.list ?? []).map((row) => [pairs.get(row.symbol) ?? "", row.lastPrice]));
    },
  },
  account: {
    ...accountKeys("bybit"),
    service: "Bybit",
    settings: {},
    credentials: ["key", "secret"],
    inputs: [
      { field: "key", testID: "key", placeholder: () => "Bybit API Key" },
      { field: "secret", testID: "secret", placeholder: () => "Bybit API Secret", masked: true },
    ],
    tracks: ["crypto"],
    fetch: fetchAccount,
  },
};
