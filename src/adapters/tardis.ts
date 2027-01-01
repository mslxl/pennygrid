// Tardis: recorded trades of coins that no exchange trades any more. The first
// day of each month is free and needs no key, which makes a price a month.

import { t } from "nsh/i18n";
import type { Adapter, Closes } from "./adapter";
import { publicJson } from "./http";

const API = "https://api.tardis.dev/v1";
const DAY_MS = 86_400_000;
/** Requests at a time. */
const AT_ONCE = 6;

/** The first trade after midnight UTC, or null when there was none in time. */
async function firstPrice(pair: string, day: string): Promise<number | null> {
  const query = new URLSearchParams({
    from: `${day}T00:00:00.000Z`,
    to: `${day}T00:01:00.000Z`,
    filters: JSON.stringify([{ channel: "trade", symbols: [pair] }]),
  });
  const response = await fetch(`${API}/data-feeds/binance?${query.toString()}`);
  if (!response.ok) return null;
  const price = Number((await response.text()).match(/"p":"([\d.]+)"/)?.[1]);
  return price > 0 ? price : null;
}

async function history(_: string, source: string, years: number): Promise<Closes | null> {
  if (!source.startsWith("crypto:")) return null;
  const pair = `${source.slice("crypto:".length).toLowerCase()}usdt`;
  const body = await publicJson<{ availableSymbols: { id: string; type: string; availableSince: string; availableTo?: string }[] }>(
    `${API}/exchanges/binance`,
  );
  const listed = body.availableSymbols.find((item) => item.id === pair && item.type === "spot");
  if (!listed) return null;
  const from = new Date(Math.max(Date.parse(listed.availableSince), Date.now() - years * 366 * DAY_MS)).toISOString();
  const to = (listed.availableTo ?? new Date().toISOString()).slice(0, 10);
  const months: string[] = [];
  for (let at = new Date(`${from.slice(0, 7)}-01T00:00:00Z`); at.toISOString().slice(0, 10) <= to; at.setUTCMonth(at.getUTCMonth() + 1)) {
    const day = at.toISOString().slice(0, 10);
    if (day >= from.slice(0, 10)) months.push(day);
  }
  const closes: Closes = { currency: "USD", days: [], prices: [] };
  for (let start = 0; start < months.length; start += AT_ONCE) {
    const some = months.slice(start, start + AT_ONCE);
    const prices = await Promise.all(some.map((day) => firstPrice(pair, day)));
    prices.forEach((price, index) => {
      if (price === null) return;
      closes.days.push(Math.floor(Date.parse(some[index]) / DAY_MS));
      closes.prices.push(price);
    });
  }
  return closes.days.length > 0 ? closes : null;
}

export const TARDIS: Adapter = {
  id: "tardis",
  name: "Tardis",
  keyed: { detail: () => t("market.keys.tardis"), free: true, history },
};
