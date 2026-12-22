// Interactive Brokers (IBKR) Flex Web Service read-only sync: pulls trades,
// cash transactions (dividends, withholding tax, interest, fees, cash flows),
// open positions and mark-to-market prices directly from the device using the
// user's read-only Flex Token and Query ID.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { ImportPreview } from "wealth-native";
import { errorText, lt } from "./i18n-runtime";
import { AppSwitch, addBookCurrency } from "./pickers";
import { BROKER_CREDENTIALS, localEncryption, secureGet, secureSet } from "./security";
import {
  applyPayload,
  cacheQuotes,
  cancelQianjiImport,
  commitBrokerImport,
  importMapAccount,
  previewQianjiImport,
  shown,
  today,
} from "./state";
import { Storage } from "./storage";
import { Button, Card, Chip, SectionLabel } from "./ui";

const SEND_URL = "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/SendRequest";
const GET_URL = "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement";
const ALLOWED_HOSTS = new Set(["ndcdyn.interactivebrokers.com", "gdcdyn.interactivebrokers.com"]);
const SCALE = 100_000_000;
const MAX_WARNINGS = 8;

type Tone = "info" | "ok" | "warn" | "error";
type IbkrConfig = { queryId: string; enabled: boolean; syncPositions: boolean };
type IbkrStatus = { tone: Tone; message: string; warnings: string[]; at: string };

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

function toScaled(text: string | undefined): number | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? Math.round(num * SCALE) : null;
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

function csvCell(value: string): string {
  if (!/[,"\n\r]/.test(value)) return value;
  return `"${value.replace(/"/g, "\"\"")}"`;
}

function toBase64(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += alphabet[(n >> 18) & 63];
    out += alphabet[(n >> 12) & 63];
    out += i + 1 < bytes.length ? alphabet[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? alphabet[n & 63] : "=";
  }
  return out;
}

function buildFlexCsv(xml: string, sourceLabel: string): { csv: string; skipped: number } {
  const header = [
    "成交日期", "成交时间", "业务类型", "买卖方向", "证券代码", "证券名称",
    "证券类型", "市场", "成交数量", "成交价格", "成交金额", "发生金额",
    "币种", "资金账户", "佣金", "预扣税", "成交编号",
  ];
  const rows: string[][] = [];
  let skipped = 0;

  for (const trade of xmlElements(xml, "Trade")) {
    const type = mapAssetType(trade.assetCategory ?? trade.assetClass);
    if (!["stock", "etf", "fund", "crypto"].includes(type)) {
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
      String(qtyNum),
      String(priceNum),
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
      action = amount > 0 ? "入金 CSD" : "出金 CSW";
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

  if (rows.length === 0) return { csv: "", skipped };
  const csv = `${[header, ...rows].map(row => row.map(csvCell).join(",")).join("\n")}\n`;
  return { csv, skipped };
}

function syncFlexPositionsAndPrices(
  accountId: string,
  xml: string,
  reconcilePositions: boolean,
): { syncedPositions: number; syncedPrices: number; warnings: string[] } {
  const positions = xmlElements(xml, "OpenPosition");
  let syncedPositions = 0;
  const warnings: string[] = [];
  const quoteBatch: { instrumentId: string; priceScaled: number; currency: string; occurredOn: string }[] = [];
  const brokerTickers = new Set<string>();
  const day = today();

  for (const pos of positions) {
    const symbol = (pos.symbol ?? "").trim().toUpperCase();
    const rawQty = toScaled(pos.position ?? pos.quantity);
    if (!symbol || rawQty === null) continue;
    const currency = (pos.currency ?? "USD").trim().toUpperCase();
    const type = mapAssetType(pos.assetCategory ?? pos.assetClass);
    const mic = type === "crypto" ? "" : mapMic(pos.listingExchange ?? pos.exchange, currency);
    const targetQty = (pos.side ?? "").toLowerCase() === "short" ? -Math.abs(rawQty) : rawQty;
    brokerTickers.add(symbol);

    let instrument = shown().instruments.find(
      item => item.ticker.toUpperCase() === symbol && (!mic || item.mic === mic || !item.mic),
    );
    if (!instrument && reconcilePositions) {
      addBookCurrency(currency);
      applyPayload({
        type: "create_instrument",
        ticker: symbol,
        mic,
        name: (pos.description ?? symbol).trim(),
        instrument_type: type,
        currency,
      });
      instrument = shown().instruments.find(
        item => item.ticker.toUpperCase() === symbol && (!mic || item.mic === mic || !item.mic),
      );
    }
    if (!instrument) continue;

    const currentQty = shown().holdings.find(
      h => h.accountId === accountId && h.instrumentId === instrument!.id,
    )?.quantityScaled ?? 0;

    if (reconcilePositions) {
      if (currentQty !== targetQty) {
        const costScaled = toScaled(pos.costBasisPrice ?? pos.costPrice ?? pos.openPrice ?? pos.markPrice) ?? 0;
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
    } else if (currentQty !== targetQty) {
      warnings.push(
        t("broker.warning.positionDifference", {
          symbol,
          broker: String(targetQty / SCALE),
          ledger: String(currentQty / SCALE),
        }),
      );
    }

    const markScaled = toScaled(pos.markPrice);
    if (markScaled !== null && markScaled > 0) {
      quoteBatch.push({
        instrumentId: instrument.id,
        priceScaled: markScaled,
        currency: instrument.currency,
        occurredOn: day,
      });
    }
  }

  if (reconcilePositions && positions.length > 0) {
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
  return { syncedPositions, syncedPrices: quoteBatch.length, warnings };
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

function ibkrSession(bookId: string, accountId: string) {
  const scope = JSON.stringify([bookId, accountId]);
  const configKey = `wealth.ibkr.config.${scope}`;
  const statusKey = `wealth.ibkr.status.${scope}`;
  const credentialsKey = `${BROKER_CREDENTIALS}.ibkr.${scope}`;
  const config = signal<IbkrConfig>({ queryId: "", enabled: false, syncPositions: true });
  const token = signal("");
  const remember = signal(false);
  const status = signal<IbkrStatus | null>(null);
  const busy = signal(false);
  const ready = signal(false);

  const active = () =>
    shown().bookId === bookId &&
    shown().accounts.some(item => item.id === accountId && !item.archived && item.institution === "IBKR");

  function updateConfig(patch: Partial<IbkrConfig>) {
    config.set({ ...config(), ...patch });
  }

  async function load() {
    const [stored, savedStatus, credentials] = await Promise.all([
      secureGet(configKey),
      secureGet(statusKey),
      localEncryption() ? secureGet(credentialsKey) : null,
    ]);
    try {
      const saved = stored ? (JSON.parse(stored) as Partial<IbkrConfig>) : null;
      updateConfig({
        queryId: typeof saved?.queryId === "string" ? saved.queryId : "",
        enabled: saved?.enabled === true,
        syncPositions: saved?.syncPositions !== false,
      });
    } catch {
      // Ignore malformed config.
    }
    try {
      const keys = credentials ? (JSON.parse(credentials) as { token?: string; queryId?: string }) : null;
      if (keys?.token && localEncryption() && config().enabled) {
        token.set(keys.token);
        if (keys.queryId) updateConfig({ queryId: keys.queryId });
        remember.set(true);
      }
    } catch {
      // Ignore malformed keys.
    }
    try {
      if (savedStatus) status.set(JSON.parse(savedStatus) as IbkrStatus);
    } catch {
      // Ignore malformed status.
    }
  }

  let pending = Promise.resolve();
  function persistConfig() {
    const { queryId, enabled, syncPositions } = config();
    const creds = enabled && remember() && localEncryption()
      ? JSON.stringify({ token: token(), queryId })
      : null;
    pending = pending.catch(() => undefined).then(async () => {
      if (creds && localEncryption()) await secureSet(credentialsKey, creds);
      else await Storage.removeItem(credentialsKey);
      await secureSet(configKey, JSON.stringify({ queryId, enabled, syncPositions }));
    });
    return pending;
  }

  function persistQuietly() {
    void persistConfig().catch(reason => setStatus("error", errorText(reason)));
  }

  function setStatus(tone: Tone, message: string, warnings: string[] = []) {
    const value: IbkrStatus = {
      tone,
      message,
      warnings: [...new Set(warnings)].slice(0, MAX_WARNINGS),
      at: new Date().toISOString(),
    };
    status.set(value);
    void secureSet(statusKey, JSON.stringify(value)).catch(() => undefined);
  }

  function toggle(enabled: boolean) {
    if (!enabled) {
      remember.set(false);
      token.set("");
    }
    updateConfig({ enabled });
    persistQuietly();
  }

  void load().catch(reason => setStatus("error", errorText(reason))).finally(() => ready.set(true));

  async function sync() {
    if (busy() || !config().enabled) return;
    const flexToken = token().trim();
    const queryId = config().queryId.trim();
    if (!flexToken || !queryId) {
      setStatus("error", t("broker.ibkr.missingCredentials"));
      return;
    }
    if (!active()) {
      setStatus("error", t("broker.error.noAccountToSync"));
      return;
    }
    busy.set(true);
    let batchId = "";
    let committed = false;
    setStatus("info", t("broker.status.connecting"));
    try {
      await persistConfig();
      const sendRes = await fetch(
        `${SEND_URL}?t=${encodeURIComponent(flexToken)}&q=${encodeURIComponent(queryId)}&v=3`,
        { headers: { "User-Agent": "Wealth/1.0" } },
      );
      if (!sendRes.ok) throw new Error(t("broker.error.http", { status: sendRes.status }));
      const sendXml = await sendRes.text();
      if (xmlTagText(sendXml, "Status") !== "Success") {
        const msg = xmlTagText(sendXml, "ErrorMessage") || xmlTagText(sendXml, "ErrorCode") || "IBKR Flex error";
        throw new Error(msg);
      }
      const refCode = xmlTagText(sendXml, "ReferenceCode");
      if (!refCode) throw new Error("Missing ReferenceCode");
      const getUrl = safeStatementUrl(xmlTagText(sendXml, "Url") || GET_URL);

      let statementXml = "";
      for (let attempt = 0; attempt < 2; attempt++) {
        const getRes = await fetch(
          `${getUrl}?t=${encodeURIComponent(flexToken)}&q=${encodeURIComponent(refCode)}&v=3`,
          { headers: { "User-Agent": "Wealth/1.0" } },
        );
        if (!getRes.ok) throw new Error(t("broker.error.http", { status: getRes.status }));
        statementXml = await getRes.text();
        if (xmlTagText(statementXml, "ErrorCode") === "1019" && attempt === 0) {
          await new Promise(resolve => setTimeout(resolve, 1500));
          continue;
        }
        break;
      }
      if (xmlTagText(statementXml, "Status") === "Fail") {
        throw new Error(xmlTagText(statementXml, "ErrorMessage") || "IBKR Flex statement failed");
      }
      if (!config().enabled || !active()) return;

      const sourceLabel = `IBKR (${queryId})`;
      const built = buildFlexCsv(statementXml, sourceLabel);
      const warnings: string[] = [];
      if (built.skipped > 0) {
        warnings.push(t("broker.warning.skippedActivities", { count: built.skipped }));
      }
      let summary = t("broker.status.syncCompleteEmpty");
      let failed = 0;

      if (built.csv !== "") {
        const preview: ImportPreview = previewQianjiImport(
          "ibkr-flex.csv",
          toBase64(new TextEncoder().encode(built.csv)),
          "{}",
          "net",
          bookId,
          "",
        );
        batchId = preview.batchId;
        for (const item of preview.accounts) {
          importMapAccount(batchId, item.sourceId, accountId);
        }
        const report = commitBrokerImport(batchId, "{}", today(), "leave");
        committed = true;
        failed = report.failedRows;
        summary = t(failed > 0 ? "broker.status.syncCompleteSimpleFailed" : "broker.status.syncCompleteSimple", {
          imported: report.importedRows,
          duplicate: report.duplicateRows,
          skipped: report.skippedRows,
          failed: report.failedRows,
        });
        for (const issue of report.issues) {
          if (issue.level !== "error" && issue.level !== "warning") continue;
          if (warnings.length >= MAX_WARNINGS) break;
          warnings.push(t("broker.warning.rowIssue", { row: issue.rowNumber, message: lt(issue.message) }));
        }
      }

      const synced = syncFlexPositionsAndPrices(accountId, statementXml, config().syncPositions);
      warnings.push(...synced.warnings);
      if (synced.syncedPositions > 0) {
        summary = `${summary} · ${t("broker.status.positionsSynced", { count: synced.syncedPositions })}`;
      }
      if (synced.syncedPrices > 0) {
        summary = `${summary} · ${t("broker.status.pricesSynced", { count: synced.syncedPrices })}`;
      }
      setStatus(failed > 0 ? "error" : warnings.length > 0 ? "warn" : "ok", summary, warnings);
    } catch (reason) {
      setStatus("error", errorText(reason));
    } finally {
      if (batchId && !committed) {
        try {
          cancelQianjiImport(batchId);
        } catch {
          // Batch already released.
        }
      }
      busy.set(false);
    }
  }

  return { config, token, remember, status, busy, ready, updateConfig, persistQuietly, sync, toggle };
}

const sessions = new Map<string, ReturnType<typeof ibkrSession>>();

export function clearIbkrSessions() {
  for (const session of sessions.values()) {
    session.updateConfig({ enabled: false });
    session.token.set("");
    session.remember.set(false);
  }
  sessions.clear();
}

export function IbkrSyncCard(props: { accountId: string }) {
  const bookId = shown().bookId;
  const key = JSON.stringify([bookId, props.accountId]);
  const session = sessions.get(key) ?? ibkrSession(bookId, props.accountId);
  sessions.set(key, session);
  const { config, token, remember, status: currentStatus, busy, ready, updateConfig, persistQuietly, sync, toggle } = session;

  return (
    <Card class="gap-3" testID="ibkr-card">
      <View class="flex-row items-center justify-between">
        <SectionLabel>{t("broker.ibkr.section")}</SectionLabel>
        <If when={ready()}>
          <AppSwitch testID="ibkr-enable" label={t("broker.ibkr.section")} checked={config().enabled} onChange={toggle} />
        </If>
      </View>
      <If when={config().enabled}>
        <View class="flex-col gap-2 sm:flex-row">
          <Input
            testID="ibkr-token"
            value={token()}
            placeholder={t("broker.ibkr.token")}
            masked
            autoCapitalize="none"
            autoCorrect={false}
            onChange={(event) => {
              token.set(event.value);
              persistQuietly();
            }}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
          <Input
            testID="ibkr-query-id"
            value={config().queryId}
            placeholder={t("broker.ibkr.queryId")}
            autoCapitalize="none"
            autoCorrect={false}
            onChange={(event) => {
              updateConfig({ queryId: event.value });
              persistQuietly();
            }}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
        <View class="flex-row items-center justify-between">
          <Text class="text-sm text-foreground">{t("broker.syncPositions")}</Text>
          <AppSwitch
            testID="ibkr-sync-positions"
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
            testID="ibkr-remember"
            onPress={() => {
              remember.set(!remember());
              persistQuietly();
            }}
          />
        </If>
        <Button
          label={t(busy() ? "broker.sync.busy" : "broker.sync.action")}
          testID="ibkr-sync"
          onPress={() => {
            void sync();
          }}
        />
        <If when={currentStatus() !== null}>
          <View class="gap-1.5" testID="ibkr-status">
            <Text
              class="text-xs font-medium"
              classList={{
                "text-up": currentStatus()?.tone === "ok",
                "text-down": currentStatus()?.tone === "error",
                "text-foreground": currentStatus()?.tone === "info" || currentStatus()?.tone === "warn",
              }}
            >
              {currentStatus()?.message ?? ""}
            </Text>
            <Each of={currentStatus()?.warnings ?? []} key={(item) => item}>
              {(item) => <Text class="text-xs text-muted-foreground">{item()}</Text>}
            </Each>
          </View>
        </If>
      </If>
    </Card>
  );
}
