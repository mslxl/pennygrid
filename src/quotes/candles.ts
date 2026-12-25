// Candles for looking at the market: any listed asset, in the book or not.
// They come from the same public sources as the quotes, stay in memory and
// never enter the ledger or a return.

import type { Instrument } from "wealth-native";
import { fetchCnFundHistory, marketSource } from "./priceHistory";
import { yahooMoney } from "./marketQuotes";

/** What it takes to find an asset's prices. */
export type MarketAsset = Pick<Instrument, "ticker" | "name" | "instrumentType" | "mic" | "currency">;

export interface Candle {
  /** When it began at the exchange: `YYYY-MM-DD`, with ` HH:MM` within a day. */
  at: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CandleSeries {
  currency: string;
  candles: Candle[];
  /** One published value a day (a mainland fund), so nothing to draw a body of. */
  flat: boolean;
}

/** How far back each interval goes. The source answers a longer request with
 * wider candles than asked for. */
const INTERVALS = {
  "5m": { range: "5d", seconds: 300 },
  "60m": { range: "3mo", seconds: 3_600 },
  "1d": { range: "2y", seconds: 86_400 },
  "1wk": { range: "10y", seconds: 7 * 86_400 },
  "1mo": { range: "10y", seconds: 28 * 86_400 },
};
export type CandleInterval = keyof typeof INTERVALS;
export const CANDLE_INTERVALS = Object.keys(INTERVALS) as CandleInterval[];

const FRESH_MS = 50_000;
const kept = new Map<string, { at: number; series: CandleSeries }>();

async function fetchYahooCandles(symbol: string, interval: CandleInterval): Promise<CandleSeries | null> {
  const { range, seconds: length } = INTERVALS[interval];
  const res = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`,
  );
  if (!res.ok) return null;
  const body = (await res.json()) as {
    chart?: {
      result?: {
        meta?: { currency?: string; gmtoffset?: number };
        timestamp?: number[];
        indicators?: { quote?: Partial<Record<"open" | "high" | "low" | "close" | "volume", (number | null)[]>>[] };
      }[];
    };
  };
  const result = body.chart?.result?.[0];
  const quote = result?.indicators?.quote?.[0];
  if (!result?.timestamp || !quote) return null;
  const { currency, unit } = yahooMoney(result.meta?.currency);
  const intraday = length < 86_400;
  // The offset is today's. Longer candles begin at midnight, which the other
  // half of the year's clock would move to the day before: aim at the morning.
  const shift = (result.meta?.gmtoffset ?? 0) + (intraday ? 0 : 6 * 3_600);
  const candles: Candle[] = [];
  let begunAt = 0;
  result.timestamp.forEach((seconds, index) => {
    const [open, high, low, close] = [quote.open, quote.high, quote.low, quote.close].map((list) => list?.[index]);
    if (!(typeof open === "number" && typeof high === "number" && typeof low === "number" && typeof close === "number")) return;
    if (!(low > 0)) return;
    const volume = quote.volume?.[index] ?? 0;
    const last = candles[candles.length - 1];
    // The latest price comes as a row of its own; it belongs to the candle
    // that is still open.
    if (last && seconds - begunAt < length) {
      last.high = Math.max(last.high, high / unit);
      last.low = Math.min(last.low, low / unit);
      last.close = close / unit;
      last.volume = Math.max(last.volume, volume);
      return;
    }
    begunAt = seconds;
    const at = new Date((seconds + shift) * 1000).toISOString();
    candles.push({
      at: intraday ? `${at.slice(0, 10)} ${at.slice(11, 16)}` : at.slice(0, 10),
      open: open / unit,
      high: high / unit,
      low: low / unit,
      close: close / unit,
      volume,
    });
  });
  return candles.length > 0 ? { currency, candles, flat: false } : null;
}

async function fetchFund(code: string): Promise<CandleSeries | null> {
  const closes = await fetchCnFundHistory(code);
  if (!closes || closes.days.length === 0) return null;
  return {
    currency: closes.currency,
    flat: true,
    candles: closes.days.map((day, index) => {
      const value = closes.prices[index];
      return { at: new Date(day * 86_400_000).toISOString().slice(0, 10), open: value, high: value, low: value, close: value, volume: 0 };
    }),
  };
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
    const series = source.startsWith("cnfund:") ? await fetchFund(code) : await fetchYahooCandles(code, interval);
    if (series) kept.set(key, { at: Date.now(), series });
    return series ?? have?.series ?? null;
  } catch {
    return have?.series ?? null;
  }
}
