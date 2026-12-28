// Read-only broker sync, shared by every broker. A provider fetches the
// account with the user's own key and turns it into broker CSV rows (which the
// file importer already understands) and open positions; the rest is here: the
// saved settings, the import into the signed ledger, positions, prices and the
// card. Activities are only added, never written over what the user entered.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { errorText, lt } from "../i18n/runtime";
import { addBookCurrency, AppSwitch } from "../ui/pickers";
import { BROKER_CREDENTIALS, keepsSecrets, secretGet, secretSet, secureGet, secureSet } from "../settings/security";
import {
  applyPayload,
  cacheQuotes,
  cancelQianjiImport,
  canWrite,
  commitImport,
  importSetAccount,
  money,
  previewQianjiImport,
  reviewImport,
  showLatest,
  shown,
  today,
} from "../data/state";
import { Storage } from "../data/storage";
import { Button, Card, Chip, SectionLabel } from "../ui/ui";

/** Quantities and prices are integers scaled by this. */
const SCALE = 100_000_000;
const MAX_WARNINGS = 8;
const TIMEOUT_MS = 20_000;
/** How long an automatic sync leaves the account alone after the last one. */
const AUTO_SYNC_MS = 60 * 60 * 1000;
/** The types a symbol alone describes: an option or a bond needs its terms. */
const CREATABLE = ["stock", "etf", "fund", "crypto"];

type Tone = "info" | "ok" | "warn" | "error";
type BrokerStatus = { tone: Tone; message: string; warnings: string[]; at: string };
/** What the user typed or chose, by field name. */
export type BrokerFields = Record<string, string>;

export interface BrokerPosition {
  symbol: string;
  name: string;
  type: string;
  mic: string;
  currency: string;
  /** Scaled; negative when short. */
  quantity: number;
  cost: number;
  /** The market price, or null without one. */
  price: number | null;
}

export interface BrokerData {
  /** Broker CSV for the importer; empty without activities. */
  csv: string;
  /** Activities the provider could not turn into rows. */
  skipped: number;
  positions: BrokerPosition[];
  warnings: string[];
  /** The account's cash, compared with the imported activity. `source` is the
   * account label in the CSV. */
  cash?: { source: string; currency: string; amount: string };
}

export interface BrokerProvider {
  /** The accounts it syncs, by their institution. */
  institution: string;
  /** Names the card's controls (`<id>-sync`). */
  id: string;
  /** The Storage prefixes of its settings and its keys. */
  storageKey: string;
  credentialsKey: string;
  section: string;
  /** Fields kept with the settings, with their defaults. */
  settings: BrokerFields;
  /** Fields that are secret: kept only when remembered, sealed. */
  credentials: string[];
  choices?: { field: string; options: { value: string; label: string }[] };
  inputs: { field: string; testID: string; placeholder: () => string; masked?: boolean }[];
  missingFields: string;
  /** The instrument types whose trades it imports, so that a difference from
   * the ledger means something. */
  tracks: string[];
  fileName: string;
  fetch: (fields: BrokerFields) => Promise<BrokerData>;
}

/** A failure with a message for the user. */
export class BrokerError extends Error {
  tone: Tone;
  warnings: string[];
  status: number;

  constructor(message: string, options: { tone?: Tone; warnings?: string[]; status?: number } = {}) {
    super(message);
    this.tone = options.tone ?? "error";
    this.warnings = options.warnings ?? [];
    this.status = options.status ?? 0;
  }
}

// ---------- numbers and rows ----------

/** Decimal text as a scaled integer, digit by digit: no float rounding. */
export function toScaled(text: string | undefined): number | null {
  const value = (text ?? "").trim();
  if (!/^-?\d+(\.\d+)?$/.test(value)) return null;
  const [whole, fraction = ""] = value.replace("-", "").split(".");
  const result = Number(whole) * SCALE + Number(`${fraction}00000000`.slice(0, 8));
  return value.startsWith("-") ? -result : result;
}

export function fromScaled(value: number): string {
  const digits = String(Math.abs(value)).padStart(9, "0");
  const fraction = digits.slice(-8).replace(/0+$/, "");
  return `${value < 0 ? "-" : ""}${digits.slice(0, -8)}${fraction ? `.${fraction}` : ""}`;
}

export function brokerCsv(header: string[], rows: string[][]): string {
  if (rows.length === 0) return "";
  const cell = (text: string) => (/[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  return `${[header, ...rows].map((row) => row.map(cell).join(",")).join("\n")}\n`;
}

// ---------- network ----------

/** A GET that fails with a message for the user. */
export async function brokerFetch(url: string, headers: Record<string, string>): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    // Or the system's HTTP cache keeps the keys and the account on disk, unencrypted.
    response = await fetch(url, { headers, cache: "no-store", signal: controller.signal });
  } catch (reason) {
    // The status is saved as it is shown, and IBKR takes its token in the query.
    const query = new URL(url).search;
    const detail = query === "" ? errorText(reason) : errorText(reason).replaceAll(query, "");
    throw new BrokerError(t("broker.error.network", { detail }));
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) return response;
  const status = response.status;
  if (status === 401 || status === 403) {
    const detail = t(status === 401 ? "broker.error.authRejected" : "broker.error.authForbidden");
    throw new BrokerError(t("broker.error.permission", { detail }), { status });
  }
  if (status === 429) {
    const seconds = Number(response.headers.get("retry-after") ?? "0");
    throw new BrokerError(
      seconds > 0 ? t("broker.error.rateLimitedRetry", { seconds }) : t("broker.error.rateLimited"),
      { tone: "warn", warnings: [t("broker.warning.rateLimitHint")], status },
    );
  }
  const body = (await response.text()).slice(0, 160).trim();
  const detail = body ? t("broker.error.httpWithDetail", { status, detail: body }) : t("broker.error.http", { status });
  throw new BrokerError(t("broker.error.syncFailed", { detail }), { status });
}

// ---------- into the ledger ----------

/** Imports the activities as one batch: a row that cannot be read stops all
 * of it, so the ledger never holds part of a sync. */
async function importActivities(
  provider: BrokerProvider,
  data: BrokerData,
  bookId: string,
  accountId: string,
): Promise<{ summary: string; failed: number; warnings: string[] }> {
  if (data.csv === "") return { summary: t("broker.status.syncCompleteEmpty"), failed: 0, warnings: [] };
  let preview = previewQianjiImport(provider.fileName, new TextEncoder().encode(data.csv), "{}", "net", bookId, "");
  const batchId = preview.batchId;
  let committed = false;
  try {
    const refuseErrors = () => {
      if (preview.errorRows === 0) return;
      throw new BrokerError(t("broker.error.importRows", { count: preview.errorRows }), {
        warnings: preview.rows
          .filter((row) => row.status === "error")
          .slice(0, 4)
          .map((row) => t("broker.warning.rowIssue", { row: row.rowNumber, message: lt(row.message) })),
      });
    };
    refuseErrors();
    for (const item of preview.accounts) {
      preview = importSetAccount(batchId, item.sourceId, { mode: "existing", target: accountId });
    }
    refuseErrors();

    const cash = data.cash;
    const balances = cash ? { [`${cash.source}|${cash.currency}`]: cash.amount } : {};
    // The user asked for this sync; there is nothing more to confirm.
    const ends = { balancesJson: JSON.stringify(balances), cutoffOn: today() };
    const report = await commitImport(batchId, reviewImport(batchId, ends).digest, undefined, ends);
    committed = true;
    const warnings: string[] = [];
    const failed = report.failedRows;
    const counts = {
      imported: report.importedRows,
      duplicate: report.duplicateRows,
      skipped: report.skippedRows,
      failed,
    };
    let summary: string;
    if (cash) {
      const scaled = toScaled(cash.amount);
      const reconciled = report.reconcile.find((item) => item.currency === cash.currency);
      if (reconciled && reconciled.differenceMinor !== 0) warnings.push(t("broker.warning.reconcileDifference"));
      summary = t(`broker.status.syncComplete${failed > 0 ? "Failed" : ""}${reconciled ? "Reconciled" : ""}`, {
        ...counts,
        cash: scaled === null ? cash.amount : money(Math.round(scaled / 1_000_000), 2, cash.currency),
        flow: reconciled ? money(reconciled.importedFlowMinor, reconciled.scale, reconciled.currency) : "",
        difference: reconciled ? money(reconciled.differenceMinor, reconciled.scale, reconciled.currency) : "",
      });
    } else {
      summary = t(failed > 0 ? "broker.status.syncCompleteSimpleFailed" : "broker.status.syncCompleteSimple", counts);
    }
    for (const issue of report.issues) {
      if (issue.level !== "error" && issue.level !== "warning") continue;
      warnings.push(t("broker.warning.rowIssue", { row: issue.rowNumber, message: lt(issue.message) }));
    }
    return { summary, failed, warnings };
  } finally {
    if (!committed) {
      try {
        cancelQianjiImport(batchId);
      } catch {
        // The batch may already be gone; nothing else to do.
      }
    }
  }
}

function findInstrument(position: BrokerPosition) {
  return shown().instruments.find(
    (item) =>
      item.ticker.toUpperCase() === position.symbol && (!position.mic || item.mic === position.mic || !item.mic),
  );
}

const heldIn = (accountId: string) =>
  shown().holdings.filter((item) => item.accountId === accountId && item.quantityScaled !== 0);

/** Makes the account's holdings what the broker says they are. */
function alignPositions(
  accountId: string,
  positions: BrokerPosition[],
  automatic: boolean,
): { synced: number; warnings: string[] } {
  const quantityOf = (instrumentId: string) =>
    heldIn(accountId).find((item) => item.instrumentId === instrumentId)?.quantityScaled ?? 0;
  const align = (instrumentId: string, quantity: number, cost: number) => {
    // The ledger keeps the difference, so two devices that sync on their own
    // must write it under one id, or it would count twice once they meet.
    const id = automatic
      ? `align-${accountId}-${instrumentId}-${today()}-${quantityOf(instrumentId)}-${quantity}`
      : undefined;
    // Written before and undone by the user since: theirs to decide.
    if (id && shown().transactions.some((item) => item.id === `tx-${id}`)) return false;
    return applyPayload(
      {
        type: "sync_position",
        account_id: accountId,
        instrument_id: instrumentId,
        target_quantity_scaled: quantity,
        cost_price_scaled: Math.max(0, cost),
        occurred_on: today(),
      },
      id,
    );
  };
  // An empty answer may be a fault or a report without positions. Emptying the
  // account on it cannot be told from a loss, so the user decides.
  if (positions.length === 0) {
    return { synced: 0, warnings: heldIn(accountId).length > 0 ? [t("broker.warning.positionsEmpty")] : [] };
  }
  let synced = 0;
  const warnings: string[] = [];
  for (const position of positions) {
    if (!findInstrument(position) && CREATABLE.includes(position.type)) {
      addBookCurrency(position.currency);
      applyPayload({
        type: "create_instrument",
        ticker: position.symbol,
        mic: position.mic,
        name: position.name,
        instrument_type: position.type,
        currency: position.currency,
      });
    }
    const instrument = findInstrument(position);
    if (!instrument) {
      warnings.push(t("broker.warning.positionUnsupported", { symbol: position.symbol }));
      continue;
    }
    if (quantityOf(instrument.id) !== position.quantity && align(instrument.id, position.quantity, position.cost)) synced += 1;
  }
  const symbols = new Set(positions.map((position) => position.symbol));
  for (const holding of heldIn(accountId)) {
    if (!symbols.has(holding.ticker.toUpperCase()) && align(holding.instrumentId, 0, 0)) synced += 1;
  }
  return { synced, warnings };
}

/** Says where the account's holdings differ from the broker's. */
function comparePositions(provider: BrokerProvider, accountId: string, positions: BrokerPosition[]): string[] {
  const ledger = new Map<string, number>();
  for (const holding of heldIn(accountId)) {
    if (!provider.tracks.includes(holding.instrumentType)) continue;
    const ticker = holding.ticker.toUpperCase();
    ledger.set(ticker, (ledger.get(ticker) ?? 0) + holding.quantityScaled);
  }
  const warnings: string[] = [];
  for (const { symbol, type, quantity } of positions) {
    const current = ledger.get(symbol);
    ledger.delete(symbol);
    if (!provider.tracks.includes(type) || current === quantity) continue;
    warnings.push(
      current === undefined
        ? t("broker.warning.positionMissingInLedger", { symbol, qty: fromScaled(quantity) })
        : t("broker.warning.positionDifference", { symbol, broker: fromScaled(quantity), ledger: fromScaled(current) }),
    );
  }
  for (const [symbol, quantity] of ledger) {
    warnings.push(t("broker.warning.positionMissingAtBroker", { symbol, qty: fromScaled(quantity) }));
  }
  return warnings;
}

/** Keeps the broker's market prices on this device; how many there were. */
function cachePositionPrices(positions: BrokerPosition[]): number {
  const quotes = positions.flatMap((position) => {
    const instrument = findInstrument(position);
    return instrument && position.price !== null && position.price > 0
      ? [{ instrumentId: instrument.id, priceScaled: position.price, currency: instrument.currency, occurredOn: today() }]
      : [];
  });
  cacheQuotes(quotes);
  return quotes.length;
}

// ---------- one account's session ----------

function parseJson<T>(text: string | null): Partial<T> {
  if (!text) return {};
  try {
    return (JSON.parse(text) as Partial<T> | null) ?? {};
  } catch {
    return {};
  }
}

function pick(from: Record<string, unknown>, names: string[]): BrokerFields {
  return Object.fromEntries(names.flatMap((name) => (typeof from[name] === "string" ? [[name, from[name] as string]] : [])));
}

function brokerSession(provider: BrokerProvider, bookId: string, accountId: string) {
  const scope = JSON.stringify([bookId, accountId]);
  const configKey = `${provider.storageKey}.config.${scope}`;
  const statusKey = `${provider.storageKey}.status.${scope}`;
  const credentialsKey = `${provider.credentialsKey}.${scope}`;
  const settingNames = Object.keys(provider.settings);
  const noCredentials = () => Object.fromEntries(provider.credentials.map((name) => [name, ""]));
  const fields = signal<BrokerFields>({ ...provider.settings, ...noCredentials() });
  const enabled = signal(false);
  const syncPositions = signal(true);
  const auto = signal(true);
  /** The broker has answered to these fields. Until then only the user syncs:
   * a key half typed or refused is not tried again and again. */
  const verified = signal(false);
  const remember = signal(false);
  const status = signal<BrokerStatus | null>(null);
  const busy = signal(false);
  const ready = signal(false);
  const active = () =>
    shown().bookId === bookId &&
    shown().accounts.some(
      (item) => item.id === accountId && !item.archived && item.institution === provider.institution,
    );

  async function load() {
    const [config, savedStatus, credentials] = await Promise.all([
      secureGet(configKey),
      secureGet(statusKey),
      secretGet(credentialsKey),
    ]);
    const saved = parseJson<Record<string, unknown>>(config);
    fields.set({ ...fields(), ...pick(saved, settingNames) });
    enabled.set(saved.enabled === true);
    syncPositions.set(saved.syncPositions !== false);
    auto.set(saved.auto !== false);
    verified.set(saved.verified === true);
    const keys = pick(parseJson<Record<string, unknown>>(credentials), provider.credentials);
    if (Object.keys(keys).length > 0 && enabled()) {
      fields.set({ ...fields(), ...keys });
      remember.set(true);
    }
    const last = parseJson<BrokerStatus>(savedStatus);
    if (last.message) status.set({ tone: "info", warnings: [], at: "", ...last } as BrokerStatus);
  }

  let pending = Promise.resolve();
  function persist(): Promise<void> {
    const credentials =
      enabled() && remember() && keepsSecrets() ? JSON.stringify(pick(fields(), provider.credentials)) : null;
    const config = JSON.stringify({
      ...pick(fields(), settingNames),
      enabled: enabled(),
      syncPositions: syncPositions(),
      auto: auto(),
      verified: verified(),
    });
    pending = pending.catch(() => undefined).then(async () => {
      if (credentials && keepsSecrets()) await secretSet(credentialsKey, credentials);
      else await Storage.removeItem(credentialsKey);
      await secureSet(configKey, config);
    });
    return pending;
  }

  function persistQuietly() {
    void persist().catch((reason) => setStatus("error", errorText(reason)));
  }

  function setStatus(tone: Tone, message: string, warnings: string[] = []) {
    const value = {
      tone,
      message,
      warnings: [...new Set(warnings)].slice(0, MAX_WARNINGS),
      at: new Date().toISOString(),
    };
    status.set(value);
    void secureSet(statusKey, JSON.stringify(value)).catch(() => undefined);
  }

  function setField(name: string, value: string) {
    fields.set({ ...fields(), [name]: value });
    verified.set(false);
    persistQuietly();
  }

  /** Turns the sync off in memory and forgets the keys. */
  function clear() {
    enabled.set(false);
    remember.set(false);
    fields.set({ ...fields(), ...noCredentials() });
  }

  function toggle(on: boolean) {
    if (on) enabled.set(true);
    else clear();
    persistQuietly();
  }

  const loaded = load()
    .catch((reason) => setStatus("error", errorText(reason)))
    .finally(() => ready.set(true));

  const trimmed = () => Object.fromEntries(Object.entries(fields()).map(([name, value]) => [name, value.trim()]));

  /** Syncs without being asked, when it is time to. */
  async function syncIfDue() {
    await loaded;
    if (!auto() || !verified() || !active() || !canWrite()) return;
    // Keys for one session only are gone after a launch.
    if (Object.values(trimmed()).some((value) => value === "")) return;
    const since = Date.now() - Date.parse(status()?.at ?? "");
    if (since >= 0 && since < AUTO_SYNC_MS) return;
    await sync(true);
  }

  async function sync(automatic = false) {
    if (busy() || !enabled()) return;
    const typed = trimmed();
    if (Object.values(typed).some((value) => value === "")) {
      setStatus("error", t(provider.missingFields));
      return;
    }
    if (!active()) {
      setStatus("error", t("broker.error.noAccountToSync"));
      return;
    }
    busy.set(true);
    setStatus("info", t("broker.status.connecting"));
    try {
      await persist();
      const data = await provider.fetch(typed);
      // A network request can outlive the page or a switch to another book.
      if (!enabled() || !active()) return;
      if (JSON.stringify(trimmed()) === JSON.stringify(typed) && !verified()) {
        verified.set(true);
        persistQuietly();
      }
      // The holdings are compared as they are now, not as on a past day.
      showLatest();
      const imported = await importActivities(provider, data, bookId, accountId);
      const aligned = syncPositions()
        ? alignPositions(accountId, data.positions, automatic)
        : { synced: 0, warnings: comparePositions(provider, accountId, data.positions) };
      const prices = cachePositionPrices(data.positions);

      const summary = [imported.summary];
      if (aligned.synced > 0) summary.push(t("broker.status.positionsSynced", { count: aligned.synced }));
      if (prices > 0) summary.push(t("broker.status.pricesSynced", { count: prices }));
      // What may need the user's hand comes before the notes on single rows.
      const warnings = [...aligned.warnings, ...data.warnings];
      if (data.skipped > 0) warnings.push(t("broker.warning.skippedActivities", { count: data.skipped }));
      warnings.push(...imported.warnings);
      setStatus(imported.failed > 0 ? "error" : warnings.length > 0 ? "warn" : "ok", summary.join(" · "), warnings);
    } catch (reason) {
      if (reason instanceof BrokerError && [401, 403].includes(reason.status)) {
        verified.set(false);
        persistQuietly();
      }
      if (reason instanceof BrokerError) setStatus(reason.tone, reason.message, reason.warnings);
      else setStatus("error", t("broker.error.syncFailed", { detail: errorText(reason) }));
    } finally {
      busy.set(false);
    }
  }

  return {
    fields, enabled, syncPositions, auto, remember, status, busy, ready,
    setField, persistQuietly, sync, syncIfDue, toggle, clear,
  };
}

// Session-only keys survive changing tabs, scoped to the selected account.
const sessions = new Map<string, ReturnType<typeof brokerSession>>();

/** Forgets every broker's keys held in memory. */
export function clearBrokerSessions() {
  for (const session of sessions.values()) session.clear();
  sessions.clear();
}

/** The session of one account, made when it is first asked for. */
export function sessionOf(provider: BrokerProvider, bookId: string, accountId: string) {
  const key = JSON.stringify([provider.id, bookId, accountId]);
  const session = sessions.get(key) ?? brokerSession(provider, bookId, accountId);
  sessions.set(key, session);
  return session;
}

export function BrokerSyncCard(props: { provider: BrokerProvider; accountId: string }) {
  const provider = props.provider;
  const session = sessionOf(provider, shown().bookId, props.accountId);
  const { fields, enabled, syncPositions, auto, remember, status, busy, ready, setField, persistQuietly, sync, toggle } =
    session;

  return (
    <Card class="gap-3" testID={`${provider.id}-card`}>
      <View class="flex-row items-center justify-between">
        <SectionLabel>{t(provider.section)}</SectionLabel>
        <If when={ready()}>
          <AppSwitch testID={`${provider.id}-enable`} label={t(provider.section)} checked={enabled()} onChange={toggle} />
        </If>
      </View>
      <If when={enabled()}>
        <If when={provider.choices}>
          {(choices) => (
            <View class="flex-row flex-wrap gap-2">
              <Each of={choices().options} key={(option) => option.value}>
                {(option) => (
                  <Chip
                    label={option().label}
                    selected={fields()[choices().field] === option().value}
                    testID={`${provider.id}-${choices().field}-${option().value}`}
                    onPress={() => setField(choices().field, option().value)}
                  />
                )}
              </Each>
            </View>
          )}
        </If>
        <Each of={provider.inputs} key={(input) => input.field}>
          {(input) => (
            <Input
              testID={`${provider.id}-${input().testID}`}
              value={fields()[input().field]}
              placeholder={input().placeholder()}
              masked={input().masked}
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(event) => setField(input().field, event.value)}
              class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          )}
        </Each>
        <View class="flex-row items-center justify-between">
          <Text class="text-sm text-foreground">{t("broker.syncPositions")}</Text>
          <AppSwitch
            testID={`${provider.id}-sync-positions`}
            label={t("broker.syncPositions")}
            checked={syncPositions()}
            onChange={(on) => {
              syncPositions.set(on);
              persistQuietly();
            }}
          />
        </View>
        <View class="flex-row items-center justify-between gap-3">
          <View class="min-w-0 flex-1">
            <Text class="text-sm text-foreground">{t("broker.auto.label")}</Text>
            <Text class="text-xs text-muted-foreground">{t("broker.auto.detail")}</Text>
          </View>
          <AppSwitch
            testID={`${provider.id}-auto`}
            label={t("broker.auto.label")}
            checked={auto()}
            onChange={(on) => {
              auto.set(on);
              persistQuietly();
            }}
          />
        </View>
        <If
          when={keepsSecrets()}
          else={<Text class="text-xs text-muted-foreground">{t("broker.remember.requiresEncryption")}</Text>}
        >
          <Chip
            label={t(remember() ? "broker.remember.on" : "broker.remember.off")}
            selected={remember()}
            testID={`${provider.id}-remember`}
            onPress={() => {
              remember.set(!remember());
              persistQuietly();
            }}
          />
        </If>
        <Button
          label={t(busy() ? "broker.sync.busy" : "broker.sync.action")}
          testID={`${provider.id}-sync`}
          disabled={busy()}
          onPress={() => void sync()}
        />
        <If when={status()}>
          {(current) => (
            <View class="gap-1">
              <Text
                testID={`${provider.id}-status`}
                class="text-xs"
                classList={{
                  "text-down": current().tone === "error",
                  "text-foreground": current().tone === "warn" || current().tone === "ok",
                  "text-muted-foreground": current().tone === "info",
                }}
              >
                {current().message}
              </Text>
              <Each of={current().warnings} key={(warning) => warning}>
                {(warning, index) => (
                  <Text testID={`${provider.id}-warning-${index()}`} class="text-xs text-muted-foreground">
                    {warning()}
                  </Text>
                )}
              </Each>
            </View>
          )}
        </If>
      </If>
    </Card>
  );
}
