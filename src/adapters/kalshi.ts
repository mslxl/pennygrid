// Kalshi: the outcomes' prices, past and present, and the positions and cash
// of an account with the user's own API key.

import { accountKeys, type Adapter, type BrokerFields, type BrokerPosition } from "./adapter";
import { closesLine, dailyCloses, outcomeOf, outcomePosition, outcomeQuote, outcomeTicker } from "./events";
import { amountOf, amountOrZero, brokerFetch, listOf, publicJson, readJson, refused, SCALE, unreadable } from "./http";
import { pemSign } from "./signing";

const VENUE = "KALSHI";
const HOST = "https://external-api.kalshi.com";
const API = "/trade-api/v2";
const MAX_PAGES = 50;

interface Market {
  ticker: string;
  event_ticker: string;
  yes_sub_title?: string;
  title?: string;
  last_price_dollars?: string;
  yes_bid_dollars?: string;
  /** `yes` or `no` once it is decided. */
  result?: string;
}

/** What a "yes" last went for, or is bid for while none was sold. */
const yesPrice = (market: Market) => amountOrZero(market.last_price_dollars) || amountOrZero(market.yes_bid_dollars);

/** A ticker here is the market's and the side's: `KXFED-27APR-T6.00-YES`. */
function sideOf(ticker: string): { market: string; yes: boolean } {
  const at = ticker.lastIndexOf("-");
  return { market: ticker.slice(0, at), yes: ticker.slice(at + 1) === "YES" };
}

const marketOf = async (ticker: string) =>
  (await publicJson<{ market: Market }>(`${HOST}${API}/markets/${encodeURIComponent(ticker)}`)).market;

async function history(ticker: string, years: number) {
  const { market, yes } = sideOf(ticker);
  const end = Math.floor(Date.now() / 1000);
  // Its series is the first part; a request spans 5,000 days at most.
  const body = await publicJson<{ candlesticks: { end_period_ts: number; price?: { close_dollars?: string } }[] }>(
    `${HOST}${API}/series/${encodeURIComponent(market.split("-")[0])}/markets/${encodeURIComponent(market)}/candlesticks` +
      `?period_interval=1440&start_ts=${end - years * 366 * 86_400}&end_ts=${end}`,
  );
  return dailyCloses(
    body.candlesticks.flatMap((row) => {
      const price = Number(row.price?.close_dollars);
      // The day ends where the next one begins.
      return price > 0 ? [{ at: row.end_period_ts - 1, price: yes ? price : 1 - price }] : [];
    }),
  );
}

async function read<T>(fields: BrokerFields, path: string, query = ""): Promise<T> {
  const at = String(Date.now());
  const signature = await pemSign(fields.secret, `${at}GET${API}${path}`).catch(() => {
    throw refused();
  });
  return readJson<T>(
    await brokerFetch(`${HOST}${API}${path}${query}`, {
      "KALSHI-ACCESS-KEY": fields.key,
      "KALSHI-ACCESS-TIMESTAMP": at,
      "KALSHI-ACCESS-SIGNATURE": signature,
    }),
  );
}

async function fetchAccount(fields: BrokerFields) {
  const { balance_dollars: cash } = await read<{ balance_dollars?: string }>(fields, "/portfolio/balance");
  const held: { ticker: string; position_fp: string; market_exposure_dollars: string }[] = [];
  let cursor = "";
  for (let page = 0; ; page += 1) {
    // Part of an account must not pass for all of it.
    if (page === MAX_PAGES) throw unreadable();
    const body = await read<{ market_positions?: unknown; cursor?: string }>(
      fields,
      "/portfolio/positions",
      `?limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    );
    held.push(...listOf<(typeof held)[number]>(body.market_positions).filter((item) => amountOf(item.position_fp) !== 0));
    cursor = body.cursor ?? "";
    if (!cursor) break;
  }
  const positions: BrokerPosition[] = [];
  for (const item of held) {
    const market = await marketOf(item.ticker).catch(() => null);
    const size = amountOf(item.position_fp);
    const yes = size > 0;
    const side = yes ? "Yes" : "No";
    const price = market ? yesPrice(market) : 0;
    positions.push(
      outcomePosition(VENUE, outcomeTicker(item.ticker, side), `${market?.title || market?.yes_sub_title || item.ticker} · ${side}`, {
        quantity: Math.abs(size),
        cost: Math.round((Math.abs(amountOf(item.market_exposure_dollars)) / Math.abs(size)) * SCALE),
        price: price > 0 ? (yes ? price : SCALE - price) : null,
      }),
    );
  }
  return { csv: null, skipped: 0, positions, warnings: [], mayBeEmpty: true, balances: [{ code: "USD", amount: amountOf(cash) }] };
}

async function settled(ticker: string): Promise<number | null> {
  const { market, yes } = sideOf(ticker);
  const { result } = await marketOf(market);
  return result === "yes" || result === "no" ? Number((result === "yes") === yes) : null;
}

export const KALSHI: Adapter = {
  id: "kalshi",
  name: "Kalshi",
  listed: {
    symbolOf: (item) => outcomeOf(item, VENUE),
    quote: async (ticker) => {
      const { market, yes } = sideOf(ticker);
      const price = yesPrice(await marketOf(market)) / SCALE;
      return price > 0 ? outcomeQuote(yes ? price : 1 - price) : null;
    },
    history,
    candles: async (ticker) => {
      const closes = await history(ticker, 5);
      return closes.days.length > 0 ? closesLine(closes) : null;
    },
    // There is no search by words, but a market's ticker can be looked up.
    search: async (query, types) => {
      const ticker = query.toUpperCase();
      if (!types.includes("event") || !/^KX[A-Z0-9]+-[A-Z0-9.-]+$/.test(ticker)) return [];
      const market = await marketOf(ticker);
      return ["Yes", "No"].map((side) => ({
        ticker: outcomeTicker(market.ticker, side),
        name: `${market.title || market.yes_sub_title || market.ticker} · ${side}`,
        instrumentType: "event",
        mic: VENUE,
        currency: "USD",
      }));
    },
  },
  account: {
    ...accountKeys("kalshi"),
    service: "Kalshi",
    settings: {},
    credentials: ["key", "secret"],
    inputs: [
      { field: "key", testID: "key", placeholder: () => "Kalshi API Key ID" },
      { field: "secret", testID: "secret", placeholder: () => "-----BEGIN RSA PRIVATE KEY-----…", masked: true },
    ],
    tracks: ["event"],
    fetch: fetchAccount,
    settled,
  },
};
