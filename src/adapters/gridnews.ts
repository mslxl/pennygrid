// GridNews: the latest about a listed company, with the user's own key.

import { t } from "nsh/i18n";
import type { Adapter } from "./adapter";
import { brokerFetch, listOf, readJson } from "./http";

const DAYS = 30;
const COUNT = 10;

interface Article {
  id: string;
  title: string;
  sourceUrl?: string | null;
  source?: { name?: string } | null;
  timestamp?: { publishedAt?: string | null; detectedAt?: string | null };
}

export const GRIDNEWS: Adapter = {
  id: "gridnews",
  name: "GridNews",
  keyed: {
    detail: () => t("market.keys.gridnews"),
    news: async (key, ticker) => {
      const now = Date.now();
      const query = new URLSearchParams({
        symbols: ticker,
        from: new Date(now - DAYS * 86_400_000).toISOString(),
        to: new Date(now).toISOString(),
        limit: String(COUNT),
        page: "1",
      });
      const body = await readJson<{ articles?: unknown }>(
        await brokerFetch(`https://api.gridnews.io/api/query/search?${query.toString()}`, { "X-API-Key": key, Accept: "application/json" }),
      );
      return listOf<Article>(body.articles).map((item) => ({
        id: item.id,
        title: item.title,
        source: item.source?.name ?? "",
        // Anything else is not a page to open.
        url: item.sourceUrl?.startsWith("https://") ? item.sourceUrl : "",
        at: item.timestamp?.publishedAt ?? item.timestamp?.detectedAt ?? "",
      }));
    },
  },
};
