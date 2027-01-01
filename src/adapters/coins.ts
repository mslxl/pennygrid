// What the exchanges' adapters share: balances into positions, and their
// public lists into markets and prices.

import { t } from "nsh/i18n";
import type { BrokerData, CryptoBar, ExchangeMarket, PairPrices } from "./adapter";
import { fromScaled } from "./http";

const FIAT = new Set([
  "USD", "EUR", "GBP", "JPY", "CNY", "HKD", "AUD", "CAD", "CHF", "SGD", "KRW", "TWD", "INR", "BRL", "TRY", "RUB", "UAH",
  "PLN", "CZK", "RON", "SEK", "NOK", "DKK", "HUF", "BGN", "MXN", "ARS", "COP", "ZAR", "NGN", "AED", "SAR", "IDR", "THB",
  "VND", "PHP", "MYR", "KZT", "NZD", "ILS",
]);

export interface CoinBalance {
  code: string;
  /** Scaled; negative for what is owed. */
  amount: number;
}

/** An account's coins as positions, one per coin however many wallets it is
 * in. Money in a currency is no coin: it is told, and left to the user. */
export function coinAccount(balances: CoinBalance[], warnings: string[] = []): BrokerData {
  const totals = new Map<string, number>();
  for (const { code, amount } of balances) {
    const ticker = code.trim().toUpperCase();
    totals.set(ticker, (totals.get(ticker) ?? 0) + amount);
  }
  const held = [...totals].filter(([, amount]) => amount !== 0);
  const cash = held.filter(([code]) => FIAT.has(code)).map(([code, amount]) => `${fromScaled(amount)} ${code}`);
  return {
    csv: null,
    skipped: 0,
    positions: held
      .filter(([code]) => !FIAT.has(code))
      .map(([symbol, quantity]) => ({
        symbol, name: symbol, type: "crypto", mic: "", currency: "USD", quantity, cost: 0, price: null,
      })),
    warnings: cash.length > 0 ? [...warnings, t("broker.warning.fiatCash", { cash: cash.join(", ") })] : warnings,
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
