// Candles for looking at the market: any listed asset, in the book or not.
// They come from the same public sources as the quotes, stay in memory and
// never enter the ledger or a return.

import type { Instrument } from "wealth-native";
import { BAR_MS, type CandleInterval, type CandleSeries } from "../adapters/adapter";
import { listedById, marketSource } from "../adapters/registry";
import { yahooCoin, YAHOO } from "../adapters/yahoo";
import { exchangeBars } from "./cryptoCandles";

export type { Candle, CandleInterval, CandleSeries } from "../adapters/adapter";

/** What it takes to find an asset's prices. */
export type MarketAsset = Pick<Instrument, "ticker" | "name" | "instrumentType" | "mic" | "currency">;

/** How many candles of a coin, which trades around the clock. */
const COIN_BARS: Record<CandleInterval, number> = { "5m": 900, "60m": 900, "1d": 730, "1wk": 520, "1mo": 120 };
export const CANDLE_INTERVALS = Object.keys(COIN_BARS) as CandleInterval[];

const FRESH_MS = 50_000;
const kept = new Map<string, { at: number; series: CandleSeries }>();

async function fetchCoin(ticker: string, interval: CandleInterval): Promise<CandleSeries | null> {
  const bars = await exchangeBars(ticker, interval, COIN_BARS[interval]);
  if (!bars) {
    const symbol = yahooCoin(ticker);
    return symbol ? YAHOO.listed.candles(symbol, interval) : null;
  }
  const intraday = BAR_MS[interval] < BAR_MS["1d"];
  return {
    currency: "USDT",
    flat: false,
    candles: bars.map(({ at, ...bar }) => {
      const time = intraday ? localTime(at) : new Date(at).toISOString().slice(0, 10);
      return { at: time, ...bar };
    }),
  };
}

/** `YYYY-MM-DD HH:MM` here: a coin has no exchange whose clock to go by. */
function localTime(at: number): string {
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16).replace("T", " ");
}

/** The candles of `asset`, oldest first; null when no source has them or it
 * cannot be reached. Asked again within a minute, it answers from memory. */
export async function loadCandles(asset: MarketAsset, interval: CandleInterval): Promise<CandleSeries | null> {
  const source = marketSource(asset);
  if (!source) return null;
  const key = `${source}|${interval}`;
  const have = kept.get(key);
  if (have && Date.now() - have.at < FRESH_MS) return have.series;
  const code = source.slice(source.indexOf(":") + 1);
  try {
    const [id] = source.split(":");
    const series = id === "crypto"
      ? await fetchCoin(code, interval)
      : await listedById(id)?.candles(code, interval);
    if (series) kept.set(key, { at: Date.now(), series });
    return series ?? have?.series ?? null;
  } catch {
    return have?.series ?? null;
  }
}
