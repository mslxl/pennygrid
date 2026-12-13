// Read-only broker sync. Alpaca's official Trading API is fetched with the
// user's own API key; activities become the same broker rows the CSV importer
// already understands, so trades, dividends and cash land in the signed ledger
// through one code path. Positions and cash are only compared with the ledger:
// a difference is shown, never written over a manual adjustment.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { secureGet, secureSet } from "./security";
import type { ImportPreview } from "wealth-native";
import {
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
  secret: string;
  remember: boolean;
  accountId: string;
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
};

type AlpacaAsset = {
  symbol?: string;
  name?: string;
  exchange?: string;
  class?: string;
};

const CONFIG_KEY = "wealth.broker.config";
const STATUS_KEY = "wealth.broker.status";
const BASE: Record<BrokerMode, string> = {
  paper: "https://paper-api.alpaca.markets",
  live: "https://api.alpaca.markets",
};
const ACTIVITY_TYPES = "FILL,DIV,INT,CSD,CSW,FEE";
const SCALE = 100_000_000;
const MAX_PAGES = 50;
const MAX_WARNINGS = 8;

const config = signal<BrokerConfig>({
  mode: "paper",
  keyId: "",
  secret: "",
  remember: false,
  accountId: "",
});
const secret = signal("");
const status = signal<BrokerStatus | null>(null);
const busy = signal(false);

let loadPromise: Promise<void> | null = null;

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
  return String(reason).replace(/^Error: /, "");
}

function parseJson<T>(text: string | null): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function loadBrokerState(): Promise<void> {
  if (!loadPromise) {
    loadPromise = (async () => {
      const [storedConfig, storedStatus] = await Promise.all([
        secureGet(CONFIG_KEY),
        secureGet(STATUS_KEY),
      ]);
      const saved = parseJson<Partial<BrokerConfig>>(storedConfig);
      if (saved) {
        const next: BrokerConfig = {
          mode: saved.mode === "live" ? "live" : "paper",
          keyId: typeof saved.keyId === "string" ? saved.keyId : "",
          secret: "",
          remember: saved.remember === true,
          accountId: typeof saved.accountId === "string" ? saved.accountId : "",
        };
        config.set(next);
        if (next.remember && typeof saved.secret === "string") secret.set(saved.secret);
      }
      const savedStatus = parseJson<BrokerStatus>(storedStatus);
      if (savedStatus && typeof savedStatus.message === "string") status.set(savedStatus);
    })();
  }
  return loadPromise;
}

function updateConfig(patch: Partial<BrokerConfig>) {
  config.set({ ...config(), ...patch });
}

async function persistConfig() {
  const value = config();
  await secureSet(
    CONFIG_KEY,
    JSON.stringify({ ...value, secret: value.remember ? secret() : "" }),
  );
}

function persistQuietly() {
  void persistConfig().catch(() => undefined);
}

function setStatus(tone: Tone, message: string, warnings: string[] = []) {
  const value: BrokerStatus = {
    tone,
    message,
    warnings: [...new Set(warnings)].slice(0, MAX_WARNINGS),
    at: new Date().toISOString(),
  };
  status.set(value);
  void secureSet(STATUS_KEY, JSON.stringify(value)).catch(() => undefined);
}

function investmentAccounts() {
  return shown().accounts.filter((account) => account.kind === "investment" && !account.archived);
}

function selectedAccount(): string {
  const accounts = investmentAccounts();
  const saved = config().accountId;
  if (saved && accounts.some((account) => account.id === saved)) return saved;
  return accounts[0]?.id ?? "";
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
    throw new BrokerError("network", `无法连接券商 API：${cleanError(reason)}`);
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 401) {
    throw new BrokerError("auth", "券商拒绝了这组密钥，请检查 Key ID 与 Secret", 401);
  }
  if (response.status === 403) {
    throw new BrokerError("auth", "这组密钥没有读取账户的权限（需要只读权限）", 403);
  }
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get("retry-after") ?? "0");
    throw new BrokerError(
      "rate",
      retryAfter > 0 ? `券商限流，${retryAfter} 秒后再试` : "券商限流，请稍后再试",
      429,
      Number.isFinite(retryAfter) ? retryAfter : 0,
    );
  }
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 160).trim();
    throw new BrokerError(
      "http",
      `券商返回 HTTP ${response.status}${detail ? `：${detail}` : ""}`,
      response.status,
    );
  }
  return response;
}

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new BrokerError("data", "券商返回了无法解析的数据");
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
  positions: AlpacaPosition[],
  assets: Map<string, AlpacaAsset | null>,
): string[] {
  const accountId = selectedAccount();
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
      warnings.push(`持仓差异：${symbol} 券商 ${fromScaled(quantity)}，账本没有该持仓`);
    } else if (current !== quantity) {
      warnings.push(
        `持仓差异：${symbol} 券商 ${fromScaled(quantity)}，账本 ${fromScaled(current)}`,
      );
    }
    ledger.delete(symbol);
    if (warnings.length >= MAX_WARNINGS) return warnings;
  }
  for (const [ticker, quantity] of ledger) {
    warnings.push(`持仓差异：${ticker} 券商没有，账本 ${fromScaled(quantity)}`);
    if (warnings.length >= MAX_WARNINGS) break;
  }
  return warnings;
}

function describeError(reason: unknown): BrokerStatus {
  const at = new Date().toISOString();
  if (reason instanceof BrokerError) {
    switch (reason.kind) {
      case "auth":
        return { tone: "error", message: `权限错误：${reason.message}`, warnings: [], at };
      case "rate":
        return {
          tone: "warn",
          message: reason.message,
          warnings: ["券商限流时不要连续重试；稍后同步即可。"],
          at,
        };
      case "network":
        return { tone: "error", message: reason.message, warnings: [], at };
      case "data":
        return { tone: "error", message: reason.message, warnings: [], at };
      default:
        return { tone: "error", message: `同步失败：${reason.message}`, warnings: [], at };
    }
  }
  return { tone: "error", message: `同步失败：${cleanError(reason)}`, warnings: [], at };
}

async function sync() {
  if (busy()) return;
  const mode = config().mode;
  const keyId = config().keyId.trim();
  const keySecret = secret().trim();
  const accountId = selectedAccount();
  if (!keyId || !keySecret) {
    setStatus("error", "请先填写 Alpaca Key ID 与 Secret");
    return;
  }
  if (!accountId) {
    setStatus("error", "请先在首页新建一个投资账户，再选择同步目标");
    return;
  }
  busy.set(true);
  persistQuietly();
  let batchId = "";
  let committed = false;
  setStatus("info", "正在连接券商…");
  try {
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
          assetWarning = `取证券信息时出错：${reason.message}；已按美股默认市场处理`;
        } else if (!assetWarning) {
          assetWarning = "部分证券信息未取到，已按美股默认市场处理";
        }
      }
    }

    const source = brokerAccountLabel(account);
    const currency = (account.currency ?? "USD").toUpperCase();
    const built = buildBrokerCsv(activities, assets, source, currency);
    const warnings: string[] = [];
    if (built.skipped > 0) {
      warnings.push(`跳过 ${built.skipped} 笔暂不支持的业务（期权、加密货币等）`);
    }
    if (assetWarning) warnings.push(assetWarning);

    let summary = `已读取 ${activities.length} 笔流水、${positions.length} 个持仓`;
    let failed = 0;
    if (built.csv !== "") {
      const preview: ImportPreview = previewQianjiImport(
        "alpaca-activities.csv",
        toBase64(new TextEncoder().encode(built.csv)),
        "{}",
        "net",
        shown().bookId,
        "",
      );
      batchId = preview.batchId;
      if (preview.errorRows > 0) {
        const issues = preview.rows
          .filter((row) => row.status === "error")
          .slice(0, 4)
          .map((row) => `第 ${row.rowNumber} 行：${row.message}`);
        throw new BrokerImportError(
          `有 ${preview.errorRows} 行券商流水无法导入，本次没有写入任何流水`,
          issues,
        );
      }
      let mapped = preview;
      for (const item of preview.accounts) {
        mapped = importMapAccount(batchId, item.sourceId, accountId);
      }
      if (mapped.errorRows > 0) {
        throw new BrokerImportError(
          `有 ${mapped.errorRows} 行券商流水无法导入，本次没有写入任何流水`,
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
      summary =
        `同步完成：新增 ${report.importedRows} 笔，重复 ${report.duplicateRows} 笔，` +
        `跳过 ${report.skippedRows} 笔`;
      if (report.failedRows > 0) summary += `，失败 ${report.failedRows} 笔`;
      const cashScaled = toScaled(cash);
      const cashText =
        cashScaled === null ? cash : money(Math.round(cashScaled / 1_000_000), 2, currency);
      summary += `；券商现金 ${cashText}`;
      for (const item of report.reconcile) {
        if (item.currency !== currency) continue;
        summary +=
          `，本次流水净额 ${money(item.importedFlowMinor, item.scale, item.currency)}` +
          `，差额 ${money(item.differenceMinor, item.scale, item.currency)}`;
        if (item.differenceMinor !== 0) {
          warnings.push("券商现金与账本流水有差额，未自动调整；请核对期初或遗漏的流水");
        }
      }
      for (const issue of report.issues) {
        if (issue.level !== "error" && issue.level !== "warning") continue;
        if (warnings.length >= MAX_WARNINGS) break;
        warnings.push(`第 ${issue.rowNumber} 行：${issue.message}`);
      }
    } else {
      summary = "同步完成：券商没有可导入的流水";
    }

    if ((account.status ?? "").toUpperCase() !== "ACTIVE" && account.status) {
      warnings.push(`券商账户状态：${account.status}`);
    }
    warnings.push(...positionWarnings(positions, assets));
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

export function BrokerSyncCard() {
  void loadBrokerState().catch(() => undefined);
  const accounts = () => investmentAccounts();
  const account = () => selectedAccount();
  const currentStatus = () => status();

  return (
    <Card class="gap-3" testID="broker-card">
      <SectionLabel>海外券商 API（只读）</SectionLabel>
      <Text class="text-xs text-muted-foreground">
        用券商官方 API 只读同步交易、股息、费用与现金。流水进入当前账本，和手工导入走同一条签名路径；持仓与现金只做对比，不会覆盖手工修改。目前支持 Alpaca（Paper 与 Live）。
      </Text>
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
      <Chip
        label={config().remember ? "已在本机记住密钥" : "仅本次会话使用密钥"}
        selected={config().remember}
        testID="broker-remember"
        onPress={() => {
          updateConfig({ remember: !config().remember });
          persistQuietly();
        }}
      />
      <If when={config().remember}>
        <Text class="text-xs text-down">
          密钥会以明文保存在本机 Storage；nsh 0.7.2 没有跨平台 Keychain 接口。共享设备上请保持关闭。
        </Text>
      </If>
      <If when={accounts().length === 0}>
        <Text testID="broker-no-account" class="text-xs text-muted-foreground">
          还没有投资账户。先在首页新建一个投资账户，再回到这里同步。
        </Text>
      </If>
      <If when={accounts().length > 0}>
        <View class="flex-row flex-wrap gap-2">
          <Each of={accounts()} key={(item) => item.id}>
            {(item) => (
              <Chip
                label={item().name}
                selected={account() === item().id}
                testID={`broker-account-${item().id}`}
                onPress={() => {
                  updateConfig({ accountId: item().id });
                  persistQuietly();
                }}
              />
            )}
          </Each>
        </View>
      </If>
      <Button
        label={busy() ? "同步中…" : "只读同步"}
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
    </Card>
  );
}
