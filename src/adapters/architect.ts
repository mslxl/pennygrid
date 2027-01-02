// AX Exchange (Architect): perpetual futures on currencies, shares and goods.
// The money and the positions of an account with the user's own API key.

import { accountKeys, type Adapter, type BrokerFields, type History, type Movement } from "./adapter";
import { coinAccount, onCredit, perpLegs } from "./coins";
import { amountOf, amountOrZero, brokerFetch, listOf, readJson, refused, SCALE } from "./http";

const API = "https://gateway.architect.exchange/api";

type Read = <T>(path: string) => Promise<T>;

async function signIn(fields: BrokerFields): Promise<Read> {
  const { token } = await readJson<{ token?: string }>(
    await brokerFetch(
      `${API}/authenticate`,
      { "Content-Type": "application/json", Accept: "application/json" },
      JSON.stringify({ api_key: fields.key, api_secret: fields.secret, expiration_seconds: 300 }),
    ),
  );
  if (!token) throw refused();
  return async <T>(path: string) => readJson<T>(await brokerFetch(`${API}${path}`, { Authorization: `Bearer ${token}`, Accept: "application/json" }));
}

async function fetchAccount(fields: BrokerFields) {
  const read = await signIn(fields);
  const { balances } = await read<{ balances?: unknown }>("/balances");
  const { positions } = await read<{ positions?: unknown }>("/positions");
  const money = listOf<{ symbol: string; amount: string }>(balances).map((item) => ({ code: item.symbol, amount: amountOf(item.amount) }));
  const held = listOf<{ symbol: string; signed_quantity: number; signed_notional: string; signed_cost_basis: string }>(positions)
    .filter((item) => item.signed_quantity !== 0)
    .map((item) => {
      const quantity = amountOf(item.signed_quantity);
      const each = (value: string) => Math.round((Math.abs(amountOf(value)) / Math.abs(quantity)) * SCALE);
      return { symbol: item.symbol, quantity, entry: each(item.signed_cost_basis), mark: each(item.signed_notional) };
    });
  const gains = held.reduce((sum, perp) => sum + Math.round((perp.quantity * (perp.mark - perp.entry)) / SCALE), 0);
  const credit = onCredit(gains, held);
  return { ...coinAccount([...money, { code: "USD", amount: credit.dollars }], [], credit.positions), mayBeEmpty: true };
}

async function pages<T>(read: Read, path: string, key: string): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  do {
    const body: Record<string, unknown> = await read(`${path}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    out.push(...listOf<T>(body[key]));
    cursor = typeof body.next_cursor === "string" && body.next_cursor ? body.next_cursor : null;
  } while (cursor);
  return out;
}

/** `EURUSD-PERP`, as the account's positions name it. */
async function history(fields: BrokerFields, since: number | null): Promise<History> {
  const read = await signIn(fields);
  const from = since ?? Date.UTC(2025, 0, 1);
  const range = `start_timestamp_ns=${from}000000&end_timestamp_ns=${Date.now()}000000`;
  const movements: Movement[] = [];
  for (const fill of await pages<{ trade_id: string; order_id: string; timestamp: string; symbol: string; price: string; quantity: number; fee?: string; side: string }>(read, `/fills?${range}`, "fills")) {
    movements.push({
      id: `fill:${fill.trade_id}`, at: Date.parse(fill.timestamp), kind: "trade", order: fill.order_id,
      legs: perpLegs(fill.side === "B", fill.symbol, amountOf(fill.quantity), amountOf(fill.price)), fees: [{ code: "USD", amount: amountOrZero(fill.fee) }],
    });
  }
  const types = "&transaction_types=deposit,withdrawal,funding";
  for (const item of await pages<{ event_id: string; symbol: string; timestamp: string; amount: string; transaction_type: string }>(read, `/transactions?${range}${types}`, "transactions")) {
    const amount = amountOf(item.amount);
    const moved = item.transaction_type === "deposit" || item.transaction_type === "withdrawal";
    if (amount === 0 || (!moved && item.transaction_type !== "funding")) continue;
    movements.push({
      id: item.event_id, at: Date.parse(item.timestamp), legs: [{ code: item.symbol, amount }], note: moved ? undefined : "funding",
      kind: moved ? (amount > 0 ? "in" : "out") : amount > 0 ? "reward" : "fee",
    });
  }
  return { movements, from };
}

export const ARCHITECT: Adapter = {
  id: "architect",
  name: "AX Exchange",
  account: {
    ...accountKeys("architect"),
    service: "AX Exchange",
    settings: {},
    credentials: ["key", "secret"],
    inputs: [
      { field: "key", testID: "key", placeholder: () => "AX API Key" },
      { field: "secret", testID: "secret", placeholder: () => "AX API Secret", masked: true },
    ],
    tracks: ["perp"],
    fetch: fetchAccount,
    history,
  },
};
