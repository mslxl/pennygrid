// Ethereum and the chains beside it, from public nodes: what a wallet's
// address holds of the coins listed here. Nobody can list all the tokens of an
// address, and most are junk, so what else the user holds is left alone.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerFields, type CoinBalance } from "./adapter";
import { coinAccount } from "./coins";
import { BrokerError, brokerFetch, unreadable } from "./http";

interface Chain {
  url: string;
  /** What fees are paid in. */
  coin: string;
  /** Contract, coin and decimals; a bridged coin counts as the coin itself. */
  tokens: [string, string, number][];
}

const CHAINS = {
  ethereum: {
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
    url: "https://base-rpc.publicnode.com",
    coin: "ETH",
    tokens: [
      ["0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", "USDC", 6],
      ["0x4200000000000000000000000000000000000006", "ETH", 18],
    ],
  },
  optimism: {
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

export const BLOCKCHAIN: Adapter = {
  id: "blockchain",
  name: "Ethereum",
  institutions: ["MetaMask", "imToken", "Bitget Wallet", "SafePal", "Ledger", "Trezor", "Trust Wallet", "Phantom"],
  account: {
    ...accountKeys("blockchain"),
    service: "Ethereum / L2",
    settings: { address: "" },
    credentials: [],
    inputs: [{ field: "address", testID: "address", placeholder: () => t("broker.address", { example: "0x…" }) }],
    tracks: ["crypto"],
    fetch: fetchAccount,
  },
};
