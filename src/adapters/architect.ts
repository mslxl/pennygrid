// AX Exchange (Architect): perpetual futures on currencies, shares and goods.
// The money and the positions of an account with the user's own API key.

import { accountKeys, type Adapter, type BrokerFields } from "./adapter";
import { coinAccount, onCredit } from "./coins";
import { amountOf, brokerFetch, listOf, readJson, refused, SCALE } from "./http";

const API = "https://gateway.architect.exchange/api";

async function fetchAccount(fields: BrokerFields) {
  const { token } = await readJson<{ token?: string }>(
    await brokerFetch(
      `${API}/authenticate`,
      { "Content-Type": "application/json", Accept: "application/json" },
      JSON.stringify({ api_key: fields.key, api_secret: fields.secret, expiration_seconds: 300 }),
    ),
  );
  if (!token) throw refused();
  const read = async <T>(path: string) =>
    readJson<T>(await brokerFetch(`${API}${path}`, { Authorization: `Bearer ${token}`, Accept: "application/json" }));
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
  },
};
