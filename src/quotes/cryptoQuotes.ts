// Public exchange spot ticker quotes for crypto trading pairs (e.g. BTC/USDT,
// ETH/BTC). Fetches the full public ticker list with zero API key and zero
// user holdings sent in the request, caches it on this device, and feeds only
// pairs relevant to the book's crypto instruments into the Rust quote cache.

import { signal } from "nsh";
import { Storage } from "../data/storage";
import { cachePairQuotes, shown, today } from "../data/state";

const QUOTES_KEY = "wealth.crypto.quotes";
const OKX_URL = "https://www.okx.com/api/v5/market/tickers?instType=SPOT";
const BINANCE_URL = "https://api.binance.com/api/v3/ticker/price";
const BYBIT_URL = "https://api.bybit.com/v5/market/tickers?category=spot";
const BYBIT_INFO_URL = "https://api.bybit.com/v5/market/instruments-info?category=spot";
const COINBASE_PRODUCTS_URL = "https://api.exchange.coinbase.com/products";
const COINBASE_TICKER_URL = "https://api.exchange.coinbase.com/products";
const KRAKEN_PAIRS_URL = "https://api.kraken.com/0/public/AssetPairs";
const KRAKEN_TICKER_URL = "https://api.kraken.com/0/public/Ticker?pair=all";
const STALE_MS = 5 * 60 * 1000;
const PRICE_SCALE = 100_000_000;

interface CachedPairs {
  at: number;
  /** `BASE/QUOTE` -> price as positive number. */
  pairs: Record<string, number>;
  /** Raw Binance concatenated symbols (`BTCUSDT` -> price) for arbitrary ticker matching. */
  binance: Record<string, number>;
  /** Quotes kept per public exchange so an account can use its own venue. */
  exchanges?: Record<string, Record<string, number>>;
}

const cache = signal<CachedPairs | null>(null);
export const cryptoQuotesBusy = signal(false);
let inflight: Promise<boolean> | null = null;
let lastSyncedKey = "";

async function fetchOkx(): Promise<Record<string, number> | null> {
  try {
    const res = await fetch(OKX_URL);
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { instId?: string; last?: string }[] };
    if (!Array.isArray(body.data)) return null;
    const pairs: Record<string, number> = {};
    for (const row of body.data) {
      if (!row.instId || !row.last) continue;
      const parts = row.instId.split("-");
      if (parts.length !== 2) continue;
      const price = Number(row.last);
      if (Number.isFinite(price) && price > 0) {
        pairs[`${parts[0].toUpperCase()}/${parts[1].toUpperCase()}`] = price;
      }
    }
    return Object.keys(pairs).length > 0 ? pairs : null;
  } catch {
    return null;
  }
}

async function fetchBinance(): Promise<Record<string, number> | null> {
  try {
    const res = await fetch(BINANCE_URL);
    if (!res.ok) return null;
    const body = (await res.json()) as { symbol?: string; price?: string }[];
    if (!Array.isArray(body)) return null;
    const map: Record<string, number> = {};
    for (const row of body) {
      if (!row.symbol || !row.price) continue;
      const price = Number(row.price);
      if (Number.isFinite(price) && price > 0) map[row.symbol.toUpperCase()] = price;
    }
    return Object.keys(map).length > 0 ? map : null;
  } catch {
    return null;
  }
}

async function fetchBybit(): Promise<Record<string, number> | null> {
  try {
    const [tickerRes, infoRes] = await Promise.all([fetch(BYBIT_URL), fetch(BYBIT_INFO_URL)]);
    if (!tickerRes.ok || !infoRes.ok) return null;
    const body = (await tickerRes.json()) as {
      retCode?: number;
      result?: { list?: { symbol?: string; lastPrice?: string }[] };
    };
    const info = (await infoRes.json()) as {
      retCode?: number;
      result?: { list?: { symbol?: string; baseCoin?: string; quoteCoin?: string; status?: string }[] };
    };
    if (body.retCode !== undefined && body.retCode !== 0) return null;
    if (info.retCode !== undefined && info.retCode !== 0) return null;
    const markets = new Map<string, { base: string; quote: string }>();
    for (const row of info.result?.list ?? []) {
      if (row.status && row.status !== "Trading") continue;
      const symbol = row.symbol?.trim().toUpperCase() ?? "";
      const base = row.baseCoin?.trim().toUpperCase() ?? "";
      const quote = row.quoteCoin?.trim().toUpperCase() ?? "";
      if (symbol && base && quote) markets.set(symbol, { base, quote });
    }
    const pairs: Record<string, number> = {};
    for (const row of body.result?.list ?? []) {
      const symbol = row.symbol?.toUpperCase() ?? "";
      const price = Number(row.lastPrice);
      if (!symbol || !Number.isFinite(price) || price <= 0) continue;
      const market = markets.get(symbol);
      if (!market) continue;
      pairs[`${market.base}/${market.quote}`] = price;
    }
    return Object.keys(pairs).length > 0 ? pairs : null;
  } catch {
    return null;
  }
}

function normalizeKrakenTicker(code: string): string {
  const value = code.toUpperCase();
  const aliases: Record<string, string> = {
    XBT: "BTC",
    XXBT: "BTC",
    XDG: "DOGE",
    XXDG: "DOGE",
  };
  return aliases[value] ?? value.replace(/^X(?=[A-Z]{3,})/, "").replace(/^Z(?=[A-Z]{3,})/, "");
}

async function fetchKraken(): Promise<Record<string, number> | null> {
  try {
    const [pairsRes, tickerRes] = await Promise.all([fetch(KRAKEN_PAIRS_URL), fetch(KRAKEN_TICKER_URL)]);
    if (!pairsRes.ok || !tickerRes.ok) return null;
    const pairsBody = (await pairsRes.json()) as {
      result?: Record<string, { altname?: string; wsname?: string; base?: string; quote?: string }>;
    };
    const tickerBody = (await tickerRes.json()) as {
      result?: Record<string, { c?: string[] }>;
    };
    const pairNames = new Map<string, string>();
    for (const [key, row] of Object.entries(pairsBody.result ?? {})) {
      const pieces = row.wsname?.split("/") ?? [];
      const base = normalizeKrakenTicker(pieces[0] || row.base || "");
      const quote = normalizeKrakenTicker(pieces[1] || row.quote || "");
      if (!base || !quote) continue;
      for (const alias of [key, row.altname, row.wsname]) {
        if (alias) pairNames.set(alias.toUpperCase(), `${base}/${quote}`);
      }
    }
    const pairs: Record<string, number> = {};
    for (const [key, row] of Object.entries(tickerBody.result ?? {})) {
      const pair = pairNames.get(key.toUpperCase());
      const price = Number(row.c?.[0]);
      if (pair && Number.isFinite(price) && price > 0) pairs[pair] = price;
    }
    return Object.keys(pairs).length > 0 ? pairs : null;
  } catch {
    return null;
  }
}

async function fetchCoinbase(): Promise<Record<string, number> | null> {
  try {
    const productsRes = await fetch(COINBASE_PRODUCTS_URL);
    if (!productsRes.ok) return null;
    const products = (await productsRes.json()) as {
      id?: string;
      base_currency?: string;
      quote_currency?: string;
      status?: string;
    }[];
    if (!Array.isArray(products)) return null;
    const wanted = new Set(bookCryptoTickers());
    if (wanted.size === 0) return null;
    const candidates = products.filter((product) => {
      const base = product.base_currency?.toUpperCase() ?? "";
      const quote = product.quote_currency?.toUpperCase() ?? "";
      return (
        product.status === undefined || product.status === "online"
      ) && product.id && base && quote && (wanted.has(base) || wanted.has(quote));
    });
    const entries = await Promise.all(
      candidates.map(async (product) => {
        try {
          const response = await fetch(`${COINBASE_TICKER_URL}/${encodeURIComponent(product.id!)}/ticker`);
          if (!response.ok) return null;
          const body = (await response.json()) as { price?: string };
          const price = Number(body.price);
          if (!Number.isFinite(price) || price <= 0) return null;
          const base = product.base_currency!.toUpperCase();
          const quote = product.quote_currency!.toUpperCase();
          return [`${base}/${quote}`, price] as const;
        } catch {
          return null;
        }
      }),
    );
    const pairs: Record<string, number> = {};
    for (const entry of entries) {
      if (entry) pairs[entry[0]] = entry[1];
    }
    return Object.keys(pairs).length > 0 ? pairs : null;
  } catch {
    return null;
  }
}

/** Looks up `base/quote` directly or inverted from the live exchange cache. */
function rawExchangePair(stored: CachedPairs, base: string, quote: string, exchange = ""): number | null {
  const b = base.trim().toUpperCase();
  const q = quote.trim().toUpperCase();
  if (!b || !q) return null;
  if (b === q) return 1;
  const exchangeId = exchange.trim().toLowerCase();
  const source = exchangeId ? stored.exchanges?.[exchangeId] : undefined;
  const direct = exchangeId
    ? source?.[`${b}/${q}`] ?? source?.[`${b}${q}`]
    : stored.pairs[`${b}/${q}`] ?? stored.binance[`${b}${q}`];
  if (direct && direct > 0) return direct;
  const inv = exchangeId
    ? source?.[`${q}/${b}`] ?? source?.[`${q}${b}`]
    : stored.pairs[`${q}/${b}`] ?? stored.binance[`${q}${b}`];
  if (inv && inv > 0) return 1 / inv;
  return null;
}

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
  const preferredExchanges = [...new Set(
    shown().accounts
      .map(account => account.institution.trim().toLowerCase())
      .filter(exchange => ["binance", "okx", "coinbase", "kraken", "bybit"].includes(exchange)),
  )];
  const exchangeOrder = [...preferredExchanges, "okx", "binance", "coinbase", "kraken", "bybit"];
  const pairPrices = (base: string, quote: string): { exchange: string; price: number }[] => {
    const prices: { exchange: string; price: number }[] = [];
    for (const exchange of [...new Set(exchangeOrder)]) {
      const source = stored.exchanges?.[exchange];
      if (!source) continue;
      const direct = source[`${base}/${quote}`] ?? source[`${base}${quote}`];
      if (direct && direct > 0) {
        prices.push({ exchange, price: direct });
        continue;
      }
      const inverse = source[`${quote}/${base}`] ?? source[`${quote}${base}`];
      if (inverse && inverse > 0) prices.push({ exchange, price: 1 / inverse });
    }
    return prices;
  };
  for (let i = 0; i < tickers.length; i++) {
    for (let j = i + 1; j < tickers.length; j++) {
      const a = tickers[i];
      const b = tickers[j];
      for (const quote of pairPrices(a, b)) {
        const scaled = Math.round(quote.price * PRICE_SCALE);
        if (scaled > 0) batch.push({ baseTicker: a, quoteTicker: b, priceScaled: scaled, occurredOn: day, exchange: quote.exchange });
      }
    }
  }
  lastSyncedKey = syncKey;
  if (batch.length > 0) cachePairQuotes(batch);
}

/** Refreshes public exchange spot tickers (OKX primary, Binance fallback) and
 * syncs pairs relevant to this book into Rust. */
export function refreshCryptoQuotes(force = false): Promise<boolean> {
  if (inflight) return inflight;
  inflight = (async () => {
    cryptoQuotesBusy.set(true);
    try {
      if (!cache()) {
        try {
          const raw = await Storage.getItem(QUOTES_KEY);
          const parsed = raw ? (JSON.parse(raw) as CachedPairs) : null;
          if (parsed && typeof parsed.at === "number" && (parsed.pairs || parsed.binance)) {
            cache.set({
              at: parsed.at,
              pairs: parsed.pairs ?? {},
              binance: parsed.binance ?? {},
              exchanges: parsed.exchanges ?? {},
            });
          }
        } catch {
          // Ignore malformed cache; fetch fresh below.
        }
      }
      const existing = cache();
      if (!force && existing && Date.now() - existing.at < STALE_MS) {
        syncCryptoPairQuotes();
        return true;
      }
      const [okx, binance, bybit, kraken, coinbase] = await Promise.all([
        fetchOkx(),
        fetchBinance(),
        fetchBybit(),
        fetchKraken(),
        fetchCoinbase(),
      ]);
      if (!okx && !binance && !bybit && !kraken && !coinbase) {
        if (existing) syncCryptoPairQuotes();
        return false;
      }
      const next: CachedPairs = {
        at: Date.now(),
        pairs: {
          ...(existing?.pairs ?? {}),
          ...(okx ?? {}),
          ...(bybit ?? {}),
          ...(kraken ?? {}),
          ...(coinbase ?? {}),
        },
        binance: binance ?? existing?.binance ?? {},
        exchanges: {
          ...(existing?.exchanges ?? {}),
          okx: okx ?? existing?.exchanges?.okx ?? {},
          binance: binance ?? existing?.exchanges?.binance ?? {},
          bybit: bybit ?? existing?.exchanges?.bybit ?? {},
          kraken: kraken ?? existing?.exchanges?.kraken ?? {},
          coinbase: coinbase ?? existing?.exchanges?.coinbase ?? {},
        },
      };
      cache.set(next);
      void Storage.setItem(QUOTES_KEY, JSON.stringify(next));
      syncCryptoPairQuotes(true);
      return true;
    } finally {
      cryptoQuotesBusy.set(false);
      inflight = null;
    }
  })();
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
  if (stored) {
    const live = rawExchangePair(stored, b, q, exchange);
    if (live !== null) return live;
  }
  return null;
}
