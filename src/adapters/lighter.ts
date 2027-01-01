// Lighter: the balances of a public address, the accounts under it together.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields } from "./adapter";
import { coinAccount } from "./coins";
import { amountOf, amountOrZero, brokerFetch, listOf, readJson, venueError } from "./http";

interface Account {
  assets?: unknown;
  positions?: unknown;
}

async function fetchAccount(fields: BrokerFields) {
  const body = await readJson<{ code?: number; message?: string; accounts?: unknown }>(
    await brokerFetch(
      `https://mainnet.zklighter.elliot.ai/api/v1/account?by=l1_address&value=${encodeURIComponent(fields.address)}`,
      {},
    ),
  );
  if (body.code !== 200) throw venueError(`${body.code} ${body.message ?? ""}`);
  const accounts = listOf<Account>(body.accounts);
  const open = accounts
    .flatMap((account) => listOf<{ position: string }>(account.positions ?? []))
    .some((item) => amountOf(item.position) !== 0);
  return coinAccount(
    accounts
      .flatMap((account) => listOf<{ symbol: string; balance: string; margin_balance?: string }>(account.assets))
      // In the spot wallet, and what is set aside for perpetuals.
      .map((item) => ({ code: item.symbol, amount: amountOf(item.balance) + amountOrZero(item.margin_balance) })),
    open ? [t("broker.warning.derivativesLeftOut")] : [],
  );
}

export const LIGHTER: Adapter = {
  id: "lighter",
  name: "Lighter",
  account: {
    ...accountKeys("lighter"),
    service: "Lighter",
    settings: { address: "" },
    credentials: [],
    inputs: [{ field: "address", testID: "address", placeholder: () => t("broker.address", { example: "0x…" }) }],
    tracks: ["crypto"],
    fetch: fetchAccount,
  },
};
