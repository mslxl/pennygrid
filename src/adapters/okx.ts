// OKX: spot markets, prices and candles, and the trading and funding accounts
// with the user's own API key.

import { accountKeys, type Adapter, type BrokerFields, type CandleInterval, type CryptoBar, type History, type Movement } from "./adapter";
import { chainHash, coinAccount, DAY_MS, marketList, priceList, toBar, tradeLegs, valueOf } from "./coins";
import { amountOf, amountOrZero, brokerFetch, listOf, publicJson, readJson, refused, venueError } from "./http";
import { hmac, toBase64, utf8 } from "./signing";

const HOST = "https://www.okx.com";
/** Days and longer begin at midnight UTC. */
const BARS: Record<CandleInterval, string> = { "5m": "5m", "60m": "1H", "1d": "1Dutc", "1wk": "1Wutc", "1mo": "1Mutc" };

async function bars(ticker: string, interval: CandleInterval, count: number): Promise<CryptoBar[]> {
  const out: CryptoBar[] = [];
  while (out.length < count) {
    // The first list has the open bar; only the other one goes back years.
    const last = out[out.length - 1];
    const page = last ? `history-candles?after=${last.at}&` : "candles?";
    const body = await publicJson<{ data?: string[][] }>(
      `${HOST}/api/v5/market/${page}instId=${encodeURIComponent(ticker)}-USDT&bar=${BARS[interval]}&limit=300`,
    );
    const rows = body.data ?? [];
    out.push(...rows.map(toBar));
    if (rows.length < 300) break;
  }
  return out;
}

/** A wrong passphrase, key, signature or kind of key, and a key that is gone. */
const REFUSED = ["50105", "50111", "50113", "50114", "50119"];

async function read<T>(fields: BrokerFields, path: string): Promise<T[]> {
  const at = new Date().toISOString();
  const signature = toBase64(await hmac("SHA-256", utf8(fields.secret), utf8(`${at}GET${path}`)));
  const body = await readJson<{ code?: string; msg?: string; data?: unknown }>(
    await brokerFetch(`https://${fields.region}.okx.com${path}`, {
      "OK-ACCESS-KEY": fields.key,
      "OK-ACCESS-SIGN": signature,
      "OK-ACCESS-TIMESTAMP": at,
      "OK-ACCESS-PASSPHRASE": fields.passphrase,
    }),
  );
  if (body.code !== "0") throw REFUSED.includes(body.code ?? "") ? refused() : venueError(`${body.code} ${body.msg ?? ""}`);
  return listOf<T>(body.data);
}

async function fetchAccount(fields: BrokerFields) {
  const [trading] = await read<{ details?: unknown }>(fields, "/api/v5/account/balance");
  const funding = await read<{ ccy: string; bal: string }>(fields, "/api/v5/asset/balances");
  const savings = await read<{ ccy: string; amt: string }>(fields, "/api/v5/finance/savings/balance");
  return coinAccount([
    ...savings.map((item) => ({ code: item.ccy, amount: amountOf(item.amt) })),
    // The equity without what open positions stand to win or lose.
    ...listOf<{ ccy: string; eq: string; upl?: string }>(trading?.details).map((item) => ({
      code: item.ccy,
      amount: amountOf(item.eq) - amountOrZero(item.upl),
    })),
    ...funding.map((item) => ({ code: item.ccy, amount: amountOf(item.bal) })),
  ]);
}

/** It keeps fills for three months. */
const KEPT_MS = 89 * DAY_MS;

/** A list page by page, each after the last row of the one before. */
async function pages<T extends object>(fields: BrokerFields, path: string, after: (row: T) => string, from: number): Promise<T[]> {
  const out: T[] = [];
  let cursor = "";
  for (;;) {
    const rows = await read<T & { ts: string }>(fields, `${path}${path.includes("?") ? "&" : "?"}limit=100${cursor ? `&after=${cursor}` : ""}`);
    out.push(...rows.filter((row) => Number(row.ts) >= from));
    const last = rows[rows.length - 1];
    if (rows.length < 100 || Number(last.ts) < from) return out;
    cursor = after(last);
  }
}

async function history(fields: BrokerFields, since: number | null): Promise<History> {
  const from = Math.max(since ?? 0, Date.now() - KEPT_MS);
  const byTime = (row: { ts: string }) => row.ts;
  const movements: Movement[] = [];
  for (const item of await pages<{ depId: string; ccy: string; amt: string; txId?: string; from?: string; state: string; ts: string }>(fields, "/api/v5/asset/deposit-history", byTime, from)) {
    if (item.state !== "2") continue;
    movements.push({ id: `deposit:${item.depId}`, at: Number(item.ts), kind: "in", legs: [{ code: item.ccy, amount: amountOf(item.amt) }], hash: chainHash(item.txId), address: item.from || undefined });
  }
  for (const item of await pages<{ wdId: string; ccy: string; amt: string; fee?: string; txId?: string; to?: string; state: string; ts: string }>(fields, "/api/v5/asset/withdrawal-history", byTime, from)) {
    if (item.state !== "2") continue;
    const fee = amountOrZero(item.fee);
    movements.push({
      id: `withdraw:${item.wdId}`, at: Number(item.ts), kind: "out", legs: [{ code: item.ccy, amount: -(amountOf(item.amt) + fee) }],
      fees: [{ code: item.ccy, amount: fee }], hash: chainHash(item.txId), address: item.to || undefined,
    });
  }
  for (const fill of await pages<{ billId: string; instId: string; ordId: string; side: string; fillPx: string; fillSz: string; fee?: string; feeCcy: string; ts: string }>(
    fields, "/api/v5/trade/fills-history?instType=SPOT", (row) => row.billId, from,
  )) {
    const [base, quote] = fill.instId.split("-");
    const quantity = amountOf(fill.fillSz);
    movements.push({
      id: `fill:${fill.billId}`, at: Number(fill.ts), kind: "trade", order: fill.ordId,
      legs: tradeLegs(fill.side === "buy", base, quantity, quote, valueOf(quantity, amountOf(fill.fillPx))),
      // What is taken is negative.
      fees: [{ code: fill.feeCcy, amount: -amountOrZero(fill.fee) }],
    });
  }
  for (const item of await pages<{ tradeId: string; state: string; side: string; baseCcy: string; quoteCcy: string; fillBaseSz: string; fillQuoteSz: string; ts: string }>(fields, "/api/v5/asset/convert/history", byTime, from)) {
    if (item.state !== "filled") continue;
    movements.push({ id: `convert:${item.tradeId}`, at: Number(item.ts), kind: "trade", legs: tradeLegs(item.side === "buy", item.baseCcy, amountOf(item.fillBaseSz), item.quoteCcy, amountOf(item.fillQuoteSz)) });
  }
  for (const item of await pages<{ ccy: string; earnings: string; ts: string }>(fields, "/api/v5/finance/savings/lending-history", byTime, from)) {
    movements.push({ id: `savings:${item.ccy}:${item.ts}`, at: Number(item.ts), kind: "reward", legs: [{ code: item.ccy, amount: amountOf(item.earnings) }] });
  }
  return { movements, from };
}

export const OKX: Adapter = {
  id: "okx",
  name: "OKX",
  coins: {
    markets: async () => {
      const body = await publicJson<{ data: { state?: string; instId?: string; baseCcy?: string; quoteCcy?: string }[] }>(
        `${HOST}/api/v5/public/instruments?instType=SPOT`,
      );
      return marketList(
        body.data
          .filter((row) => !row.state || row.state === "live")
          .map((row) => ({ base: row.baseCcy, quote: row.quoteCcy, symbol: row.instId })),
      );
    },
    prices: async () => {
      const body = await publicJson<{ data: { instId: string; last: string }[] }>(
        `${HOST}/api/v5/market/tickers?instType=SPOT`,
      );
      return priceList(body.data.map((row) => [row.instId.replace("-", "/"), row.last]));
    },
    bars,
  },
  account: {
    ...accountKeys("okx"),
    service: "OKX",
    // A key works only at the address of the region its account is in.
    settings: { region: "www" },
    credentials: ["key", "secret", "passphrase"],
    choices: {
      field: "region",
      options: [{ value: "www", label: "Global" }, { value: "eea", label: "EEA" }, { value: "us", label: "US" }],
    },
    inputs: [
      { field: "key", testID: "key", placeholder: () => "OKX API Key" },
      { field: "secret", testID: "secret", placeholder: () => "OKX Secret Key", masked: true },
      { field: "passphrase", testID: "passphrase", placeholder: () => "OKX Passphrase", masked: true },
    ],
    tracks: ["crypto"],
    fetch: fetchAccount,
    history,
  },
};
