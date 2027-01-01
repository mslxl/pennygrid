// Aperiodic: the funding rate and open interest of a coin's perpetual futures
// at Binance, with the user's own key. Its history comes as Parquet files; the
// stream starts with the last closed interval, which is all that is asked for.

import { t } from "nsh/i18n";
import { connect } from "websocket";
import type { Adapter, MarketMetric } from "./adapter";

const TIMEOUT_MS = 10_000;
const FIELDS = [
  { dataset: "funding", field: "funding_rate", id: "fundingRate" },
  { dataset: "open_interest", field: "open_interest_notional", id: "openInterest" },
] as const;

interface Frame {
  op?: string;
  channel?: string;
  rejected?: unknown[];
  data?: Record<string, unknown> | Record<string, unknown>[];
}

async function metrics(key: string, coin: string): Promise<MarketMetric[]> {
  const socket = await connect("wss://stream.aperiodic.io/v1/stream", { headers: { "X-API-KEY": key } });
  // Closing ends a read that waits.
  const timer = setTimeout(() => void socket.close().catch(() => undefined), TIMEOUT_MS);
  const found = new Map<string, MarketMetric>();
  let refused = 0;
  try {
    await socket.write(
      JSON.stringify({
        op: "subscribe",
        id: "pennygrid",
        channels: FIELDS.map(({ dataset }) => ({
          dataset, exchange: "binance-futures", interval: "1m", symbols: [`perpetual-${coin}-USDT:USDT`],
        })),
      }),
    );
    while (found.size + refused < FIELDS.length) {
      const message = await socket.read();
      if (message === null) break;
      if (typeof message !== "string") continue;
      const frame = JSON.parse(message) as Frame;
      if (frame.op === "error") break;
      refused += frame.rejected?.length ?? 0;
      const kind = FIELDS.find(({ dataset }) => frame.channel?.startsWith(`${dataset}.`));
      const row = Array.isArray(frame.data) ? frame.data[frame.data.length - 1] : frame.data;
      const value = Number(row?.[kind?.field ?? ""]);
      if (kind && Number.isFinite(value)) found.set(kind.id, { id: kind.id, value });
    }
  } finally {
    clearTimeout(timer);
    void socket.close().catch(() => undefined);
  }
  return [...found.values()];
}

export const APERIODIC: Adapter = {
  id: "aperiodic",
  name: "Aperiodic",
  keyed: { detail: () => t("market.keys.aperiodic"), metrics },
};
