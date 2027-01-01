// Hyperliquid: its spot markets and prices, and the balances of a public
// address. Nothing is secret here and nothing can be signed.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields, type CoinBalance } from "./adapter";
import { coinAccount, marketList, onCredit, priceList } from "./coins";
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
async function read<T>(fields: BrokerFields, type: string): Promise<T> {
  const body = JSON.stringify({ type, user: fields.address });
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
  balances.push({ code: "USDC", amount: credit.dollars });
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
  },
};
