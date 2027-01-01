// Candles of a coin from the exchanges the quotes come from. An exchange
// lists a coin under one code; Yahoo tells coins with the same code apart by
// numbers and answers a bare code with whichever it likes, so it is asked only
// about coins checked to be the right ones (`yahooCoin`).

import { BAR_MS, type CandleInterval, type CryptoBar } from "../adapters/adapter";
import { EXCHANGES } from "../adapters/registry";

/** The latest `count` bars against USDT, oldest first; null when no exchange
 * trades the coin now or none can be reached. */
export async function exchangeBars(ticker: string, interval: CandleInterval, count: number): Promise<CryptoBar[] | null> {
  for (const { coins } of EXCHANGES) {
    if (!coins.bars) continue;
    try {
      const bars = (await coins.bars(ticker, interval, count)).filter((bar) => bar.low > 0);
      // An exchange keeps the bars of a coin it no longer trades.
      const oldest = Date.now() - Math.max(3 * BAR_MS["1d"], 2 * BAR_MS[interval]);
      if (bars.length > 0 && bars[0].at >= oldest) return bars.slice(0, count).reverse();
    } catch {
      // The next one may have it.
    }
  }
  return null;
}
