// Read-only broker sync. Alpaca's official Trading API is fetched with the
// user's own API key; activities become the same broker rows the CSV importer
// already understands, so trades, dividends and cash land in the signed ledger
// through one code path. Positions and cash are only compared with the ledger:
// a difference is shown, never written over a manual adjustment.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { errorText, lt } from "./i18n-runtime";
import { BROKER_CREDENTIALS, localEncryption, secureGet, secureSet } from "./security";
import { AppSwitch } from "./pickers";
import { Storage } from "./storage";
import type { ImportPreview } from "wealth-native";
import {
  applyPayload,
  cacheQuotes,
  cancelQianjiImport,
  commitBrokerImport,
  importMapAccount,
  money,
  previewQianjiImport,
  shown,
  today,
} from "./state";
import { Button, Card, Chip, SectionLabel } from "./ui";

type BrokerMode = "paper" | "live";
type Tone = "info" | "ok" | "warn" | "error";

type BrokerConfig = {
  mode: BrokerMode;
  keyId: string;
  enabled: boolean;
  syncPositions: boolean;
};

type BrokerStatus = {
  tone: Tone;
  message: string;
  warnings: string[];
  at: string;
};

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

const BASE: Record<BrokerMode, string> = {
  paper: "https://paper-api.alpaca.markets",
  live: "https://api.alpaca.markets",
};
const ACTIVITY_TYPES = "FILL,DIV,INT,CSD,CSW,FEE";
const SCALE = 100_000_000;
const MAX_PAGES = 50;
const MAX_WARNINGS = 8;

class BrokerError extends Error {
  kind: "auth" | "rate" | "network" | "http" | "data";
  status: number;
  retryAfter: number;

  constructor(
    kind: BrokerError["kind"],
    message: string,
    status = 0,
    retryAfter = 0,
  ) {
    super(message);
    this.kind = kind;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

class BrokerImportError extends Error {
  issues: string[];

  constructor(message: string, issues: string[]) {
    super(message);
    this.issues = issues;
  }
}

function cleanError(reason: unknown): string {
  return errorText(reason);
}

function parseJson<T>(text: string | null): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function toScaled(text: string | undefined): number | null {
  if (!text) return null;
  const value = text.trim();
  if (!/^-?\d+(\.\d+)?$/.test(value)) return null;
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace("-", "").split(".");
  const result = Number(whole) * SCALE + Number(`${fraction}00000000`.slice(0, 8));
  return negative ? -result : result;
}

function fromScaled(value: number): string {
  const negative = value < 0;
  const digits = String(Math.abs(value)).padStart(9, "0");
  const whole = digits.slice(0, -8);
  const fraction = digits.slice(-8).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

function absScaled(text: string | undefined): number {
  const value = toScaled(text);
  return value === null ? 0 : Math.abs(value);
}

function addScaled(a: number, b: number): number {
  return a + b;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function csvCell(value: string | undefined): string {
  const text = value ?? "";
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function request(
  mode: BrokerMode,
  path: string,
  keyId: string,
  keySecret: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  let response: Response;
  try {
    response = await fetch(`${BASE[mode]}${path}`, {
      headers: {
        "APCA-API-KEY-ID": keyId,
        "APCA-API-SECRET-KEY": keySecret,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
  } catch (reason) {
    throw new BrokerError(
      "network",
      t("broker.error.network", { detail: cleanError(reason) }),
    );
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 401) {
    throw new BrokerError("auth", t("broker.error.authRejected"), 401);
  }
  if (response.status === 403) {
    throw new BrokerError("auth", t("broker.error.authForbidden"), 403);
  }
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get("retry-after") ?? "0");
    throw new BrokerError(
      "rate",
      retryAfter > 0
        ? t("broker.error.rateLimitedRetry", { seconds: retryAfter })
        : t("broker.error.rateLimited"),
      429,
      Number.isFinite(retryAfter) ? retryAfter : 0,
    );
  }
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 160).trim();
    throw new BrokerError(
      "http",
      detail
        ? t("broker.error.httpWithDetail", {
            status: response.status,
            detail,
          })
        : t("broker.error.http", { status: response.status }),
      response.status,
    );
  }
  return response;
}

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new BrokerError("data", t("broker.error.parse"));
  }
}

async function fetchAccount(
  mode: BrokerMode,
  keyId: string,
  keySecret: string,
): Promise<AlpacaAccount> {
  return readJson<AlpacaAccount>(await request(mode, "/v2/account", keyId, keySecret));
}

async function fetchPositions(
  mode: BrokerMode,
  keyId: string,
  keySecret: string,
): Promise<AlpacaPosition[]> {
  const value = await readJson<unknown>(await request(mode, "/v2/positions", keyId, keySecret));
  return Array.isArray(value) ? (value as AlpacaPosition[]) : [];
}

async function fetchActivities(
  mode: BrokerMode,
  keyId: string,
  keySecret: string,
): Promise<AlpacaActivity[]> {
  const activities: AlpacaActivity[] = [];
  let token = "";
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query =
      `activity_types=${ACTIVITY_TYPES}&direction=asc&page_size=100` +
      (token ? `&page_token=${encodeURIComponent(token)}` : "");
    const response = await request(
      mode,
      `/v2/account/activities?${query}`,
      keyId,
      keySecret,
    );
    const value = await readJson<unknown>(response);
    if (Array.isArray(value)) activities.push(...(value as AlpacaActivity[]));
    token = response.headers.get("x-next-page-token") ?? "";
    if (!token) break;
  }
  return activities;
}

async function fetchAsset(
  mode: BrokerMode,
  symbol: string,
  keyId: string,
  keySecret: string,
): Promise<AlpacaAsset | null> {
  try {
    return await readJson<AlpacaAsset>(
      await request(mode, `/v2/assets/${encodeURIComponent(symbol)}`, keyId, keySecret),
    );
  } catch (reason) {
    if (reason instanceof BrokerError && reason.status === 404) return null;
    throw reason;
  }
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

function assetClass(asset: AlpacaAsset | null): string {
  return (asset?.class ?? "").trim().toLowerCase();
}

function unsupportedSymbol(symbol: string, asset: AlpacaAsset | null): boolean {
  if (symbol.includes("/")) return true;
  if (asset) return assetClass(asset) !== "us_equity";
  return /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(symbol);
}

function activityDate(activity: AlpacaActivity): string {
  const stamp = activity.transaction_time ?? activity.date ?? "";
  return stamp.slice(0, 10);
}

function activityTime(activity: AlpacaActivity): string {
  const stamp = activity.transaction_time ?? "";
  return stamp.includes("T") ? stamp.slice(11, 19) : "";
}

function brokerAccountLabel(account: AlpacaAccount): string {
  const number = (account.account_number ?? "").trim();
  return number ? `Alpaca ${number}` : "Alpaca";
}

function activityKind(activity: AlpacaActivity): string {
  return (activity.activity_type ?? "").trim().toUpperCase();
}

function csvRow(cells: string[]): string {
  return cells.map(csvCell).join(",");
}

/** Turns Alpaca activities into the broker CSV the Rust importer already reads. */
function buildBrokerCsv(
  activities: AlpacaActivity[],
  assets: Map<string, AlpacaAsset | null>,
  accountLabel: string,
  currency: string,
): { csv: string; skipped: number } {
  const lines = [
    "成交日期,成交时间,业务类型,买卖方向,证券代码,证券名称,证券类型,市场,成交数量,成交价格,成交金额,发生金额,币种,资金账户,预扣税,成交编号",
  ];
  let skipped = 0;
  for (const activity of activities) {
    const type = activityKind(activity);
    const symbol = (activity.symbol ?? "").trim().toUpperCase();
    const asset = symbol ? (assets.get(symbol) ?? null) : null;
    const date = activityDate(activity);
    if (!date) {
      skipped += 1;
      continue;
    }
    const row = (action: string, side: string, amount: string, tax: string) =>
      csvRow([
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
        accountLabel,
        tax,
        activity.id ?? "",
      ]);
    if (type === "FILL") {
      if (!symbol || unsupportedSymbol(symbol, asset)) {
        skipped += 1;
        continue;
      }
      const side = (activity.side ?? "").trim().toLowerCase();
      if (side !== "buy" && side !== "sell") {
        skipped += 1;
        continue;
      }
      lines.push(row(side === "buy" ? "买入" : "卖出", side === "buy" ? "买入" : "卖出", "", ""));
    } else if (type === "DIV" || type === "INT") {
      const tax = absScaled(activity.tax);
      const net = absScaled(activity.net_amount);
      lines.push(
        row(
          type === "DIV" ? "股息 DIV" : "利息 INT",
          "",
          fromScaled(addScaled(net, tax)),
          tax > 0 ? fromScaled(tax) : "",
        ),
      );
    } else if (type === "CSD" || type === "CSW") {
      const amount = absScaled(activity.net_amount);
      lines.push(
        row(type === "CSD" ? "入金 CSD" : "出金 CSW", "", fromScaled(amount), ""),
      );
    } else if (type === "FEE") {
      lines.push(row("费用 FEE", "", fromScaled(absScaled(activity.net_amount)), ""));
    } else {
      skipped += 1;
    }
  }
  return { csv: lines.length > 1 ? `${lines.join("\n")}\n` : "", skipped };
}

function positionWarnings(
  accountId: string,
  positions: AlpacaPosition[],
  assets: Map<string, AlpacaAsset | null>,
): string[] {
  const ledger = new Map<string, number>();
  for (const holding of shown().holdings) {
    if (holding.accountId !== accountId || holding.quantityScaled === 0) continue;
    if (holding.instrumentType !== "stock" && holding.instrumentType !== "etf") continue;
    const ticker = holding.ticker.toUpperCase();
    ledger.set(ticker, (ledger.get(ticker) ?? 0) + holding.quantityScaled);
  }
  const warnings: string[] = [];
  for (const position of positions) {
    const symbol = (position.symbol ?? "").trim().toUpperCase();
    if (!symbol || position.side === "short") continue;
    const asset = assets.get(symbol) ?? null;
    if (unsupportedSymbol(symbol, asset)) continue;
    const quantity = toScaled(position.qty);
    if (quantity === null) continue;
    const current = ledger.get(symbol);
    if (current === undefined) {
      warnings.push(
        t("broker.warning.positionMissingInLedger", {
          symbol,
          qty: fromScaled(quantity),
        }),
      );
    } else if (current !== quantity) {
      warnings.push(
        t("broker.warning.positionDifference", {
          symbol,
          broker: fromScaled(quantity),
          ledger: fromScaled(current),
        }),
      );
    }
    ledger.delete(symbol);
    if (warnings.length >= MAX_WARNINGS) return warnings;
  }
  for (const [ticker, quantity] of ledger) {
    warnings.push(
      t("broker.warning.positionMissingAtBroker", {
        symbol: ticker,
        qty: fromScaled(quantity),
      }),
    );
    if (warnings.length >= MAX_WARNINGS) break;
  }
  return warnings;
}

function syncBrokerPositionsAndPrices(
  accountId: string,
  currency: string,
  positions: AlpacaPosition[],
  assets: Map<string, AlpacaAsset | null>,
  reconcilePositions: boolean,
): { syncedPositions: number; syncedPrices: number } {
  let syncedPositions = 0;
  const quoteBatch: { instrumentId: string; priceScaled: number; currency: string; occurredOn: string }[] = [];
  const brokerTickers = new Set<string>();
  const day = today();

  const findOrCreateInstrument = (symbol: string, asset: AlpacaAsset | null, pos: AlpacaPosition) => {
    const crypto = (pos.asset_class ?? asset?.class ?? "").toLowerCase().includes("crypto");
    const mic = crypto ? "" : assetMarket(pos.exchange ? { ...asset, exchange: pos.exchange } : asset);
    const kind = crypto ? "crypto" : "stock";
    let existing = shown().instruments.find(
      item => item.ticker.toUpperCase() === symbol && (!mic || item.mic === mic || !item.mic),
    );
    if (!existing && reconcilePositions) {
      applyPayload({
        type: "create_instrument",
        ticker: symbol,
        mic,
        name: asset?.name?.trim() || symbol,
        instrument_type: kind,
        currency,
      });
      existing = shown().instruments.find(
        item => item.ticker.toUpperCase() === symbol && (!mic || item.mic === mic || !item.mic),
      );
    }
    return existing ?? null;
  };

  for (const pos of positions) {
    const symbol = (pos.symbol ?? "").trim().toUpperCase();
    const rawQty = toScaled(pos.qty);
    if (!symbol || rawQty === null) continue;
    brokerTickers.add(symbol);
    const targetQty = (pos.side ?? "").toLowerCase() === "short" ? -Math.abs(rawQty) : rawQty;
    const asset = assets.get(symbol) ?? null;
    const instrument = findOrCreateInstrument(symbol, asset, pos);
    if (!instrument) continue;

    if (reconcilePositions) {
      const currentQty = shown().holdings.find(
        h => h.accountId === accountId && h.instrumentId === instrument.id,
      )?.quantityScaled ?? 0;
      if (currentQty !== targetQty) {
        const costScaled = toScaled(pos.avg_entry_price) ?? toScaled(pos.current_price) ?? 0;
        const ok = applyPayload({
          type: "sync_position",
          account_id: accountId,
          instrument_id: instrument.id,
          target_quantity_scaled: targetQty,
          cost_price_scaled: Math.max(0, costScaled),
          occurred_on: day,
        });
        if (ok) syncedPositions += 1;
      }
    }

    const markScaled = toScaled(pos.current_price);
    if (markScaled !== null && markScaled > 0) {
      quoteBatch.push({
        instrumentId: instrument.id,
        priceScaled: markScaled,
        currency: instrument.currency,
        occurredOn: day,
      });
    }
  }

  if (reconcilePositions) {
    for (const holding of shown().holdings) {
      if (holding.accountId !== accountId || holding.quantityScaled === 0) continue;
      if (brokerTickers.has(holding.ticker.toUpperCase())) continue;
      const ok = applyPayload({
        type: "sync_position",
        account_id: accountId,
        instrument_id: holding.instrumentId,
        target_quantity_scaled: 0,
        cost_price_scaled: 0,
        occurred_on: day,
      });
      if (ok) syncedPositions += 1;
    }
  }

  if (quoteBatch.length > 0) cacheQuotes(quoteBatch);
  return { syncedPositions, syncedPrices: quoteBatch.length };
}

function describeError(reason: unknown): BrokerStatus {
  const at = new Date().toISOString();
  if (reason instanceof BrokerError) {
    switch (reason.kind) {
      case "auth":
        return {
          tone: "error",
          message: t("broker.error.permission", { detail: reason.message }),
          warnings: [],
          at,
        };
      case "rate":
        return {
          tone: "warn",
          message: reason.message,
          warnings: [t("broker.warning.rateLimitHint")],
          at,
        };
      case "network":
        return { tone: "error", message: reason.message, warnings: [], at };
      case "data":
        return { tone: "error", message: reason.message, warnings: [], at };
      default:
        return {
          tone: "error",
          message: t("broker.error.syncFailed", { detail: reason.message }),
          warnings: [],
          at,
        };
    }
  }
  return {
    tone: "error",
    message: t("broker.error.syncFailed", { detail: cleanError(reason) }),
    warnings: [],
    at,
  };
}

function brokerSession(bookId: string, accountId: string) {
  const scope = JSON.stringify([bookId, accountId]);
  const configKey = `wealth.broker.config.${scope}`;
  const statusKey = `wealth.broker.status.${scope}`;
  const credentialsKey = `${BROKER_CREDENTIALS}.${scope}`;
  const config = signal<BrokerConfig>({ mode: "paper", keyId: "", enabled: false, syncPositions: true });
  const secret = signal("");
  const remember = signal(false);
  const status = signal<BrokerStatus | null>(null);
  const busy = signal(false);
  const ready = signal(false);
  const active = () => shown().bookId === bookId &&
    shown().accounts.some(item => item.id === accountId && !item.archived && item.institution === "Alpaca");

  function updateConfig(patch: Partial<BrokerConfig>) {
    config.set({ ...config(), ...patch });
  }

  async function load() {
    const [stored, savedStatus, credentials] = await Promise.all([
      secureGet(configKey), secureGet(statusKey), localEncryption() ? secureGet(credentialsKey) : null,
    ]);
    const saved = parseJson<BrokerConfig>(stored);
    const keys = parseJson<{ keyId: string; secret: string }>(credentials);
    updateConfig({
      mode: saved?.mode === "live" ? "live" : "paper",
      enabled: saved?.enabled === true,
      syncPositions: saved?.syncPositions !== false,
    });
    if (keys && localEncryption() && config().enabled) {
      updateConfig({ keyId: keys.keyId });
      secret.set(keys.secret);
      remember.set(true);
    }
    status.set(parseJson<BrokerStatus>(savedStatus));
  }

  let pending = Promise.resolve();
  function persistConfig() {
    const { mode, enabled, keyId, syncPositions } = config();
    const credentials = enabled && remember() && localEncryption()
      ? JSON.stringify({ keyId, secret: secret() }) : null;
    pending = pending.catch(() => undefined).then(async () => {
      if (credentials && localEncryption()) await secureSet(credentialsKey, credentials);
      else await Storage.removeItem(credentialsKey);
      await secureSet(configKey, JSON.stringify({ mode, enabled, syncPositions }));
    });
    return pending;
  }

  function persistQuietly() {
    void persistConfig().catch(reason => setStatus("error", cleanError(reason)));
  }

  function setStatus(tone: Tone, message: string, warnings: string[] = []) {
    const value = { tone, message, warnings: [...new Set(warnings)].slice(0, MAX_WARNINGS), at: new Date().toISOString() };
    status.set(value);
    void secureSet(statusKey, JSON.stringify(value)).catch(() => undefined);
  }

  function toggle(enabled: boolean) {
    if (!enabled) {
      remember.set(false);
      secret.set("");
      updateConfig({ keyId: "" });
    }
    updateConfig({ enabled });
    persistQuietly();
  }

  void load().catch(reason => setStatus("error", cleanError(reason))).finally(() => ready.set(true));

  async function sync() {
    if (busy() || !config().enabled) return;
    const mode = config().mode;
    const keyId = config().keyId.trim();
    const keySecret = secret().trim();
    if (!keyId || !keySecret) {
      setStatus("error", t("broker.error.missingCredentials"));
      return;
    }
    if (!config().enabled || !active()) {
      setStatus("error", t("broker.error.noAccountToSync"));
      return;
    }
    busy.set(true);
    let batchId = "";
    let committed = false;
    setStatus("info", t("broker.status.connecting"));
    try {
      await persistConfig();
      const account = await fetchAccount(mode, keyId, keySecret);
      const positions = await fetchPositions(mode, keyId, keySecret);
      const activities = await fetchActivities(mode, keyId, keySecret);
      const symbols = new Set<string>();
      for (const activity of activities) {
        const symbol = (activity.symbol ?? "").trim().toUpperCase();
        if (symbol) symbols.add(symbol);
      }
      for (const position of positions) {
        const symbol = (position.symbol ?? "").trim().toUpperCase();
        if (symbol) symbols.add(symbol);
      }
      const assets = new Map<string, AlpacaAsset | null>();
      let assetWarning = "";
      for (const symbol of symbols) {
        try {
          assets.set(symbol, await fetchAsset(mode, symbol, keyId, keySecret));
        } catch (reason) {
          assets.set(symbol, null);
          if (
            reason instanceof BrokerError &&
            (reason.kind === "rate" || reason.kind === "auth")
          ) {
            assetWarning = t("broker.warning.assetFetchFailed", {
              detail: reason.message,
            });
          } else if (!assetWarning) {
            assetWarning = t("broker.warning.assetFetchPartial");
          }
        }
      }

      // A network request can outlive the page or a switch to another book.
      if (!config().enabled || !active()) return;
      const source = brokerAccountLabel(account);
      const currency = (account.currency ?? "USD").toUpperCase();
      const built = buildBrokerCsv(activities, assets, source, currency);
      const warnings: string[] = [];
      if (built.skipped > 0) {
        warnings.push(t("broker.warning.skippedActivities", { count: built.skipped }));
      }
      if (assetWarning) warnings.push(assetWarning);

      let summary = t("broker.status.readSummary", {
        activities: activities.length,
        positions: positions.length,
      });
      let failed = 0;
      if (built.csv !== "") {
        const preview: ImportPreview = previewQianjiImport(
          "alpaca-activities.csv",
          toBase64(new TextEncoder().encode(built.csv)),
          "{}",
          "net",
          bookId,
          "",
        );
        batchId = preview.batchId;
        if (preview.errorRows > 0) {
          const issues = preview.rows
            .filter((row) => row.status === "error")
            .slice(0, 4)
            .map((row) =>
              t("broker.warning.rowIssue", {
                row: row.rowNumber,
                message: lt(row.message),
              }),
            );
          throw new BrokerImportError(
            t("broker.error.importRows", { count: preview.errorRows }),
            issues,
          );
        }
        let mapped = preview;
        for (const item of preview.accounts) {
          mapped = importMapAccount(batchId, item.sourceId, accountId);
        }
        if (mapped.errorRows > 0) {
          throw new BrokerImportError(
            t("broker.error.importRows", { count: mapped.errorRows }),
            [],
          );
        }
        const cash = account.cash ?? "0";
        const report = commitBrokerImport(
          batchId,
          JSON.stringify({ [`${source}|${currency}`]: cash }),
          today(),
          "leave",
        );
        committed = true;
        failed = report.failedRows;
        const cashScaled = toScaled(cash);
        const cashText =
          cashScaled === null ? cash : money(Math.round(cashScaled / 1_000_000), 2, currency);
        let reconciled = false;
        let flowText = "";
        let differenceText = "";
        for (const item of report.reconcile) {
          if (item.currency !== currency) continue;
          reconciled = true;
          flowText = money(item.importedFlowMinor, item.scale, item.currency);
          differenceText = money(item.differenceMinor, item.scale, item.currency);
          if (item.differenceMinor !== 0) {
            warnings.push(t("broker.warning.reconcileDifference"));
          }
        }
        const summaryParams = {
          imported: report.importedRows,
          duplicate: report.duplicateRows,
          skipped: report.skippedRows,
          failed: report.failedRows,
          cash: cashText,
          flow: flowText,
          difference: differenceText,
        };
        if (failed > 0 && reconciled) {
          summary = t("broker.status.syncCompleteFailedReconciled", summaryParams);
        } else if (failed > 0) {
          summary = t("broker.status.syncCompleteFailed", summaryParams);
        } else if (reconciled) {
          summary = t("broker.status.syncCompleteReconciled", summaryParams);
        } else {
          summary = t("broker.status.syncComplete", summaryParams);
        }
        for (const issue of report.issues) {
          if (issue.level !== "error" && issue.level !== "warning") continue;
          if (warnings.length >= MAX_WARNINGS) break;
          warnings.push(
            t("broker.warning.rowIssue", {
              row: issue.rowNumber,
              message: lt(issue.message),
            }),
          );
        }
      } else {
        summary = t("broker.status.syncCompleteEmpty");
      }

      if ((account.status ?? "").toUpperCase() !== "ACTIVE" && account.status) {
        warnings.push(
          t("broker.warning.accountStatus", { status: account.status }),
        );
      }
      const synced = syncBrokerPositionsAndPrices(accountId, currency, positions, assets, config().syncPositions);
      if (synced.syncedPositions > 0) {
        summary = `${summary} · ${t("broker.status.positionsSynced", { count: synced.syncedPositions })}`;
      }
      if (!config().syncPositions) {
        warnings.push(...positionWarnings(accountId, positions, assets));
      }
      setStatus(failed > 0 ? "error" : warnings.length > 0 ? "warn" : "ok", summary, warnings);
    } catch (reason) {
      if (reason instanceof BrokerImportError) {
        setStatus("error", reason.message, reason.issues);
      } else {
        const value = describeError(reason);
        setStatus(value.tone, value.message, value.warnings);
      }
    } finally {
      if (batchId && !committed) {
        try {
          cancelQianjiImport(batchId);
        } catch {
          // The batch may already be gone; nothing else to do.
        }
      }
      busy.set(false);
    }
  }

  return { config, secret, remember, status, busy, ready, updateConfig, persistQuietly, sync, toggle };
}

// Session-only keys survive changing tabs, scoped to the selected account.
const sessions = new Map<string, ReturnType<typeof brokerSession>>();

export function clearBrokerSessions() {
  for (const session of sessions.values()) {
    session.updateConfig({ keyId: "", enabled: false });
    session.secret.set("");
    session.remember.set(false);
  }
  sessions.clear();
}

export function BrokerSyncCard(props: { accountId: string }) {
  const bookId = shown().bookId;
  const key = JSON.stringify([bookId, props.accountId]);
  const session = sessions.get(key) ?? brokerSession(bookId, props.accountId);
  sessions.set(key, session);
  const { config, secret, remember, status: currentStatus, busy, ready, updateConfig, persistQuietly, sync, toggle } = session;

  return (
    <Card class="gap-3" testID="broker-card">
      <View class="flex-row items-center justify-between">
        <SectionLabel>{t("broker.section")}</SectionLabel>
        <If when={ready()}>
          <AppSwitch testID="broker-enable" label={t("broker.section")} checked={config().enabled} onChange={toggle} />
        </If>
      </View>
      <If when={config().enabled}>
      <View class="flex-row flex-wrap gap-2">
        <Chip
          label="Paper"
          selected={config().mode === "paper"}
          testID="broker-mode-paper"
          onPress={() => {
            updateConfig({ mode: "paper" });
            persistQuietly();
          }}
        />
        <Chip
          label="Live"
          selected={config().mode === "live"}
          testID="broker-mode-live"
          onPress={() => {
            updateConfig({ mode: "live" });
            persistQuietly();
          }}
        />
      </View>
      <Input
        testID="broker-key-id"
        value={config().keyId}
        placeholder="Alpaca Key ID"
        autoCapitalize="none"
        autoCorrect={false}
        onChange={(event) => updateConfig({ keyId: event.value })}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Input
        testID="broker-secret"
        value={secret()}
        placeholder="Alpaca Secret"
        masked
        autoCapitalize="none"
        autoCorrect={false}
        onChange={(event) => secret.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row items-center justify-between">
        <Text class="text-sm text-foreground">{t("broker.syncPositions")}</Text>
        <AppSwitch
          testID="broker-sync-positions"
          label={t("broker.syncPositions")}
          checked={config().syncPositions}
          onChange={(syncPositions) => {
            updateConfig({ syncPositions });
            persistQuietly();
          }}
        />
      </View>
      <If
        when={localEncryption()}
        else={<Text class="text-xs text-muted-foreground">{t("broker.remember.requiresEncryption")}</Text>}
      >
        <Chip
          label={t(remember() ? "broker.remember.on" : "broker.remember.off")}
          selected={remember()}
          testID="broker-remember"
          onPress={() => {
            remember.set(!remember());
            persistQuietly();
          }}
        />
      </If>
      <Button
        label={t(busy() ? "broker.sync.busy" : "broker.sync.action")}
        testID="broker-sync"
        disabled={busy()}
        onPress={() => void sync()}
      />
      <If when={currentStatus() !== null}>
        <Text
          testID="broker-status"
          class="text-xs"
          classList={{
            "text-down": currentStatus()?.tone === "error",
            "text-foreground":
              currentStatus()?.tone === "warn" || currentStatus()?.tone === "ok",
            "text-muted-foreground": currentStatus()?.tone === "info",
          }}
        >
          {currentStatus()?.message ?? ""}
        </Text>
      </If>
      <If when={(currentStatus()?.warnings.length ?? 0) > 0}>
        <View class="gap-1">
          <Each of={currentStatus()?.warnings ?? []} key={(warning) => warning}>
            {(warning, index) => (
              <Text
                testID={`broker-warning-${index()}`}
                class="text-xs text-muted-foreground"
              >
                {warning()}
              </Text>
            )}
          </Each>
        </View>
      </If>
      </If>
    </Card>
  );
}
