// Exchange rates for estimates: the book's own rates first, then the day's
// market rates from open.er-api.com. The request is always the same one (the
// rates against USD), so it tells the service nothing about the book; the
// answer is kept on the device and refreshed twice a day at most.

import { signal } from "nsh";
import { Storage } from "../data/storage";
import type { FxRate } from "wealth-native";
import { convertMinor } from "../analytics/reports";
import { applyPayload, canWrite, shown, today } from "../data/state";

const LIVE_KEY = "wealth.fx.live";
const LIVE_URL = "https://open.er-api.com/v6/latest/USD";
const STALE_MS = 12 * 60 * 60 * 1000;

interface LiveRates {
  /** When they were fetched, in ms. */
  at: number;
  /** Units of each currency per US dollar. */
  rates: Record<string, number>;
}

const live = signal<LiveRates | null>(null);
let loading: Promise<void> | null = null;

/** Reads the kept rates, and fetches the day's when they are old. A failed
 * request leaves what was there. */
export function refreshLiveRates(): Promise<void> {
  if (loading) return loading;
  loading = (async () => {
    if (!live()) {
      try {
        const stored = JSON.parse((await Storage.getItem(LIVE_KEY)) ?? "null") as LiveRates | null;
        if (stored && typeof stored.at === "number" && stored.rates) live.set(stored);
      } catch {
        // A broken value is fetched again.
      }
    }
    const kept = live();
    if (kept && Date.now() - kept.at < STALE_MS) return;
    try {
      const response = await fetch(LIVE_URL);
      if (!response.ok) return;
      const body = (await response.json()) as { result?: string; rates?: Record<string, number> };
      if (body.result !== "success" || !body.rates) return;
      const next = { at: Date.now(), rates: body.rates };
      live.set(next);
      void Storage.setItem(LIVE_KEY, JSON.stringify(next));
    } catch {
      // Offline: the book's rates, or the user's own amount.
    }
  })().finally(() => {
    loading = null;
  });
  return loading;
}

/** Units of `code` per US dollar at the market, or null. */
export function marketRate(code: string): number | null {
  if (code === "USD") return 1;
  const rate = live()?.rates[code];
  return rate && rate > 0 ? rate : null;
}

/** `minor` of `from` (at `fromScale` decimals) in `to` (at `toScale`): by the
 * book's rates (directly or through `base`), else by the market's (through
 * USD). Null without either. */
export function convertAny(
  minor: number,
  from: { code: string; scale: number },
  to: { code: string; scale: number },
  bookRates: FxRate[],
  base: string,
): { minor: number; source: "book" | "live" } | null {
  const rescale = (value: number) => Math.round(value * 10 ** (to.scale - from.scale));
  if (from.code === to.code) return { minor: rescale(minor), source: "book" };
  const through = (rates: FxRate[], via: string) => {
    const direct = convertMinor(minor, from.code, to.code, rates);
    if (!direct.missing) return direct.minor;
    const first = convertMinor(minor, from.code, via, rates);
    if (first.missing) return null;
    const second = convertMinor(first.minor, via, to.code, rates);
    return second.missing ? null : second.minor;
  };
  const book = through(bookRates, base);
  if (book !== null) return { minor: rescale(book), source: "book" };
  const fromRate = marketRate(from.code);
  const toRate = marketRate(to.code);
  if (fromRate !== null && toRate !== null) return { minor: rescale((minor * toRate) / fromRate), source: "live" };
  return null;
}

const SYNC_KEY = "wealth.fx.synced";

/** The market rate of `code` in the base currency, at the book's 1e8 scale;
 * null without one. */
function marketToBase(code: string, base: string): number | null {
  const from = marketRate(code);
  const to = marketRate(base);
  return from !== null && to !== null ? Math.round((to / from) * 1e8) : null;
}

/** Writes the day's market rates of the book's currencies into the book, so
 * its totals and reports convert: once a day per book, and for a currency
 * the book has no rate of yet whenever one turns up (`codes`). */
export async function syncBookRates(codes?: string[]): Promise<void> {
  // A viewer's book gets its rates from those who can write it.
  if (!live() || !canWrite()) return;
  const snapshot = shown();
  const base = snapshot.baseCurrency;
  const marker = `${snapshot.bookId}:${today()}`;
  const daily = !codes && (await Storage.getItem(SYNC_KEY)) !== marker;
  const hasRate = (code: string) =>
    snapshot.fxRates.some(
      (rate) => (rate.fromCurrency === code && rate.toCurrency === base) || (rate.fromCurrency === base && rate.toCurrency === code),
    );
  const wanted = (codes ?? snapshot.currencies.map((item) => item.code)).filter(
    (code) => code !== base && (daily || !hasRate(code)),
  );
  for (const code of wanted) {
    const rate = marketToBase(code, base);
    if (rate === null) continue;
    applyPayload({ type: "set_fx_rate", from_currency: code, to_currency: base, rate_scaled: rate, occurred_on: today() });
  }
  if (daily) void Storage.setItem(SYNC_KEY, marker);
}
