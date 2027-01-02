// Ethereum and the chains beside it, from public nodes: what a wallet's
// address holds of the coins listed here. Nobody can list all the tokens of an
// address, and most are junk, so what else the user holds is left alone.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields, type CoinBalance, type History, type Movement } from "./adapter";
import { coinAccount } from "./coins";
import { BrokerError, brokerFetch, readJson, refused, unreadable, venueError } from "./http";

interface Chain {
  url: string;
  id: number;
  /** What fees are paid in. */
  coin: string;
  /** Contract, coin and decimals; a bridged coin counts as the coin itself. */
  tokens: [string, string, number][];
}

const CHAINS = {
  ethereum: {
    id: 1,
    url: "https://ethereum-rpc.publicnode.com",
    coin: "ETH",
    tokens: [
      ["0xdAC17F958D2ee523a2206206994597C13D831ec7", "USDT", 6],
      ["0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", "USDC", 6],
      ["0x6B175474E89094C44Da98b954EedeAC495271d0F", "DAI", 18],
      ["0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", "WBTC", 8],
      ["0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", "ETH", 18],
      ["0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84", "STETH", 18],
      ["0x514910771AF9Ca656af840dff83E8264EcF986CA", "LINK", 18],
      ["0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984", "UNI", 18],
      ["0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9", "AAVE", 18],
    ],
  },
  arbitrum: {
    id: 42161,
    url: "https://arbitrum-one-rpc.publicnode.com",
    coin: "ETH",
    tokens: [
      ["0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", "USDT", 6],
      ["0xaf88d065e77c8cC2239327C5EDb3A432268e5831", "USDC", 6],
      ["0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8", "USDC", 6],
      ["0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", "ETH", 18],
      ["0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f", "WBTC", 8],
      ["0x912CE59144191C1204E64559FE8253a0e49E6548", "ARB", 18],
    ],
  },
  base: {
    id: 8453,
    url: "https://base-rpc.publicnode.com",
    coin: "ETH",
    tokens: [
      ["0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", "USDC", 6],
      ["0x4200000000000000000000000000000000000006", "ETH", 18],
    ],
  },
  optimism: {
    id: 10,
    url: "https://optimism-rpc.publicnode.com",
    coin: "ETH",
    tokens: [
      ["0x94b008aA00579c1307B0EF2c499aD98a8ce58e58", "USDT", 6],
      ["0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", "USDC", 6],
      ["0x4200000000000000000000000000000000000042", "OP", 18],
      ["0x4200000000000000000000000000000000000006", "ETH", 18],
    ],
  },
  polygon: {
    id: 137,
    url: "https://polygon-bor-rpc.publicnode.com",
    coin: "POL",
    tokens: [
      ["0xc2132D05D31c914a87C6611C10748AEb04B58e8F", "USDT", 6],
      ["0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", "USDC", 6],
      ["0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174", "USDC", 6],
      ["0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619", "ETH", 18],
    ],
  },
} satisfies Record<string, Chain>;

/** The results of `calls`, in order. One that fails is an error, not zero. */
async function rpc(url: string, calls: { method: string; params: unknown[] }[]): Promise<string[]> {
  const body = JSON.stringify(calls.map((call, id) => ({ jsonrpc: "2.0", id, ...call })));
  const ask = () => brokerFetch(url, { "Content-Type": "application/json" }, body);
  // Public nodes drop a connection now and then.
  const response = await ask().catch((reason) => {
    if (reason instanceof BrokerError && reason.status === 0) return ask();
    throw reason;
  });
  const answers = (await response.json().catch(() => null)) as { id: number; result?: string }[] | null;
  if (!Array.isArray(answers)) throw unreadable();
  return calls.map((_, id) => {
    const result = answers.find((answer) => answer.id === id)?.result;
    if (!result || !/^0x[0-9a-f]+$/i.test(result)) throw unreadable();
    return result;
  });
}

/** An amount with `decimals`, scaled. */
function scaled(hex: string, decimals: number): number {
  return Number((BigInt(hex) * 100_000_000n) / 10n ** BigInt(decimals));
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function checked(address: string): string {
  if (!ADDRESS.test(address)) throw new BrokerError(t("broker.error.address"));
  return address;
}

const balanceCall = (token: string, address: string) => ({
  method: "eth_call",
  // `balanceOf(address)`
  params: [{ to: token, data: `0x70a08231${address.slice(2).toLowerCase().padStart(64, "0")}` }, "latest"],
});

export async function tokenBalance(chain: keyof typeof CHAINS, token: string, decimals: number, address: string): Promise<number> {
  const [result] = await rpc(CHAINS[chain].url, [balanceCall(token, checked(address))]);
  return scaled(result, decimals);
}

async function fetchAccount(fields: BrokerFields) {
  const address = checked(fields.address);
  const chains = await Promise.all(
    Object.values<Chain>(CHAINS).map(async ({ url, coin, tokens }): Promise<CoinBalance[]> => {
      const [native, ...held] = await rpc(url, [
        { method: "eth_getBalance", params: [address, "latest"] },
        ...tokens.map(([token]) => balanceCall(token, address)),
      ]);
      return [
        { code: coin, amount: scaled(native, 18) },
        ...held.map((result, index) => ({ code: tokens[index][1], amount: scaled(result, tokens[index][2]) })),
      ];
    }),
  );
  const balances = chains.flat();
  return { ...coinAccount(balances), covers: [...new Set(balances.map((item) => item.code))] };
}

const EXPLORER = "https://api.etherscan.io/v2/api";
/** Its free keys may ask three times a second. */
const PAUSE_MS = 350;

interface Row {
  hash: string; timeStamp: string; from: string; to: string; value: string; isError?: string; gasUsed?: string; gasPrice?: string; contractAddress?: string;
}

/** All rows of one of the explorer's lists; null on a chain the key's plan has not. */
async function explorerRows(fields: BrokerFields, chain: Chain, action: string, from: number): Promise<Row[] | null> {
  const out: Row[] = [];
  for (let page = 1; ; page += 1) {
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    const query = `chainid=${chain.id}&module=account&action=${action}&address=${fields.address}&page=${page}&offset=1000&sort=desc&apikey=${encodeURIComponent(fields.explorerKey)}`;
    const body = await readJson<{ status?: string; message?: string; result?: unknown }>(await brokerFetch(`${EXPLORER}?${query}`, {}));
    if (!Array.isArray(body.result)) {
      const said = String(body.result ?? body.message);
      if (/free api|upgrade|plan/i.test(said)) return null;
      if (/invalid api key/i.test(said)) throw refused();
      throw venueError(said);
    }
    const rows = body.result as Row[];
    out.push(...rows.filter((row) => Number(row.timeStamp) * 1000 >= from));
    // It tells no more than 10,000.
    if (rows.length < 1000 || page === 10 || Number(rows[rows.length - 1].timeStamp) * 1000 < from) return out;
  }
}

/** What the wallet's transactions changed of the coins listed here. One that
 * took a coin and gave another is a trade. */
async function history(fields: BrokerFields, since: number | null): Promise<History> {
  // Without a key for the explorer only the balances are known.
  if (!fields.explorerKey) return { movements: [], from: Date.now() };
  const own = checked(fields.address).toLowerCase();
  const from = since ?? 0;
  const movements: Movement[] = [];
  for (const chain of Object.values<Chain>(CHAINS)) {
    const tokens = new Map(chain.tokens.map(([contract, code, decimals]) => [contract.toLowerCase(), { code, decimals }]));
    const native = await explorerRows(fields, chain, "txlist", from);
    const inner = native && (await explorerRows(fields, chain, "txlistinternal", from));
    const moved = native && (await explorerRows(fields, chain, "tokentx", from));
    if (!native || !inner || !moved) continue;
    const byHash = new Map<string, { at: number; fee: number; legs: Map<string, number>; other: string }>();
    const note = (row: Row, code: string, decimals: number) => {
      const entry = byHash.get(row.hash) ?? { at: Number(row.timeStamp) * 1000, fee: 0, legs: new Map<string, number>(), other: "" };
      byHash.set(row.hash, entry);
      const [sender, receiver] = [row.from.toLowerCase(), row.to.toLowerCase()];
      const amount = row.isError === "1" ? 0 : scaled(row.value, decimals);
      if (amount !== 0 && sender !== receiver) {
        entry.legs.set(code, (entry.legs.get(code) ?? 0) + (receiver === own ? amount : -amount));
        entry.other = receiver === own ? sender : receiver;
      }
      return entry;
    };
    for (const row of native) {
      const entry = note(row, chain.coin, 18);
      if (row.from.toLowerCase() === own) entry.fee = scaled((BigInt(row.gasUsed ?? 0) * BigInt(row.gasPrice ?? 0)).toString(), 18);
    }
    for (const row of inner) note(row, chain.coin, 18);
    for (const row of moved) {
      const token = tokens.get(row.contractAddress?.toLowerCase() ?? "");
      if (token) note(row, token.code, token.decimals);
    }
    for (const [hash, { at, fee, legs, other }] of byHash) {
      const changed = [...legs].filter(([, amount]) => amount !== 0).map(([code, amount]) => ({ code, amount }));
      if (fee > 0) movements.push({ id: `${hash}:gas`, at, kind: "fee", legs: [{ code: chain.coin, amount: -fee }], note: "gas" });
      if (changed.length === 2 && changed[0].amount * changed[1].amount < 0) movements.push({ id: hash, at, kind: "trade", legs: changed });
      else for (const leg of changed) movements.push({ id: `${hash}:${leg.code}`, at, kind: leg.amount > 0 ? "in" : "out", legs: [leg], hash, address: other });
    }
  }
  return { movements, from: since ?? Math.min(Date.now(), ...movements.map((item) => item.at)) };
}

export const BLOCKCHAIN: Adapter = {
  id: "blockchain",
  name: "Ethereum",
  institutions: ["MetaMask", "imToken", "Bitget Wallet", "SafePal", "Ledger", "Trezor", "Trust Wallet", "Phantom"],
  account: {
    ...accountKeys("blockchain"),
    service: "Ethereum / L2",
    settings: { address: "" },
    credentials: ["explorerKey"],
    inputs: [
      { field: "address", testID: "address", placeholder: () => t("broker.address", { example: "0x…" }) },
      { field: "explorerKey", testID: "explorer-key", placeholder: () => t("broker.explorerKey"), masked: true, optional: true },
    ],
    tracks: ["crypto"],
    fetch: fetchAccount,
    history,
  },
};
