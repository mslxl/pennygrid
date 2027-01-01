// OKX: spot markets, prices and candles, and the trading and funding accounts
// with the user's own API key.

import { accountKeys, type Adapter, type BrokerFields, type CandleInterval, type CryptoBar } from "./adapter";
import { coinAccount, marketList, priceList, toBar } from "./coins";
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
  return coinAccount([
    // The equity without what open positions stand to win or lose.
    ...listOf<{ ccy: string; eq: string; upl?: string }>(trading?.details).map((item) => ({
      code: item.ccy,
      amount: amountOf(item.eq) - amountOrZero(item.upl),
    })),
    ...funding.map((item) => ({ code: item.ccy, amount: amountOf(item.bal) })),
  ]);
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
  },
};
