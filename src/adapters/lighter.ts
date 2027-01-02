// Lighter: the balances of a public address, the accounts under it together.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields } from "./adapter";
import { coinAccount, onCredit, type PerpHolding } from "./coins";
import { amountOf, amountOrZero, brokerFetch, listOf, readJson, SCALE, venueError } from "./http";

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
  const held = new Map<string, PerpHolding>();
  let gains = 0;
  for (const position of accounts.flatMap((account) =>
    listOf<{ symbol: string; sign: number; position: string; avg_entry_price: string; position_value: string; unrealized_pnl: string }>(account.positions ?? []),
  )) {
    const size = amountOf(position.position);
    if (size === 0) continue;
    gains += amountOf(position.unrealized_pnl);
    const symbol = `${position.symbol}-PERP`;
    held.set(symbol, {
      symbol,
      quantity: size * (position.sign < 0 ? -1 : 1) + (held.get(symbol)?.quantity ?? 0),
      entry: amountOf(position.avg_entry_price),
      mark: Math.round((Math.abs(amountOf(position.position_value)) / size) * SCALE),
    });
  }
  // The margin is without the open positions' gains.
  const credit = onCredit(gains, [...held.values()]);
  return coinAccount(
    [
      ...accounts
        .flatMap((account) => listOf<{ symbol: string; balance: string; margin_balance?: string }>(account.assets))
        // In the spot wallet, and what is set aside for perpetuals.
        .map((item) => ({ code: item.symbol, amount: amountOf(item.balance) + amountOrZero(item.margin_balance) })),
      { code: "USD", amount: credit.dollars },
    ],
    [],
    credit.positions,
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
    tracks: ["crypto", "perp"],
    fetch: fetchAccount,
    dollars: true,
  },
};
