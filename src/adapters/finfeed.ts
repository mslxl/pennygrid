// FinFeedAPI: prices of Polymarket's and Kalshi's outcomes when the markets
// themselves have no answer, with the user's own key.

import { t } from "nsh/i18n";
import type { Adapter } from "./adapter";
import { dailyCloses, outcomeQuote } from "./events";
import { brokerFetch, listOf, readJson } from "./http";

const API = "https://api.prediction-markets.finfeedapi.com/v1";

/** The path of a yes-or-no outcome there, or null for anything else. */
function outcomePath(source: string): string | null {
  const [, venue, market, side] = source.match(/^(polymarket|kalshi):(.+)-(YES|NO)$/) ?? [];
  return market ? `${venue.toUpperCase()}/${encodeURIComponent(`${market}_${side}`)}` : null;
}

const read = async (key: string, path: string) => brokerFetch(`${API}/${path}`, { Authorization: key, Accept: "application/json" });

export const FINFEED: Adapter = {
  id: "finfeed",
  name: "FinFeedAPI",
  keyed: {
    detail: () => t("market.keys.finfeed"),
    quote: async (key, source) => {
      const path = outcomePath(source);
      if (!path) return null;
      const body = await readJson<{ trade?: { price?: number } | null; quote?: { bid?: number } | null }>(
        await read(key, `activity/${path}/current`),
      );
      const price = Number(body.trade?.price ?? body.quote?.bid);
      return price > 0 ? outcomeQuote(price) : null;
    },
    history: async (key, source, years) => {
      const path = outcomePath(source);
      if (!path) return null;
      const days = years * 366;
      const start = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19);
      const rows = listOf<{ time_period_start: string; price_close: number }>(
        await readJson(await read(key, `ohlcv/${path}/history?period_id=1DAY&time_start=${start}&limit=${days}`)),
      );
      return dailyCloses(
        rows.map((row) => ({ at: Date.parse(`${row.time_period_start.slice(0, 10)}T00:00:00Z`) / 1000, price: row.price_close })),
      );
    },
  },
};
