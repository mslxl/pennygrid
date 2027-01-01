// Binance: spot markets, prices and candles, and the spot wallet of an account
// with the user's own API key.

import { accountKeys, type Adapter, type BrokerFields, type CandleInterval, type CryptoBar } from "./adapter";
import { coinAccount, marketList, priceList, toBar } from "./coins";
import { amountOf, brokerFetch, listOf, publicJson, readJson } from "./http";
import { hmac, toHex, utf8 } from "./signing";

const API = "https://api.binance.com/api/v3";
const BARS: Record<CandleInterval, string> = { "5m": "5m", "60m": "1h", "1d": "1d", "1wk": "1w", "1mo": "1M" };

async function bars(ticker: string, interval: CandleInterval, count: number): Promise<CryptoBar[]> {
  const out: CryptoBar[] = [];
  while (out.length < count) {
    const last = out[out.length - 1];
    const rows = await publicJson<(string | number)[][]>(
      `${API}/klines?symbol=${encodeURIComponent(ticker)}USDT&interval=${BARS[interval]}&limit=1000${last ? `&endTime=${last.at - 1}` : ""}`,
    );
    out.push(...rows.map(toBar).reverse());
    if (rows.length < 1000) break;
  }
  return out;
}

/** Savings that can be taken out any time sit in the spot wallet as `LDBTC`. */
const coinOf = (asset: string) => (/^LD[A-Z0-9]{3,}$/.test(asset) ? asset.slice(2) : asset);

async function fetchAccount(fields: BrokerFields) {
  const query = `omitZeroBalances=true&recvWindow=20000&timestamp=${Date.now()}`;
  const signature = toHex(await hmac("SHA-256", utf8(fields.secret), utf8(query)));
  const body = await readJson<{ balances?: unknown }>(
    await brokerFetch(`${API}/account?${query}&signature=${signature}`, { "X-MBX-APIKEY": fields.key }),
  );
  return coinAccount(
    listOf<{ asset: string; free: string; locked: string }>(body.balances).map((item) => ({
      code: coinOf(item.asset),
      amount: amountOf(item.free) + amountOf(item.locked),
    })),
  );
}

export const BINANCE: Adapter = {
  id: "binance",
  name: "Binance",
  coins: {
    markets: async () => {
      const body = await publicJson<{ symbols: { status?: string; baseAsset?: string; quoteAsset?: string }[] }>(
        `${API}/exchangeInfo?permissions=SPOT`,
      );
      return marketList(
        body.symbols
          .filter((row) => !row.status || row.status === "TRADING")
          .map((row) => ({ base: row.baseAsset, quote: row.quoteAsset, symbol: `${row.baseAsset}${row.quoteAsset}` })),
      );
    },
    prices: async () => {
      const rows = await publicJson<{ symbol: string; price: string }[]>(`${API}/ticker/price`);
      return priceList(rows.map((row) => [row.symbol, row.price]));
    },
    bars,
  },
  account: {
    ...accountKeys("binance"),
    service: "Binance",
    settings: {},
    credentials: ["key", "secret"],
    inputs: [
      { field: "key", testID: "key", placeholder: () => "Binance API Key" },
      { field: "secret", testID: "secret", placeholder: () => "Binance Secret Key", masked: true },
    ],
    tracks: ["crypto"],
    fetch: fetchAccount,
  },
};
