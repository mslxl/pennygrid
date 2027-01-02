// What the exchanges' adapters share: balances into positions, and their
// public lists into markets and prices.

import type { BrokerData, BrokerPosition, CoinBalance, CryptoBar, ExchangeMarket, Leg, Movement, PairPrices } from "./adapter";
import { SCALE } from "./http";

export const FIAT = new Set([
  "USD", "EUR", "GBP", "JPY", "CNY", "HKD", "AUD", "CAD", "CHF", "SGD", "KRW", "TWD", "INR", "BRL", "TRY", "RUB", "UAH",
  "PLN", "CZK", "RON", "SEK", "NOK", "DKK", "HUF", "BGN", "MXN", "ARS", "COP", "ZAR", "NGN", "AED", "SAR", "IDR", "THB",
  "VND", "PHP", "MYR", "KZT", "NZD", "ILS",
]);

/** A perpetual future the account holds. */
export interface PerpHolding {
  symbol: string;
  /** Scaled; negative when short. */
  quantity: number;
  /** In dollars, scaled. */
  entry: number;
  mark: number;
}

/** Quantity times price, all three scaled. */
export const valueOf = (quantity: number, price: number) => Math.round((quantity * price) / SCALE);

/** Perpetual futures as if bought on credit: each at its market value, and the
 * `dollars` beside them less by as much, so that both make the account's
 * equity. `dollars` come with the open positions' gains in them. */
export function onCredit(dollars: number, perps: PerpHolding[]): { dollars: number; positions: BrokerPosition[] } {
  const open = perps.filter((perp) => perp.quantity !== 0);
  return {
    dollars: open.reduce((left, perp) => left - valueOf(perp.quantity, perp.mark), dollars),
    positions: open.map(({ symbol, quantity, entry, mark }) => ({
      symbol: symbol.toUpperCase(), name: symbol, type: "perp", mic: "", currency: "USD", quantity, cost: entry, price: mark,
    })),
  };
}

/** An account's coins as positions, one per coin however many wallets it is
 * in, and its money in currencies as balances. */
export function coinAccount(balances: CoinBalance[], warnings: string[] = [], others: BrokerPosition[] = []): BrokerData {
  const totals = new Map<string, number>();
  for (const { code, amount } of balances) {
    const ticker = code.trim().toUpperCase();
    totals.set(ticker, (totals.get(ticker) ?? 0) + amount);
  }
  const coins = [...totals].filter(([code, amount]) => amount !== 0 && !FIAT.has(code));
  return {
    csv: null,
    skipped: 0,
    positions: [
      ...coins.map(([symbol, quantity]) => ({
        symbol, name: symbol, type: "crypto", mic: "", currency: "USD", quantity, cost: 0, price: null,
      })),
      ...others,
    ],
    balances: [...totals].filter(([code]) => FIAT.has(code)).map(([code, amount]) => ({ code, amount })),
    warnings,
  };
}

/** The pairs with both names, each once; an exchange without any had no answer. */
export function marketList(rows: { base?: string; quote?: string; symbol?: string }[]): ExchangeMarket[] {
  const markets = new Map<string, ExchangeMarket>();
  for (const row of rows) {
    const base = row.base?.trim().toUpperCase();
    const quote = row.quote?.trim().toUpperCase();
    if (!base || !quote || markets.has(`${base}/${quote}`)) continue;
    markets.set(`${base}/${quote}`, { base, quote, symbol: row.symbol ?? `${base}/${quote}` });
  }
  if (markets.size === 0) throw new Error("no markets");
  return [...markets.values()];
}

/** The prices that are ones; an exchange without any had no answer. */
export function priceList(rows: (readonly [string, unknown])[]): PairPrices {
  const prices: PairPrices = {};
  for (const [pair, value] of rows) {
    const price = Number(value);
    if (pair && Number.isFinite(price) && price > 0) prices[pair.toUpperCase()] = price;
  }
  if (Object.keys(prices).length === 0) throw new Error("no prices");
  return prices;
}

/** A candle as the exchanges give it: time, open, high, low, close, volume. */
export const toBar = (row: (string | number)[]): CryptoBar => ({
  at: Number(row[0]),
  open: Number(row[1]),
  high: Number(row[2]),
  low: Number(row[3]),
  close: Number(row[4]),
  volume: Number(row[5]),
});

/** The legs of a fill of `quantity` `base` at `price`. */
export function tradeLegs(buy: boolean, base: string, quantity: number, quote: string, paid: number): Leg[] {
  const sign = buy ? 1 : -1;
  return [{ code: base, amount: sign * quantity }, { code: quote, amount: -sign * paid }];
}

export const DAY_MS = 86_400_000;

/** `[from, to]` cut into pieces no longer than `span`, for a venue that answers
 * only for so much at a time. */
export function windows(from: number, to: number, span: number): [number, number][] {
  const out: [number, number][] = [];
  for (let start = from; start < to; start += span) out.push([start, Math.min(to, start + span) - 1]);
  return out;
}

/** The answers for all `items`, a few asked for at a time. */
export async function inTurn<T, R>(items: T[], ask: (item: T) => Promise<R>, atOnce = 4): Promise<R[]> {
  const out: R[] = [];
  for (let at = 0; at < items.length; at += atOnce) out.push(...(await Promise.all(items.slice(at, at + atOnce).map(ask))));
  return out;
}

/** A transaction on a chain, or nothing for a name that is only the venue's. */
export const chainHash = (text: string | undefined) => (text && /^(0x)?[0-9a-zA-Z]{43,}$/.test(text) ? text : undefined);

/** Payments that come by the hour as one a day, of the days that are over. */
export function daily(name: string, payments: { at: number; amount: number }[]): Movement[] {
  const days = new Map<number, number>();
  for (const { at, amount } of payments) days.set(Math.floor(at / DAY_MS), (days.get(Math.floor(at / DAY_MS)) ?? 0) + amount);
  return [...days]
    .filter(([day, amount]) => day < Math.floor(Date.now() / DAY_MS) && amount !== 0)
    .map(([day, amount]) => ({ id: `${name}:${day}`, at: (day + 1) * DAY_MS - 1, kind: amount > 0 ? "reward" : "fee", legs: [{ code: "USD", amount }], note: name }));
}

/** A fill of a perpetual future: held on credit, it takes its whole worth of
 * the account's dollars. */
export const perpLegs = (buy: boolean, symbol: string, quantity: number, price: number): Leg[] => [
  { code: symbol.toUpperCase(), name: symbol, type: "perp", currency: "USD", amount: (buy ? 1 : -1) * quantity },
  { code: "USD", amount: (buy ? -1 : 1) * valueOf(quantity, price) },
];
