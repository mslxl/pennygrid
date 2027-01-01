// Public exchange spot ticker quotes for crypto trading pairs (e.g. BTC/USDT,
// ETH/BTC). Fetches the full public ticker list with zero API key and zero
// user holdings sent in the request, caches it on this device, and feeds only
// pairs relevant to the book's crypto instruments into the Rust quote cache.

import { signal } from "nsh";
import type { PairPrices } from "../adapters/adapter";
import { EXCHANGES, KEYED } from "../adapters/registry";
import { Storage } from "../data/storage";
import { cachePairQuotes, shown, today } from "../data/state";
import { keyedPrices } from "./dataKeys";

const QUOTES_KEY = "wealth.crypto.quotes";
const STALE_MS = 5 * 60 * 1000;
const PRICE_SCALE = 100_000_000;
const DOLLARS = ["USDT", "USDC", "USD"];

interface CachedPairs {
  at: number;
  /** Kept per exchange, so an account can use its own venue. */
  exchanges: Record<string, PairPrices>;
}

const cache = signal<CachedPairs | null>(null);
export const cryptoQuotesBusy = signal(false);
let inflight: Promise<boolean> | null = null;
let lastSyncedKey = "";

/** `base/quote` among one exchange's prices, directly or inverted. */
function pairIn(prices: PairPrices | undefined, base: string, quote: string): number | null {
  const direct = prices?.[`${base}/${quote}`] ?? prices?.[`${base}${quote}`];
  if (direct && direct > 0) return direct;
  const inverse = prices?.[`${quote}/${base}`] ?? prices?.[`${quote}${base}`];
  return inverse && inverse > 0 ? 1 / inverse : null;
}

/** The exchanges the book has accounts at. */
function ownExchanges(): string[] {
  const institutions = new Set(shown().accounts.map((account) => account.institution.trim().toLowerCase()));
  return EXCHANGES.map(({ id }) => id).filter((id) => institutions.has(id));
}

/** Where to look for a price, best first. */
const exchangeOrder = () => [...new Set([...ownExchanges(), ...EXCHANGES.map(({ id }) => id), ...KEYED.map(({ id }) => id)])];

/** Collects every crypto ticker referenced in the active book (instruments,
 * account display cryptos, and book-wide crypto→fiat benchmarks). */
function bookCryptoTickers(): string[] {
  const snap = shown();
  const set = new Set<string>();
  for (const inst of snap.instruments) {
    if (inst.instrumentType === "crypto" && inst.ticker) set.add(inst.ticker.toUpperCase());
  }
  for (const acc of snap.accounts) {
    if (acc.displayCrypto) set.add(acc.displayCrypto.toUpperCase());
  }
  for (const rate of snap.cryptoFiatRates) {
    if (rate.ticker) set.add(rate.ticker.toUpperCase());
  }
  return [...set].sort();
}

/** Pushes cached exchange quotes for all pairs among the book's crypto tickers
 * into Rust's device-local pair quote cache. */
export function syncCryptoPairQuotes(force = false): void {
  const stored = cache();
  if (!stored) return;
  const tickers = bookCryptoTickers();
  if (tickers.length < 2) return;
  const day = today();
  const syncKey = `${shown().bookId}:${day}:${stored.at}:${tickers.join(",")}`;
  if (!force && syncKey === lastSyncedKey) return;
  const batch: { baseTicker: string; quoteTicker: string; priceScaled: number; occurredOn: string; exchange: string }[] = [];
  const order = exchangeOrder();
  for (let i = 0; i < tickers.length; i++) {
    for (let j = i + 1; j < tickers.length; j++) {
      const a = tickers[i];
      const b = tickers[j];
      for (const exchange of order) {
        const scaled = Math.round((pairIn(stored.exchanges[exchange], a, b) ?? 0) * PRICE_SCALE);
        if (scaled > 0) batch.push({ baseTicker: a, quoteTicker: b, priceScaled: scaled, occurredOn: day, exchange });
      }
    }
  }
  lastSyncedKey = syncKey;
  if (batch.length > 0) cachePairQuotes(batch);
}

/** Whether one of the sources has the coin's price in dollars. */
const isPriced = (exchanges: Record<string, PairPrices>, ticker: string) =>
  DOLLARS.some((dollar) => ticker === dollar || Object.values(exchanges).some((prices) => pairIn(prices, ticker, dollar) !== null));

/** Refreshes the exchanges' public spot prices and syncs the pairs relevant to
 * this book into Rust. `also` are coins about to enter the book: the kept
 * prices do for them only when they are among those. */
export function refreshCryptoQuotes(force = false, also: string[] = []): Promise<boolean> {
  if (inflight) return also.length > 0 ? inflight.then(() => refreshCryptoQuotes(false, also)) : inflight;
  inflight = (async () => {
    cryptoQuotesBusy.set(true);
    try {
      if (!cache()) {
        try {
          const raw = await Storage.getItem(QUOTES_KEY);
          const parsed = raw ? (JSON.parse(raw) as CachedPairs) : null;
          if (parsed && typeof parsed.at === "number" && parsed.exchanges) cache.set(parsed);
        } catch {
          // Ignore malformed cache; fetch fresh below.
        }
      }
      const existing = cache();
      if (!force && existing && Date.now() - existing.at < STALE_MS && also.every((ticker) => isPriced(existing.exchanges, ticker))) {
        syncCryptoPairQuotes();
        return true;
      }
      const own = ownExchanges();
      const tickers = [...new Set([...bookCryptoTickers(), ...also])];
      const asked = EXCHANGES.filter(({ id, coins }) => !coins.ownAccountsOnly || own.includes(id));
      const answers = await Promise.all(
        asked.map(async ({ id, coins }) => [id, await coins.prices(tickers).catch(() => null)] as const),
      );
      const fresh = Object.fromEntries(answers.flatMap(([id, prices]) => (prices ? [[id, prices]] : [])));
      const unpriced = tickers.filter((ticker) => !isPriced(fresh, ticker));
      Object.assign(fresh, await keyedPrices(unpriced));
      if (Object.keys(fresh).length === 0) {
        if (existing) syncCryptoPairQuotes();
        return false;
      }
      const next: CachedPairs = { at: Date.now(), exchanges: { ...existing?.exchanges, ...fresh } };
      cache.set(next);
      void Storage.setItem(QUOTES_KEY, JSON.stringify(next));
      syncCryptoPairQuotes(true);
      return true;
    } finally {
      cryptoQuotesBusy.set(false);
    }
  })().finally(() => {
    // Not inside: with nothing to wait for, that would run before the assignment.
    inflight = null;
  });
  return inflight;
}

/** Default trading-pair price `base / quote`: checks book's merged pair prices
 * (manual / cached exchange / trade), then live exchange cache (including
 * inverse). Returns null if unknown. */
export function defaultPairPrice(base: string, quote: string, exchange = ""): number | null {
  const b = base.trim().toUpperCase();
  const q = quote.trim().toUpperCase();
  if (!b || !q) return null;
  if (b === q) return 1;
  const snap = shown();
  const venue = exchange.trim().toLowerCase();
  const pairFor = (left: string, right: string) => snap.pairPrices
    .filter(p => p.baseTicker === left && p.quoteTicker === right && p.priceScaled > 0)
    .sort((a, z) => {
      const rank = (item: typeof a) => item.exchange === "" ? 0 : venue && item.exchange === venue ? 1 : 2;
      return rank(a) - rank(z);
    })[0];
  const direct = pairFor(b, q);
  if (direct) return direct.priceScaled / PRICE_SCALE;
  const inv = pairFor(q, b);
  if (inv) return PRICE_SCALE / inv.priceScaled;
  const stored = cache();
  if (!stored) return null;
  for (const id of venue ? [venue] : exchangeOrder()) {
    const live = pairIn(stored.exchanges[id], b, q);
    if (live !== null) return live;
  }
  return null;
}

/** What a coin is worth in US dollars, a stablecoin of one counting as one. */
export function dollarPrice(ticker: string, exchange: string): number | null {
  if (ticker === "USDT" || ticker === "USDC") return 1;
  for (const venue of [exchange, ""]) {
    for (const dollar of DOLLARS) {
      const price = defaultPairPrice(ticker, dollar, venue);
      if (price !== null) return price;
    }
  }
  return null;
}
