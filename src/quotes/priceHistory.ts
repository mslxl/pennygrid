// Daily closes of the last five years, from the same public sources as the
// quotes. They stay on this device and only feed the return and price charts:
// what a holding is worth now never comes from here.

import { signal } from "nsh";
import type { Instrument, Snapshot } from "wealth-native";
import { exchangeBars, yahooCoin } from "./cryptoCandles";
import { convertUnitPrice, isCnOpenFund, yahooMoney, yahooSymbol, type ListedAsset } from "./marketQuotes";
import { cachePriceHistory, shown, today } from "../data/state";
import { Storage } from "../data/storage";

const HISTORY_PREFIX = "wealth.market.history.";
const YEARS = 5;
const RETRY_MS = 60 * 60 * 1000;
const DAY_MS = 86_400_000;

interface StoredHistory {
  /** The day it was fetched. */
  on: string;
  currency: string;
  /** Days since 1970-01-01, oldest first. */
  days: number[];
  /** The close of each day, adjusted for later splits. */
  prices: number[];
}

type Closes = Omit<StoredHistory, "on">;

export const historyBusy = signal(false);
const kept = new Map<string, StoredHistory | null>();
const failedAt = new Map<string, number>();
/** What the open books already have, as `book:instrument` → fetch day. */
const pushed = new Map<string, string>();
let queue: Promise<void> = Promise.resolve();
let waiting = 0;

/** Where an asset's prices come from, `yahoo:<symbol>`, `cnfund:<code>` or
 * `crypto:<code>`;
 * null when no public source is known to have them. */
export function marketSource(item: ListedAsset): string | null {
  if (item.instrumentType === "crypto") {
    const ticker = item.ticker.trim().toUpperCase();
    return ticker ? `crypto:${ticker}` : null;
  }
  if (isCnOpenFund(item)) return `cnfund:${item.ticker.trim()}`;
  const symbol = yahooSymbol(item);
  return symbol ? `yahoo:${symbol}` : null;
}

async function fetchYahooHistory(symbol: string): Promise<Closes | null> {
  const res = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${YEARS}y&interval=1d`,
  );
  if (!res.ok) return null;
  const body = (await res.json()) as {
    chart?: {
      result?: {
        meta?: { currency?: string; gmtoffset?: number };
        timestamp?: number[];
        indicators?: { quote?: { close?: (number | null)[] }[] };
      }[];
    };
  };
  const result = body.chart?.result?.[0];
  const closes = result?.indicators?.quote?.[0]?.close;
  if (!result?.timestamp || !closes) return null;
  const { currency, unit } = yahooMoney(result.meta?.currency);
  const out: Closes = { currency, days: [], prices: [] };
  result.timestamp.forEach((seconds, index) => {
    const close = closes[index];
    if (typeof close !== "number" || !(close > 0)) return;
    out.days.push(Math.floor((seconds + (result.meta?.gmtoffset ?? 0)) / 86_400));
    out.prices.push(close / unit);
  });
  return out;
}

/** A mainland fund's published net values, its share conversions adjusted
 * for like a split. */
export async function fetchCnFundHistory(code: string): Promise<Closes | null> {
  const res = await fetch(`https://fund.eastmoney.com/pingzhongdata/${encodeURIComponent(code)}.js`);
  if (!res.ok) return null;
  const match = (await res.text()).match(/Data_netWorthTrend\s*=\s*(\[.*?\]);/s);
  if (!match) return null;
  const rows = JSON.parse(match[1]) as {
    x: number;
    y: number;
    equityReturn?: number | null;
    unitMoney?: string;
  }[];
  const oldest = Date.now() / DAY_MS - YEARS * 366;
  const out: Closes = { currency: "CNY", days: [], prices: [] };
  let factor = 1;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    // Midnight in Beijing.
    const day = Math.floor((row.x + 8 * 3_600_000) / DAY_MS);
    if (day < oldest) break;
    if (!(row.y > 0)) continue;
    out.days.push(day);
    out.prices.push(row.y / factor);
    // A conversion comes without its ratio; the day's own return tells it.
    if (index > 0 && row.unitMoney?.includes("折算") && typeof row.equityReturn === "number") {
      const ratio = (rows[index - 1].y * (1 + row.equityReturn / 100)) / row.y;
      if (ratio > 0) factor *= ratio;
    }
  }
  out.days.reverse();
  out.prices.reverse();
  return out;
}

/** A coin's closes, from the exchanges or, for the coins it is right about,
 * from Yahoo. A USDT counts as a dollar. */
async function fetchCryptoHistory(ticker: string): Promise<Closes | null> {
  const bars = await exchangeBars(ticker, "1d", YEARS * 366);
  if (bars) {
    return { currency: "USD", days: bars.map((bar) => Math.floor(bar.at / DAY_MS)), prices: bars.map((bar) => bar.close) };
  }
  const symbol = yahooCoin(ticker);
  return symbol ? fetchYahooHistory(symbol) : null;
}

async function historyOf(key: string, refresh: boolean): Promise<StoredHistory | null> {
  if (!kept.has(key)) {
    try {
      const raw = await Storage.getItem(HISTORY_PREFIX + key);
      kept.set(key, raw ? (JSON.parse(raw) as StoredHistory) : null);
    } catch {
      kept.set(key, null);
    }
  }
  const stored = kept.get(key) ?? null;
  if (stored && (!refresh || stored.on === today())) return stored;
  if (Date.now() - (failedAt.get(key) ?? 0) < RETRY_MS) return stored;
  try {
    const separator = key.indexOf(":");
    const code = key.slice(separator + 1);
    const closes = key.startsWith("cnfund:")
      ? await fetchCnFundHistory(code)
      : key.startsWith("crypto:") ? await fetchCryptoHistory(code) : await fetchYahooHistory(code);
    if (closes && closes.days.length > 0) {
      const next = { on: today(), ...closes };
      kept.set(key, next);
      void Storage.setItem(HISTORY_PREFIX + key, JSON.stringify(next));
      return next;
    }
  } catch {
    // Offline, or an answer it cannot read: what is kept stays.
  }
  failedAt.set(key, Date.now());
  return stored;
}

/** What one unit of `code` (`fiat:CNY`, `coin:BTC`) was worth in US dollars,
 * day by day and oldest first; null when no source tells. */
export async function dollarHistory(code: string): Promise<[string, number][] | null> {
  const [type, unit] = code.split(":");
  const history = await historyOf(type === "coin" ? `crypto:${unit}` : `yahoo:${unit}USD=X`, true);
  if (!history || history.currency !== "USD") return null;
  return history.days.map((day, index) => [new Date(day * DAY_MS).toISOString().slice(0, 10), history.prices[index]]);
}

async function load(items: Instrument[]): Promise<void> {
  const bookId = shown().bookId;
  const held = new Set(shown().holdings.map((holding) => holding.instrumentId));
  const batch: { instrumentId: string; currency: string; days: string[]; pricesScaled: number[]; on: string }[] = [];
  for (const item of items) {
    const key = marketSource(item);
    if (!key) continue;
    const traded = shown().transactions.some((tx) => tx.instrumentId === item.id);
    // A closed position's past does not change any more.
    const history = await historyOf(key, held.has(item.id) || !traded);
    if (!history || pushed.get(`${bookId}:${item.id}`) === history.on) continue;
    // One rate for the whole path: the return is the asset's own.
    const million = convertUnitPrice(1_000_000, history.currency, item);
    if (!million) continue;
    const now = today();
    const days = history.days.map((day) => new Date(day * DAY_MS).toISOString().slice(0, 10));
    // Today is the live quote's: the source's last row may still be moving.
    const count = days.findIndex((day) => day >= now);
    const end = count < 0 ? days.length : count;
    batch.push({
      instrumentId: item.id,
      currency: item.instrumentType === "crypto" ? shown().baseCurrency : item.currency,
      days: days.slice(0, end),
      pricesScaled: history.prices.slice(0, end).map((price) => Math.round((price * million) / 1_000_000)),
      on: history.on,
    });
  }
  // The user may have opened another book meanwhile.
  if (batch.length === 0 || shown().bookId !== bookId) return;
  for (const entry of batch) pushed.set(`${bookId}:${entry.instrumentId}`, entry.on);
  cachePriceHistory(batch);
}

/** Loads the closes of `items` that are not loaded yet, one after another. */
export function loadPriceHistory(items: Instrument[]): Promise<void> {
  waiting += 1;
  historyBusy.set(true);
  queue = queue
    .then(() => load(items))
    .catch(() => undefined)
    .finally(() => {
      waiting -= 1;
      if (waiting === 0) historyBusy.set(false);
    });
  return queue;
}

/** The instruments the return charts need: every one ever held, and the benchmark. */
export function returnInstruments(book: Snapshot): Instrument[] {
  const ids = new Set(book.holdings.map((holding) => holding.instrumentId));
  for (const tx of book.transactions) if (tx.instrumentId) ids.add(tx.instrumentId);
  if (book.benchmarkInstrumentId) ids.add(book.benchmarkInstrumentId);
  return book.instruments.filter((item) => ids.has(item.id));
}
