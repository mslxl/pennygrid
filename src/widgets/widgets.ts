// Read-only widget snapshots. The app materializes the numbers a widget shows
// into one small snapshot per book, seals it with AES-256-GCM and writes the
// envelope to `Storage`. A widget preview only opens that envelope; it never
// reads the Loro document or reaches the network. The ledger stays the only
// writer.
//
// The ten widgets below are the catalog from the widget research ticket. The
// gallery previews them in the app, and the system's own widgets draw the same
// `faces` out of the envelope: android/capture (AppWidget) and
// apple/widgets (WidgetKit).

import { locale, signal } from "nsh";
import { Storage } from "../data/storage";
import { t } from "nsh/i18n";
import { errorText, lt } from "../i18n/runtime";
import { Wealth } from "wealth-native";
import { lockEnabled, secureGet, secureSet } from "../settings/security";
import type { Budget, CreditCardBill, Goal, Holding, Snapshot } from "wealth-native";
import { consumptionBetween, dailySpending } from "../analytics/reports";
import { netWorthReport, shown, today } from "../data/state";
import { buildWidgetFaces, type WidgetFace } from "./widgetFaces";

const INSTANCES_KEY = "wealth.widget.instances";
const KEY_KEY = "wealth.widget.key";
const SNAPSHOT_PREFIX = "wealth.widget.snapshot.";
const REFRESH_DELAY_MS = 1_200;

export type WidgetId =
  | "widget.networth"
  | "widget.daily"
  | "widget.month"
  | "widget.budget"
  | "widget.heatmap"
  | "widget.recent"
  | "widget.monthbars"
  | "widget.card"
  | "widget.invest"
  | "widget.goal";

export type WidgetScopeKey = "book" | "budget" | "card" | "portfolio" | "goal" | "days" | "months" | "month";

export interface WidgetDefinition {
  id: WidgetId;
  name: string;
  note: string;
  /** Phone sizes, iOS first, then Android's grid. */
  sizes: string;
  /** The lock-screen family (`accessory*`) exists for these. */
  lockScreen: boolean;
  scopes: WidgetScopeKey[];
  defaults: { days?: number; months?: number };
}

// Names, notes and sizes are getters so `t` follows the current locale at
// access time instead of freezing the language at module import.
export const WIDGETS: WidgetDefinition[] = [
  {
    id: "widget.networth",
    get name() {
      return t("widgets.catalog.networth.name");
    },
    get note() {
      return t("widgets.catalog.networth.note");
    },
    get sizes() {
      return t("widgets.catalog.networth.sizes");
    },
    lockScreen: true,
    scopes: ["book"],
    defaults: {},
  },
  {
    id: "widget.daily",
    get name() {
      return t("widgets.catalog.daily.name");
    },
    get note() {
      return t("widgets.catalog.daily.note");
    },
    get sizes() {
      return t("widgets.catalog.daily.sizes");
    },
    lockScreen: true,
    scopes: ["book"],
    defaults: {},
  },
  {
    id: "widget.month",
    get name() {
      return t("widgets.catalog.month.name");
    },
    get note() {
      return t("widgets.catalog.month.note");
    },
    get sizes() {
      return t("widgets.catalog.month.sizes");
    },
    lockScreen: false,
    scopes: ["book"],
    defaults: {},
  },
  {
    id: "widget.budget",
    get name() {
      return t("widgets.catalog.budget.name");
    },
    get note() {
      return t("widgets.catalog.budget.note");
    },
    get sizes() {
      return t("widgets.catalog.budget.sizes");
    },
    lockScreen: true,
    scopes: ["budget"],
    defaults: {},
  },
  {
    id: "widget.heatmap",
    get name() {
      return t("widgets.catalog.heatmap.name");
    },
    get note() {
      return t("widgets.catalog.heatmap.note");
    },
    get sizes() {
      return t("widgets.catalog.heatmap.sizes");
    },
    lockScreen: false,
    scopes: ["months"],
    defaults: { months: 6 },
  },
  {
    id: "widget.recent",
    get name() {
      return t("widgets.catalog.recent.name");
    },
    get note() {
      return t("widgets.catalog.recent.note");
    },
    get sizes() {
      return t("widgets.catalog.recent.sizes");
    },
    lockScreen: false,
    scopes: ["days"],
    defaults: { days: 7 },
  },
  {
    id: "widget.monthbars",
    get name() {
      return t("widgets.catalog.monthbars.name");
    },
    get note() {
      return t("widgets.catalog.monthbars.note");
    },
    get sizes() {
      return t("widgets.catalog.monthbars.sizes");
    },
    lockScreen: false,
    scopes: ["month"],
    defaults: {},
  },
  {
    id: "widget.card",
    get name() {
      return t("widgets.catalog.card.name");
    },
    get note() {
      return t("widgets.catalog.card.note");
    },
    get sizes() {
      return t("widgets.catalog.card.sizes");
    },
    lockScreen: true,
    scopes: ["card"],
    defaults: {},
  },
  {
    id: "widget.invest",
    get name() {
      return t("widgets.catalog.invest.name");
    },
    get note() {
      return t("widgets.catalog.invest.note");
    },
    get sizes() {
      return t("widgets.catalog.invest.sizes");
    },
    lockScreen: false,
    scopes: ["portfolio"],
    defaults: {},
  },
  {
    id: "widget.goal",
    get name() {
      return t("widgets.catalog.goal.name");
    },
    get note() {
      return t("widgets.catalog.goal.note");
    },
    get sizes() {
      return t("widgets.catalog.goal.sizes");
    },
    lockScreen: false,
    scopes: ["goal"],
    defaults: {},
  },
];

export function widgetDefinition(id: WidgetId): WidgetDefinition {
  return WIDGETS.find((widget) => widget.id === id) ?? WIDGETS[0];
}

export interface WidgetScope {
  budgetId?: string;
  cardAccountId?: string;
  portfolioId?: string;
  goalId?: string;
  days?: number;
  months?: number;
  month?: string;
}

export interface WidgetConfig {
  instanceId: string;
  widgetId: WidgetId;
  bookId: string;
  /** Home-screen amounts. */
  showAmounts: boolean;
  /** Renders the lock-screen family instead of the home card. */
  lockScreen: boolean;
  /** Amounts on the lock screen; off unless the user opts in. */
  lockScreenAmounts: boolean;
  scope: WidgetScope;
  updatedAt: string;
}

export interface WidgetSnapshot {
  version: 1;
  bookId: string;
  bookName: string;
  baseCurrency: string;
  baseScale: number;
  locale: string;
  generatedAt: string;
  /** The calendar day the numbers are for, and what a widget adds once that
   * day is over. */
  day: string;
  staleNote: string;
  /** The app lock is on: the faces carry no amounts, whatever a widget asks. */
  amountsHidden: boolean;
  lastSyncAt: string;
  priceAsOf: string;
  netWorth: {
    totalMinor: number;
    monthDeltaPct: number | null;
    sparkline: number[];
    currency: string;
    scale: number;
  };
  today: { expenseMinor: number; incomeMinor: number; currency: string; scale: number };
  month: {
    key: string;
    incomeMinor: number;
    expenseMinor: number;
    balanceMinor: number;
    currency: string;
    scale: number;
  };
  budgets: {
    id: string;
    name: string;
    budgetMinor: number;
    actualMinor: number;
    remainingMinor: number;
    usedPercent: number;
    periodEnd: string;
    state: string;
    currency: string;
    scale: number;
  }[];
  recentDays: { day: string; expenseMinor: number }[];
  monthDaily: { day: string; expenseMinor: number }[];
  heatmap: { day: string; expenseMinor: number }[];
  cards: {
    accountId: string;
    name: string;
    dueOn: string;
    graceUntil: string;
    remainingMinor: number;
    status: string;
    currency: string;
    scale: number;
  }[];
  portfolios: {
    accountId: string;
    name: string;
    marketValueMinor: number;
    unrealizedMinor: number;
    currency: string;
    scale: number;
    top: { ticker: string; valueMinor: number }[];
  }[];
  goals: {
    id: string;
    name: string;
    progressPercent: number;
    currentMinor: number;
    targetMinor: number;
    monthlyGapMinor: number;
    monthsLeft: number;
    state: string;
    currency: string;
    scale: number;
  }[];
  faces: WidgetFace[];
}

export interface WidgetRefreshStatus {
  bookId: string;
  generatedAt: string;
  bytes: number;
  error: string | null;
}

export const widgetConfigs = signal<WidgetConfig[]>([]);
export const widgetConfigsLoaded = signal(false);
/** Decrypted snapshots by book id; a preview reads only this map. */
export const widgetSnapshots = signal<Record<string, WidgetSnapshot>>({});
export const widgetRefreshStatus = signal<WidgetRefreshStatus | null>(null);

let loadPromise: Promise<void> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let refreshPromise: Promise<void> | null = null;

export function shiftDay(day: string, delta: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

export function nextMonthStart(day: string): string {
  const date = new Date(`${monthStart(day)}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 10);
}

export function shiftMonths(day: string, delta: number): string {
  const date = new Date(`${monthStart(day)}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

/** Reads the widget instances kept on this device. */
export function loadWidgetConfigs(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const raw = await secureGet(INSTANCES_KEY);
      widgetConfigs.set(parseWidgetConfigs(raw));
    } catch {
      widgetConfigs.set([]);
    } finally {
      widgetConfigsLoaded.set(true);
    }
  })();
  return loadPromise;
}

function parseWidgetConfigs(raw: string | null): WidgetConfig[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is WidgetConfig => {
      if (!entry || typeof entry !== "object") return false;
      const config = entry as Partial<WidgetConfig>;
      return (
        typeof config.instanceId === "string" &&
        typeof config.widgetId === "string" &&
        WIDGETS.some((widget) => widget.id === config.widgetId) &&
        typeof config.bookId === "string"
      );
    }).map((config) => ({
      ...config,
      showAmounts: config.showAmounts !== false,
      lockScreen: config.lockScreen === true,
      lockScreenAmounts: config.lockScreenAmounts === true,
      scope: config.scope && typeof config.scope === "object" ? config.scope : {},
      updatedAt: typeof config.updatedAt === "string" ? config.updatedAt : "",
    }));
  } catch {
    return [];
  }
}

function persistConfigs(configs: WidgetConfig[]): void {
  widgetConfigs.set(configs);
  void secureSet(INSTANCES_KEY, JSON.stringify(configs)).catch(() => undefined);
}

/** Adds a widget instance bound to the active book. */
export function addWidget(widgetId: WidgetId): WidgetConfig {
  const book = shown();
  const definition = widgetDefinition(widgetId);
  const config: WidgetConfig = {
    instanceId: `widget-${Date.now().toString(36)}-${widgetConfigs().length + 1}`,
    widgetId,
    bookId: book.bookId,
    showAmounts: true,
    lockScreen: false,
    lockScreenAmounts: false,
    scope: defaultScope(widgetId, book),
    updatedAt: new Date().toISOString(),
  };
  persistConfigs([...widgetConfigs(), config]);
  return config;
}

function defaultScope(widgetId: WidgetId, book: Snapshot): WidgetScope {
  switch (widgetId) {
    case "widget.budget":
      return { budgetId: book.budgets[0]?.id };
    case "widget.card":
      return { cardAccountId: book.creditCards[0]?.accountId };
    case "widget.invest":
      return { portfolioId: book.accounts.find((account) => account.kind === "investment")?.id };
    case "widget.goal":
      return { goalId: book.goals[0]?.id };
    case "widget.heatmap":
      return { months: 6 };
    case "widget.recent":
      return { days: 7 };
    case "widget.monthbars":
      return { month: today().slice(0, 7) };
    default:
      return {};
  }
}

export function updateWidget(instanceId: string, patch: Partial<WidgetConfig>): void {
  persistConfigs(
    widgetConfigs().map((config) =>
      config.instanceId === instanceId
        ? { ...config, ...patch, updatedAt: new Date().toISOString() }
        : config,
    ),
  );
}

export function removeWidget(instanceId: string): void {
  persistConfigs(widgetConfigs().filter((config) => config.instanceId !== instanceId));
}

/** Sets every instance to hide amounts, used before a lock screen is enabled. */
export function hideAllWidgetAmounts(): void {
  persistConfigs(
    widgetConfigs().map((config) => ({
      ...config,
      showAmounts: false,
      lockScreenAmounts: false,
      updatedAt: new Date().toISOString(),
    })),
  );
}

async function widgetKey(): Promise<string> {
  const saved = await secureGet(KEY_KEY);
  if (saved && saved.length > 0) return saved;
  const key = Wealth.widgetNewKey();
  await secureSet(KEY_KEY, key);
  return key;
}

/** Builds the numbers the ten widgets show from the active book. */
export function buildWidgetSnapshot(book: Snapshot): WidgetSnapshot {
  const day = today();
  const monthKey = day.slice(0, 7);
  const monthFrom = `${monthKey}-01`;
  const monthTo = nextMonthStart(day);
  const todayReport = consumptionBetween(book, day, shiftDay(day, 1));
  const monthReport = consumptionBetween(book, monthFrom, monthTo);
  const monthNw = reportNetWorth(shiftMonths(day, -1), day);
  const spark = reportNetWorth(shiftDay(day, -89), day);

  const data: Omit<WidgetSnapshot, "faces"> = {
    version: 1,
    bookId: book.bookId,
    bookName: book.bookName,
    baseCurrency: book.baseCurrency,
    baseScale: book.baseScale,
    locale: locale(),
    generatedAt: new Date().toISOString(),
    day,
    staleNote: t("widgets.preview.stale", { day: day.slice(5) }),
    amountsHidden: lockEnabled(),
    lastSyncAt: new Date().toISOString(),
    priceAsOf: latestPriceDay(book.holdings),
    netWorth: {
      totalMinor: book.totals.netWorthMinor,
      monthDeltaPct:
        monthNw && monthNw.attribution.startMinor !== 0
          ? monthNw.attribution.changeMinor / Math.abs(monthNw.attribution.startMinor)
          : null,
      sparkline: spark?.points.map((point) => point.netWorthMinor) ?? [],
      currency: book.baseCurrency,
      scale: book.baseScale,
    },
    today: {
      expenseMinor: todayReport.expenseMinor,
      incomeMinor: todayReport.incomeMinor,
      currency: book.baseCurrency,
      scale: book.baseScale,
    },
    month: {
      key: monthKey,
      incomeMinor: monthReport.incomeMinor,
      expenseMinor: monthReport.expenseMinor,
      balanceMinor: monthReport.netMinor,
      currency: book.baseCurrency,
      scale: book.baseScale,
    },
    budgets: book.budgets.map(budgetSnapshot),
    recentDays: fillDays(dailySpending(book, shiftDay(day, -29), shiftDay(day, 1)), shiftDay(day, -29), day),
    monthDaily: fillDays(dailySpending(book, monthFrom, monthTo), monthFrom, shiftDay(monthTo, -1)),
    heatmap: fillDays(
      dailySpending(book, shiftMonths(day, -11), shiftDay(day, 1)),
      shiftMonths(day, -11),
      day,
    ),
    cards: book.creditCards.map(cardSnapshot),
    portfolios: portfolioSnapshots(book),
    goals: book.goals.map(goalSnapshot),
  };
  const faces = buildWidgetFaces(data, day);
  return {
    ...data,
    // Outside the app nothing asks for the PIN, so a locked install seals no
    // readable amounts into the faces at all.
    faces: data.amountsHidden
      ? faces.map((face) => ({ ...face, headline: face.hiddenHeadline, detail: face.hiddenDetail }))
      : faces,
  };
}

function reportNetWorth(from: string, to: string) {
  try {
    return netWorthReport(from, to);
  } catch {
    return null;
  }
}

function latestPriceDay(holdings: Holding[]): string {
  return holdings
    .map((holding) => holding.priceOn)
    .filter((day) => day.length > 0)
    .sort()
    .at(-1) ?? "";
}

function budgetSnapshot(budget: Budget): WidgetSnapshot["budgets"][number] {
  return {
    id: budget.id,
    name: budget.name,
    budgetMinor: budget.totalBudgetMinor,
    actualMinor: budget.totalActualMinor,
    remainingMinor: budget.totalRemainingMinor,
    usedPercent:
      budget.totalBudgetMinor > 0
        ? Math.round((budget.totalActualMinor * 100) / budget.totalBudgetMinor)
        : 0,
    periodEnd: shiftDay(budget.periodEnd, -1),
    state: budget.targets.some((target) => target.state === "over")
      ? "over"
      : budget.targets.some((target) => target.state === "warning")
        ? "warning"
        : "normal",
    currency: budget.currency,
    scale: budget.scale,
  };
}

function cardSnapshot(card: CreditCardBill): WidgetSnapshot["cards"][number] {
  return {
    accountId: card.accountId,
    name: card.accountName,
    dueOn: card.dueOn,
    graceUntil: card.graceUntil,
    remainingMinor: card.remainingMinor,
    status: card.status,
    currency: card.currency,
    scale: card.scale,
  };
}

function goalSnapshot(goal: Goal): WidgetSnapshot["goals"][number] {
  return {
    id: goal.id,
    name: goal.name,
    progressPercent: goal.progressPercent,
    currentMinor: goal.currentMinor,
    targetMinor: goal.targetRealMinor,
    monthlyGapMinor: goal.monthlyGapMinor,
    monthsLeft: goal.monthsLeft,
    state: goal.state,
    currency: goal.currency,
    scale: goal.scale,
  };
}

function portfolioSnapshots(book: Snapshot): WidgetSnapshot["portfolios"] {
  return book.accounts
    .filter((account) => account.kind === "investment" && !account.archived)
    .map((account) => {
      const holdings = book.holdings.filter((holding) => holding.accountId === account.id);
      const top = [...holdings]
        .sort((left, right) => Math.abs(right.marketValueBaseMinor) - Math.abs(left.marketValueBaseMinor))
        .slice(0, 2)
        .map((holding) => ({
          ticker: holding.ticker || holding.name,
          valueMinor: holding.marketValueBaseMinor,
        }));
      return {
        accountId: account.id,
        name: account.name,
        marketValueMinor: holdings.reduce((sum, holding) => sum + holding.marketValueBaseMinor, 0),
        unrealizedMinor: holdings.reduce((sum, holding) => sum + holding.unrealizedMinor, 0),
        currency: book.baseCurrency,
        scale: book.baseScale,
        top,
      };
    });
}

function fillDays(rows: { day: string; minor: number }[], from: string, to: string) {
  const byDay = new Map(rows.map((row) => [row.day, row.minor]));
  const days: { day: string; expenseMinor: number }[] = [];
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    days.push({ day, expenseMinor: byDay.get(day) ?? 0 });
  }
  return days;
}

/** Seals and stores the active book's snapshot, then decrypts it for preview. */
export function refreshWidgetSnapshot(): Promise<void> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const book = shown();
    try {
      const key = await widgetKey();
      const snapshot = buildWidgetSnapshot(book);
      const sealed = Wealth.widgetSeal(key, JSON.stringify(snapshot));
      await secureSet(SNAPSHOT_PREFIX + book.bookId, sealed);
      await pruneSnapshots(book);
      widgetSnapshots.set({ ...widgetSnapshots(), [book.bookId]: snapshot });
      widgetRefreshStatus.set({
        bookId: book.bookId,
        generatedAt: snapshot.generatedAt,
        bytes: sealed.length,
        error: null,
      });
    } catch (reason) {
      widgetRefreshStatus.set({
        bookId: book.bookId,
        generatedAt: new Date().toISOString(),
        bytes: 0,
        error: errorText(reason),
      });
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function pruneSnapshots(book: Snapshot): Promise<void> {
  const keep = new Set(book.books.map((entry) => SNAPSHOT_PREFIX + entry.id));
  for (const key of await Storage.keys()) {
    if (key.startsWith(SNAPSHOT_PREFIX) && !keep.has(key)) {
      await Storage.removeItem(key).catch(() => undefined);
    }
  }
}

/** Coalesces ledger changes into one refresh after a short pause. */
export function scheduleWidgetRefresh(): void {
  if (refreshTimer !== null) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void refreshWidgetSnapshot();
  }, REFRESH_DELAY_MS);
}

/** Opens the stored snapshot for one book, or `null` when it is absent or
 * cannot be opened. A preview never falls back to the live ledger. */
export async function loadWidgetSnapshot(bookId: string): Promise<WidgetSnapshot | null> {
  const cached = widgetSnapshots()[bookId];
  if (cached) return cached;
  try {
    const sealed = await secureGet(SNAPSHOT_PREFIX + bookId);
    if (!sealed) return null;
    const key = await widgetKey();
    const snapshot = JSON.parse(Wealth.widgetOpen(key, sealed)) as WidgetSnapshot;
    if (snapshot.version !== 1 || snapshot.bookId !== bookId || !snapshot.faces) return null;
    widgetSnapshots.set({ ...widgetSnapshots(), [bookId]: snapshot });
    return snapshot;
  } catch {
    return null;
  }
}

/** The snapshot a preview instance shows, loading it if needed. */
export function previewSnapshot(config: WidgetConfig): WidgetSnapshot | null {
  return widgetSnapshots()[config.bookId] ?? null;
}

/** The face an instance shows: its scope, or the first one there is. */
export function widgetFace(config: WidgetConfig, snapshot: WidgetSnapshot): WidgetFace | null {
  const faces = snapshot.faces.filter((face) => face.widgetId === config.widgetId);
  const { budgetId, cardAccountId, portfolioId, goalId, days, months } = config.scope;
  const scopeId = budgetId ?? cardAccountId ?? portfolioId ?? goalId ?? String(days ?? months ?? "");
  return faces.find((face) => face.scopeId === scopeId) ?? faces[0] ?? null;
}

/** Whether an instance shows amounts where it is placed. */
export function showsAmounts(config: WidgetConfig): boolean {
  return config.showAmounts && (!config.lockScreen || config.lockScreenAmounts);
}
