// Polymarket: the outcomes' prices, past and present, their search, and the
// positions and cash of a public address.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields, type BrokerPosition } from "./adapter";
import { tokenBalance } from "./blockchain";
import { closesLine, dailyCloses, outcomeOf, outcomePosition, outcomeQuote, outcomeTicker } from "./events";
import { amountOf, brokerFetch, listOf, publicJson, readJson, unreadable } from "./http";

const VENUE = "POLYMARKET";
const DATA = "https://data-api.polymarket.com/v2";
const GAMMA = "https://gamma-api.polymarket.com";
/** Its dollar on Polygon, and the one deposits came in before. */
const DOLLARS = ["0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB", "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174"];
const MAX_PAGES = 50;

interface Market {
  slug: string;
  question: string;
  closed?: boolean;
  /** Lists, as JSON in text. */
  outcomes: string;
  outcomePrices?: string;
  clobTokenIds?: string;
}

const list = (text: string | undefined) => JSON.parse(text ?? "[]") as string[];
const outcomesOf = (market: Market) => list(market.outcomes).map((outcome) => outcomeTicker(market.slug, outcome));

/** The market of an outcome's ticker, and which of its outcomes it is. */
async function find(ticker: string): Promise<{ market: Market; index: number } | null> {
  // An outcome's own name may have a dash: the longest slug that is a market.
  const parts = ticker.toLowerCase().split("-");
  for (let end = parts.length - 1; end > 0; end -= 1) {
    const slug = encodeURIComponent(parts.slice(0, end).join("-"));
    for (const closed of ["false", "true"]) {
      const [market] = await publicJson<Market[]>(`${GAMMA}/markets?slug=${slug}&closed=${closed}`);
      const index = market ? outcomesOf(market).indexOf(ticker) : -1;
      if (index >= 0) return { market, index };
    }
    if (parts.length - end >= 3) break;
  }
  return null;
}

async function history(ticker: string, years: number) {
  const found = await find(ticker);
  const token = found ? list(found.market.clobTokenIds)[found.index] : undefined;
  if (!token) return null;
  const body = await publicJson<{ data: { timestamp: number; price: number }[] }>(
    `${DATA}/prices-history?token_id=${token}&interval=max&fidelity=1440`,
  );
  const oldest = Date.now() / 1000 - years * 366 * 86_400;
  return dailyCloses(body.data.filter((row) => row.timestamp >= oldest).map((row) => ({ at: row.timestamp, price: row.price })));
}

async function fetchAccount(fields: BrokerFields) {
  const positions: BrokerPosition[] = [];
  let cursor = "";
  for (let page = 0; ; page += 1) {
    // Part of an account must not pass for all of it.
    if (page === MAX_PAGES) throw unreadable();
    const body = await readJson<{ data?: unknown; pagination?: { next_cursor?: string | null } }>(
      await brokerFetch(
        `${DATA}/positions?user=${encodeURIComponent(fields.address)}&limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        {},
      ),
    );
    for (const item of listOf<{
      slug: string; title: string; outcome: string; current_size: number; avg_price: number; current_price: number;
    }>(body.data)) {
      const quantity = amountOf(item.current_size);
      if (quantity === 0) continue;
      const held = { quantity, cost: amountOf(item.avg_price), price: amountOf(item.current_price) };
      positions.push(outcomePosition(VENUE, outcomeTicker(item.slug, item.outcome), `${item.title} · ${item.outcome}`, held));
    }
    cursor = body.pagination?.next_cursor ?? "";
    if (!cursor) break;
  }
  const cash = await Promise.all(DOLLARS.map((token) => tokenBalance("polygon", token, 6, fields.address)));
  return {
    csv: null, skipped: 0, positions, warnings: [], mayBeEmpty: true,
    balances: [{ code: "USD", amount: cash.reduce((sum, amount) => sum + amount, 0) }],
  };
}

export const POLYMARKET: Adapter = {
  id: "polymarket",
  name: "Polymarket",
  listed: {
    symbolOf: (item) => outcomeOf(item, VENUE),
    quote: async (ticker) => {
      const found = await find(ticker);
      const price = found ? Number(list(found.market.outcomePrices)[found.index]) : 0;
      return price > 0 ? outcomeQuote(price) : null;
    },
    history,
    candles: async (ticker) => {
      const closes = await history(ticker, 5);
      return closes && closes.days.length > 0 ? closesLine(closes) : null;
    },
    search: async (query, types) => {
      if (!types.includes("event")) return [];
      const body = await publicJson<{ events?: { markets?: Market[] }[] }>(
        `${GAMMA}/public-search?q=${encodeURIComponent(query)}&limit_per_type=5&events_status=active`,
      );
      return (body.events ?? [])
        .flatMap((event) => event.markets ?? [])
        .filter((market) => !market.closed)
        .slice(0, 10)
        .flatMap((market) =>
          list(market.outcomes).map((outcome) => ({
            ticker: outcomeTicker(market.slug, outcome),
            name: `${market.question} · ${outcome}`,
            instrumentType: "event",
            mic: VENUE,
            currency: "USD",
          })),
        );
    },
  },
  account: {
    ...accountKeys("polymarket"),
    service: "Polymarket",
    settings: { address: "" },
    credentials: [],
    inputs: [{ field: "address", testID: "address", placeholder: () => t("broker.address", { example: "0x…" }) }],
    tracks: ["event"],
    fetch: fetchAccount,
  },
};
