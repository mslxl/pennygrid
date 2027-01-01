// Yahoo Finance: quotes, closes and candles of listed securities and precious
// metals, currency rates, and the search for an asset.

import { inferInstrumentCurrency } from "../accounts/institutions";
import { today } from "../data/state";
import type {
  Adapter, Candle, CandleInterval, CandleSeries, Closes, FoundAsset, ListedAsset, MarketQuote,
} from "./adapter";
import { publicJson } from "./http";

const API = "https://query1.finance.yahoo.com";

interface ChartResult {
  meta?: {
    currency?: string;
    gmtoffset?: number;
    regularMarketPrice?: number;
    chartPreviousClose?: number;
    previousClose?: number;
  };
  timestamp?: number[];
  indicators?: { quote?: Partial<Record<"open" | "high" | "low" | "close" | "volume", (number | null)[]>>[] };
}

async function chart(symbol: string, query: string): Promise<ChartResult | undefined> {
  const body = await publicJson<{ chart?: { result?: ChartResult[] | null } }>(
    `${API}/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`,
  );
  return body.chart?.result?.[0];
}

/** Coins whose `<code>-USD` at Yahoo is the coin meant. ARB and TON, for two,
 * are not here: Yahoo has other tokens under them. */
const YAHOO_COINS = new Set([
  "BTC", "ETH", "USDT", "USDC", "BNB", "SOL", "TRX", "XRP", "DOGE", "ADA", "AVAX", "LINK", "DOT", "LTC", "BCH",
  "AAVE", "OP", "ATOM", "NEAR", "OKB", "SHIB", "DAI", "FDUSD", "WBTC", "STETH", "XLM", "FIL", "ICP", "HBAR", "ETC",
  "INJ", "SEI", "TIA", "WLD", "RENDER", "FET", "XMR",
]);

/** The Yahoo symbol of a coin, or null where it would be another one's. */
export function yahooCoin(ticker: string): string | null {
  return YAHOO_COINS.has(ticker) ? `${ticker}-USD` : null;
}

/** Maps an instrument to a Yahoo Finance v8 chart symbol, or null when
 * unsupported (options, bonds, an exchange not known here). */
function yahooSymbol(item: ListedAsset): string | null {
  const ticker = item.ticker.trim().toUpperCase();
  if (!ticker) return null;
  if (item.instrumentType === "metal_oz" || item.instrumentType === "metal_g") {
    if (["XAU", "AU", "GOLD", "AU9999"].includes(ticker)) return "GC=F";
    if (["XAG", "AG", "SILVER", "AG9999"].includes(ticker)) return "SI=F";
    if (["XPT", "PLATINUM"].includes(ticker)) return "PL=F";
    if (["XPD", "PALLADIUM"].includes(ticker)) return "PA=F";
    return null;
  }
  if (!["stock", "etf", "fund"].includes(item.instrumentType)) return null;
  const mic = item.mic.trim().toUpperCase();
  if (mic === "XSHG" || (!mic && item.currency === "CNY" && /^[56]\d{5}$/.test(ticker))) return `${ticker}.SS`;
  if (mic === "XSHE" || (!mic && item.currency === "CNY" && /^[013]\d{5}$/.test(ticker))) return `${ticker}.SZ`;
  if (mic === "XHKG" || (!mic && item.currency === "HKD" && /^\d{1,5}$/.test(ticker))) {
    return `${ticker.replace(/^0+/, "").padStart(4, "0")}.HK`;
  }
  const suffixes: Record<string, string> = {
    XLON: ".L",
    XTKS: ".T",
    XTSE: ".TO",
    XASX: ".AX",
    XETR: ".DE",
    XPAR: ".PA",
    XAMS: ".AS",
    XMIL: ".MI",
    XSES: ".SI",
  };
  if (mic in suffixes) return `${ticker}${suffixes[mic]}`;
  // A bare symbol is a US listing to Yahoo. On an exchange not known here it
  // would bring another company's price: that one is left to a manual price.
  const currency = mic ? inferInstrumentCurrency(mic, item.instrumentType, "") : item.currency;
  return currency === "USD" ? ticker.replace(".", "-") : null;
}

/** Yahoo prices some exchanges in a hundredth of the currency (`GBp`, pence). */
function yahooMoney(code: string | undefined): { currency: string; unit: number } {
  const hundredths: Record<string, string> = { GBp: "GBP", ZAc: "ZAR", ILA: "ILS" };
  if (code && code in hundredths) return { currency: hundredths[code], unit: 100 };
  return { currency: (code ?? "USD").toUpperCase(), unit: 1 };
}

export function previousDayOf(day: string): string {
  const parts = day.split("-").map(Number);
  if (parts.length !== 3) return day;
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - 1));
  return date.toISOString().slice(0, 10);
}

async function fetchQuote(symbol: string): Promise<MarketQuote | null> {
  const result = await chart(symbol, "range=5d&interval=1d");
  const meta = result?.meta;
  if (!meta || typeof meta.regularMarketPrice !== "number" || !Number.isFinite(meta.regularMarketPrice) || meta.regularMarketPrice <= 0) {
    return null;
  }
  const prev = meta.previousClose ?? meta.chartPreviousClose ?? null;
  const day = today();
  const { currency, unit } = yahooMoney(meta.currency);
  return {
    at: Date.now(),
    price: meta.regularMarketPrice / unit,
    previousClose: typeof prev === "number" && Number.isFinite(prev) && prev > 0 ? prev / unit : null,
    currency,
    day,
    previousDay: previousDayOf(day),
  };
}

async function fetchHistory(symbol: string, years: number): Promise<Closes | null> {
  const result = await chart(symbol, `range=${years}y&interval=1d`);
  const closes = result?.indicators?.quote?.[0]?.close;
  if (!result?.timestamp || !closes) return null;
  const { currency, unit } = yahooMoney(result.meta?.currency);
  const out: Closes = { currency, days: [], prices: [] };
  result.timestamp.forEach((seconds, index) => {
    const close = closes[index];
    if (typeof close !== "number" || !(close > 0)) return;
    out.days.push(Math.floor((seconds + (result.meta?.gmtoffset ?? 0)) / 86_400));
    out.prices.push(close / unit);
  });
  return out;
}

/** How far back each interval goes: a longer request is answered with wider
 * candles than asked for. */
const RANGES: Record<CandleInterval, { range: string; seconds: number }> = {
  "5m": { range: "5d", seconds: 300 },
  "60m": { range: "3mo", seconds: 3_600 },
  "1d": { range: "2y", seconds: 86_400 },
  "1wk": { range: "10y", seconds: 7 * 86_400 },
  "1mo": { range: "10y", seconds: 28 * 86_400 },
};

async function fetchCandles(symbol: string, interval: CandleInterval): Promise<CandleSeries | null> {
  const { range, seconds: length } = RANGES[interval];
  const result = await chart(symbol, `range=${range}&interval=${interval}`);
  const quote = result?.indicators?.quote?.[0];
  if (!result?.timestamp || !quote) return null;
  const { currency, unit } = yahooMoney(result.meta?.currency);
  const intraday = length < 86_400;
  // The offset is today's. Longer candles begin at midnight, which the other
  // half of the year's clock would move to the day before: aim at the morning.
  const shift = (result.meta?.gmtoffset ?? 0) + (intraday ? 0 : 6 * 3_600);
  const candles: Candle[] = [];
  let begunAt = 0;
  result.timestamp.forEach((seconds, index) => {
    const [open, high, low, close] = [quote.open, quote.high, quote.low, quote.close].map((list) => list?.[index]);
    if (!(typeof open === "number" && typeof high === "number" && typeof low === "number" && typeof close === "number")) return;
    if (!(low > 0)) return;
    const volume = quote.volume?.[index] ?? 0;
    const last = candles[candles.length - 1];
    // The latest price comes as a row of its own; it belongs to the candle
    // that is still open.
    if (last && seconds - begunAt < length) {
      last.high = Math.max(last.high, high / unit);
      last.low = Math.min(last.low, low / unit);
      last.close = close / unit;
      last.volume = Math.max(last.volume, volume);
      return;
    }
    begunAt = seconds;
    const at = new Date((seconds + shift) * 1000).toISOString();
    candles.push({
      at: intraday ? `${at.slice(0, 10)} ${at.slice(11, 16)}` : at.slice(0, 10),
      open: open / unit,
      high: high / unit,
      low: low / unit,
      close: close / unit,
      volume,
    });
  });
  return candles.length > 0 ? { currency, candles, flat: false } : null;
}

const YAHOO_EXCHANGE_MIC: Record<string, { mic: string; currency: string }> = {
  NMS: { mic: "XNAS", currency: "USD" },
  NGM: { mic: "XNAS", currency: "USD" },
  NCM: { mic: "XNAS", currency: "USD" },
  NYQ: { mic: "XNYS", currency: "USD" },
  PCX: { mic: "ARCX", currency: "USD" },
  BTS: { mic: "BATS", currency: "USD" },
  ASE: { mic: "XASE", currency: "USD" },
  HKG: { mic: "XHKG", currency: "HKD" },
  SHH: { mic: "XSHG", currency: "CNY" },
  SHZ: { mic: "XSHE", currency: "CNY" },
  LSE: { mic: "XLON", currency: "GBP" },
  JPX: { mic: "XTKS", currency: "JPY" },
  TOR: { mic: "XTSE", currency: "CAD" },
  ASX: { mic: "XASX", currency: "AUD" },
  SES: { mic: "XSES", currency: "SGD" },
  PNK: { mic: "OTCM", currency: "USD" },
  OQB: { mic: "OTCM", currency: "USD" },
  OQX: { mic: "OTCM", currency: "USD" },
  GER: { mic: "XETR", currency: "EUR" },
  PAR: { mic: "XPAR", currency: "EUR" },
  AMS: { mic: "XAMS", currency: "EUR" },
  MIL: { mic: "XMIL", currency: "EUR" },
};

async function search(query: string, types: string[]): Promise<FoundAsset[]> {
  if (!types.some((type) => type === "stock" || type === "etf")) return [];
  const body = await publicJson<{
    quotes?: { symbol?: string; shortname?: string; longname?: string; quoteType?: string; exchange?: string }[];
  }>(`${API}/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=8&newsCount=0`);
  return (body.quotes ?? []).flatMap((item) => {
    const type = item.quoteType === "ETF" ? "etf" : item.quoteType === "EQUITY" ? "stock" : "";
    // Without its exchange the quote currency would be a guess.
    const listing = item.exchange ? YAHOO_EXCHANGE_MIC[item.exchange] : undefined;
    if (!item.symbol || !types.includes(type) || !listing) return [];
    const ticker = item.symbol.toUpperCase().replace(/\.(SS|SZ|HK|L|T|TO|AX|DE|SI|PA|AS|MI)$/, "");
    return [{ ticker, name: item.shortname || item.longname || ticker, instrumentType: type, ...listing }];
  });
}

export const YAHOO = {
  id: "yahoo",
  name: "Yahoo Finance",
  listed: { symbolOf: yahooSymbol, quote: fetchQuote, history: fetchHistory, candles: fetchCandles, search },
} satisfies Adapter;
