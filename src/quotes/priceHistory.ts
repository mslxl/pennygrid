// Daily closes of the last five years, from the same public sources as the
// quotes. They stay on this device and only feed the return and price charts:
// what a holding is worth now never comes from here.

import { signal } from "nsh";
import type { Instrument, Snapshot } from "wealth-native";
import type { Closes } from "../adapters/adapter";
import { listedById, marketSource } from "../adapters/registry";
import { yahooCoin, YAHOO } from "../adapters/yahoo";
import { exchangeBars } from "./cryptoCandles";
import { keyedHistory } from "./dataKeys";
import { convertUnitPrice } from "./marketQuotes";
import { cachePriceHistory, shown, today } from "../data/state";
import { Storage } from "../data/storage";

const HISTORY_PREFIX = "wealth.market.history.";
const YEARS = 5;
const RETRY_MS = 60 * 60 * 1000;
const DAY_MS = 86_400_000;

interface StoredHistory extends Closes {
  /** The day it was fetched. */
  on: string;
}

export const historyBusy = signal(false);
const kept = new Map<string, StoredHistory | null>();
const failedAt = new Map<string, number>();
/** What the open books already have, as `book:instrument` → fetch day. */
const pushed = new Map<string, string>();
let queue: Promise<void> = Promise.resolve();
let waiting = 0;

/** A coin's closes, from the exchanges or, for the coins it is right about,
 * from Yahoo. A USDT counts as a dollar. */
async function fetchCryptoHistory(ticker: string): Promise<Closes | null> {
  const bars = await exchangeBars(ticker, "1d", YEARS * 366);
  if (bars) {
    return { currency: "USD", days: bars.map((bar) => Math.floor(bar.at / DAY_MS)), prices: bars.map((bar) => bar.close) };
  }
  const symbol = yahooCoin(ticker);
  return symbol ? YAHOO.listed.history(symbol, YEARS) : null;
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
    const fetched = key.startsWith("crypto:")
      ? fetchCryptoHistory(code)
      : listedById(key.slice(0, separator))?.history(code, YEARS);
    const closes = (await fetched?.catch(() => null)) ?? (await keyedHistory(key, YEARS));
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
