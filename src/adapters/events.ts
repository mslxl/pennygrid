// What the prediction markets' adapters share: the share of an outcome, as an
// instrument. Its ticker is the market's and the outcome's name; the venue
// stands where a security has its exchange.

import type { BrokerPosition, Closes, ListedAsset, MarketQuote } from "./adapter";

const DAY_MS = 86_400_000;

export const outcomeTicker = (market: string, outcome: string) =>
  `${market}-${outcome}`.trim().toUpperCase().replace(/\s+/g, "_");

/** The venue's own name for the asset, or null for another venue's. */
export const outcomeOf = (item: ListedAsset, venue: string) =>
  item.instrumentType === "event" && item.mic.toUpperCase() === venue ? item.ticker.trim().toUpperCase() : null;

export function outcomePosition(
  venue: string,
  ticker: string,
  name: string,
  held: { quantity: number; cost: number; price: number | null },
): BrokerPosition {
  return { symbol: ticker, name, type: "event", mic: venue, currency: "USD", ...held };
}

export function outcomeQuote(price: number): MarketQuote {
  const day = new Date().toISOString().slice(0, 10);
  return { at: Date.now(), price, previousClose: null, currency: "USD", day, previousDay: day };
}

/** The last price of each day, from points in Unix seconds, oldest first. */
export function dailyCloses(points: { at: number; price: number }[]): Closes {
  const closes = new Map<number, number>();
  for (const { at, price } of points) if (price > 0) closes.set(Math.floor((at * 1000) / DAY_MS), price);
  return { currency: "USD", days: [...closes.keys()], prices: [...closes.values()] };
}

/** One price a day has no candle: a line, as a fund's. */
export const closesLine = (closes: Closes) => ({
  currency: closes.currency,
  flat: true,
  candles: closes.days.map((day, index) => {
    const value = closes.prices[index];
    return { at: new Date(day * DAY_MS).toISOString().slice(0, 10), open: value, high: value, low: value, close: value, volume: 0 };
  }),
});
