// Built-in + online-synced catalog of investment assets (crypto coins from
// Binance/OKX public spot directories, plus stocks/ETFs/funds/metals).
// Lets users pick BTC/ETH/TRX/AAPL/000300 directly like currencies instead of
// manually typing instrument metadata every time.

import { signal } from "nsh";
import type { Account, Instrument } from "wealth-native";
import type { ExchangeMarket } from "../adapters/adapter";
import { EXCHANGES, exchangeOf, LISTED } from "../adapters/registry";
import { addBookCurrency } from "../ui/pickers";
import { apply, nextCommandId, shown } from "../data/state";
import { Storage } from "../data/storage";

export { allowedAssetTypes } from "../accounts/institutions";

export interface CatalogAsset {
  ticker: string;
  name: string;
  instrumentType: string;
  mic: string;
  currency: string;
  aliases?: string[];
  /** The adapter it was found by, or "local". */
  source?: string;
  exchange?: string;
  exchanges?: string[];
  markets?: string[];
}

const EXCHANGE_CATALOG_KEY = "wealth.catalog.exchanges";
interface StoredExchangeCatalog {
  at: number;
  exchanges: Record<string, ExchangeMarket[]>;
}

export const exchangeCatalog = signal<StoredExchangeCatalog | null>(null);
export const catalogSyncBusy = signal(false);
let catalogLoaded = false;

export const LOCAL_CRYPTO: CatalogAsset[] = [
  { ticker: "USDT", name: "Tether", instrumentType: "crypto", mic: "", currency: "", aliases: ["泰达币", "U"] },
  { ticker: "USDC", name: "USD Coin", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "BTC", name: "Bitcoin", instrumentType: "crypto", mic: "", currency: "", aliases: ["比特币", "大饼"] },
  { ticker: "ETH", name: "Ethereum", instrumentType: "crypto", mic: "", currency: "", aliases: ["以太坊", "以太币"] },
  { ticker: "BNB", name: "BNB", instrumentType: "crypto", mic: "", currency: "", aliases: ["币安币"] },
  { ticker: "SOL", name: "Solana", instrumentType: "crypto", mic: "", currency: "", aliases: ["索拉纳"] },
  { ticker: "TRX", name: "TRON", instrumentType: "crypto", mic: "", currency: "", aliases: ["波场"] },
  { ticker: "XRP", name: "XRP", instrumentType: "crypto", mic: "", currency: "", aliases: ["瑞波币"] },
  { ticker: "DOGE", name: "Dogecoin", instrumentType: "crypto", mic: "", currency: "", aliases: ["狗狗币"] },
  { ticker: "TON", name: "Toncoin", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "ADA", name: "Cardano", instrumentType: "crypto", mic: "", currency: "", aliases: ["艾达币"] },
  { ticker: "AVAX", name: "Avalanche", instrumentType: "crypto", mic: "", currency: "", aliases: ["雪崩"] },
  { ticker: "SUI", name: "Sui", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "LINK", name: "Chainlink", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "DOT", name: "Polkadot", instrumentType: "crypto", mic: "", currency: "", aliases: ["波卡"] },
  { ticker: "LTC", name: "Litecoin", instrumentType: "crypto", mic: "", currency: "", aliases: ["莱特币"] },
  { ticker: "BCH", name: "Bitcoin Cash", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "UNI", name: "Uniswap", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "AAVE", name: "Aave", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "ARB", name: "Arbitrum", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "OP", name: "Optimism", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "POL", name: "Polygon", instrumentType: "crypto", mic: "", currency: "", aliases: ["MATIC"] },
  { ticker: "ATOM", name: "Cosmos", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "NEAR", name: "NEAR Protocol", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "APT", name: "Aptos", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "OKB", name: "OKB", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "SHIB", name: "Shiba Inu", instrumentType: "crypto", mic: "", currency: "", aliases: ["柴犬币"] },
  { ticker: "PEPE", name: "Pepe", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "DAI", name: "Dai", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "FDUSD", name: "First Digital USD", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "USDE", name: "Ethena USDe", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "WBTC", name: "Wrapped Bitcoin", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "STETH", name: "Lido Staked ETH", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "XLM", name: "Stellar", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "FIL", name: "Filecoin", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "ICP", name: "Internet Computer", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "HBAR", name: "Hedera", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "ETC", name: "Ethereum Classic", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "INJ", name: "Injective", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "SEI", name: "Sei", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "TIA", name: "Celestia", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "WLD", name: "Worldcoin", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "RENDER", name: "Render", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "FET", name: "Artificial Superintelligence", instrumentType: "crypto", mic: "", currency: "" },
  { ticker: "XMR", name: "Monero", instrumentType: "crypto", mic: "", currency: "" },
];

export const LOCAL_STOCKS_ETFS: CatalogAsset[] = [
  // US Stocks
  { ticker: "AAPL", name: "Apple Inc.", instrumentType: "stock", mic: "XNAS", currency: "USD", aliases: ["苹果"] },
  { ticker: "MSFT", name: "Microsoft", instrumentType: "stock", mic: "XNAS", currency: "USD", aliases: ["微软"] },
  { ticker: "NVDA", name: "NVIDIA", instrumentType: "stock", mic: "XNAS", currency: "USD", aliases: ["英伟达"] },
  { ticker: "GOOGL", name: "Alphabet (Google)", instrumentType: "stock", mic: "XNAS", currency: "USD", aliases: ["谷歌"] },
  { ticker: "AMZN", name: "Amazon", instrumentType: "stock", mic: "XNAS", currency: "USD", aliases: ["亚马逊"] },
  { ticker: "META", name: "Meta Platforms", instrumentType: "stock", mic: "XNAS", currency: "USD" },
  { ticker: "TSLA", name: "Tesla", instrumentType: "stock", mic: "XNAS", currency: "USD", aliases: ["特斯拉"] },
  { ticker: "BRK.B", name: "Berkshire Hathaway B", instrumentType: "stock", mic: "XNYS", currency: "USD", aliases: ["伯克希尔"] },
  { ticker: "TSM", name: "TSMC ADR", instrumentType: "stock", mic: "XNYS", currency: "USD", aliases: ["台积电"] },
  { ticker: "AVGO", name: "Broadcom", instrumentType: "stock", mic: "XNAS", currency: "USD", aliases: ["博通"] },
  { ticker: "AMD", name: "AMD", instrumentType: "stock", mic: "XNAS", currency: "USD" },
  { ticker: "NFLX", name: "Netflix", instrumentType: "stock", mic: "XNAS", currency: "USD", aliases: ["奈飞"] },
  // US ETFs
  { ticker: "VOO", name: "Vanguard S&P 500 ETF", instrumentType: "etf", mic: "ARCX", currency: "USD", aliases: ["标普500"] },
  { ticker: "SPY", name: "SPDR S&P 500 ETF", instrumentType: "etf", mic: "ARCX", currency: "USD", aliases: ["标普500"] },
  { ticker: "QQQ", name: "Invesco QQQ Trust", instrumentType: "etf", mic: "XNAS", currency: "USD", aliases: ["纳斯达克100", "纳指"] },
  { ticker: "VTI", name: "Vanguard Total Stock Market", instrumentType: "etf", mic: "ARCX", currency: "USD" },
  { ticker: "VT", name: "Vanguard Total World Stock", instrumentType: "etf", mic: "ARCX", currency: "USD" },
  { ticker: "SCHD", name: "Schwab US Dividend Equity", instrumentType: "etf", mic: "ARCX", currency: "USD" },
  { ticker: "SGOV", name: "iShares 0-3 Month Treasury", instrumentType: "etf", mic: "ARCX", currency: "USD", aliases: ["美债"] },
  { ticker: "TLT", name: "iShares 20+ Year Treasury", instrumentType: "etf", mic: "XNAS", currency: "USD", aliases: ["长债"] },
  { ticker: "GLD", name: "SPDR Gold Shares", instrumentType: "etf", mic: "ARCX", currency: "USD", aliases: ["黄金ETF"] },
  { ticker: "IBIT", name: "iShares Bitcoin Trust", instrumentType: "etf", mic: "XNAS", currency: "USD", aliases: ["比特币ETF"] },
  // HK Stocks & ETFs
  { ticker: "0700", name: "腾讯控股", instrumentType: "stock", mic: "XHKG", currency: "HKD", aliases: ["Tencent", "00700"] },
  { ticker: "9988", name: "阿里巴巴-W", instrumentType: "stock", mic: "XHKG", currency: "HKD", aliases: ["Alibaba", "09988"] },
  { ticker: "3690", name: "美团-W", instrumentType: "stock", mic: "XHKG", currency: "HKD", aliases: ["Meituan", "03690"] },
  { ticker: "1810", name: "小米集团-W", instrumentType: "stock", mic: "XHKG", currency: "HKD", aliases: ["Xiaomi", "01810"] },
  { ticker: "2800", name: "盈富基金", instrumentType: "etf", mic: "XHKG", currency: "HKD", aliases: ["恒生指数"] },
  { ticker: "3033", name: "南方恒生科技", instrumentType: "etf", mic: "XHKG", currency: "HKD", aliases: ["恒科"] },
  // CN A-Shares & ETFs
  { ticker: "600519", name: "贵州茅台", instrumentType: "stock", mic: "XSHG", currency: "CNY", aliases: ["茅台"] },
  { ticker: "300750", name: "宁德时代", instrumentType: "stock", mic: "XSHE", currency: "CNY" },
  { ticker: "600036", name: "招商银行", instrumentType: "stock", mic: "XSHG", currency: "CNY" },
  { ticker: "510300", name: "华泰柏瑞沪深300ETF", instrumentType: "etf", mic: "XSHG", currency: "CNY", aliases: ["沪深300"] },
  { ticker: "510500", name: "南方中证500ETF", instrumentType: "etf", mic: "XSHG", currency: "CNY", aliases: ["中证500"] },
  { ticker: "159915", name: "易方达创业板ETF", instrumentType: "etf", mic: "XSHE", currency: "CNY", aliases: ["创业板"] },
  { ticker: "518880", name: "华安黄金ETF", instrumentType: "etf", mic: "XSHG", currency: "CNY", aliases: ["黄金"] },
  { ticker: "513100", name: "国泰纳斯达克100ETF", instrumentType: "etf", mic: "XSHG", currency: "CNY", aliases: ["纳指"] },
];

export const LOCAL_FUNDS: CatalogAsset[] = [
  { ticker: "110020", name: "易方达沪深300ETF联接A", instrumentType: "fund", mic: "", currency: "CNY", aliases: ["沪深300"] },
  { ticker: "005827", name: "易方达蓝筹精选混合", instrumentType: "fund", mic: "", currency: "CNY" },
  { ticker: "161725", name: "招商中证白酒指数A", instrumentType: "fund", mic: "", currency: "CNY", aliases: ["白酒"] },
  { ticker: "000216", name: "华安黄金易ETF联接A", instrumentType: "fund", mic: "", currency: "CNY", aliases: ["黄金基金"] },
  { ticker: "270042", name: "广发纳斯达克100ETF联接A", instrumentType: "fund", mic: "", currency: "CNY", aliases: ["纳指"] },
  { ticker: "003095", name: "中欧医疗健康混合A", instrumentType: "fund", mic: "", currency: "CNY", aliases: ["医疗"] },
  { ticker: "110011", name: "易方达优质精选混合", instrumentType: "fund", mic: "", currency: "CNY" },
];

export const LOCAL_METALS: CatalogAsset[] = [
  { ticker: "XAU", name: "黄金（克）", instrumentType: "metal_g", mic: "", currency: "CNY", aliases: ["Gold", "积存金", "AU"] },
  { ticker: "AU9999", name: "上海金 AU9999", instrumentType: "metal_g", mic: "", currency: "CNY", aliases: ["黄金"] },
  { ticker: "XAG", name: "白银（克）", instrumentType: "metal_g", mic: "", currency: "CNY", aliases: ["Silver", "AG"] },
  { ticker: "XAU", name: "Gold (Troy oz)", instrumentType: "metal_oz", mic: "", currency: "USD", aliases: ["黄金", "盎司"] },
  { ticker: "XAG", name: "Silver (Troy oz)", instrumentType: "metal_oz", mic: "", currency: "USD", aliases: ["白银", "盎司"] },
];

const CRYPTO_NAME_MAP = new Map(LOCAL_CRYPTO.map((c) => [c.ticker, c]));

export async function loadExchangeCatalog(): Promise<void> {
  if (catalogLoaded) return;
  catalogLoaded = true;
  try {
    const raw = await Storage.getItem(EXCHANGE_CATALOG_KEY);
    if (!raw) return;
    const { at, ...kept } = JSON.parse(raw) as Record<string, unknown>;
    if (typeof at !== "number") return;
    // Earlier versions kept the exchanges beside the time, and at first their
    // coins without pairs.
    const exchanges = (kept.exchanges ?? kept) as Record<string, (ExchangeMarket | string)[]>;
    exchangeCatalog.set({
      at,
      exchanges: Object.fromEntries(
        Object.entries(exchanges).map(([id, markets]) => [
          id,
          markets.map((item) => (typeof item === "string" ? { base: item.toUpperCase(), quote: "", symbol: item.toUpperCase() } : item)),
        ]),
      ),
    });
  } catch {
    // Ignore malformed cache.
  }
}

/** The exchanges whose lists an account chooses from: its own, or the ones
 * every book may ask. */
function exchangesFor(institution: string) {
  const own = exchangeOf(institution);
  return own ? [own] : EXCHANGES.filter(({ coins }) => !coins.ownAccountsOnly);
}

/** Syncs public spot markets from the selected exchange without API keys. */
export async function syncExchangeCatalog(institution = ""): Promise<number> {
  await loadExchangeCatalog();
  catalogSyncBusy.set(true);
  try {
    const asked = exchangesFor(institution);
    const answers = await Promise.all(
      asked.map(async ({ id, coins }) => [id, await coins.markets().catch(() => null)] as const),
    );
    const fresh = Object.fromEntries(answers.flatMap(([id, markets]) => (markets ? [[id, markets]] : [])));
    const exchanges = { ...exchangeCatalog()?.exchanges, ...fresh };
    if (Object.keys(fresh).length > 0) {
      const next = { at: Date.now(), exchanges };
      exchangeCatalog.set(next);
      void Storage.setItem(EXCHANGE_CATALOG_KEY, JSON.stringify(next));
    }
    return new Set(asked.flatMap(({ id }) => (exchanges[id] ?? []).flatMap((market) => [market.base, market.quote]))).size;
  } finally {
    catalogSyncBusy.set(false);
  }
}

/** Online public search for stocks/ETFs (Yahoo Finance) and 6-digit CN funds (Tiantian). */
export async function searchOnlineCatalog(
  query: string,
  allowedTypes: string[],
): Promise<CatalogAsset[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  // Offline or blocked, a source has nothing to add.
  const found = await Promise.all(
    LISTED.map(async ({ id, listed }) =>
      (await listed.search(q, allowedTypes).catch(() => [])).map((asset) => ({ ...asset, source: id })),
    ),
  );
  return found.flat();
}

/** Searches local + synced exchange catalog filtered by `allowedTypes` and optional `institution`. */
export function queryLocalCatalog(
  query: string,
  allowedTypes: string[],
  institution = "",
  limit = 40,
): CatalogAsset[] {
  const q = query.trim().toLowerCase();
  const out: CatalogAsset[] = [];
  const seen = new Map<string, CatalogAsset>();
  const push = (item: CatalogAsset) => {
    const key = `${item.instrumentType}:${item.ticker}:${item.mic}`;
    const existing = seen.get(key);
    if (existing && item.instrumentType === "crypto") {
      existing.markets = [...new Set([...(existing.markets ?? []), ...(item.markets ?? [])])].sort();
      existing.exchanges = [...new Set([...(existing.exchanges ?? []), ...(item.exchange ? [item.exchange] : [])])];
      existing.exchange = existing.exchange ?? item.exchange;
      if (item.exchange) existing.source = item.exchange;
      return;
    }
    if (existing) return;
    seen.set(key, item);
    out.push(item);
  };

  if (allowedTypes.includes("crypto")) {
    const synced = exchangeCatalog();
    const exchanges = exchangesFor(institution).map(({ id }) => id);
    const syncedMarkets = exchanges.flatMap((exchange) => synced?.exchanges[exchange] ?? []);
    const syncedTickers = new Set(syncedMarkets.flatMap((market) => [market.base, market.quote]));
    const hasSyncedDirectory = syncedMarkets.length > 0;

    // Before the first sync, show the offline curated list. Once an exchange
    // directory exists, only keep curated coins that the selected exchange
    // actually lists. The directory is the authority on what can be traded.
    for (const c of LOCAL_CRYPTO) {
      if (hasSyncedDirectory && !syncedTickers.has(c.ticker.toUpperCase())) continue;
      push({ ...c, source: "local" });
    }
    if (synced) {
      for (const exchange of exchanges) {
        const markets = synced.exchanges[exchange] ?? [];
        const byTicker = new Map<string, string[]>();
        for (const market of markets) {
          const list = byTicker.get(market.base) ?? [];
          list.push(`${market.base}/${market.quote}`);
          byTicker.set(market.base, list);
          const quoteList = byTicker.get(market.quote) ?? [];
          quoteList.push(`${market.base}/${market.quote}`);
          byTicker.set(market.quote, quoteList);
        }
        for (const [ticker, marketsForTicker] of byTicker) {
          const known = CRYPTO_NAME_MAP.get(ticker);
          push({
            ticker,
            name: known?.name ?? ticker,
            instrumentType: "crypto",
            mic: "",
            currency: "",
            aliases: known?.aliases,
            source: known ? "local" : exchange,
            exchange,
            markets: [...new Set(marketsForTicker)].sort(),
          });
        }
      }
    }
  }
  if (allowedTypes.includes("stock") || allowedTypes.includes("etf")) {
    for (const s of LOCAL_STOCKS_ETFS) {
      if (allowedTypes.includes(s.instrumentType)) push({ ...s, source: "local" });
    }
  }
  if (allowedTypes.includes("fund")) {
    for (const f of LOCAL_FUNDS) push({ ...f, source: "local" });
  }
  if (allowedTypes.includes("metal_g") || allowedTypes.includes("metal_oz")) {
    for (const m of LOCAL_METALS) {
      if (allowedTypes.includes(m.instrumentType)) push({ ...m, source: "local" });
    }
  }

  const filtered = q
    ? out.filter(
        (item) =>
          item.ticker.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q) ||
          (item.aliases ?? []).some((a) => a.toLowerCase().includes(q)),
      )
    : out;
  return filtered.slice(0, limit);
}

/** Crypto assets have their own units and do not carry a fiat quote currency
 * in their identity. Fiat valuation is resolved from the pair/rate at use. */
export function bookCryptoCurrency(): string {
  return "";
}

/** Finds an existing matching instrument in the book or creates it cleanly on
 * demand, returning the Instrument record. */
export function ensureCatalogInstrument(
  asset: Pick<CatalogAsset, "ticker" | "name" | "instrumentType" | "mic" | "currency">,
  account?: Account,
): Instrument | null {
  const code = asset.ticker.trim().toUpperCase();
  const kind = asset.instrumentType;
  const market = ["crypto", "metal_g", "metal_oz", "perp"].includes(kind) ? "" : asset.mic.trim().toUpperCase();
  if (!code) return null;

  const existing = shown().instruments.find(
    (item) =>
      item.ticker.toUpperCase() === code &&
      item.instrumentType === kind &&
      (kind === "crypto" || item.mic.toUpperCase() === market),
  );
  if (existing) return existing;

  const currency = kind === "crypto" ? "" : asset.currency || account?.primaryCurrency || shown().baseCurrency;

  const ok =
    (kind === "crypto" || addBookCurrency(currency)) &&
    apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: {
          type: "create_instrument",
          ticker: code,
          mic: market,
          name: asset.name.trim() || code,
          instrument_type: kind,
          currency,
          multiplier: 1,
          underlying_instrument_id: "",
          option_kind: "",
          strike_minor: 0,
          expiry_on: "",
          face_value_minor: 0,
          coupon_rate_bps: 0,
          coupon_frequency: 0,
          maturity_on: "",
          conversion_instrument_id: "",
          conversion_ratio_num: 0,
          conversion_ratio_den: 0,
        },
      }),
    );
  if (!ok) return null;
  return (
    shown().instruments.find(
      (item) =>
        item.ticker.toUpperCase() === code &&
        item.instrumentType === kind &&
        (kind === "crypto" || item.mic.toUpperCase() === market),
    ) ?? null
  );
}
