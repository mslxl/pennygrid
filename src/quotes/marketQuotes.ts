// Public, zero-auth market quote sync for stocks, ETFs, mutual funds and
// precious metals. Quotes stay in the device-local cache (never written to the
// shared Book); a manual price on the same day always takes precedence.

import { signal } from "nsh";
import type { Instrument } from "wealth-native";
import { convertCode } from "../accounts/accountCurrencies";
import { cryptoQuotesBusy, refreshCryptoQuotes } from "./cryptoQuotes";
import { inferInstrumentCurrency } from "../accounts/institutions";
import { Storage } from "../data/storage";
import { cacheQuotes, shown, today } from "../data/state";

const MARKET_KEY = "wealth.market.quotes";
const STALE_MS = 15 * 60 * 1000;
const PRICE_SCALE = 100_000_000;
const GRAMS_PER_TROY_OZ = 31.1034768;

interface StoredMarketQuote {
  at: number;
  price: number;
  previousClose: number | null;
  currency: string;
  day: string;
  previousDay: string;
}

const marketCache = signal<Record<string, StoredMarketQuote>>({});
export const marketQuotesBusy = signal(false);
let loaded = false;
let inflight: Promise<boolean> | null = null;
let lastSyncedKey = "";

export const anyQuotesBusy = () => marketQuotesBusy() || cryptoQuotesBusy();

function previousDayOf(day: string): string {
  const parts = day.split("-").map(Number);
  if (parts.length !== 3) return day;
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - 1));
  return date.toISOString().slice(0, 10);
}

/** What tells one listing from another. */
export type ListedAsset = Pick<Instrument, "ticker" | "instrumentType" | "mic" | "currency">;

export function isCnOpenFund(item: ListedAsset): boolean {
  return item.instrumentType === "fund" && item.currency === "CNY" && /^\d{6}$/.test(item.ticker.trim());
}

/** Maps an instrument to a Yahoo Finance v8 chart symbol, or null when
 * unsupported (options, bonds, an exchange not known here). */
export function yahooSymbol(item: ListedAsset): string | null {
  const ticker = item.ticker.trim().toUpperCase();
  if (!ticker) return null;
  if (item.instrumentType === "metal_oz" || item.instrumentType === "metal_g") {
    if (["XAU", "AU", "GOLD", "AU9999"].includes(ticker)) return "GC=F";
    if (["XAG", "AG", "SILVER", "AG9999"].includes(ticker)) return "SI=F";
    if (["XPT", "PLATINUM"].includes(ticker)) return "PL=F";
    if (["XPD", "PALLADIUM"].includes(ticker)) return "PA=F";
    return null;
  }
  if (!["stock", "etf", "fund"].includes(item.instrumentType)) return null;
  const mic = item.mic.trim().toUpperCase();
  if (mic === "XSHG" || (!mic && item.currency === "CNY" && /^[56]\d{5}$/.test(ticker))) return `${ticker}.SS`;
  if (mic === "XSHE" || (!mic && item.currency === "CNY" && /^[013]\d{5}$/.test(ticker))) return `${ticker}.SZ`;
  if (mic === "XHKG" || (!mic && item.currency === "HKD" && /^\d{1,5}$/.test(ticker))) {
    return `${ticker.replace(/^0+/, "").padStart(4, "0")}.HK`;
  }
  const suffixes: Record<string, string> = {
    XLON: ".L",
    XTKS: ".T",
    XTSE: ".TO",
    XASX: ".AX",
    XETR: ".DE",
    XPAR: ".PA",
    XAMS: ".AS",
    XMIL: ".MI",
    XSES: ".SI",
  };
  if (mic in suffixes) return `${ticker}${suffixes[mic]}`;
  // A bare symbol is a US listing to Yahoo. On an exchange not known here it
  // would bring another company's price: that one is left to a manual price.
  const currency = mic ? inferInstrumentCurrency(mic, item.instrumentType, "") : item.currency;
  return currency === "USD" ? ticker.replace(".", "-") : null;
}

/** Yahoo prices some exchanges in a hundredth of the currency (`GBp`, pence). */
export function yahooMoney(code: string | undefined): { currency: string; unit: number } {
  const hundredths: Record<string, string> = { GBp: "GBP", ZAc: "ZAR", ILA: "ILS" };
  if (code && code in hundredths) return { currency: hundredths[code], unit: 100 };
  return { currency: (code ?? "USD").toUpperCase(), unit: 1 };
}

async function fetchCnFund(code: string): Promise<StoredMarketQuote | null> {
  try {
    const res = await fetch(`https://fundgz.1234567.com.cn/js/${encodeURIComponent(code)}.js`);
    if (!res.ok) return null;
    const text = await res.text();
    const match = text.match(/jsonpgz\((.*)\)\s*;?\s*$/s);
    if (!match) return null;
    const body = JSON.parse(match[1]) as {
      jzrq?: string;
      dwjz?: string;
      gsz?: string;
      gztime?: string;
    };
    const nav = Number(body.dwjz);
    if (!Number.isFinite(nav) || nav <= 0) return null;
    const navDay = body.jzrq && /^\d{4}-\d{2}-\d{2}$/.test(body.jzrq) ? body.jzrq : today();
    const est = Number(body.gsz);
    const estDay = body.gztime?.slice(0, 10) ?? "";
    if (Number.isFinite(est) && est > 0 && /^\d{4}-\d{2}-\d{2}$/.test(estDay) && estDay > navDay) {
      return {
        at: Date.now(),
        price: est,
        previousClose: nav,
        currency: "CNY",
        day: estDay,
        previousDay: navDay,
      };
    }
    return {
      at: Date.now(),
      price: nav,
      previousClose: null,
      currency: "CNY",
      day: navDay,
      previousDay: previousDayOf(navDay),
    };
  } catch {
    return null;
  }
}

async function fetchYahoo(symbol: string): Promise<StoredMarketQuote | null> {
  try {
    const res = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`,
    );
    if (!res.ok) return null;
    const body = (await res.json()) as {
      chart?: {
        result?: {
          meta?: {
            currency?: string;
            regularMarketPrice?: number;
            chartPreviousClose?: number;
            previousClose?: number;
          };
        }[];
      };
    };
    const meta = body.chart?.result?.[0]?.meta;
    if (!meta || typeof meta.regularMarketPrice !== "number" || !Number.isFinite(meta.regularMarketPrice) || meta.regularMarketPrice <= 0) {
      return null;
    }
    const prev = meta.previousClose ?? meta.chartPreviousClose ?? null;
    const day = today();
    const { currency, unit } = yahooMoney(meta.currency);
    return {
      at: Date.now(),
      price: meta.regularMarketPrice / unit,
      previousClose: typeof prev === "number" && Number.isFinite(prev) && prev > 0 ? prev / unit : null,
      currency,
      day,
      previousDay: previousDayOf(day),
    };
  } catch {
    return null;
  }
}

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
    const key = isCnOpenFund(item) ? `cnfund:${item.ticker.trim()}` : (() => {
      const sym = yahooSymbol(item);
      return sym ? `yahoo:${sym}` : "";
    })();
    if (!key) continue;
    const quote = cached[key];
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
          if (raw) marketCache.set(JSON.parse(raw) as Record<string, StoredMarketQuote>);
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
          const cn = isCnOpenFund(item);
          const sym = cn ? item.ticker.trim() : yahooSymbol(item);
          if (!sym) return;
          const key = cn ? `cnfund:${sym}` : `yahoo:${sym}`;
          if (fetchedKeys.has(key)) return;
          fetchedKeys.add(key);
          const kept = next[key];
          if (!force && kept && now - kept.at < STALE_MS) return;
          const fresh = cn ? await fetchCnFund(sym) : await fetchYahoo(sym);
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
      inflight = null;
    }
  })();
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
