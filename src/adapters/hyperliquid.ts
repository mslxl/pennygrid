// Hyperliquid: its spot markets and prices, and the balances of a public
// address. Nothing is secret here and nothing can be signed.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields, type CoinBalance, type History, type Movement } from "./adapter";
import { chainHash, coinAccount, daily, marketList, onCredit, perpLegs, priceList, tradeLegs, valueOf } from "./coins";
import { amountOf, amountOrZero, brokerFetch, listOf, publicJson, SCALE, unreadable } from "./http";

const INFO = "https://api.hyperliquid.xyz/info";
/** Bitcoin, ether and SOL as Unit brings them there. */
const WRAPPED: Record<string, string> = { UBTC: "BTC", UETH: "ETH", USOL: "SOL" };
const coinOf = (name: string) => WRAPPED[name] ?? name.toUpperCase();

interface SpotMeta {
  tokens: { name: string; index: number }[];
  universe: { name: string; tokens: number[] }[];
}

/** The pairs, by the name their prices come under (`@107`). */
async function spot() {
  const [meta, prices] = await publicJson<[SpotMeta, { coin: string; markPx: string; dayNtlVlm: string }[]]>(INFO, {
    type: "spotMetaAndAssetCtxs",
  });
  const tokens = new Map(meta.tokens.map((token) => [token.index, coinOf(token.name)]));
  const pairs = meta.universe.map((pair) => ({
    symbol: pair.name,
    base: tokens.get(pair.tokens[0]),
    quote: tokens.get(pair.tokens[1]),
  }));
  return { pairs, prices };
}

const TRIES = 3;
const RETRY_MS = 500;

/** What the address has of `type`. It sometimes answers `null` for a moment,
 * which must not pass for an empty account. */
async function read<T>(fields: BrokerFields, type: string, more: object = {}): Promise<T> {
  const body = JSON.stringify({ type, user: fields.address, ...more });
  for (let attempt = 1; ; attempt += 1) {
    const response = await brokerFetch(INFO, { "Content-Type": "application/json" }, body);
    const value = (await response.json().catch(() => null)) as T | null;
    if (value !== null) return value;
    if (attempt === TRIES) throw unreadable();
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
}

async function fetchAccount(fields: BrokerFields) {
  const mode = await read<string>(fields, "userAbstraction");
  const wallet = await read<{ balances?: unknown }>(fields, "spotClearinghouseState");
  const balances: CoinBalance[] = listOf<{ coin: string; total: string }>(wallet.balances)
    // `+10` is a bet on an outcome, no coin.
    .filter((item) => /^[A-Za-z]/.test(item.coin))
    .map((item) => ({ code: coinOf(item.coin), amount: amountOf(item.total) }));
  const perps = await read<{ marginSummary?: { accountValue: string }; assetPositions?: unknown }>(fields, "clearinghouseState");
  const held = listOf<{
    position: { coin: string; szi: string; entryPx?: string | null; positionValue: string; unrealizedPnl: string };
  }>(perps.assetPositions).map(({ position }) => {
    const quantity = amountOf(position.szi);
    return {
      symbol: `${position.coin}-PERP`,
      quantity,
      entry: amountOrZero(position.entryPx),
      mark: quantity === 0 ? 0 : Math.round((amountOf(position.positionValue) / Math.abs(quantity)) * SCALE),
    };
  });
  // A unified account keeps its dollars in the spot wallet, counted above,
  // and only what is open stands to change them.
  const dollars =
    mode === "unifiedAccount" || mode === "portfolioMargin"
      ? listOf<{ position: { unrealizedPnl: string } }>(perps.assetPositions).reduce((sum, item) => sum + amountOf(item.position.unrealizedPnl), 0)
      : amountOf(perps.marginSummary?.accountValue);
  const credit = onCredit(dollars, held);
  balances.push({ code: "USD", amount: credit.dollars });
  const staked = await read<{ delegated: string; undelegated: string; totalPendingWithdrawal: string }>(
    fields,
    "delegatorSummary",
  );
  balances.push({
    code: "HYPE",
    amount: amountOf(staked.delegated) + amountOf(staked.undelegated) + amountOf(staked.totalPendingWithdrawal),
  });
  return coinAccount(balances, [], credit.positions);
}

/** A list told from a time on, so much at a time. */
async function since<T extends { time: number }>(fields: BrokerFields, type: string, from: number): Promise<T[]> {
  const out: T[] = [];
  for (let startTime = from; ; ) {
    const rows = listOf<T>(await read<unknown>(fields, type, { startTime }));
    out.push(...rows);
    const last = rows[rows.length - 1]?.time ?? 0;
    // A short page is the last one.
    if (rows.length < 500 || last < startTime) return out;
    startTime = last + 1;
  }
}

interface Fill { coin: string; px: string; sz: string; side: "A" | "B"; time: number; tid: number; oid: number; fee: string; feeToken: string }
interface Update {
  time: number; hash: string;
  delta: { type: string; usdc?: string; amount?: string; token?: string; fee?: string; user?: string; destination?: string };
}

async function history(fields: BrokerFields, from: number | null): Promise<History> {
  const start = from ?? 0;
  const pairs = new Map((await spot()).pairs.map((pair) => [pair.symbol, pair]));
  const movements: Movement[] = [];
  for (const fill of await since<Fill>(fields, "userFillsByTime", start)) {
    const [buy, quantity, price] = [fill.side === "B", amountOf(fill.sz), amountOf(fill.px)];
    const pair = fill.coin.startsWith("@") || fill.coin.includes("/") ? pairs.get(fill.coin) : undefined;
    // `xyz:NVDA` is of a market others run there, which the account leaves out;
    // `#123` and a pair gone from the list cannot be told.
    if (!pair && !/^[A-Za-z0-9]+$/.test(fill.coin)) continue;
    movements.push({
      id: `fill:${fill.tid}`, at: fill.time, kind: "trade", order: String(fill.oid),
      legs: pair?.base && pair.quote ? tradeLegs(buy, pair.base, quantity, pair.quote, valueOf(quantity, price)) : perpLegs(buy, `${fill.coin}-PERP`, quantity, price),
      fees: [{ code: pair ? coinOf(fill.feeToken) : "USD", amount: amountOrZero(fill.fee) }],
    });
  }
  const funding = await since<{ time: number; delta: { coin: string; usdc: string } }>(fields, "userFunding", start);
  movements.push(...daily("funding", funding.filter(({ delta }) => !delta.coin.includes(":")).map(({ time, delta }) => ({ at: time, amount: amountOf(delta.usdc) }))));
  const own = fields.address.toLowerCase();
  for (const { time, hash, delta } of await since<Update>(fields, "userNonFundingLedgerUpdates", start)) {
    const code = delta.token && !delta.usdc ? coinOf(delta.token.split(":")[0]) : "USDC";
    const amount = amountOrZero(delta.usdc ?? delta.amount);
    const fee = amountOrZero(delta.fee);
    // Some of its updates share a hash of zeros.
    const common = { id: `${delta.type}:${hash}:${time}:${code}`, at: time, hash: chainHash(hash) };
    const sender = delta.user?.toLowerCase();
    if (delta.type === "deposit") movements.push({ ...common, kind: "in", legs: [{ code, amount }], address: fields.address });
    // The fee is taken of what arrives.
    else if (delta.type === "withdraw") movements.push({ ...common, kind: "out", legs: [{ code, amount: -amount }], fees: [{ code, amount: fee }], address: fields.address });
    else if (["spotTransfer", "internalTransfer", "subAccountTransfer", "send"].includes(delta.type) && sender !== delta.destination?.toLowerCase()) {
      movements.push(
        sender === own
          ? { ...common, kind: "out", legs: [{ code, amount: -(amount + fee) }], fees: [{ code, amount: fee }], address: delta.destination }
          : { ...common, kind: "in", legs: [{ code, amount }], address: delta.user },
      );
    } else if (delta.type === "rewardsClaim") movements.push({ ...common, kind: "reward", legs: [{ code, amount }] });
  }
  return { movements, from: from ?? Math.min(Date.now(), ...movements.map((item) => item.at)) };
}

export const HYPERLIQUID: Adapter = {
  id: "hyperliquid",
  name: "Hyperliquid",
  coins: {
    ownAccountsOnly: true,
    markets: async () => marketList((await spot()).pairs),
    prices: async () => {
      const { pairs, prices } = await spot();
      const names = new Map(pairs.map((pair) => [pair.symbol, `${pair.base}/${pair.quote}`]));
      // The price of a pair nobody trades says nothing.
      return priceList(prices.filter((row) => Number(row.dayNtlVlm) > 0).map((row) => [names.get(row.coin) ?? "", row.markPx]));
    },
  },
  account: {
    ...accountKeys("hyperliquid"),
    service: "Hyperliquid",
    settings: { address: "" },
    credentials: [],
    inputs: [{ field: "address", testID: "address", placeholder: () => t("broker.address", { example: "0x…" }) }],
    tracks: ["crypto", "perp"],
    fetch: fetchAccount,
    history,
    dollars: true,
  },
};
