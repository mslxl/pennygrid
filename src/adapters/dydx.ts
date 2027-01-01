// dYdX: the balances of a public address, from the chain's public indexer. It
// trades perpetuals only, so there are no spot prices to take from it.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields } from "./adapter";
import { coinAccount, onCredit, type PerpHolding } from "./coins";
import { amountOf, brokerFetch, listOf, readJson, SCALE } from "./http";

interface Subaccount {
  equity: string;
  openPerpetualPositions?: Record<string, { market: string; size: string; entryPrice: string; unrealizedPnl: string }>;
}

async function fetchAccount(fields: BrokerFields) {
  const body = await readJson<{ subaccounts?: unknown }>(
    await brokerFetch(`https://indexer.dydx.trade/v4/addresses/${encodeURIComponent(fields.address)}`, {}),
  );
  const accounts = listOf<Subaccount>(body.subaccounts);
  const held = new Map<string, PerpHolding>();
  for (const position of accounts.flatMap((account) => Object.values(account.openPerpetualPositions ?? {}))) {
    const quantity = amountOf(position.size);
    if (quantity === 0) continue;
    const entry = amountOf(position.entryPrice);
    const perp = { symbol: `${position.market}-PERP`, quantity, entry, mark: entry + Math.round((amountOf(position.unrealizedPnl) / quantity) * SCALE) };
    // The same market in two subaccounts is one position here.
    const other = held.get(perp.symbol);
    held.set(perp.symbol, other ? { ...perp, quantity: quantity + other.quantity } : perp);
  }
  const credit = onCredit(accounts.reduce((sum, account) => sum + amountOf(account.equity), 0), [...held.values()]);
  return coinAccount([{ code: "USDC", amount: credit.dollars }], [], credit.positions);
}

export const DYDX: Adapter = {
  id: "dydx",
  name: "dYdX",
  account: {
    ...accountKeys("dydx"),
    service: "dYdX",
    settings: { address: "" },
    credentials: [],
    inputs: [{ field: "address", testID: "address", placeholder: () => t("broker.address", { example: "dydx1…" }) }],
    tracks: ["crypto", "perp"],
    fetch: fetchAccount,
  },
};
