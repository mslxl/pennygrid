// Betfair: the money in an account, with the user's own application key and
// login. What is staked on open bets counts at its stake until they settle.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields, type History, type Movement } from "./adapter";
import { amountOf, brokerFetch, listOf, readJson, refused, unreadable, venueError } from "./http";

const ACCOUNT = "https://api.betfair.com/exchange/account/json-rpc/v1";

async function login(fields: BrokerFields): Promise<string> {
  const response = await brokerFetch(
    "https://identitysso.betfair.com/api/login",
    { "X-Application": fields.appKey, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    `username=${encodeURIComponent(fields.username)}&password=${encodeURIComponent(fields.password)}`,
  );
  // From a country it does not serve, it answers with a page.
  const body = await readJson<{ token?: string; status?: string; error?: string }>(response);
  if (body.status === "SUCCESS" && body.token) return body.token;
  throw body.error?.startsWith("INVALID") ? refused() : venueError(body.error ?? body.status ?? "");
}

async function call<T>(fields: BrokerFields, token: string, method: string, params: object = {}): Promise<T> {
  const body = await readJson<{ result?: T; error?: { message?: string } }>(
    await brokerFetch(
      ACCOUNT,
      { "X-Application": fields.appKey, "X-Authentication": token, Accept: "application/json", "Content-Type": "application/json" },
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: `AccountAPING/v1.0/${method}`, params }),
    ),
  );
  if (body.error) throw venueError(body.error.message ?? "");
  if (!body.result) throw unreadable();
  return body.result;
}

async function fetchAccount(fields: BrokerFields) {
  const token = await login(fields);
  const funds = await call<{ availableToBetBalance: number; exposure: number }>(fields, token, "getAccountFunds");
  const { currencyCode } = await call<{ currencyCode?: string }>(fields, token, "getAccountDetails");
  if (!currencyCode) throw unreadable();
  const staked = Math.abs(amountOf(funds.exposure));
  return {
    csv: null, skipped: 0, positions: [], mayBeEmpty: true, covers: [],
    balances: [{ code: currencyCode, amount: amountOf(funds.availableToBetBalance) + staked }],
    warnings: staked > 0 ? [t("broker.warning.openBets")] : [],
  };
}

interface Item { refId: string; itemDate: string; amount: number; legacyData?: { marketName?: string } }

/** Its statement: what settled bets won or lost, and money in and out. */
async function history(fields: BrokerFields, since: number | null): Promise<History> {
  const token = await login(fields);
  const { currencyCode } = await call<{ currencyCode?: string }>(fields, token, "getAccountDetails");
  if (!currencyCode) throw unreadable();
  const movements: Movement[] = [];
  for (const includeItem of ["EXCHANGE", "DEPOSITS_WITHDRAWALS"]) {
    for (let fromRecord = 0; ; fromRecord += 100) {
      const body = await call<{ accountStatement?: unknown; moreAvailable?: boolean }>(fields, token, "getAccountStatement", {
        fromRecord, recordCount: 100, includeItem, itemDateRange: since === null ? {} : { from: new Date(since).toISOString() },
      });
      for (const item of listOf<Item>(body.accountStatement)) {
        const amount = amountOf(item.amount);
        if (amount === 0) continue;
        const bets = includeItem === "EXCHANGE";
        movements.push({
          id: `${includeItem}:${item.refId}:${item.itemDate}:${amount}`, at: Date.parse(item.itemDate), legs: [{ code: currencyCode, amount }],
          kind: bets ? (amount > 0 ? "reward" : "fee") : amount > 0 ? "in" : "out", note: item.legacyData?.marketName,
        });
      }
      if (!body.moreAvailable) break;
    }
  }
  // It tells no more than three months.
  return { movements, from: since ?? Math.min(Date.now(), ...movements.map((item) => item.at)) };
}

export const BETFAIR: Adapter = {
  id: "betfair",
  name: "Betfair",
  account: {
    ...accountKeys("betfair"),
    service: "Betfair",
    settings: {},
    credentials: ["appKey", "username", "password"],
    inputs: [
      { field: "appKey", testID: "app-key", placeholder: () => "Application Key" },
      { field: "username", testID: "username", placeholder: () => t("broker.username") },
      { field: "password", testID: "password", placeholder: () => t("broker.password"), masked: true },
    ],
    tracks: [],
    fetch: fetchAccount,
    history,
  },
};
