// dYdX: the balances of a public address, from the chain's public indexer. It
// trades perpetuals only, so there are no spot prices to take from it.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields } from "./adapter";
import { coinAccount } from "./coins";
import { amountOf, brokerFetch, listOf, readJson } from "./http";

interface Subaccount {
  equity: string;
  openPerpetualPositions?: Record<string, { unrealizedPnl: string }>;
}

async function fetchAccount(fields: BrokerFields) {
  const body = await readJson<{ subaccounts?: unknown }>(
    await brokerFetch(`https://indexer.dydx.trade/v4/addresses/${encodeURIComponent(fields.address)}`, {}),
  );
  let derivatives = false;
  const balances = listOf<Subaccount>(body.subaccounts).map((item) => {
    const open = Object.values(item.openPerpetualPositions ?? {});
    derivatives ||= open.length > 0;
    // The collateral with what is settled; an open position's gain is not.
    const unsettled = open.reduce((sum, position) => sum + amountOf(position.unrealizedPnl), 0);
    return { code: "USDC", amount: amountOf(item.equity) - unsettled };
  });
  return coinAccount(balances, derivatives ? [t("broker.warning.derivativesLeftOut")] : []);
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
    tracks: ["crypto"],
    fetch: fetchAccount,
  },
};
