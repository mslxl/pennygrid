// Deribit: its spot markets and prices, and the balances of an account with
// the user's own API key. Options and futures are not positions of the ledger;
// what they have settled is in the balance.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields } from "./adapter";
import { coinAccount, marketList, priceList } from "./coins";
import { amountOf, BrokerError, brokerFetch, listOf, publicJson, readJson, refused } from "./http";

const API = "https://www.deribit.com/api/v2";

async function fetchAccount(fields: BrokerFields) {
  // By POST, which keeps the secret out of the address.
  const response = await brokerFetch(
    `${API}/public/auth`,
    { "Content-Type": "application/json" },
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "public/auth",
      params: { grant_type: "client_credentials", client_id: fields.key, client_secret: fields.secret },
    }),
  ).catch((reason) => {
    throw reason instanceof BrokerError && reason.message.includes("invalid_credentials") ? refused() : reason;
  });
  const { result: session } = await readJson<{ result?: { access_token?: string } }>(response);
  if (!session?.access_token) throw refused();
  const { result } = await readJson<{ result?: { summaries?: unknown } }>(
    await brokerFetch(`${API}/private/get_account_summaries`, { Authorization: `Bearer ${session.access_token}` }),
  );
  const summaries = listOf<{ currency: string; balance: number; equity: number }>(result?.summaries);
  const open = summaries.some((item) => amountOf(item.equity) !== amountOf(item.balance));
  return coinAccount(
    summaries.map((item) => ({ code: item.currency, amount: amountOf(item.balance) })),
    open ? [t("broker.warning.derivativesLeftOut")] : [],
  );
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
  },
};
