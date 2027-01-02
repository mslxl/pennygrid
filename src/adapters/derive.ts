// Derive: the collateral and perpetual futures of an account. Requests are
// signed with a session key, which the user registers there for the purpose
// and can revoke; the wallet's own key is never asked for.

import { t } from "nsh/i18n";
import { Wealth } from "wealth-native";
import { accountKeys, type Adapter, type BrokerFields, type History, type Movement } from "./adapter";
import { coinAccount, onCredit, perpLegs, tradeLegs, valueOf, type PerpHolding } from "./coins";
import { amountOf, amountOrZero, brokerFetch, listOf, readJson, refused, unreadable, venueError } from "./http";

const API = "https://api.derive.xyz/v3/private";

async function call<T>(fields: BrokerFields, method: string, params: object): Promise<T> {
  const at = String(Date.now());
  let signature: string;
  try {
    signature = Wealth.evmSign(fields.sessionKey, at);
  } catch {
    throw refused();
  }
  const body = await readJson<{ result?: T; error?: { code?: number; message?: string; data?: unknown } }>(
    await brokerFetch(
      `${API}/${method}`,
      {
        "Content-Type": "application/json",
        "X-DeriveWallet": fields.address,
        "X-DeriveTimestamp": at,
        "X-DeriveSignature": signature,
      },
      JSON.stringify(params),
    ),
  );
  // 14xxx: the signature, the session key or its rights.
  if (body.error) throw Math.floor((body.error.code ?? 0) / 1000) === 14 ? refused() : venueError(`${body.error.code} ${body.error.message ?? ""}`);
  if (!body.result) throw unreadable();
  return body.result;
}

interface Subaccount {
  /** The rest is not to be relied on then. */
  failed_to_fetch?: boolean;
  collaterals?: unknown;
  positions?: unknown;
}

async function fetchAccount(fields: BrokerFields) {
  const { subaccount_ids: ids } = await call<{ subaccount_ids?: unknown }>(fields, "get_account", { wallet: fields.address });
  const balances: { code: string; amount: number }[] = [];
  const held = new Map<string, PerpHolding>();
  let gains = 0;
  let others = false;
  for (const id of listOf<number>(ids)) {
    const account = await call<Subaccount>(fields, "get_subaccount", { subaccount_id: id });
    if (account.failed_to_fetch) throw unreadable();
    for (const item of listOf<{ asset_name: string; amount: string }>(account.collaterals)) {
      balances.push({ code: item.asset_name, amount: amountOf(item.amount) });
    }
    for (const item of listOf<{
      instrument_name: string; instrument_type: string; amount: string; average_price: string; mark_price: string; mark_value: string;
    }>(account.positions)) {
      const quantity = amountOf(item.amount);
      if (quantity === 0) continue;
      if (item.instrument_type !== "perp") {
        others = true;
        continue;
      }
      // What the position is worth beyond what was settled into the cash.
      gains += amountOrZero(item.mark_value);
      held.set(item.instrument_name, {
        symbol: item.instrument_name,
        quantity: quantity + (held.get(item.instrument_name)?.quantity ?? 0),
        entry: amountOf(item.average_price),
        mark: amountOf(item.mark_price),
      });
    }
  }
  const credit = onCredit(gains, [...held.values()]);
  return coinAccount(
    [...balances, { code: "USD", amount: credit.dollars }],
    others ? [t("broker.warning.derivativesLeftOut")] : [],
    credit.positions,
  );
}

/** The trades; its deposits and withdrawals show as differences to confirm. */
async function history(fields: BrokerFields, since: number | null): Promise<History> {
  const { subaccount_ids: ids } = await call<{ subaccount_ids?: unknown }>(fields, "get_account", { wallet: fields.address });
  const movements: Movement[] = [];
  for (const id of listOf<number>(ids)) {
    for (let page = 1; ; page += 1) {
      const body = await call<{ trades?: unknown; pagination?: { num_pages?: number } }>(fields, "get_trade_history", {
        subaccount_id: id, page, page_size: 500, ...(since === null ? {} : { from_timestamp: since }),
      });
      for (const item of listOf<{
        trade_id: string; order_id: string; timestamp: number; direction: string; instrument_name: string; trade_amount: string; trade_price: string; trade_fee: string; is_transfer?: boolean;
      }>(body.trades)) {
        const [buy, quantity, price] = [item.direction === "buy", amountOf(item.trade_amount), amountOf(item.trade_price)];
        const perp = item.instrument_name.endsWith("-PERP");
        // `ETH-USDC` is a coin; an option has more parts, and is left out.
        const pair = item.instrument_name.split("-");
        if (item.is_transfer || (!perp && pair.length !== 2)) continue;
        movements.push({
          id: item.trade_id, at: item.timestamp, kind: "trade", order: item.order_id,
          legs: perp ? perpLegs(buy, item.instrument_name, quantity, price) : tradeLegs(buy, pair[0], quantity, pair[1], valueOf(quantity, price)),
          fees: [{ code: perp ? "USD" : pair[1], amount: amountOrZero(item.trade_fee) }],
        });
      }
      if (page >= (body.pagination?.num_pages ?? 1)) break;
    }
  }
  return { movements, from: since ?? Math.min(Date.now(), ...movements.map((item) => item.at)) };
}

export const DERIVE: Adapter = {
  id: "derive",
  name: "Derive",
  account: {
    ...accountKeys("derive"),
    service: "Derive",
    settings: { address: "" },
    credentials: ["sessionKey"],
    inputs: [
      { field: "address", testID: "address", placeholder: () => t("broker.address", { example: "0x…" }) },
      { field: "sessionKey", testID: "session-key", placeholder: () => t("broker.sessionKey"), masked: true },
    ],
    tracks: ["crypto", "perp"],
    fetch: fetchAccount,
    history,
    dollars: true,
  },
};
