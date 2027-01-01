// Databento: the last close of a US listing Yahoo has no quote of, with the
// user's own key. Its closes are not adjusted for splits, so the charts do not
// take their history from it.

import { t } from "nsh/i18n";
import type { Adapter, MarketQuote } from "./adapter";
import { brokerFetch, readJson, unreadable } from "./http";
import { toBase64, utf8 } from "./signing";
import { previousDayOf } from "./yahoo";

const API = "https://hist.databento.com/v0";
/** All US exchanges together, a day at a time. */
const DATASET = "EQUS.SUMMARY";
/** Enough for the longest run of days without trading. */
const LOOKBACK_MS = 7 * 86_400_000;

async function quote(key: string, source: string): Promise<MarketQuote | null> {
  // At Yahoo only a US listing has no suffix.
  const symbol = source.match(/^yahoo:([A-Z]{1,5}(?:-[A-Z])?)$/)?.[1].replace("-", ".");
  if (!symbol) return null;
  const headers = { Authorization: `Basic ${toBase64(utf8(`${key}:`))}` };
  // A request past the last day it has is refused.
  const range = await readJson<{ end?: string }>(
    await brokerFetch(`${API}/metadata.get_dataset_range?dataset=${DATASET}`, headers),
  );
  const end = Date.parse(range.end?.replace(/(\.\d{3})\d*/, "$1") ?? "");
  if (Number.isNaN(end)) throw unreadable();
  const form = new URLSearchParams({
    dataset: DATASET,
    symbols: symbol,
    schema: "ohlcv-1d",
    start: new Date(end - LOOKBACK_MS).toISOString().slice(0, 10),
    end: range.end ?? "",
    encoding: "json",
    pretty_px: "true",
    pretty_ts: "true",
  });
  const answer = await brokerFetch(
    `${API}/timeseries.get_range`,
    { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
    form.toString(),
  );
  // A record a line, oldest first.
  const last = (await answer.text()).trim().split("\n").pop();
  if (!last) return null;
  const record = JSON.parse(last) as { hd: { ts_event: string }; close: string };
  const price = Number(record.close);
  if (!(price > 0)) return null;
  const day = record.hd.ts_event.slice(0, 10);
  return { at: Date.now(), price, previousClose: null, currency: "USD", day, previousDay: previousDayOf(day) };
}

export const DATABENTO: Adapter = {
  id: "databento",
  name: "Databento",
  keyed: { detail: () => t("market.keys.databento"), quote },
};
