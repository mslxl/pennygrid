// Bybit: spot markets and prices, and the unified and funding accounts with
// the user's own API key.

import { accountKeys, type Adapter, type BrokerFields, type History, type Movement } from "./adapter";
import { chainHash, coinAccount, DAY_MS, inTurn, marketList, priceList, tradeLegs, windows } from "./coins";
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

/** It keeps executions for two years. */
const KEPT_MS = 729 * DAY_MS;

/** A list in pieces of `days`, each page by page. */
async function pages<T>(fields: BrokerFields, path: string, query: string, list: "list" | "rows", from: number, days: number): Promise<T[]> {
  const found = await inTurn(windows(from, Date.now(), days * DAY_MS), async ([start, end]) => {
    const out: T[] = [];
    let cursor = "";
    do {
      const page = await read<Record<string, unknown>>(fields, path, `${query}&startTime=${start}&endTime=${end}&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      out.push(...listOf<T>(page[list] ?? []));
      cursor = typeof page.nextPageCursor === "string" ? page.nextPageCursor : "";
    } while (cursor);
    return out;
  });
  return found.flat();
}

async function history(fields: BrokerFields, since: number | null): Promise<History> {
  const from = Math.max(since ?? 0, Date.now() - KEPT_MS);
  const pairs = new Map((await markets()).map((market) => [market.symbol, market]));
  const movements: Movement[] = [];
  for (const fill of await pages<{
    symbol: string; side: string; execId: string; orderId: string; execQty: string; execValue: string; execFee?: string; feeCurrency?: string; execTime: string; execType: string;
  }>(fields, "/execution/list", "category=spot", "list", from, 7)) {
    const market = pairs.get(fill.symbol) ?? splitPair(fill.symbol);
    if (fill.execType !== "Trade" || !market) continue;
    const buy = fill.side === "Buy";
    movements.push({
      id: `fill:${fill.execId}`, at: Number(fill.execTime), kind: "trade", order: fill.orderId,
      legs: tradeLegs(buy, market.base, amountOf(fill.execQty), market.quote, amountOf(fill.execValue)),
      fees: [{ code: fill.feeCurrency || (buy ? market.base : market.quote), amount: amountOrZero(fill.execFee) }],
    });
  }
  for (const item of await pages<{ id?: string; coin: string; amount: string; txID?: string; status: number; successAt: string; fromAddress?: string }>(fields, "/asset/deposit/query-record", "", "rows", from, 30)) {
    if (item.status !== 3) continue;
    movements.push({ id: `deposit:${item.id ?? `${item.txID}:${item.coin}`}`, at: Number(item.successAt), kind: "in", legs: [{ code: item.coin, amount: amountOf(item.amount) }], hash: chainHash(item.txID), address: item.fromAddress || undefined });
  }
  for (const item of await pages<{ withdrawId: string; coin: string; amount: string; withdrawFee?: string; txID?: string; toAddress?: string; status: string; createTime: string }>(fields, "/asset/withdraw/query-record", "withdrawType=2", "rows", from, 30)) {
    if (item.status.toLowerCase() !== "success") continue;
    const fee = amountOrZero(item.withdrawFee);
    movements.push({
      id: `withdraw:${item.withdrawId}`, at: Number(item.createTime), kind: "out", legs: [{ code: item.coin, amount: -(amountOf(item.amount) + fee) }],
      fees: [{ code: item.coin, amount: fee }], hash: chainHash(item.txID), address: item.toAddress || undefined,
    });
  }
  for (let index = 1; ; index += 1) {
    const page = await read<{ list?: unknown }>(fields, "/asset/exchange/query-convert-history", `index=${index}&limit=100`);
    const rows = listOf<{ exchangeTxId: string; fromCoin: string; fromAmount: string; toCoin: string; toAmount: string; exchangeStatus: string; createdAt: string }>(page.list ?? []);
    for (const item of rows) {
      if (item.exchangeStatus !== "success" || Number(item.createdAt) < from) continue;
      movements.push({ id: `convert:${item.exchangeTxId}`, at: Number(item.createdAt), kind: "trade", legs: [{ code: item.fromCoin, amount: -amountOf(item.fromAmount) }, { code: item.toCoin, amount: amountOf(item.toAmount) }] });
    }
    if (rows.length < 100) break;
  }
  return { movements, from };
}

/** A pair no longer listed, by the currencies pairs are quoted in. */
function splitPair(symbol: string): { base: string; quote: string } | null {
  const [, base, quote] = symbol.match(/^(.+?)(USDT|USDC|USDE|BTC|ETH|EUR|DAI|BRL|MNT)$/) ?? [];
  return base ? { base, quote } : null;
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
    history,
  },
};
