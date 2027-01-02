// Deribit: its spot markets and prices, and the balances of an account with
// the user's own API key. Options and futures are not positions of the ledger;
// what they have settled is in the balance.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields, type History, type Movement } from "./adapter";
import { chainHash, coinAccount, marketList, priceList } from "./coins";
import { amountOf, BrokerError, brokerFetch, listOf, publicJson, readJson, refused } from "./http";

const API = "https://www.deribit.com/api/v2";

async function signIn(fields: BrokerFields): Promise<Record<string, string>> {
  // By POST, which keeps the secret out of the address.
  const response = await brokerFetch(
    `${API}/public/auth`,
    { "Content-Type": "application/json" },
    JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "public/auth",
      params: { grant_type: "client_credentials", client_id: fields.key, client_secret: fields.secret },
    }),
  ).catch((reason) => {
    throw reason instanceof BrokerError && reason.message.includes("invalid_credentials") ? refused() : reason;
  });
  const { result } = await readJson<{ result?: { access_token?: string } }>(response);
  if (!result?.access_token) throw refused();
  return { Authorization: `Bearer ${result.access_token}` };
}

async function summariesOf(headers: Record<string, string>) {
  const { result } = await readJson<{ result?: { summaries?: unknown } }>(await brokerFetch(`${API}/private/get_account_summaries`, headers));
  return listOf<{ currency: string; balance: number; equity: number }>(result?.summaries);
}

async function fetchAccount(fields: BrokerFields) {
  const summaries = await summariesOf(await signIn(fields));
  const open = summaries.some((item) => amountOf(item.equity) !== amountOf(item.balance));
  return coinAccount(
    summaries.map((item) => ({ code: item.currency, amount: amountOf(item.balance) })),
    open ? [t("broker.warning.derivativesLeftOut")] : [],
  );
}

interface LogRow {
  id: number; type: string; change: number; currency: string; timestamp: number; instrument_name?: string | null; trade_id?: string | null; info?: { transaction?: string; addr?: string } | null;
}

/** Its log has every change of a balance: that of a contract is a gain or a
 * cost of the day it was settled. */
async function history(fields: BrokerFields, since: number | null): Promise<History> {
  const headers = await signIn(fields);
  const from = since ?? Date.UTC(2016, 0, 1);
  const movements: Movement[] = [];
  for (const { currency } of await summariesOf(headers)) {
    let continuation: number | null = null;
    do {
      const body: { result?: { logs?: unknown; continuation?: number | null } } = await readJson(
        await brokerFetch(
          `${API}/private/get_transaction_log?currency=${currency}&start_timestamp=${from}&end_timestamp=${Date.now()}&count=250${continuation ? `&continuation=${continuation}` : ""}`,
          headers,
        ),
      );
      for (const row of listOf<LogRow>(body.result?.logs)) {
        const amount = amountOf(row.change);
        if (amount === 0) continue;
        const legs = [{ code: row.currency, amount }];
        const common = { id: `${row.currency}:${row.id}`, at: row.timestamp, legs };
        // A spot pair, `BTC_USDC`, has a row in the log of either coin.
        const spot = /^[A-Z0-9]+_[A-Z0-9]+$/.test(row.instrument_name ?? "");
        if (row.type === "trade" && spot && row.trade_id) movements.push({ ...common, kind: "trade", order: row.trade_id });
        else if (/^(deposit|withdrawal|transfer)/.test(row.type)) {
          movements.push({ ...common, kind: amount > 0 ? "in" : "out", hash: chainHash(row.info?.transaction), address: row.info?.addr });
        } else if (row.type === "swap" && row.trade_id) movements.push({ ...common, kind: "trade", order: row.trade_id });
        else movements.push({ ...common, kind: amount > 0 ? "reward" : "fee", note: row.instrument_name ?? undefined });
      }
      continuation = body.result?.continuation ?? null;
    } while (continuation);
  }
  return { movements, from: since ?? Math.min(Date.now(), ...movements.map((item) => item.at)) };
}

export const DERIBIT: Adapter = {
  id: "deribit",
  name: "Deribit",
  coins: {
    ownAccountsOnly: true,
    markets: async () => {
      const body = await publicJson<{
        result: { instrument_name: string; is_active?: boolean; base_currency: string; quote_currency: string }[];
      }>(`${API}/public/get_instruments?currency=any&kind=spot`);
      return marketList(
        body.result
          .filter((row) => row.is_active !== false)
          .map((row) => ({ base: row.base_currency, quote: row.quote_currency, symbol: row.instrument_name })),
      );
    },
    // One list for each of the currencies that pairs are quoted in. The last
    // trade of a quiet pair can be days old; its mark price is not.
    prices: async () => {
      const lists = await Promise.all(
        ["BTC", "ETH", "USDC", "USDT"].map((currency) =>
          publicJson<{ result: { instrument_name: string; mark_price: number | null }[] }>(
            `${API}/public/get_book_summary_by_currency?currency=${currency}&kind=spot`,
          ),
        ),
      );
      return priceList(lists.flatMap((body) => body.result.map((row) => [row.instrument_name.replace("_", "/"), row.mark_price] as const)));
    },
  },
  account: {
    ...accountKeys("deribit"),
    service: "Deribit",
    settings: {},
    credentials: ["key", "secret"],
    inputs: [
      { field: "key", testID: "key", placeholder: () => "Deribit Client ID" },
      { field: "secret", testID: "secret", placeholder: () => "Deribit Client Secret", masked: true },
    ],
    tracks: ["crypto"],
    fetch: fetchAccount,
    history,
  },
};
