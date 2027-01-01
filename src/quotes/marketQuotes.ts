// Public, zero-auth market quote sync for stocks, ETFs, mutual funds and
// precious metals. Quotes stay in the device-local cache (never written to the
// shared Book); a manual price on the same day always takes precedence.

import { signal } from "nsh";
import type { Instrument } from "wealth-native";
import { convertCode } from "../accounts/accountCurrencies";
import { cryptoQuotesBusy, refreshCryptoQuotes } from "./cryptoQuotes";
import type { MarketQuote } from "../adapters/adapter";
import { listedSource } from "../adapters/registry";
import { keyedQuote } from "./dataKeys";
import { Storage } from "../data/storage";
import { cacheQuotes, shown } from "../data/state";

const MARKET_KEY = "wealth.market.quotes";
const STALE_MS = 15 * 60 * 1000;
const PRICE_SCALE = 100_000_000;
const GRAMS_PER_TROY_OZ = 31.1034768;

const marketCache = signal<Record<string, MarketQuote>>({});
export const marketQuotesBusy = signal(false);
let loaded = false;
let inflight: Promise<boolean> | null = null;
let lastSyncedKey = "";

export const anyQuotesBusy = () => marketQuotesBusy() || cryptoQuotesBusy();

/** A price per unit scaled by 1e8, in the currency the instrument is valued in. */
export function convertUnitPrice(amount: number, fromCurrency: string, item: Instrument): number | null {
  const target = item.instrumentType === "crypto" ? shown().baseCurrency : item.currency;
  let price = amount;
  if (item.instrumentType === "metal_g") price /= GRAMS_PER_TROY_OZ;
  if (fromCurrency === target) return Math.round(price * PRICE_SCALE);
  // Convert 10_000 minor units to preserve precision across currency scales.
  const scaled = Math.round(price * 10 ** 4);
  const converted = convertCode(scaled, fromCurrency, target);
  if (!converted) return null;
  const fromScale = shown().currencies.find(c => c.code === fromCurrency)?.scale ?? 2;
  const toScale = item.scale;
  const ratio = (converted.minor / 10 ** toScale) / (scaled / 10 ** fromScale);
  return Math.round(price * ratio * PRICE_SCALE);
}

/** Pushes cached public quotes for the active book's non-crypto instruments into Rust. */
export function syncMarketQuotes(force = false): void {
  const cached = marketCache();
  const batch: { instrumentId: string; priceScaled: number; currency: string; occurredOn: string }[] = [];
  for (const item of shown().instruments) {
    if (item.instrumentType === "crypto") continue;
    const quote = cached[listedSource(item)?.key ?? ""];
    if (!quote) continue;
    if (quote.previousClose !== null && quote.previousDay < quote.day) {
      const prevScaled = convertUnitPrice(quote.previousClose, quote.currency, item);
      if (prevScaled && prevScaled > 0) {
        batch.push({
          instrumentId: item.id,
          priceScaled: prevScaled,
          currency: item.currency,
          occurredOn: quote.previousDay,
        });
      }
    }
    const scaled = convertUnitPrice(quote.price, quote.currency, item);
    if (scaled && scaled > 0) {
      batch.push({
        instrumentId: item.id,
        priceScaled: scaled,
        currency: item.currency,
        occurredOn: quote.day,
      });
    }
  }
  const syncKey = `${shown().bookId}:${batch.map(b => `${b.instrumentId}:${b.occurredOn}:${b.priceScaled}`).join(",")}`;
  if (!force && syncKey === lastSyncedKey) return;
  lastSyncedKey = syncKey;
  if (batch.length > 0) cacheQuotes(batch);
}

/** Refreshes public quotes for held stocks, ETFs, mutual funds and metals. */
export function refreshMarketQuotes(force = false): Promise<boolean> {
  if (inflight) return inflight;
  inflight = (async () => {
    marketQuotesBusy.set(true);
    try {
      if (!loaded) {
        loaded = true;
        try {
          const raw = await Storage.getItem(MARKET_KEY);
          if (raw) marketCache.set(JSON.parse(raw) as Record<string, MarketQuote>);
        } catch {
          // Ignore broken cache.
        }
      }
      const heldIds = new Set(shown().holdings.map(h => h.instrumentId));
      const targets = shown().instruments.filter(
        item => item.instrumentType !== "crypto" && (heldIds.size === 0 || heldIds.has(item.id)),
      );
      if (targets.length === 0) return false;
      const now = Date.now();
      const next = { ...marketCache() };
      const fetchedKeys = new Set<string>();
      let updated = false;
      await Promise.all(
        targets.map(async (item) => {
          const source = listedSource(item);
          if (!source) return;
          const { key, symbol, listed } = source;
          if (fetchedKeys.has(key)) return;
          fetchedKeys.add(key);
          const kept = next[key];
          if (!force && kept && now - kept.at < STALE_MS) return;
          const fresh = (await listed.quote(symbol).catch(() => null)) ?? (await keyedQuote(key));
          if (fresh) {
            next[key] = fresh;
            updated = true;
          }
        }),
      );
      if (updated) {
        marketCache.set(next);
        void Storage.setItem(MARKET_KEY, JSON.stringify(next));
      }
      syncMarketQuotes(updated);
      return updated;
    } finally {
      marketQuotesBusy.set(false);
    }
  })().finally(() => {
    // Not inside: with nothing to wait for, that would run before the assignment.
    inflight = null;
  });
  return inflight;
}

/** Refreshes all public quotes (crypto exchange pairs + stocks/ETFs/funds/metals). */
export async function refreshAllQuotes(force = false): Promise<boolean> {
  const [crypto, market] = await Promise.all([
    refreshCryptoQuotes(force),
    refreshMarketQuotes(force),
  ]);
  return crypto || market;
}
