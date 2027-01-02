// What an adapter is: one file per venue or data provider, which turns its
// API into the app's own types. It has the parts its source can give:
//
// - `coins`: an exchange's public markets, prices and candles;
// - `listed`: quotes, closes and candles of securities, funds and metals;
// - `keyed`: what a data provider adds with the user's own key: prices the
//   public sources have no answer for, news, figures of a market;
// - `account`: the user's own account there, read and never written.
//
// The engines ask `registry.ts` and never a venue: `brokers/` syncs accounts
// into the ledger, `quotes/` and `investments/assetCatalog.ts` keep prices and
// directories. An adapter keeps no state and does not touch the ledger.

import type { Instrument } from "wealth-native";
import { BROKER_CREDENTIALS } from "../settings/security";

export interface Adapter {
  /** Lower case; names its quotes and its kept data. */
  id: string;
  /** As the institution is called in the app. */
  name: string;
  /** The institutions it serves, when that is not just the one of its name. */
  institutions?: string[];
  coins?: CoinData;
  listed?: ListedData;
  keyed?: KeyedData;
  account?: AccountClient;
}

// ---------- an exchange's public data ----------

export interface ExchangeMarket {
  base: string;
  quote: string;
  symbol: string;
}

/** Each interval's length. */
export const BAR_MS = {
  "5m": 300_000,
  "60m": 3_600_000,
  "1d": 86_400_000,
  "1wk": 7 * 86_400_000,
  "1mo": 31 * 86_400_000,
};
export type CandleInterval = keyof typeof BAR_MS;

export interface CryptoBar {
  /** When it began, in Unix milliseconds. */
  at: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** `BASE/QUOTE` (or `BASEQUOTE`, where the exchange does not split it) → price. */
export type PairPrices = Record<string, number>;

/** Public, without a key. Each function may throw: the source then had no answer. */
export interface CoinData {
  /** Asked only for a book with an account there: a small or special market. */
  ownAccountsOnly?: boolean;
  markets: () => Promise<ExchangeMarket[]>;
  /** The whole list where there is one, so that the exchange learns nothing
   * of the book; `wanted` is for one that answers coin by coin. */
  prices: (wanted: string[]) => Promise<PairPrices>;
  /** Up to `count` of the latest bars against USDT, newest first; empty when
   * not listed. */
  bars?: (ticker: string, interval: CandleInterval, count: number) => Promise<CryptoBar[]>;
}

// ---------- securities, funds and metals ----------

/** What tells one listing from another. */
export type ListedAsset = Pick<Instrument, "ticker" | "instrumentType" | "mic" | "currency">;

export interface MarketQuote {
  /** When it was fetched, in ms. */
  at: number;
  price: number;
  previousClose: number | null;
  currency: string;
  day: string;
  previousDay: string;
}

export interface Closes {
  currency: string;
  /** Days since 1970-01-01, oldest first. */
  days: number[];
  /** The close of each day, adjusted for later splits. */
  prices: number[];
}

export interface Candle {
  /** When it began at the exchange: `YYYY-MM-DD`, with ` HH:MM` within a day.
   * A coin's days are UTC and its times local. */
  at: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CandleSeries {
  currency: string;
  candles: Candle[];
  /** One published value a day (a mainland fund), so nothing to draw a body of. */
  flat: boolean;
}

export interface FoundAsset {
  ticker: string;
  name: string;
  instrumentType: string;
  mic: string;
  currency: string;
}

/** Public, without a key. Each function may throw, as `CoinData`'s. */
export interface ListedData {
  /** What the source calls the asset, or null when it does not have it. */
  symbolOf: (item: ListedAsset) => string | null;
  quote: (symbol: string) => Promise<MarketQuote | null>;
  history: (symbol: string, years: number) => Promise<Closes | null>;
  candles: (symbol: string, interval: CandleInterval) => Promise<CandleSeries | null>;
  search: (query: string, types: string[]) => Promise<FoundAsset[]>;
}

// ---------- a data provider with a key ----------

/** A `source` is where an asset's prices come from: `yahoo:<symbol>`,
 * `cnfund:<code>` or `crypto:<code>`. Each function may throw. */
export interface KeyedData {
  /** What it is asked for, for the settings. */
  detail: () => string;
  /** It is asked without a key, and has none to enter. */
  free?: boolean;
  /** Prices of coins no exchange has, against USDT. */
  prices?: (key: string, wanted: string[]) => Promise<PairPrices>;
  /** Null for a source it does not cover. */
  quote?: (key: string, source: string) => Promise<MarketQuote | null>;
  history?: (key: string, source: string, years: number) => Promise<Closes | null>;
  /** The latest about a listed company, newest first. */
  news?: (key: string, ticker: string) => Promise<NewsItem[]>;
  /** Figures of a coin's derivatives market. */
  metrics?: (key: string, coin: string) => Promise<MarketMetric[]>;
}

export interface NewsItem {
  id: string;
  title: string;
  /** Who published it. */
  source: string;
  url: string;
  /** When, as an ISO date and time. */
  at: string;
}

export interface MarketMetric {
  id: "fundingRate" | "openInterest";
  value: number;
}

// ---------- the user's account ----------

/** What the user typed or chose, by field name. */
export type BrokerFields = Record<string, string>;

/** So much of a coin or currency. */
export interface CoinBalance {
  code: string;
  /** Scaled; negative for what is owed. */
  amount: number;
}

export interface BrokerPosition {
  symbol: string;
  name: string;
  type: string;
  mic: string;
  currency: string;
  /** Scaled; negative when short. */
  quantity: number;
  /** Per unit, scaled; 0 when the venue does not tell. */
  cost: number;
  /** The market price, or null without one. */
  price: number | null;
}

export interface BrokerData {
  /** Broker CSV for the importer: empty without activities, null from a venue
   * that is only asked for its balances. */
  csv: string | null;
  /** Activities the client could not turn into rows. */
  skipped: number;
  positions: BrokerPosition[];
  warnings: string[];
  /** Deposits and withdrawals found beside the CSV. */
  movements?: Movement[];
  /** Money in the account, by currency. */
  balances?: CoinBalance[];
  /** The only symbols the client can tell of: others the user holds are left
   * alone. Without it, a holding it does not list is one that is gone. */
  covers?: string[];
  /** An empty list of positions is an answer, not perhaps a fault. */
  mayBeEmpty?: boolean;
}

/** So much of an asset that came (positive) or went. */
export interface Leg extends CoinBalance {
  /** What it is, when not a coin or money: `perp`, `event`, `stock`… */
  type?: string;
  /** For those: as an instrument's. */
  name?: string;
  mic?: string;
  currency?: string;
}

/** One thing that happened in the account, as the venue tells it. */
export interface Movement {
  /** The venue's name for it, the same each time it is asked. */
  id: string;
  /** In ms. */
  at: number;
  /** `in` and `out` cross the account's edge: whether the other side is an
   * account of the user's is for the engine, or the user, to say. */
  kind: "trade" | "in" | "out" | "reward" | "fee";
  /** A trade has one leg each way; the others one leg. */
  legs: Leg[];
  /** What the venue took on top, each amount positive. */
  fees?: CoinBalance[];
  /** Fills with one `order` are written as one trade. */
  order?: string;
  /** The transaction on a chain, which the other side knows too. */
  hash?: string;
  /** The address on the other side. */
  address?: string;
  /** Money paid (or got) for it outside the venue, as in a P2P purchase. */
  paid?: CoinBalance;
  note?: string;
}

export interface History {
  movements: Movement[];
  /** Nothing before this was asked for or could be had, in ms. */
  from: number;
}

export interface AccountClient {
  /** Names the card's controls (`<id>-sync`). */
  id: string;
  /** The Storage prefixes of its settings and its keys. */
  storageKey: string;
  credentialsKey: string;
  /** The service, as the card's title says it. */
  service: string;
  /** Fields kept with the settings, with their defaults. */
  settings: BrokerFields;
  /** Fields that are secret: kept only when remembered, sealed. */
  credentials: string[];
  choices?: { field: string; options: { value: string; label: string }[] };
  /** `optional` ones may stay empty. */
  inputs: { field: string; testID: string; placeholder: () => string; masked?: boolean; optional?: boolean }[];
  /** The instrument types whose positions it knows all of, so that a
   * difference from the ledger means something. */
  tracks: string[];
  /** Names the imported batch. */
  fileName: string;
  /** Must throw when an answer cannot be read, never pass it for an empty account. */
  fetch: (fields: BrokerFields) => Promise<BrokerData>;
  /** What happened since `since`, or as far back as the venue tells; as `fetch`
   * it throws rather than leave something out. Without it the user is asked
   * about every change of a balance. */
  history?: (fields: BrokerFields, since: number | null) => Promise<History>;
  /** What a contract paid when its event was decided; null while it is not. */
  settled?: (symbol: string) => Promise<number | null>;
  /** Its contracts are settled in dollars kept as USDC: both are one here. */
  dollars?: boolean;
}

/** What an account client is kept under. */
export const accountKeys = (id: string) => ({
  id,
  storageKey: `wealth.${id}`,
  credentialsKey: `${BROKER_CREDENTIALS}.${id}`,
  fileName: `${id}.csv`,
});
