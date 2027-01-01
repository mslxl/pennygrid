// CoinAPI: prices and daily closes of the coins no exchange here trades, with
// the user's own key.

import { t } from "nsh/i18n";
import type { Adapter, Closes } from "./adapter";
import { priceList } from "./coins";
import { brokerFetch, listOf, readJson } from "./http";

const API = "https://rest.coinapi.io/v1/exchangerate";
const DAY_MS = 86_400_000;

const read = async <T>(key: string, path: string) =>
  readJson<T>(await brokerFetch(`${API}/${path}`, { "X-CoinAPI-Key": key, Accept: "application/json" }));

async function history(key: string, source: string, years: number): Promise<Closes | null> {
  if (!source.startsWith("crypto:")) return null;
  const coin = encodeURIComponent(source.slice("crypto:".length));
  const days = years * 366;
  const start = new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 19);
  const rows = listOf<{ time_period_start: string; rate_close: number }>(
    await read(key, `${coin}/USD/history?period_id=1DAY&time_start=${start}&limit=${days}`),
  ).filter((row) => row.rate_close > 0);
  return {
    currency: "USD",
    days: rows.map((row) => Math.floor(Date.parse(row.time_period_start.slice(0, 10)) / DAY_MS)),
    prices: rows.map((row) => row.rate_close),
  };
}

export const COINAPI: Adapter = {
  id: "coinapi",
  name: "CoinAPI",
  keyed: {
    detail: () => t("market.keys.coinapi"),
    prices: async (key, wanted) => {
      const coins = encodeURIComponent(wanted.join(","));
      const body = await read<{ rates?: unknown }>(key, `USDT?filter_asset_id=${coins}`);
      // How much of each coin one USDT is.
      return priceList(
        listOf<{ asset_id_quote: string; rate: number }>(body.rates).map((row) => [`${row.asset_id_quote}/USDT`, 1 / row.rate]),
      );
    },
    history,
  },
};
