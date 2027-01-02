// Kraken: spot markets and prices, and the balances of an account with the
// user's own API key.

import { accountKeys, type Adapter, type BrokerFields, type History, type Movement } from "./adapter";
import { chainHash, coinAccount, marketList, priceList } from "./coins";
import { amountOf, amountOrZero, brokerFetch, listOf, publicJson, readJson, refused, venueError } from "./http";
import { fromBase64, hmac, sha256, toBase64, utf8 } from "./signing";

const HOST = "https://api.kraken.com";

/** Its old codes. Others may well begin with an X or a Z (`XTZ`, `ZETA`). */
const CODES: Record<string, string> = {
  XBT: "BTC", XXBT: "BTC", XDG: "DOGE", XXDG: "DOGE", XETC: "ETC", XETH: "ETH", XLTC: "LTC", XMLN: "MLN", XREP: "REP",
  XXLM: "XLM", XXMR: "XMR", XXRP: "XRP", XZEC: "ZEC", ZAUD: "AUD", ZCAD: "CAD", ZEUR: "EUR", ZGBP: "GBP", ZJPY: "JPY",
  ZUSD: "USD",
};
const coinOf = (code: string) => CODES[code.toUpperCase()] ?? code.toUpperCase();

/** The coin of a balance: one that earns has a suffix (`XBT.F`, `DOT28.S`). */
function heldCoin(asset: string): string {
  const [code, earning] = asset.toUpperCase().split(".");
  if (!earning) return coinOf(code);
  return coinOf(code === "ETH2" ? "ETH" : code.replace(/(\D)\d+$/, "$1"));
}

type Pair = { altname?: string; wsname?: string; base?: string; quote?: string };

async function pairs() {
  const body = await publicJson<{ result: Record<string, Pair> }>(`${HOST}/0/public/AssetPairs`);
  return Object.entries(body.result).map(([key, row]) => {
    const [base, quote] = row.wsname?.split("/") ?? [];
    return { key, row, base: coinOf(base || row.base || ""), quote: coinOf(quote || row.quote || "") };
  });
}

/** What Kraken signs a private request with. */
export async function krakenSign(secret: string, path: string, nonce: string, body: string): Promise<string> {
  const digest = await sha256(utf8(`${nonce}${body}`));
  return toBase64(await hmac("SHA-512", fromBase64(secret), new Uint8Array([...utf8(path), ...digest])));
}

let lastNonce = 0;

async function read<T>(fields: BrokerFields, method: string, params: Record<string, string | number> = {}): Promise<T> {
  // Each has to be larger than the last.
  lastNonce = Math.max(Date.now(), lastNonce + 1);
  const nonce = String(lastNonce);
  const path = `/0/private/${method}`;
  const form = [`nonce=${nonce}`, ...Object.entries(params).map(([name, value]) => `${name}=${encodeURIComponent(value)}`)].join("&");
  // A secret that is not base64 cannot sign: it was not copied whole.
  const signature = await krakenSign(fields.secret, path, nonce, form).catch(() => {
    throw refused();
  });
  const body = await readJson<{ error?: string[]; result?: T }>(
    await brokerFetch(`${HOST}${path}`, { "API-Key": fields.key, "API-Sign": signature, "Content-Type": "application/x-www-form-urlencoded" }, form),
  );
  const error = body.error?.[0];
  if (error?.startsWith("EAPI:Invalid key") || error?.startsWith("EAPI:Invalid signature")) throw refused();
  if (error?.startsWith("EGeneral:Permission denied")) throw refused(403);
  if (error || !body.result) throw venueError(error ?? "");
  return body.result;
}

async function fetchAccount(fields: BrokerFields) {
  const result = await read<Record<string, { balance: string }>>(fields, "BalanceEx");
  return coinAccount(
    Object.entries(result)
      // Fee credits are not worth anything elsewhere.
      .filter(([asset]) => asset !== "KFEE")
      .map(([asset, item]) => ({ code: heldCoin(asset), amount: amountOf(item.balance) })),
  );
}

interface LedgerRow { refid: string; time: number; type: string; subtype?: string; asset: string; amount: string; fee: string }
interface Passage { refid: string; txid?: string; info?: string }

const LEDGER_PAGE = 50;
/** It lets an account ask for about six pages at once, then one each few seconds. */
const PAGES_AT_ONCE = 6;
const PAGE_WAIT_MS = 4_000;

/** Its ledger has everything that ever changed a balance. */
async function history(fields: BrokerFields, since: number | null): Promise<History> {
  const rows = new Map<string, LedgerRow>();
  const start: Record<string, number> = since === null ? {} : { start: Math.floor(since / 1000) };
  for (let page = 0; ; page += 1) {
    if (page >= PAGES_AT_ONCE) await new Promise((resolve) => setTimeout(resolve, PAGE_WAIT_MS));
    const { ledger } = await read<{ ledger?: Record<string, LedgerRow> }>(fields, "Ledgers", { ...start, ofs: page * LEDGER_PAGE });
    const found = Object.entries(ledger ?? {});
    for (const [id, row] of found) rows.set(id, row);
    if (found.length < LEDGER_PAGE) break;
  }
  const passages = new Map<string, Passage>();
  for (const method of ["DepositStatus", "WithdrawStatus"]) {
    const list = await read<Passage[] | { deposit?: Passage[]; withdrawals?: Passage[] }>(fields, method, start);
    for (const item of Array.isArray(list) ? list : listOf<Passage>(list.deposit ?? list.withdrawals ?? [])) passages.set(item.refid, item);
  }
  const movements: Movement[] = [];
  for (const [id, row] of rows) {
    const code = heldCoin(row.asset);
    if (code === "KFEE" || code === "FEE") continue;
    const at = Math.round(row.time * 1000);
    const amount = amountOf(row.amount);
    const fee = amountOrZero(row.fee);
    const legs = [{ code, amount: amount - fee }];
    const passage = passages.get(row.refid);
    switch (row.type) {
      // One row a side, under one name.
      case "trade": case "spend": case "receive": case "conversion": case "sale":
        movements.push({ id, at, kind: "trade", order: row.refid, legs });
        break;
      case "deposit":
        movements.push({ id, at, kind: "in", legs, hash: chainHash(passage?.txid) });
        break;
      case "withdrawal":
        movements.push({ id, at, kind: "out", legs, fees: [{ code, amount: fee }], hash: chainHash(passage?.txid), address: chainAddress(passage?.info) });
        break;
      case "staking": case "dividend": case "reward":
        movements.push({ id, at, kind: "reward", legs });
        break;
      case "earn":
        // Putting a coin to work moves it between two names of the same coin.
        if (row.subtype === "reward" || !row.subtype) movements.push({ id, at, kind: "reward", legs });
        break;
      case "transfer":
        // Between spot and staking or futures; an airdrop has no other side.
        if (row.subtype === "spotfromfutures") movements.push({ id, at, kind: "in", legs, note: "Kraken Futures" });
        if (row.subtype === "spottofutures") movements.push({ id, at, kind: "out", legs, note: "Kraken Futures" });
        if (!row.subtype && amount > 0) movements.push({ id, at, kind: "in", legs });
        break;
      default:
        movements.push({ id, at, kind: legs[0].amount > 0 ? "reward" : "fee", legs });
    }
  }
  return { movements, from: since ?? Math.min(Date.now(), ...movements.map((item) => item.at)) };
}

/** Of a bank withdrawal it says the bank's name there. */
const chainAddress = (info: string | undefined) => (info && !/\s/.test(info) && info.length >= 26 ? info : undefined);

export const KRAKEN: Adapter = {
  id: "kraken",
  name: "Kraken",
  coins: {
    markets: async () =>
      marketList((await pairs()).map(({ row, base, quote }) => ({ base, quote, symbol: row.wsname }))),
    prices: async () => {
      const [listed, body] = await Promise.all([
        pairs(),
        publicJson<{ result: Record<string, { c?: string[] }> }>(`${HOST}/0/public/Ticker`),
      ]);
      const names = new Map<string, string>();
      for (const { key, row, base, quote } of listed) {
        for (const alias of [key, row.altname, row.wsname]) if (alias) names.set(alias.toUpperCase(), `${base}/${quote}`);
      }
      return priceList(Object.entries(body.result).map(([key, row]) => [names.get(key.toUpperCase()) ?? "", row.c?.[0]]));
    },
  },
  account: {
    ...accountKeys("kraken"),
    service: "Kraken",
    settings: {},
    credentials: ["key", "secret"],
    inputs: [
      { field: "key", testID: "key", placeholder: () => "Kraken API Key" },
      { field: "secret", testID: "secret", placeholder: () => "Kraken Private Key", masked: true },
    ],
    tracks: ["crypto"],
    fetch: fetchAccount,
    history,
  },
};
