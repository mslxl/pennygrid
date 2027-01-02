// dYdX: the balances of a public address, from the chain's public indexer. It
// trades perpetuals only, so there are no spot prices to take from it.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields, type History, type Movement } from "./adapter";
import { chainHash, coinAccount, daily, onCredit, perpLegs, type PerpHolding } from "./coins";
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
  return coinAccount([{ code: "USD", amount: credit.dollars }], [], credit.positions);
}

const PAGE = 100;

/** A subaccount's list, latest first, back to `from`. */
async function pages<T extends { createdAt: string }>(path: string, key: string, from: number): Promise<T[]> {
  const out: T[] = [];
  // The next page begins with the time the last one ended with.
  const seen = new Set<string>();
  let before = "";
  for (;;) {
    const body = await readJson<Record<string, unknown>>(
      await brokerFetch(`https://indexer.dydx.trade/v4/${path}&limit=${PAGE}${before ? `&createdBeforeOrAt=${encodeURIComponent(before)}` : ""}`, {}),
    );
    const rows = listOf<T>(body[key]);
    for (const row of rows) {
      const text = JSON.stringify(row);
      if (Date.parse(row.createdAt) >= from && !seen.has(text)) out.push(row);
      seen.add(text);
    }
    const last = rows[rows.length - 1];
    if (rows.length < PAGE || Date.parse(last.createdAt) < from || last.createdAt === before) return out;
    before = last.createdAt;
  }
}

interface Side { address: string; subaccountNumber?: number }

async function history(fields: BrokerFields, since: number | null): Promise<History> {
  const from = since ?? 0;
  const body = await readJson<{ subaccounts?: unknown }>(await brokerFetch(`https://indexer.dydx.trade/v4/addresses/${encodeURIComponent(fields.address)}`, {}));
  const movements = new Map<string, Movement>();
  const funding: { at: number; amount: number }[] = [];
  for (const { subaccountNumber } of listOf<{ subaccountNumber: number }>(body.subaccounts)) {
    const query = `address=${encodeURIComponent(fields.address)}&subaccountNumber=${subaccountNumber}`;
    for (const fill of await pages<{ id: string; side: string; market: string; price: string; size: string; fee: string; orderId?: string; createdAt: string }>(`fills?${query}`, "fills", from)) {
      movements.set(fill.id, {
        id: fill.id, at: Date.parse(fill.createdAt), kind: "trade", order: fill.orderId,
        legs: perpLegs(fill.side === "BUY", `${fill.market}-PERP`, amountOf(fill.size), amountOf(fill.price)), fees: [{ code: "USD", amount: amountOf(fill.fee) }],
      });
    }
    for (const item of await pages<{ id: string; sender: Side; recipient: Side; size: string; symbol: string; transactionHash?: string; createdAt: string }>(`transfers?${query}`, "transfers", from)) {
      // Between two subaccounts of the address nothing comes or goes.
      if (item.sender.address === item.recipient.address && item.sender.subaccountNumber !== undefined && item.recipient.subaccountNumber !== undefined) continue;
      const into = item.recipient.address === fields.address && item.recipient.subaccountNumber !== undefined;
      movements.set(item.id, {
        id: item.id, at: Date.parse(item.createdAt), kind: into ? "in" : "out", legs: [{ code: item.symbol, amount: (into ? 1 : -1) * amountOf(item.size) }],
        hash: chainHash(item.transactionHash), address: (into ? item.sender : item.recipient).address,
      });
    }
    for (const item of await pages<{ payment: string; createdAt: string }>(`fundingPayments?${query}`, "fundingPayments", from)) funding.push({ at: Date.parse(item.createdAt), amount: amountOf(item.payment) });
  }
  const all = [...movements.values(), ...daily("funding", funding)];
  return { movements: all, from: since ?? Math.min(Date.now(), ...all.map((item) => item.at)) };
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
    history,
    dollars: true,
  },
};
