// Candles of a coin from the exchanges the quotes come from. An exchange
// lists a coin under one code; Yahoo tells coins with the same code apart by
// numbers and answers a bare code with whichever it likes, so it is asked only
// about coins checked to be the right ones.

const DAY_MS = 86_400_000;

export interface CryptoBar {
  /** When it began, in Unix milliseconds. */
  at: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Each exchange's names for the intervals, days and longer in UTC. */
const BARS = {
  "5m": { okx: "5m", binance: "5m", ms: 300_000 },
  "60m": { okx: "1H", binance: "1h", ms: 3_600_000 },
  "1d": { okx: "1Dutc", binance: "1d", ms: DAY_MS },
  "1wk": { okx: "1Wutc", binance: "1w", ms: 7 * DAY_MS },
  "1mo": { okx: "1Mutc", binance: "1M", ms: 31 * DAY_MS },
};
export type CryptoInterval = keyof typeof BARS;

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

const toBar = (row: (string | number)[]): CryptoBar => ({
  at: Number(row[0]),
  open: Number(row[1]),
  high: Number(row[2]),
  low: Number(row[3]),
  close: Number(row[4]),
  volume: Number(row[5]),
});

/** Up to `count` of the latest bars, newest first; empty when not listed. */
async function okxBars(ticker: string, interval: CryptoInterval, count: number): Promise<CryptoBar[]> {
  const bars: CryptoBar[] = [];
  while (bars.length < count) {
    // The first list has the open bar; only the other one goes back years.
    const last = bars[bars.length - 1];
    const page = last ? `history-candles?after=${last.at}&` : "candles?";
    const res = await fetch(`https://www.okx.com/api/v5/market/${page}instId=${encodeURIComponent(ticker)}-USDT&bar=${BARS[interval].okx}&limit=300`);
    if (!res.ok) throw new Error(`OKX answered ${res.status}`);
    const rows = ((await res.json()) as { data?: string[][] }).data ?? [];
    bars.push(...rows.map(toBar));
    if (rows.length < 300) break;
  }
  return bars;
}

async function binanceBars(ticker: string, interval: CryptoInterval, count: number): Promise<CryptoBar[]> {
  const bars: CryptoBar[] = [];
  while (bars.length < count) {
    const last = bars[bars.length - 1];
    const res = await fetch(
      `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(ticker)}USDT&interval=${BARS[interval].binance}&limit=1000${last ? `&endTime=${last.at - 1}` : ""}`,
    );
    if (!res.ok) throw new Error(`Binance answered ${res.status}`);
    const rows = (await res.json()) as (string | number)[][];
    bars.push(...rows.map(toBar).reverse());
    if (rows.length < 1000) break;
  }
  return bars;
}

/** The latest `count` bars against USDT, oldest first; null when no exchange
 * trades the coin now or none can be reached. */
export async function exchangeBars(ticker: string, interval: CryptoInterval, count: number): Promise<CryptoBar[] | null> {
  for (const source of [okxBars, binanceBars]) {
    try {
      const bars = (await source(ticker, interval, count)).filter((bar) => bar.low > 0);
      // An exchange keeps the bars of a coin it no longer trades.
      const oldest = Date.now() - Math.max(3 * DAY_MS, 2 * BARS[interval].ms);
      if (bars.length > 0 && bars[0].at >= oldest) return bars.slice(0, count).reverse();
    } catch {
      // The next one may have it.
    }
  }
  return null;
}
