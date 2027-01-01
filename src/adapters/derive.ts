// Derive: the collateral and perpetual futures of an account. Requests are
// signed with a session key, which the user registers there for the purpose
// and can revoke; the wallet's own key is never asked for.

import { t } from "nsh/i18n";
import { Wealth } from "wealth-native";
import { accountKeys, type Adapter, type BrokerFields } from "./adapter";
import { coinAccount, onCredit, type PerpHolding } from "./coins";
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
    [...balances, { code: "USDC", amount: credit.dollars }],
    others ? [t("broker.warning.derivativesLeftOut")] : [],
    credit.positions,
  );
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
  },
};
