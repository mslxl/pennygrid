// Binance: spot markets, prices and candles, and the spot, funding and savings
// wallets of an account and what happened in them, with the user's own API key.

import {
  accountKeys, type Adapter, type BrokerFields, type CandleInterval, type CryptoBar, type ExchangeMarket, type History, type Movement,
} from "./adapter";
import { chainHash, coinAccount, DAY_MS, inTurn, marketList, priceList, toBar, tradeLegs, windows } from "./coins";
import { amountOf, amountOrZero, brokerFetch, listOf, publicJson, readJson } from "./http";
import { hmac, toHex, utf8 } from "./signing";

const API = "https://api.binance.com/api/v3";
const BARS: Record<CandleInterval, string> = { "5m": "5m", "60m": "1h", "1d": "1d", "1wk": "1w", "1mo": "1M" };

async function bars(ticker: string, interval: CandleInterval, count: number): Promise<CryptoBar[]> {
  const out: CryptoBar[] = [];
  while (out.length < count) {
    const last = out[out.length - 1];
    const rows = await publicJson<(string | number)[][]>(
      `${API}/klines?symbol=${encodeURIComponent(ticker)}USDT&interval=${BARS[interval]}&limit=1000${last ? `&endTime=${last.at - 1}` : ""}`,
    );
    out.push(...rows.map(toBar).reverse());
    if (rows.length < 1000) break;
  }
  return out;
}

/** Savings that can be taken out any time sit in the spot wallet as `LDBTC`. */
const coinOf = (asset: string) => (/^LD[A-Z0-9]{3,}$/.test(asset) ? asset.slice(2) : asset);

const HOST = "https://api.binance.com";
/** What most coins are traded against. */
const QUOTES = ["USDT", "USDC", "FDUSD", "BUSD", "TUSD", "BTC", "ETH", "BNB", "EUR", "TRY", "USD1"];
/** How far back it is asked for anything but trades, which it has all of. */
const YEARS_MS = 3 * 365 * DAY_MS;
/** A look at one pair's trades costs 20 of the 6,000 a minute allows. */
const PAIRS_A_MINUTE = 200;
const PAIRS_AT_ONCE = 40;

async function signed<T>(fields: BrokerFields, path: string, params: Record<string, string | number> = {}, post = false): Promise<T> {
  const query = Object.entries({ ...params, recvWindow: 20000, timestamp: Date.now() }).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&");
  const signature = toHex(await hmac("SHA-256", utf8(fields.secret), utf8(query)));
  return readJson<T>(await brokerFetch(`${HOST}${path}?${query}&signature=${signature}`, { "X-MBX-APIKEY": fields.key }, post ? "" : undefined));
}

async function fetchAccount(fields: BrokerFields) {
  const spot = await signed<{ balances?: unknown }>(fields, "/api/v3/account", { omitZeroBalances: "true" });
  const funding = await signed<unknown>(fields, "/sapi/v1/asset/get-funding-asset", {}, true);
  const locked = await signed<{ rows?: unknown }>(fields, "/sapi/v1/simple-earn/locked/position", { size: 100 });
  const sum = (...parts: unknown[]) => parts.reduce((total: number, part) => total + amountOrZero(part), 0);
  return coinAccount([
    ...listOf<{ asset: string; free: string; locked: string }>(spot.balances).map((item) => ({ code: coinOf(item.asset), amount: amountOf(item.free) + amountOf(item.locked) })),
    ...listOf<{ asset: string; free: string; locked?: string; freeze?: string; withdrawing?: string }>(funding).map((item) => ({ code: coinOf(item.asset), amount: sum(item.free, item.locked, item.freeze, item.withdrawing) })),
    ...listOf<{ asset: string; amount: string }>(locked.rows ?? []).map((item) => ({ code: item.asset, amount: amountOf(item.amount) })),
  ]);
}

interface Trade {
  symbol: string; id: number; orderId: number; qty: string; quoteQty: string; commission: string; commissionAsset: string; time: number; isBuyer: boolean;
}

/** A pair's trades since `from`, the latest page first. */
async function tradesOf(fields: BrokerFields, market: ExchangeMarket, from: number): Promise<Movement[]> {
  const out: Movement[] = [];
  let before: number | null = null;
  for (;;) {
    const page: Trade[] = listOf<Trade>(
      await signed<unknown>(fields, "/api/v3/myTrades", { symbol: market.symbol, limit: 1000, ...(before === null ? {} : { fromId: Math.max(0, before - 1000) }) }),
    );
    const fresh = page.filter((trade) => (before === null || trade.id < before) && trade.time >= from);
    for (const trade of fresh) {
      out.push({
        id: `trade:${market.symbol}:${trade.id}`, at: trade.time, kind: "trade", order: `${market.symbol}:${trade.orderId}`,
        legs: tradeLegs(trade.isBuyer, market.base, amountOf(trade.qty), market.quote, amountOf(trade.quoteQty)),
        fees: [{ code: trade.commissionAsset, amount: amountOf(trade.commission) }],
      });
    }
    if (page.length === 0 || page[0].id === 0 || fresh.length === 0 || page[0].time < from) return out;
    before = page[0].id;
  }
}

/** Whether what is known to have happened to a coin makes what is held of it. */
function addsUp(code: string, held: number, movements: Movement[]): boolean {
  let [sum, turnover] = [0, held];
  for (const { kind, legs, fees } of movements) {
    // What was sent away has its fee in it already.
    const changes = [...legs, ...(kind === "trade" ? fees ?? [] : []).map((fee) => ({ ...fee, amount: -fee.amount }))];
    for (const change of changes) {
      if (change.code !== code) continue;
      sum += change.amount;
      turnover += Math.abs(change.amount);
    }
  }
  return Math.abs(held - sum) <= turnover / 1000;
}

async function history(fields: BrokerFields, since: number | null): Promise<History> {
  const now = Date.now();
  const from = since ?? now - YEARS_MS;
  const out: Movement[] = [];
  for (const [startTime, endTime] of windows(from, now, 89 * DAY_MS)) {
    const range = { startTime, endTime, limit: 1000 };
    for (const item of listOf<{ id: string; coin: string; amount: string; txId?: string; insertTime: number }>(
      await signed<unknown>(fields, "/sapi/v1/capital/deposit/hisrec", { ...range, status: 1 }),
    )) out.push({ id: `deposit:${item.id}`, at: item.insertTime, kind: "in", legs: [{ code: item.coin, amount: amountOf(item.amount) }], hash: chainHash(item.txId) });
    for (const item of listOf<{ id: string; coin: string; amount: string; transactionFee: string; address?: string; txId?: string; applyTime: string }>(
      await signed<unknown>(fields, "/sapi/v1/capital/withdraw/history", { ...range, status: 6 }),
    )) {
      const fee = amountOrZero(item.transactionFee);
      out.push({
        id: `withdraw:${item.id}`, at: Date.parse(`${item.applyTime.replace(" ", "T")}Z`), kind: "out", legs: [{ code: item.coin, amount: -(amountOf(item.amount) + fee) }],
        fees: [{ code: item.coin, amount: fee }], hash: chainHash(item.txId), address: item.address,
      });
    }
    const { rows } = await signed<{ rows?: unknown }>(fields, "/sapi/v1/asset/assetDividend", { ...range, limit: 500 });
    for (const item of listOf<{ id: number; asset: string; amount: string; divTime: number; enInfo?: string }>(rows ?? [])) {
      out.push({ id: `dividend:${item.id}`, at: item.divTime, kind: "reward", legs: [{ code: item.asset, amount: amountOf(item.amount) }], note: item.enInfo });
    }
  }
  for (const [startTime, endTime] of windows(from, now, 30 * DAY_MS)) {
    const { list } = await signed<{ list?: unknown }>(fields, "/sapi/v1/convert/tradeFlow", { startTime, endTime, limit: 1000 });
    for (const item of listOf<{ orderId: number; orderStatus: string; fromAsset: string; fromAmount: string; toAsset: string; toAmount: string; createTime: number }>(list ?? [])) {
      if (item.orderStatus !== "SUCCESS") continue;
      out.push({ id: `convert:${item.orderId}`, at: item.createTime, kind: "trade", legs: [{ code: item.fromAsset, amount: -amountOf(item.fromAmount) }, { code: item.toAsset, amount: amountOf(item.toAmount) }] });
    }
  }
  // It keeps P2P orders for half a year.
  for (const [startTimestamp, endTimestamp] of windows(Math.max(from, now - 179 * DAY_MS), now, 30 * DAY_MS)) {
    for (const tradeType of ["BUY", "SELL"]) {
      const { data } = await signed<{ data?: unknown }>(fields, "/sapi/v1/c2c/orderMatch/listUserOrderHistory", { tradeType, startTimestamp, endTimestamp, rows: 100 });
      for (const item of listOf<{ orderNumber: string; asset: string; fiat: string; amount: string; totalPrice: string; commission?: string; orderStatus: string; createTime: number }>(data ?? [])) {
        if (item.orderStatus !== "COMPLETED") continue;
        const buy = tradeType === "BUY";
        const fee = amountOrZero(item.commission);
        const amount = buy ? amountOf(item.amount) - fee : -(amountOf(item.amount) + fee);
        out.push({ id: `p2p:${item.orderNumber}`, at: item.createTime, kind: buy ? "in" : "out", legs: [{ code: item.asset, amount }], paid: { code: item.fiat, amount: amountOf(item.totalPrice) }, note: "P2P" });
      }
    }
  }
  for (const transactionType of [0, 1]) {
    const range = { transactionType, beginTime: from, endTime: now, rows: 500 };
    const orders = await signed<{ data?: unknown }>(fields, "/sapi/v1/fiat/orders", range);
    for (const item of listOf<{ orderNo: string; fiatCurrency: string; amount: string; status: string; createTime: number }>(orders.data ?? [])) {
      if (item.status !== "Successful") continue;
      const sign = transactionType === 0 ? 1 : -1;
      out.push({ id: `fiat:${item.orderNo}`, at: item.createTime, kind: sign > 0 ? "in" : "out", legs: [{ code: item.fiatCurrency, amount: sign * amountOf(item.amount) }] });
    }
    const payments = await signed<{ data?: unknown }>(fields, "/sapi/v1/fiat/payments", range);
    for (const item of listOf<{ orderNo: string; sourceAmount: string; fiatCurrency: string; obtainAmount: string; cryptoCurrency: string; status: string; createTime: number }>(payments.data ?? [])) {
      if (item.status !== "Completed") continue;
      const [coin, money] = transactionType === 0 ? [item.obtainAmount, item.sourceAmount] : [item.sourceAmount, item.obtainAmount];
      out.push({
        id: `payment:${item.orderNo}`, at: item.createTime, kind: transactionType === 0 ? "in" : "out",
        legs: [{ code: item.cryptoCurrency, amount: (transactionType === 0 ? 1 : -1) * amountOf(coin) }], paid: { code: item.fiatCurrency, amount: amountOf(money) },
      });
    }
  }
  const dust = await signed<{ userAssetDribblets?: unknown }>(fields, "/sapi/v1/asset/dribblet", { startTime: from, endTime: now });
  for (const sweep of listOf<{ operateTime: number; userAssetDribbletDetails: { transId: number; fromAsset: string; amount: string; transferedAmount: string }[] }>(dust.userAssetDribblets ?? [])) {
    for (const item of sweep.userAssetDribbletDetails) {
      out.push({ id: `dust:${item.transId}:${item.fromAsset}`, at: sweep.operateTime, kind: "trade", legs: [{ code: item.fromAsset, amount: -amountOf(item.amount) }, { code: "BNB", amount: amountOf(item.transferedAmount) }] });
    }
  }
  // Trades are told pair by pair, so it is asked about the pairs of every coin
  // that shows up anywhere, and of those that these trades bring up.
  const { positions, balances } = await fetchAccount(fields);
  const held = new Map([...positions.map((item): [string, number] => [item.symbol, item.quantity]), ...(balances ?? []).map((item): [string, number] => [item.code, item.amount])]);
  const coins = new Set([...QUOTES, ...held.keys(), ...out.flatMap((item) => item.legs.map((leg) => leg.code))]);
  const markets = await allMarkets();
  const asked = new Set<string>();
  let thisMinute = 0;
  for (;;) {
    const left = markets.filter(({ symbol }) => !asked.has(symbol));
    let next = left.filter(({ base, quote }) => coins.has(base) && (coins.has(quote) || QUOTES.includes(quote)));
    // A coin bought and sold again leaves no trace but in what paid for it.
    if (next.length === 0 && since === null) next = left.filter(({ quote }) => QUOTES.includes(quote) && !addsUp(quote, held.get(quote) ?? 0, out));
    if (next.length === 0) break;
    for (let at = 0; at < next.length; at += PAIRS_AT_ONCE) {
      const some = next.slice(at, at + PAIRS_AT_ONCE);
      if (thisMinute + some.length > PAIRS_A_MINUTE) {
        await new Promise((resolve) => setTimeout(resolve, 60_000));
        thisMinute = 0;
      }
      thisMinute += some.length;
      for (const market of some) asked.add(market.symbol);
      const found = (await inTurn(some, (market) => tradesOf(fields, market, since ?? 0), 8)).flat();
      for (const movement of found) for (const leg of movement.legs) coins.add(leg.code);
      out.push(...found);
    }
  }
  return { movements: out, from: Math.min(from, ...out.map((item) => item.at)) };
}

type Symbols = { symbols: { status?: string; baseAsset?: string; quoteAsset?: string }[] };
const pairList = (body: Symbols) => marketList(body.symbols.map((row) => ({ base: row.baseAsset, quote: row.quoteAsset, symbol: `${row.baseAsset}${row.quoteAsset}` })));
/** With the pairs no longer traded. */
const allMarkets = async () => pairList(await publicJson<Symbols>(`${API}/exchangeInfo`));

export const BINANCE: Adapter = {
  id: "binance",
  name: "Binance",
  coins: {
    markets: async () => {
      const body = await publicJson<Symbols>(`${API}/exchangeInfo?permissions=SPOT`);
      return pairList({ symbols: body.symbols.filter((row) => !row.status || row.status === "TRADING") });
    },
    prices: async () => {
      const rows = await publicJson<{ symbol: string; price: string }[]>(`${API}/ticker/price`);
      return priceList(rows.map((row) => [row.symbol, row.price]));
    },
    bars,
  },
  account: {
    ...accountKeys("binance"),
    service: "Binance",
    settings: {},
    credentials: ["key", "secret"],
    inputs: [
      { field: "key", testID: "key", placeholder: () => "Binance API Key" },
      { field: "secret", testID: "secret", placeholder: () => "Binance Secret Key", masked: true },
    ],
    tracks: ["crypto"],
    fetch: fetchAccount,
    history,
  },
};
