// Kraken: spot markets and prices, and the balances of an account with the
// user's own API key.

import { accountKeys, type Adapter, type BrokerFields } from "./adapter";
import { coinAccount, marketList, priceList } from "./coins";
import { amountOf, brokerFetch, publicJson, readJson, refused, venueError } from "./http";
import { fromBase64, hmac, sha256, toBase64, utf8 } from "./signing";

const HOST = "https://api.kraken.com";
const BALANCES = "/0/private/BalanceEx";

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

async function fetchAccount(fields: BrokerFields) {
  const nonce = String(Date.now());
  const form = `nonce=${nonce}`;
  // A secret that is not base64 cannot sign: it was not copied whole.
  const signature = await krakenSign(fields.secret, BALANCES, nonce, form).catch(() => {
    throw refused();
  });
  const body = await readJson<{ error?: string[]; result?: Record<string, { balance: string }> }>(
    await brokerFetch(
      `${HOST}${BALANCES}`,
      { "API-Key": fields.key, "API-Sign": signature, "Content-Type": "application/x-www-form-urlencoded" },
      form,
    ),
  );
  const error = body.error?.[0];
  if (error?.startsWith("EAPI:Invalid key") || error?.startsWith("EAPI:Invalid signature")) throw refused();
  if (error?.startsWith("EGeneral:Permission denied")) throw refused(403);
  if (error || !body.result) throw venueError(error ?? "");
  return coinAccount(
    Object.entries(body.result)
      // Fee credits are not worth anything elsewhere.
      .filter(([asset]) => asset !== "KFEE")
      .map(([asset, item]) => ({ code: heldCoin(asset), amount: amountOf(item.balance) })),
  );
}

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
  },
};
