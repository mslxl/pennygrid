// Alpaca for the read-only broker sync (`brokerSync.tsx`): its official
// Trading API, fetched with the user's own API key.

import { t } from "nsh/i18n";
import { BROKER_CREDENTIALS } from "../settings/security";
import {
  BrokerError,
  brokerCsv,
  brokerFetch,
  fromScaled,
  toScaled,
  type BrokerData,
  type BrokerFields,
  type BrokerPosition,
  type BrokerProvider,
} from "./brokerSync";

type AlpacaAccount = {
  account_number?: string;
  currency?: string;
  cash?: string;
  status?: string;
};

type AlpacaActivity = {
  id?: string;
  activity_type?: string;
  transaction_time?: string;
  date?: string;
  symbol?: string;
  side?: string;
  qty?: string;
  price?: string;
  net_amount?: string;
  tax?: string;
};

type AlpacaPosition = {
  symbol?: string;
  qty?: string;
  side?: string;
  exchange?: string;
  asset_class?: string;
  avg_entry_price?: string;
  current_price?: string;
};

type AlpacaAsset = {
  symbol?: string;
  name?: string;
  exchange?: string;
  class?: string;
};

const ACTIVITY_TYPES = "FILL,DIV,INT,CSD,CSW,FEE";
const MAX_PAGES = 50;
const CSV_HEADER = [
  "成交日期", "成交时间", "业务类型", "买卖方向", "证券代码", "证券名称", "证券类型", "市场",
  "成交数量", "成交价格", "成交金额", "发生金额", "币种", "资金账户", "预扣税", "成交编号",
];

function request(fields: BrokerFields, path: string): Promise<Response> {
  const host = fields.mode === "live" ? "api" : "paper-api";
  return brokerFetch(`https://${host}.alpaca.markets${path}`, {
    "APCA-API-KEY-ID": fields.keyId,
    "APCA-API-SECRET-KEY": fields.secret,
    Accept: "application/json",
  });
}

const unreadable = () => new BrokerError(t("broker.error.parse"));

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw unreadable();
  }
}

/** A list, or an error: anything else must not pass for an empty account. */
async function readList<T>(response: Response): Promise<T[]> {
  const value = await readJson<unknown>(response);
  if (!Array.isArray(value)) throw unreadable();
  return value as T[];
}

async function fetchActivities(fields: BrokerFields): Promise<AlpacaActivity[]> {
  const activities: AlpacaActivity[] = [];
  let token = "";
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query =
      `activity_types=${ACTIVITY_TYPES}&direction=asc&page_size=100` +
      (token ? `&page_token=${encodeURIComponent(token)}` : "");
    const response = await request(fields, `/v2/account/activities?${query}`);
    activities.push(...(await readList<AlpacaActivity>(response)));
    token = response.headers.get("x-next-page-token") ?? "";
    if (!token) break;
  }
  return activities;
}

/** Each symbol's security, null when it could not be had, and what to say
 * about those. */
async function fetchAssets(fields: BrokerFields, symbols: Set<string>) {
  const assets = new Map<string, AlpacaAsset | null>();
  let warning = "";
  for (const symbol of symbols) {
    try {
      assets.set(symbol, await readJson<AlpacaAsset>(await request(fields, `/v2/assets/${encodeURIComponent(symbol)}`)));
    } catch (reason) {
      assets.set(symbol, null);
      const status = reason instanceof BrokerError ? reason.status : 0;
      if (status === 404) continue;
      if (reason instanceof BrokerError && [401, 403, 429].includes(status)) {
        warning = t("broker.warning.assetFetchFailed", { detail: reason.message });
      } else if (!warning) {
        warning = t("broker.warning.assetFetchPartial");
      }
    }
  }
  return { assets, warning };
}

function assetMarket(asset: AlpacaAsset | null): string {
  const exchange = (asset?.exchange ?? "").trim().toUpperCase();
  switch (exchange) {
    case "NASDAQ":
      return "XNAS";
    case "NYSE":
      return "XNYS";
    case "ARCA":
      return "ARCX";
    case "AMEX":
    case "NYSE AMERICAN":
      return "XASE";
    case "BATS":
      return "BATS";
    default:
      return exchange.length === 4 ? exchange : "XNAS";
  }
}

/** An option's symbol: the underlying, its expiry, C or P and the strike. */
const isOption = (symbol: string) => /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(symbol);

function unsupportedSymbol(symbol: string, asset: AlpacaAsset | null): boolean {
  if (symbol.includes("/")) return true;
  if (asset) return (asset.class ?? "").trim().toLowerCase() !== "us_equity";
  return isOption(symbol);
}

function activityDate(activity: AlpacaActivity): string {
  const stamp = activity.transaction_time ?? activity.date ?? "";
  return stamp.slice(0, 10);
}

function activityTime(activity: AlpacaActivity): string {
  const stamp = activity.transaction_time ?? "";
  return stamp.includes("T") ? stamp.slice(11, 19) : "";
}

const symbolOf = (item: { symbol?: string }) => (item.symbol ?? "").trim().toUpperCase();
const absScaled = (text: string | undefined) => Math.abs(toScaled(text) ?? 0);

/** Turns the activities into the broker rows the Rust importer already reads. */
function activityRows(
  activities: AlpacaActivity[],
  assets: Map<string, AlpacaAsset | null>,
  source: string,
  currency: string,
): { rows: string[][]; skipped: number } {
  const rows: string[][] = [];
  let skipped = 0;
  for (const activity of activities) {
    const type = (activity.activity_type ?? "").trim().toUpperCase();
    const symbol = symbolOf(activity);
    const asset = assets.get(symbol) ?? null;
    const date = activityDate(activity);
    const add = (action: string, side: string, amount: string, tax = "") =>
      rows.push([
        date,
        activityTime(activity),
        action,
        side,
        symbol,
        asset?.name ?? "",
        symbol ? "stock" : "",
        symbol ? assetMarket(asset) : "",
        activity.qty ?? "",
        activity.price ?? "",
        amount,
        "",
        currency,
        source,
        tax,
        activity.id ?? "",
      ]);
    const net = absScaled(activity.net_amount);
    const side = (activity.side ?? "").trim().toLowerCase();
    if (!date) {
      skipped += 1;
    } else if (type === "FILL" && symbol && !unsupportedSymbol(symbol, asset) && (side === "buy" || side === "sell")) {
      const action = side === "buy" ? "买入" : "卖出";
      add(action, action, "");
    } else if (type === "DIV" || type === "INT") {
      const tax = absScaled(activity.tax);
      add(type === "DIV" ? "股息 DIV" : "利息 INT", "", fromScaled(net + tax), tax > 0 ? fromScaled(tax) : "");
    } else if (type === "CSD" || type === "CSW") {
      add(type === "CSD" ? "入金 CSD" : "出金 CSW", "", fromScaled(net));
    } else if (type === "FEE") {
      add("费用 FEE", "", fromScaled(net));
    } else {
      skipped += 1;
    }
  }
  return { rows, skipped };
}

function readPosition(position: AlpacaPosition, asset: AlpacaAsset | null, currency: string): BrokerPosition[] {
  const symbol = symbolOf(position);
  const quantity = toScaled(position.qty);
  if (!symbol || quantity === null) return [];
  const crypto = (position.asset_class ?? asset?.class ?? "").toLowerCase().includes("crypto");
  return [
    {
      symbol,
      name: asset?.name?.trim() || symbol,
      type: crypto ? "crypto" : isOption(symbol) ? "option" : "stock",
      mic: crypto ? "" : assetMarket(position.exchange ? { ...asset, exchange: position.exchange } : asset),
      currency,
      quantity: (position.side ?? "").toLowerCase() === "short" ? -Math.abs(quantity) : quantity,
      cost: toScaled(position.avg_entry_price) ?? toScaled(position.current_price) ?? 0,
      price: toScaled(position.current_price),
    },
  ];
}

async function fetchAlpaca(fields: BrokerFields): Promise<BrokerData> {
  const account = await readJson<AlpacaAccount>(await request(fields, "/v2/account"));
  const positions = await readList<AlpacaPosition>(await request(fields, "/v2/positions"));
  const activities = await fetchActivities(fields);
  const symbols = new Set([...activities, ...positions].map(symbolOf).filter(Boolean));
  const { assets, warning } = await fetchAssets(fields, symbols);

  const number = (account.account_number ?? "").trim();
  const source = number ? `Alpaca ${number}` : "Alpaca";
  const currency = (account.currency ?? "USD").toUpperCase();
  const { rows, skipped } = activityRows(activities, assets, source, currency);
  const warnings = warning ? [warning] : [];
  if (account.status && account.status.toUpperCase() !== "ACTIVE") {
    warnings.push(t("broker.warning.accountStatus", { status: account.status }));
  }
  return {
    csv: brokerCsv(CSV_HEADER, rows),
    skipped,
    positions: positions.flatMap((item) => readPosition(item, assets.get(symbolOf(item)) ?? null, currency)),
    warnings,
    cash: { source, currency, amount: account.cash ?? "0" },
  };
}

export const ALPACA: BrokerProvider = {
  institution: "Alpaca",
  id: "broker",
  storageKey: "wealth.broker",
  credentialsKey: BROKER_CREDENTIALS,
  section: "broker.section",
  settings: { mode: "paper" },
  credentials: ["keyId", "secret"],
  choices: { field: "mode", options: [{ value: "paper", label: "Paper" }, { value: "live", label: "Live" }] },
  inputs: [
    { field: "keyId", testID: "key-id", placeholder: () => "Alpaca Key ID" },
    { field: "secret", testID: "secret", placeholder: () => "Alpaca Secret", masked: true },
  ],
  missingFields: "broker.error.missingCredentials",
  tracks: ["stock", "etf"],
  fileName: "alpaca-activities.csv",
  fetch: fetchAlpaca,
};
