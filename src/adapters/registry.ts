// Every adapter there is. Adding one is a file beside this one and a line here
// (and its hosts in `nsh.json`, its institution in `accounts/institutions.tsx`).

import type { AccountClient, Adapter, CoinData, KeyedData, ListedAsset, ListedData } from "./adapter";
import { ALPACA } from "./alpaca";
import { APERIODIC } from "./aperiodic";
import { ARCHITECT } from "./architect";
import { BETFAIR } from "./betfair";
import { BINANCE } from "./binance";
import { BLOCKCHAIN } from "./blockchain";
import { BYBIT } from "./bybit";
import { COINAPI } from "./coinapi";
import { COINBASE } from "./coinbase";
import { DATABENTO } from "./databento";
import { DERIBIT } from "./deribit";
import { DERIVE } from "./derive";
import { DYDX } from "./dydx";
import { EASTMONEY } from "./eastmoney";
import { FINFEED } from "./finfeed";
import { GRIDNEWS } from "./gridnews";
import { HYPERLIQUID } from "./hyperliquid";
import { IBKR } from "./ibkr";
import { KALSHI } from "./kalshi";
import { KRAKEN } from "./kraken";
import { LIGHTER } from "./lighter";
import { OKX } from "./okx";
import { POLYMARKET } from "./polymarket";
import { TARDIS } from "./tardis";
import { YAHOO } from "./yahoo";

/** Of several with the same data, the first that has an answer gives it. */
const ADAPTERS: Adapter[] = [
  OKX, BINANCE, COINBASE, KRAKEN, BYBIT, DERIBIT, HYPERLIQUID, DYDX, LIGHTER, DERIVE,
  ALPACA, IBKR, ARCHITECT,
  POLYMARKET, KALSHI, BETFAIR,
  BLOCKCHAIN,
  EASTMONEY, YAHOO,
  COINAPI, DATABENTO, FINFEED, TARDIS, GRIDNEWS, APERIODIC,
];

export const EXCHANGES = ADAPTERS.filter((item): item is Adapter & { coins: CoinData } => item.coins !== undefined);
export const LISTED = ADAPTERS.filter((item): item is Adapter & { listed: ListedData } => item.listed !== undefined);
export const KEYED = ADAPTERS.filter((item): item is Adapter & { keyed: KeyedData } => item.keyed !== undefined);

/** The exchange an account is at, by its institution's name. */
export const exchangeOf = (institution: string) =>
  EXCHANGES.find(({ id }) => id === institution.trim().toLowerCase());

/** What syncs an account, by its institution's name. */
export const accountClientOf = (institution: string): AccountClient | undefined =>
  ADAPTERS.find((item) => item.account && (item.institutions ?? [item.name]).includes(institution))?.account;

export const listedById = (id: string) => LISTED.find((item) => item.id === id)?.listed;

/** Where a security's, a fund's or a metal's prices come from; null when no
 * public source is known to have them. */
export function listedSource(item: ListedAsset): { key: string; symbol: string; listed: ListedData } | null {
  for (const { id, listed } of LISTED) {
    const symbol = listed.symbolOf(item);
    if (symbol) return { key: `${id}:${symbol}`, symbol, listed };
  }
  return null;
}

/** Where an asset's prices come from, `yahoo:<symbol>`, `cnfund:<code>` or
 * `crypto:<code>`; null when no public source is known to have them. */
export function marketSource(item: ListedAsset): string | null {
  if (item.instrumentType !== "crypto") return listedSource(item)?.key ?? null;
  const ticker = item.ticker.trim().toUpperCase();
  return ticker ? `crypto:${ticker}` : null;
}
