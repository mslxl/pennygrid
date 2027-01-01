// Eastmoney (Tiantian): the net values of mainland China's open funds.

import { today } from "../data/state";
import type { Adapter, CandleSeries, Closes, FoundAsset, ListedAsset, MarketQuote } from "./adapter";
import { previousDayOf } from "./yahoo";

const DAY_MS = 86_400_000;

function isCnOpenFund(item: ListedAsset): boolean {
  return item.instrumentType === "fund" && item.currency === "CNY" && /^\d{6}$/.test(item.ticker.trim());
}

interface Estimate {
  name?: string;
  jzrq?: string;
  dwjz?: string;
  gsz?: string;
  gztime?: string;
}

/** A fund's last net value and the day's estimate, or null for an unknown code. */
async function estimate(code: string): Promise<Estimate | null> {
  const res = await fetch(`https://fundgz.1234567.com.cn/js/${encodeURIComponent(code)}.js`);
  if (!res.ok) return null;
  const match = (await res.text()).match(/jsonpgz\((.*)\)\s*;?\s*$/s);
  return match && match[1] ? (JSON.parse(match[1]) as Estimate) : null;
}

/** The script behind a fund's page, with its name and all its net values. */
async function fundPage(code: string): Promise<string | null> {
  const res = await fetch(`https://fund.eastmoney.com/pingzhongdata/${encodeURIComponent(code)}.js`);
  return res.ok ? res.text() : null;
}

/** The last published net value, for when there is no estimate to be had. */
async function publishedQuote(code: string): Promise<MarketQuote | null> {
  const closes = await fetchHistory(code, 1);
  const last = (closes?.days.length ?? 0) - 1;
  if (!closes || last < 0) return null;
  const dayAt = (index: number) => new Date(closes.days[index] * DAY_MS).toISOString().slice(0, 10);
  return {
    at: Date.now(),
    price: closes.prices[last],
    previousClose: last > 0 ? closes.prices[last - 1] : null,
    currency: "CNY",
    day: dayAt(last),
    previousDay: last > 0 ? dayAt(last - 1) : previousDayOf(dayAt(last)),
  };
}

async function fetchQuote(code: string): Promise<MarketQuote | null> {
  const body = await estimate(code).catch(() => null);
  if (!body) return publishedQuote(code);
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
}

/** A mainland fund's published net values, its share conversions adjusted
 * for like a split. */
async function fetchHistory(code: string, years: number): Promise<Closes | null> {
  const match = (await fundPage(code))?.match(/Data_netWorthTrend\s*=\s*(\[.*?\]);/s);
  if (!match) return null;
  const rows = JSON.parse(match[1]) as {
    x: number;
    y: number;
    equityReturn?: number | null;
    unitMoney?: string;
  }[];
  const oldest = Date.now() / DAY_MS - years * 366;
  const out: Closes = { currency: "CNY", days: [], prices: [] };
  let factor = 1;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    // Midnight in Beijing.
    const day = Math.floor((row.x + 8 * 3_600_000) / DAY_MS);
    if (day < oldest) break;
    if (!(row.y > 0)) continue;
    out.days.push(day);
    out.prices.push(row.y / factor);
    // A conversion comes without its ratio; the day's own return tells it.
    if (index > 0 && row.unitMoney?.includes("折算") && typeof row.equityReturn === "number") {
      const ratio = (rows[index - 1].y * (1 + row.equityReturn / 100)) / row.y;
      if (ratio > 0) factor *= ratio;
    }
  }
  out.days.reverse();
  out.prices.reverse();
  return out;
}

async function fetchCandles(code: string): Promise<CandleSeries | null> {
  const closes = await fetchHistory(code, 5);
  if (!closes || closes.days.length === 0) return null;
  return {
    currency: closes.currency,
    flat: true,
    candles: closes.days.map((day, index) => {
      const value = closes.prices[index];
      return { at: new Date(day * DAY_MS).toISOString().slice(0, 10), open: value, high: value, low: value, close: value, volume: 0 };
    }),
  };
}

async function search(query: string, types: string[]): Promise<FoundAsset[]> {
  if (!types.includes("fund") || !/^\d{6}$/.test(query)) return [];
  const name =
    (await estimate(query).catch(() => null))?.name ?? (await fundPage(query))?.match(/fS_name\s*=\s*"([^"]+)"/)?.[1];
  if (!name) return [];
  return [{ ticker: query, name, instrumentType: "fund", mic: "", currency: "CNY" }];
}

export const EASTMONEY: Adapter = {
  // What its kept prices are under.
  id: "cnfund",
  name: "天天基金",
  listed: {
    symbolOf: (item) => (isCnOpenFund(item) ? item.ticker.trim() : null),
    quote: fetchQuote,
    history: fetchHistory,
    candles: fetchCandles,
    search,
  },
};
