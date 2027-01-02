// Interactive Brokers (IBKR): an account's Flex report from the Flex Web
// Service, fetched with the user's read-only Flex Token and Query ID. A Flex report holds trades, cash transactions (dividends, withholding
// tax, interest, fees, cash flows), open positions and market prices.

import { t } from "nsh/i18n";
import { accountKeys, type Adapter, type BrokerData, type BrokerFields, type BrokerPosition, type Movement } from "./adapter";
import { BrokerError, brokerCsv, brokerFetch, fromScaled, toScaled } from "./http";

const SEND_URL = "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/SendRequest";
const GET_URL = "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement";
const ALLOWED_HOSTS = new Set(["ndcdyn.interactivebrokers.com", "gdcdyn.interactivebrokers.com"]);
/** The report is still being made. */
const NOT_READY = "1019";
/** The token expired, the query is invalid, the token is invalid. */
const REFUSED = ["1012", "1014", "1015"];
/** The types whose trades are imported. */
const TRACKED = ["stock", "etf", "fund", "crypto"];
const CSV_HEADER = [
  "成交日期", "成交时间", "业务类型", "买卖方向", "证券代码", "证券名称",
  "证券类型", "市场", "成交数量", "成交价格", "成交金额", "发生金额",
  "币种", "资金账户", "佣金", "预扣税", "成交编号",
];

const EXCHANGE_TO_MIC: Record<string, string> = {
  NASDAQ: "XNAS",
  ISLAND: "XNAS",
  NYSE: "XNYS",
  ARCA: "ARCX",
  AMEX: "XASE",
  BATS: "BATS",
  IEX: "IEXG",
  SEHK: "XHKG",
  SEHKNTL: "XSHG",
  SEHKSZSE: "XSHE",
  LSE: "XLON",
  TSE: "XTSE",
  TSEJ: "XTKS",
  ASX: "XASX",
  IBIS: "XETR",
  SGX: "XSES",
};

function decodeXml(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'");
}

function xmlTagText(xml: string, tag: string): string {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`, "i"));
  return match ? decodeXml(match[1].trim()) : "";
}

/** Extracts attribute maps for every `<Tag ... />` or `<Tag ...>` in the XML. */
function xmlElements(xml: string, tag: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  const tagRegex = new RegExp(`<${tag}\\b([^>]*)>`, "g");
  const attrRegex = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(xml)) !== null) {
    const attrs: Record<string, string> = {};
    let attr: RegExpExecArray | null;
    while ((attr = attrRegex.exec(match[1])) !== null) {
      attrs[attr[1]] = decodeXml(attr[2]);
    }
    out.push(attrs);
  }
  return out;
}

function parseDate(raw: string | undefined): string {
  if (!raw) return "";
  const clean = raw.trim();
  const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const compact = clean.match(/^(\d{4})(\d{2})(\d{2})/);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  return "";
}

function mapAssetType(assetCategory: string | undefined): string {
  switch ((assetCategory ?? "").trim().toUpperCase()) {
    case "CRYPTO": return "crypto";
    case "ETF": return "etf";
    case "FUND": return "fund";
    case "OPT":
    case "FOP": return "option";
    case "BOND": return "bond";
    default: return "stock";
  }
}

function mapMic(exchange: string | undefined, currency: string): string {
  const key = (exchange ?? "").trim().toUpperCase();
  if (key in EXCHANGE_TO_MIC) return EXCHANGE_TO_MIC[key];
  if (currency === "HKD") return "XHKG";
  if (currency === "USD") return "XNAS";
  return "";
}

/** Without a sign, at the eight decimals the ledger keeps. */
function decimal(text: string | undefined): string {
  return fromScaled(Math.abs(toScaled(text) ?? 0));
}

/** Turns trades and cash transactions into the broker rows the Rust importer
 * already reads. */
function activityRows(xml: string, sourceLabel: string): { rows: string[][]; movements: Movement[]; skipped: number } {
  const rows: string[][] = [];
  // From or to where money went is not said, so the user is asked.
  const movements: Movement[] = [];
  let skipped = 0;

  for (const trade of xmlElements(xml, "Trade")) {
    const type = mapAssetType(trade.assetCategory ?? trade.assetClass);
    if (!TRACKED.includes(type)) {
      skipped += 1;
      continue;
    }
    const day = parseDate(trade.dateTime ?? trade.tradeDate);
    const symbol = (trade.symbol ?? "").trim().toUpperCase();
    const side = (trade.buySell ?? trade.side ?? "").trim().toUpperCase();
    const qtyNum = Math.abs(Number(trade.quantity ?? "0"));
    const priceNum = Math.abs(Number(trade.tradePrice ?? "0"));
    const currency = (trade.currency ?? "USD").trim().toUpperCase();
    if (!day || !symbol || !(qtyNum > 0) || !(priceNum >= 0)) {
      skipped += 1;
      continue;
    }
    const gross = trade.tradeMoney ? Math.abs(Number(trade.tradeMoney)) : qtyNum * priceNum;
    const fee = Math.abs(Number(trade.ibCommission ?? "0")) + Math.abs(Number(trade.taxes ?? "0"));
    const mic = type === "crypto" ? "" : mapMic(trade.listingExchange ?? trade.exchange, currency);
    const id = trade.tradeID ?? trade.ibExecID ?? `${day}:${symbol}:${side}:${qtyNum}:${priceNum}`;
    const action = side === "SELL" ? "卖出" : "买入";
    rows.push([
      day,
      "",
      action,
      action,
      symbol,
      (trade.description ?? symbol).trim(),
      type,
      mic,
      decimal(trade.quantity),
      decimal(trade.tradePrice),
      gross.toFixed(2),
      "",
      currency,
      sourceLabel,
      fee > 0 ? fee.toFixed(2) : "",
      "",
      `ibkr:trade:${id}`,
    ]);
  }

  for (const cash of xmlElements(xml, "CashTransaction")) {
    const day = parseDate(cash.dateTime ?? cash.reportDate ?? cash.settleDate);
    const amount = Number(cash.amount ?? "0");
    const currency = (cash.currency ?? "USD").trim().toUpperCase();
    if (!day || !Number.isFinite(amount) || amount === 0) {
      skipped += 1;
      continue;
    }
    const kindRaw = (cash.type ?? cash.subCategory ?? "").toLowerCase();
    const symbol = (cash.symbol ?? "").trim().toUpperCase();
    const mic = symbol ? mapMic(cash.listingExchange ?? cash.exchange, currency) : "";
    const id = cash.transactionID ?? `${day}:${kindRaw}:${symbol}:${amount}`;
    let action = "";
    let tax = "";
    if (kindRaw.includes("dividend")) {
      action = "股息 DIV";
    } else if (kindRaw.includes("withholding")) {
      action = "费用 FEE";
      tax = Math.abs(amount).toFixed(2);
    } else if (kindRaw.includes("interest")) {
      action = amount > 0 ? "利息 INT" : "费用 FEE";
    } else if (kindRaw.includes("deposit") || kindRaw.includes("withdrawal")) {
      movements.push({ id: `cash:${id}`, at: Date.parse(`${day}T12:00:00`), kind: amount > 0 ? "in" : "out", legs: [{ code: currency, amount: toScaled(cash.amount) ?? 0 }] });
      continue;
    } else if (kindRaw.includes("fee") || kindRaw.includes("commission")) {
      action = "费用 FEE";
    } else {
      skipped += 1;
      continue;
    }
    rows.push([
      day,
      "",
      action,
      "",
      symbol,
      (cash.description ?? symbol).trim(),
      symbol ? "stock" : "",
      mic,
      "",
      "",
      Math.abs(amount).toFixed(2),
      "",
      currency,
      sourceLabel,
      "",
      tax,
      `ibkr:cash:${id}`,
    ]);
  }

  return { rows, movements, skipped };
}

function readPosition(position: Record<string, string>): BrokerPosition[] {
  const symbol = (position.symbol ?? "").trim().toUpperCase();
  const quantity = toScaled(position.position ?? position.quantity);
  if (!symbol || quantity === null) return [];
  const currency = (position.currency ?? "USD").trim().toUpperCase();
  const type = mapAssetType(position.assetCategory ?? position.assetClass);
  return [
    {
      symbol,
      name: (position.description ?? symbol).trim(),
      type,
      mic: type === "crypto" ? "" : mapMic(position.listingExchange ?? position.exchange, currency),
      currency,
      quantity: (position.side ?? "").toLowerCase() === "short" ? -Math.abs(quantity) : quantity,
      cost: toScaled(position.costBasisPrice ?? position.costPrice ?? position.openPrice ?? position.markPrice) ?? 0,
      price: toScaled(position.markPrice),
    },
  ];
}

function safeStatementUrl(candidate: string): string {
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "https:" && ALLOWED_HOSTS.has(parsed.hostname)) {
      return `${parsed.origin}${parsed.pathname}`;
    }
  } catch {
    // Fall back to default endpoint.
  }
  return GET_URL;
}

async function flexRequest(url: string, token: string, query: string): Promise<string> {
  const response = await brokerFetch(
    `${url}?t=${encodeURIComponent(token)}&q=${encodeURIComponent(query)}&v=3`,
    { "User-Agent": "Pennygrid/1.0" },
  );
  return response.text();
}

function flexError(xml: string): BrokerError {
  const detail = xmlTagText(xml, "ErrorMessage") || xmlTagText(xml, "ErrorCode") || t("broker.error.parse");
  const status = REFUSED.includes(xmlTagText(xml, "ErrorCode")) ? 401 : 0;
  return new BrokerError(t("broker.error.syncFailed", { detail }), { status });
}

/** Asks for the report, then for its content once it is made. */
async function fetchStatement(fields: BrokerFields): Promise<string> {
  const sent = await flexRequest(SEND_URL, fields.token, fields.queryId);
  const reference = xmlTagText(sent, "ReferenceCode");
  if (xmlTagText(sent, "Status") !== "Success" || !reference) throw flexError(sent);
  const url = safeStatementUrl(xmlTagText(sent, "Url") || GET_URL);
  let statement = await flexRequest(url, fields.token, reference);
  if (xmlTagText(statement, "ErrorCode") === NOT_READY) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    statement = await flexRequest(url, fields.token, reference);
  }
  // An answer without the report must not pass for an empty account.
  if (xmlTagText(statement, "ErrorCode") || xmlTagText(statement, "Status") === "Fail") throw flexError(statement);
  return statement;
}

async function fetchIbkr(fields: BrokerFields): Promise<BrokerData> {
  const statement = await fetchStatement(fields);
  const { rows, movements, skipped } = activityRows(statement, `IBKR (${fields.queryId})`);
  return {
    csv: brokerCsv(CSV_HEADER, rows),
    skipped,
    movements,
    positions: xmlElements(statement, "OpenPosition").flatMap(readPosition),
    warnings: [],
  };
}

export const IBKR: Adapter = {
  id: "ibkr",
  name: "IBKR",
  account: {
    ...accountKeys("ibkr"),
    service: "IBKR Flex",
    settings: { queryId: "" },
    credentials: ["token"],
    inputs: [
      { field: "token", testID: "token", placeholder: () => t("broker.ibkr.token"), masked: true },
      { field: "queryId", testID: "query-id", placeholder: () => t("broker.ibkr.queryId") },
    ],
    tracks: TRACKED,
    fileName: "ibkr-flex.csv",
    fetch: fetchIbkr,
  },
};
