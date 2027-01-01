// The analytics reports. Every figure is derived from the current snapshot's
// transactions, balances and holdings, never stored separately: the analytics
// tab and the ledger cannot disagree about a number.
//
// Two report conventions stay distinct. Consumption totals follow the
// income/expense convention (`excludeFromIncomeExpense`); budget actuals come
// from the ledger's budget derivation (`excludeFromBudget`). Transfers and
// trades never count as spending, and refunds/reimbursements only reduce the
// category they were linked to.

import { t } from "nsh/i18n";
import { inferInstrumentCurrency } from "../accounts/institutions";
import { accountLabel } from "../accounts/noAccount";
import { categoryById, categoryLabel, categoryPath, topCategoryId } from "../ui/pickers";
import type {
  Account,
  Budget,
  FxRate,
  Holding,
  Instrument,
  PerformancePoint,
  Snapshot,
  Transaction,
} from "wealth-native";

export type AnalyticsPage = "consumption" | "investment" | "networth";
/** A report period, written as an id: `all`; `this-<week|month|quarter|year>`
 * (the calendar one containing today); `last-<n>-<day|week|month>` (the n
 * units ending today); `custom:<start>:<end>` (inclusive ISO days). */
export type ConsumptionPeriod = string;
export type PeriodUnit = "day" | "week" | "month" | "quarter" | "year";

export const ANALYTICS_PAGES: { id: AnalyticsPage; label: string }[] = [
  { id: "consumption", label: "reports.page.consumption" },
  { id: "investment", label: "reports.page.investment" },
  { id: "networth", label: "reports.page.networth" },
];

/** The periods the analysis offers until the user edits the list. */
export const DEFAULT_PERIODS: ConsumptionPeriod[] = ["this-week", "this-month", "this-year", "all"];

/** Units each period form accepts: a calendar `this-…` or a rolling `last-n-…`. */
export const THIS_UNITS: PeriodUnit[] = ["week", "month", "quarter", "year"];
export const LAST_UNITS: PeriodUnit[] = ["day", "week", "month"];

type ParsedPeriod =
  | { kind: "all" }
  | { kind: "this"; unit: PeriodUnit }
  | { kind: "last"; count: number; unit: PeriodUnit }
  | { kind: "custom"; start: string; end: string };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function parsePeriod(period: ConsumptionPeriod): ParsedPeriod | null {
  if (period === "all") return { kind: "all" };
  const parts = period.split(/[-:]/);
  if (period.startsWith("this-") && THIS_UNITS.includes(parts[1] as PeriodUnit)) {
    return { kind: "this", unit: parts[1] as PeriodUnit };
  }
  const last = /^last-(\d+)-(day|week|month)$/.exec(period);
  if (last && Number(last[1]) >= 1 && Number(last[1]) <= 999) {
    return { kind: "last", count: Number(last[1]), unit: last[2] as PeriodUnit };
  }
  const custom = /^custom:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/.exec(period);
  if (custom && custom[1] <= custom[2]) return { kind: "custom", start: custom[1], end: custom[2] };
  return null;
}

/** A valid preset id (custom ranges are picked, not saved). */
export function isPresetPeriod(period: string): boolean {
  const parsed = parsePeriod(period);
  return parsed !== null && parsed.kind !== "custom";
}

export function customPeriod(start: string, end: string): ConsumptionPeriod | null {
  if (!ISO_DAY.test(start) || !ISO_DAY.test(end)) return null;
  return start <= end ? `custom:${start}:${end}` : `custom:${end}:${start}`;
}

/** Keeps the saved list's valid, distinct presets; falls back to the defaults. */
export function parsePeriods(raw: string | null): ConsumptionPeriod[] {
  try {
    const list = JSON.parse(raw ?? "null");
    if (!Array.isArray(list)) return [...DEFAULT_PERIODS];
    const kept = [...new Set(list.filter((item): item is string => typeof item === "string" && isPresetPeriod(item)))];
    return kept.length > 0 ? kept : [...DEFAULT_PERIODS];
  } catch {
    return [...DEFAULT_PERIODS];
  }
}

export function periodLabel(period: ConsumptionPeriod): string {
  const parsed = parsePeriod(period);
  if (parsed === null || parsed.kind === "all") return t("reports.period.all");
  if (parsed.kind === "this") return t(`reports.period.this.${parsed.unit}`);
  if (parsed.kind === "last") return t(`reports.period.last.${parsed.unit}`, { count: parsed.count });
  return `${parsed.start} – ${parsed.end}`;
}

export interface PanelDefinition {
  id: string;
  title: string;
  note?: string;
}

export const PANELS: Record<AnalyticsPage, PanelDefinition[]> = {
  consumption: [
    {
      id: "summary",
      title: "reports.panel.consumption.summary.title",
      note: "analytics.panels.consumption.summary.note",
    },
    {
      id: "category",
      title: "reports.panel.consumption.category.title",
    },
    {
      id: "trend",
      title: "reports.panel.consumption.trend.title",
      note: "analytics.panels.consumption.trend.note",
    },
    {
      id: "compare",
      title: "reports.panel.consumption.compare.title",
      note: "analytics.panels.consumption.compare.note",
    },
    {
      id: "flow",
      title: "reports.panel.consumption.flow.title",
      note: "analytics.panels.consumption.flow.note",
    },
    {
      id: "calendar",
      title: "reports.panel.consumption.calendar.title",
      note: "analytics.panels.consumption.calendar.note",
    },
    {
      id: "payees",
      title: "reports.panel.consumption.payees.title",
      note: "analytics.panels.consumption.payees.note",
    },
    {
      id: "events",
      title: "reports.panel.consumption.events.title",
      note: "analytics.panels.consumption.events.note",
    },
    {
      id: "accounts",
      title: "reports.panel.consumption.accounts.title",
    },
    {
      id: "top",
      title: "reports.panel.consumption.top.title",
    },
    {
      id: "budgets",
      title: "reports.panel.consumption.budgets.title",
      note: "analytics.panels.consumption.budgets.note",
    },
  ],
  investment: [
    {
      id: "overview",
      title: "reports.panel.investment.overview.title",
      note: "analytics.panels.investment.overview.note",
    },
    {
      id: "performance",
      title: "reports.panel.investment.performance.title",
      note: "analytics.panels.investment.performance.note",
    },
    {
      id: "compare",
      title: "reports.panel.investment.compare.title",
      note: "analytics.panels.investment.compare.note",
    },
    {
      id: "risk",
      title: "reports.panel.investment.risk.title",
      note: "analytics.panels.investment.risk.note",
    },
    {
      id: "monthly",
      title: "reports.panel.investment.monthly.title",
      note: "analytics.panels.investment.monthly.note",
    },
    {
      id: "realized",
      title: "reports.panel.investment.realized.title",
      note: "analytics.panels.investment.realized.note",
    },
    {
      id: "targets",
      title: "reports.panel.investment.targets.title",
      note: "analytics.panels.investment.targets.note",
    },
    {
      id: "income",
      title: "reports.panel.investment.income.title",
      note: "analytics.panels.investment.income.note",
    },
    {
      id: "holdings",
      title: "reports.panel.investment.holdings.title",
      note: "analytics.panels.investment.holdings.note",
    },
    {
      id: "exposure",
      title: "reports.panel.investment.exposure.title",
      note: "analytics.panels.investment.exposure.note",
    },
  ],
  networth: [
    {
      id: "trend",
      title: "reports.panel.networth.trend.title",
      note: "analytics.panels.networth.trend.note",
    },
    {
      id: "attribution",
      title: "reports.panel.networth.attribution.title",
      note: "analytics.panels.networth.attribution.note",
    },
    {
      id: "summary",
      title: "reports.panel.networth.summary.title",
      note: "analytics.panels.networth.summary.note",
    },
    {
      id: "accounts",
      title: "reports.panel.networth.accounts.title",
      note: "analytics.panels.networth.accounts.note",
    },
    {
      id: "mix",
      title: "reports.panel.networth.mix.title",
      note: "analytics.panels.networth.mix.note",
    },
  ],
};

export type PanelLayout = Record<AnalyticsPage, string[]>;

export const DEFAULT_LAYOUT: PanelLayout = {
  consumption: PANELS.consumption.map((panel) => panel.id),
  investment: PANELS.investment.map((panel) => panel.id),
  networth: PANELS.networth.map((panel) => panel.id),
};

/** The panels each page had before stored layouts recorded which ones the
 * user has seen. A layout saved without `known` saw exactly these; this can go
 * once no install still holds such a layout. */
const PANELS_BEFORE_KNOWN: PanelLayout = {
  consumption: ["summary", "category", "trend", "accounts", "top", "budgets"],
  investment: ["overview", "performance", "income", "holdings", "exposure"],
  networth: ["trend", "attribution", "summary", "accounts", "mix"],
};

/** The stored form: the visible order plus every panel this version has, so
 * a panel added later shows up once while one the user removed stays gone. */
export function serializeLayout(layout: PanelLayout): string {
  return JSON.stringify({ ...layout, known: DEFAULT_LAYOUT });
}

/** Rebuilds a stored layout, dropping unknown ids and duplicate panels, and
 * appends panels the saved layout had never seen. An empty page array is
 * respected: the user may hide every panel. */
export function parseLayout(raw: string | null): PanelLayout {
  const layout: PanelLayout = {
    consumption: [...DEFAULT_LAYOUT.consumption],
    investment: [...DEFAULT_LAYOUT.investment],
    networth: [...DEFAULT_LAYOUT.networth],
  };
  if (!raw) return layout;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return layout;
  }
  if (typeof parsed !== "object" || parsed === null) return layout;
  const aliases: Record<AnalyticsPage, Record<string, string>> = {
    consumption: {},
    investment: { value: "overview", allocation: "exposure" },
    networth: {},
  };
  for (const page of ANALYTICS_PAGES) {
    const value = (parsed as Record<string, unknown>)[page.id];
    if (!Array.isArray(value)) continue;
    const known = new Set(PANELS[page.id].map((panel) => panel.id));
    const seen = new Set<string>();
    layout[page.id] = value.flatMap((raw): string[] => {
      if (typeof raw !== "string") return [];
      const id = aliases[page.id][raw] ?? raw;
      if (!known.has(id) || seen.has(id)) return [];
      seen.add(id);
      return [id];
    });
    const knownRaw = (parsed as { known?: Record<string, unknown> }).known?.[page.id];
    const seenBefore = new Set(
      Array.isArray(knownRaw)
        ? knownRaw.filter((id): id is string => typeof id === "string")
        : PANELS_BEFORE_KNOWN[page.id],
    );
    for (const panel of PANELS[page.id]) {
      if (!seenBefore.has(panel.id) && !seen.has(panel.id)) layout[page.id].push(panel.id);
    }
  }
  return layout;
}

export function panelTitle(page: AnalyticsPage, id: string): string {
  const panel = PANELS[page].find((panel) => panel.id === id);
  return panel ? t(panel.title) : id;
}

export interface MoneyValue {
  minor: number;
  missing: boolean;
}

/** Converts an amount like the ledger does: direct rate first, then inverse,
 * and never a silent 1:1 when a rate is missing. */
export function convertMinor(
  amount: number,
  from: string,
  to: string,
  rates: FxRate[],
): MoneyValue {
  // Nothing is nothing in any currency, rate or not.
  if (from === to || amount === 0) return { minor: amount, missing: false };
  const direct = rates.find(
    (rate) => rate.fromCurrency === from && rate.toCurrency === to && rate.rateScaled > 0,
  );
  if (direct) {
    return { minor: Math.trunc((amount * direct.rateScaled) / 100_000_000), missing: false };
  }
  const inverse = rates.find(
    (rate) => rate.fromCurrency === to && rate.toCurrency === from && rate.rateScaled > 0,
  );
  if (inverse) {
    return { minor: Math.trunc((amount * 100_000_000) / inverse.rateScaled), missing: false };
  }
  return { minor: 0, missing: true };
}

export interface PeriodBounds {
  start: string;
  end: string;
  label: string;
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function addMonths(day: string, months: number): string {
  const date = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

/** Calendar bounds of a report period. `end` is exclusive; weeks start on Monday. */
export function periodBounds(period: ConsumptionPeriod, today: string): PeriodBounds {
  const parsed = parsePeriod(period);
  const label = periodLabel(period);
  const tomorrow = addDays(today, 1);
  if (parsed === null || parsed.kind === "all") return { start: "", end: "9999-12-31", label };
  if (parsed.kind === "custom") return { start: parsed.start, end: addDays(parsed.end, 1), label };
  if (parsed.kind === "last") {
    const start =
      parsed.unit === "day"
        ? addDays(tomorrow, -parsed.count)
        : parsed.unit === "week"
          ? addDays(tomorrow, -7 * parsed.count)
          : addDays(addMonths(today, -parsed.count), Number(today.slice(8, 10)));
    return { start, end: tomorrow, label };
  }
  if (parsed.unit === "week") {
    const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
    const start = addDays(today, -weekday);
    return { start, end: addDays(start, 7), label };
  }
  const year = Number(today.slice(0, 4));
  if (parsed.unit === "year") return { start: `${year}-01-01`, end: `${year + 1}-01-01`, label };
  const month = Number(today.slice(5, 7));
  const first = parsed.unit === "quarter" ? month - ((month - 1) % 3) : month;
  const start = `${year}-${String(first).padStart(2, "0")}-01`;
  return { start, end: addMonths(start, parsed.unit === "quarter" ? 3 : 1), label };
}

export interface SpendRow {
  transaction: Transaction;
  /** Positive spending; negative for a refund or reimbursement. */
  signedMinor: number;
  /** Signed amount in the book's base currency, or 0 when unconverted. */
  baseMinor: number;
  missingFx: boolean;
}

export interface CategorySpend {
  id: string;
  name: string;
  minor: number;
  missingFx: boolean;
}

export interface MonthSpend {
  month: string;
  minor: number;
}

export interface AccountSpend {
  id: string;
  name: string;
  minor: number;
  missingFx: boolean;
}

export interface ConsumptionReport {
  currency: string;
  scale: number;
  /** Net spending: expenses minus linked refunds and reimbursements. */
  expenseMinor: number;
  incomeMinor: number;
  /** Refunds and reimbursements that reduced spending, as a positive number. */
  recoveryMinor: number;
  /** Income minus net spending. */
  netMinor: number;
  categories: CategorySpend[];
  months: MonthSpend[];
  /** Income by category, largest first. */
  incomeCategories: CategorySpend[];
  /** Income by calendar month. */
  incomeMonths: MonthSpend[];
  accounts: AccountSpend[];
  top: SpendRow[];
  /** Spending rows included in the report. */
  count: number;
  /** Whether an included row had no FX rate and was left out of the totals. */
  missingFx: boolean;
}

function active(transaction: Transaction): boolean {
  return transaction.status === "posted" && transaction.reversedBy === "";
}

function inPeriod(day: string, bounds: PeriodBounds): boolean {
  return day >= bounds.start && day < bounds.end;
}

/** A linked refund or reimbursement follows the exclusion of the expense it
 * recovers; otherwise an excluded expense's refund would silently reappear. */
function excludedFromIncomeExpense(
  transaction: Transaction,
  byId: Map<string, Transaction>,
): boolean {
  if (transaction.excludeFromIncomeExpense) return true;
  const original = transaction.recovers ? byId.get(transaction.recovers) : undefined;
  return original?.excludeFromIncomeExpense ?? false;
}

/** Spending rows under the income/expense convention. */
function spendingRows(snapshot: Snapshot, bounds: PeriodBounds): SpendRow[] {
  const rows: SpendRow[] = [];
  const byId = new Map(snapshot.transactions.map((transaction) => [transaction.id, transaction]));
  for (const transaction of snapshot.transactions) {
    if (!active(transaction) || excludedFromIncomeExpense(transaction, byId)) continue;
    if (!inPeriod(transaction.occurredOn, bounds)) continue;
    if (transaction.categoryKind !== "expense") continue;
    const isExpense = transaction.primitive === "expense";
    const isRecovery =
      transaction.primitive === "adjustment" &&
      (transaction.recoveryKind === "refund" || transaction.recoveryKind === "reimbursement") &&
      transaction.recovers !== "";
    if (!isExpense && !isRecovery) continue;
    const signedMinor = transaction.amountMinor * (isExpense ? 1 : -1);
    const converted = convertMinor(
      signedMinor,
      transaction.currency,
      snapshot.baseCurrency,
      snapshot.fxRates,
    );
    rows.push({
      transaction,
      signedMinor,
      baseMinor: converted.minor,
      missingFx: converted.missing,
    });
  }
  return rows;
}

export function consumptionReport(
  snapshot: Snapshot,
  period: ConsumptionPeriod,
  today: string,
): ConsumptionReport {
  const bounds = periodBounds(period, today);
  return consumptionBetween(snapshot, bounds.start, bounds.end);
}

/** The same consumption report over an explicit `[start, end)` window. */
export function consumptionBetween(
  snapshot: Snapshot,
  start: string,
  end: string,
): ConsumptionReport {
  const bounds: PeriodBounds = { start, end, label: "" };
  const rows = spendingRows(snapshot, bounds);
  const categoryMap = new Map<string, CategorySpend>();
  const monthMap = new Map<string, number>();
  const accountMap = new Map<string, AccountSpend>();
  let expenseMinor = 0;
  let recoveryMinor = 0;
  let missingFx = false;

  for (const row of rows) {
    const transaction = row.transaction;
    if (row.missingFx) {
      missingFx = true;
      continue;
    }
    expenseMinor += row.baseMinor;
    if (row.signedMinor < 0) recoveryMinor += -row.signedMinor;
    // Subcategories count toward their top-level category.
    const topId = topCategoryId(transaction.categoryId);
    const category = categoryMap.get(topId) ?? {
      id: topId,
      name: categoryLabel(categoryById(topId)) || transaction.categoryName || t("reports.consumption.uncategorized"),
      minor: 0,
      missingFx: false,
    };
    category.minor += row.baseMinor;
    categoryMap.set(topId, category);
    const month = transaction.occurredOn.slice(0, 7);
    monthMap.set(month, (monthMap.get(month) ?? 0) + row.baseMinor);
    const account = accountMap.get(transaction.accountId) ?? {
      id: transaction.accountId,
      name: accountLabel(transaction.accountId, transaction.accountName) || transaction.accountId,
      minor: 0,
      missingFx: false,
    };
    account.minor += row.baseMinor;
    accountMap.set(transaction.accountId, account);
  }

  let incomeMinor = 0;
  const incomeCategoryMap = new Map<string, CategorySpend>();
  const incomeMonthMap = new Map<string, number>();
  const byId = new Map(snapshot.transactions.map((transaction) => [transaction.id, transaction]));
  for (const transaction of snapshot.transactions) {
    if (!active(transaction) || excludedFromIncomeExpense(transaction, byId)) continue;
    if (!inPeriod(transaction.occurredOn, bounds)) continue;
    if (transaction.primitive !== "income" || transaction.categoryKind !== "income") continue;
    const converted = convertMinor(
      transaction.amountMinor,
      transaction.currency,
      snapshot.baseCurrency,
      snapshot.fxRates,
    );
    if (converted.missing) {
      missingFx = true;
      continue;
    }
    incomeMinor += converted.minor;
    // Subcategories count toward their top-level category.
    const topId = topCategoryId(transaction.categoryId);
    const category = incomeCategoryMap.get(topId) ?? {
      id: topId,
      name: categoryLabel(categoryById(topId)) || transaction.categoryName || t("reports.consumption.uncategorized"),
      minor: 0,
      missingFx: false,
    };
    category.minor += converted.minor;
    incomeCategoryMap.set(topId, category);
    const month = transaction.occurredOn.slice(0, 7);
    incomeMonthMap.set(month, (incomeMonthMap.get(month) ?? 0) + converted.minor);
  }

  const top = rows
    .filter((row) => row.signedMinor > 0 && !row.missingFx)
    .sort((left, right) => right.baseMinor - left.baseMinor)
    .slice(0, 5);

  return {
    currency: snapshot.baseCurrency,
    scale: snapshot.baseScale,
    expenseMinor,
    incomeMinor,
    recoveryMinor,
    netMinor: incomeMinor - expenseMinor,
    categories: [...categoryMap.values()]
      .filter((category) => category.minor !== 0)
      .sort((left, right) => right.minor - left.minor),
    months: [...monthMap.entries()]
      .map(([month, minor]) => ({ month, minor }))
      .sort((left, right) => left.month.localeCompare(right.month)),
    incomeCategories: [...incomeCategoryMap.values()]
      .filter((category) => category.minor !== 0)
      .sort((left, right) => right.minor - left.minor),
    incomeMonths: [...incomeMonthMap.entries()]
      .map(([month, minor]) => ({ month, minor }))
      .sort((left, right) => left.month.localeCompare(right.month)),
    accounts: [...accountMap.values()]
      .filter((account) => account.minor !== 0)
      .sort((left, right) => right.minor - left.minor),
    top,
    count: rows.length,
    missingFx,
  };
}

export interface SpendGroup {
  /** The payee's name or the event's id. */
  id: string;
  minor: number;
  /** Payments, refunds not counted. */
  count: number;
  missingFx: boolean;
}

/** Net spending in `[start, end)` by payee or by event, largest first. A
 * refund or reimbursement counts for the expense it recovers. */
export function spendingBy(
  snapshot: Snapshot,
  start: string,
  end: string,
  field: "payee" | "eventId",
): SpendGroup[] {
  const byId = new Map(snapshot.transactions.map((transaction) => [transaction.id, transaction]));
  const groups = new Map<string, SpendGroup>();
  for (const row of spendingRows(snapshot, { start, end, label: "" })) {
    const id = (byId.get(row.transaction.recovers) ?? row.transaction)[field];
    if (!id) continue;
    const group = groups.get(id) ?? { id, minor: 0, count: 0, missingFx: false };
    group.minor += row.baseMinor;
    group.missingFx ||= row.missingFx;
    if (row.signedMinor > 0) group.count += 1;
    groups.set(id, group);
  }
  return [...groups.values()].sort((left, right) => right.minor - left.minor);
}

/** Net spending per calendar day in `[start, end)`, under the same
 * income/expense convention as the consumption reports. Days with no spending
 * are left out; the caller fills the gaps. */
export function dailySpending(
  snapshot: Snapshot,
  start: string,
  end: string,
): { day: string; minor: number }[] {
  const bounds: PeriodBounds = { start, end, label: "" };
  const byDay = new Map<string, number>();
  for (const row of spendingRows(snapshot, bounds)) {
    if (row.missingFx) continue;
    const day = row.transaction.occurredOn;
    byDay.set(day, (byDay.get(day) ?? 0) + row.baseMinor);
  }
  return [...byDay.entries()]
    .map(([day, minor]) => ({ day, minor }))
    .sort((left, right) => left.day.localeCompare(right.day));
}

export function budgetsMissingFx(budgets: Budget[]): boolean {
  return budgets.some((budget) => budget.missingFx);
}

export interface InvestmentSummary {
  currency: string;
  scale: number;
  /** Market value of priced holdings in the base currency. */
  holdingsMinor: number;
  /** Cash and other balances of investment accounts in the base currency. */
  cashMinor: number;
  totalMinor: number;
  holdingCount: number;
  missingPrices: boolean;
  missingFx: boolean;
}

export function combinedHoldings(snapshot: Snapshot) {
  const rows = new Map<string, {
    instrumentId: string; ticker: string; name: string;
    marketValueBaseMinor: number; marketValueMinor: number; unrealizedMinor: number;
  }>();
  for (const h of snapshot.holdings) {
    const row = rows.get(h.instrumentId) ?? {
      instrumentId: h.instrumentId, ticker: h.ticker, name: h.name,
      marketValueBaseMinor: 0, marketValueMinor: 0, unrealizedMinor: 0,
    };
    row.marketValueBaseMinor += h.marketValueBaseMinor;
    row.marketValueMinor += h.marketValueMinor;
    row.unrealizedMinor += h.unrealizedMinor;
    rows.set(h.instrumentId, row);
  }
  return [...rows.values()];
}

export function investmentSummary(snapshot: Snapshot): InvestmentSummary {
  const investmentAccounts = new Set(
    snapshot.accounts.filter((account) => account.kind === "investment").map((account) => account.id),
  );
  let holdingsMinor = 0;
  let missingPrices = false;
  let missingFx = false;
  const holdingCount = combinedHoldings(snapshot).length;
  for (const holding of snapshot.holdings) {
    // Valued at its trade price until a market price exists.
    if (holding.priceSource === "trade") missingPrices = true;
    if (holding.missingPrice) {
      missingPrices = true;
      continue;
    }
    if (holding.missingFx) {
      missingFx = true;
      continue;
    }
    holdingsMinor += holding.marketValueBaseMinor;
  }
  let cashMinor = 0;
  for (const account of snapshot.accounts) {
    if (!investmentAccounts.has(account.id)) continue;
    for (const balance of account.balances) {
      const converted = convertMinor(
        balance.amountMinor,
        balance.currency,
        snapshot.baseCurrency,
        snapshot.fxRates,
      );
      if (converted.missing) missingFx = true;
      else cashMinor += converted.minor;
    }
  }
  return {
    currency: snapshot.baseCurrency,
    scale: snapshot.baseScale,
    holdingsMinor,
    cashMinor,
    totalMinor: holdingsMinor + cashMinor,
    holdingCount,
    missingPrices,
    missingFx,
  };
}

export interface AccountValue {
  account: Account;
  minor: number;
  missingFx: boolean;
}

/** Every account's balances converted to the book's base currency. */
export function accountValues(snapshot: Snapshot): AccountValue[] {
  return snapshot.accounts.map((account) => {
    let minor = 0;
    let missingFx = false;
    for (const balance of account.balances) {
      const converted = convertMinor(
        balance.amountMinor,
        balance.currency,
        snapshot.baseCurrency,
        snapshot.fxRates,
      );
      if (converted.missing) missingFx = true;
      else minor += converted.minor;
    }
    return { account, minor, missingFx };
  });
}

export interface MixSlice {
  kind: string;
  assetsMinor: number;
  liabilitiesMinor: number;
}

export function assetMix(snapshot: Snapshot): MixSlice[] {
  const slices = new Map<string, MixSlice>();
  const add = (kind: string, value: number) => {
    const slice = slices.get(kind) ?? {
      kind,
      assetsMinor: 0,
      liabilitiesMinor: 0,
    };
    if (value >= 0) slice.assetsMinor += value;
    else slice.liabilitiesMinor += -value;
    slices.set(kind, slice);
  };
  const investmentAccounts = new Set(
    snapshot.accounts.filter((account) => account.kind === "investment").map((account) => account.id),
  );
  for (const value of accountValues(snapshot)) {
    if (!value.account.outsideNetWorth) add(value.account.kind, value.minor);
  }
  for (const holding of snapshot.holdings) {
    if (holding.missingPrice || holding.missingFx) continue;
    const account = snapshot.accounts.find((item) => item.id === holding.accountId);
    if (!account || account.outsideNetWorth || !investmentAccounts.has(account.id)) continue;
    add(account.kind, holding.marketValueBaseMinor);
  }
  return [...slices.values()]
    .filter((slice) => slice.assetsMinor !== 0 || slice.liabilitiesMinor !== 0)
    .sort((left, right) => right.assetsMinor - left.assetsMinor);
}


export interface IncomeSlice {
  id: string;
  name: string;
  minor: number;
  missingFx: boolean;
}

export interface MonthIncome {
  month: string;
  minor: number;
}

export interface InvestmentIncomeReport {
  currency: string;
  scale: number;
  totalMinor: number;
  count: number;
  categories: IncomeSlice[];
  /** By the asset that paid, largest first; income without one is `__none`. */
  sources: IncomeSlice[];
  /** By the currency it was paid in, converted like the rest. */
  currencies: IncomeSlice[];
  accounts: IncomeSlice[];
  months: IncomeMonth[];
  missingFx: boolean;
}

/** One month of investment income. */
export interface IncomeMonth {
  month: string;
  minor: number;
  /** The same month a year before. */
  previous: number;
  /** Everything since the first month of the report. */
  cumulative: number;
  /** By account, in the order of the report's `accounts`. */
  byAccount: number[];
}

/** Investment income actually received: dividends, interest and other income
 * booked in an investment account. It is net of withholding tax when the
 * ledger records the income net. */
export function investmentIncomeReport(
  snapshot: Snapshot,
  start: string,
  end: string,
): InvestmentIncomeReport {
  const investmentAccounts = new Set(
    snapshot.accounts.filter((account) => account.kind === "investment").map((account) => account.id),
  );
  const tickers = new Map(snapshot.instruments.map((item) => [item.id, item.ticker]));
  const maps = {
    categories: new Map<string, IncomeSlice>(),
    sources: new Map<string, IncomeSlice>(),
    currencies: new Map<string, IncomeSlice>(),
    accounts: new Map<string, IncomeSlice>(),
  };
  const add = (map: Map<string, IncomeSlice>, id: string, name: string, minor: number) => {
    const slice = map.get(id) ?? { id, name, minor: 0, missingFx: false };
    slice.minor += minor;
    map.set(id, slice);
  };
  // Every month ever, for the comparison with a year before.
  const allMonths = new Map<string, number>();
  const byAccount = new Map<string, number>();
  const seen: string[] = [];
  let totalMinor = 0;
  let count = 0;
  let missingFx = false;
  for (const transaction of snapshot.transactions) {
    if (!active(transaction) || transaction.excludeFromIncomeExpense) continue;
    if (transaction.primitive !== "income" || transaction.categoryKind !== "income") continue;
    if (!investmentAccounts.has(transaction.accountId)) continue;
    const inside = transaction.occurredOn >= start && transaction.occurredOn < end;
    const converted = convertMinor(
      transaction.amountMinor,
      transaction.currency,
      snapshot.baseCurrency,
      snapshot.fxRates,
    );
    if (converted.missing) {
      if (inside) missingFx = true;
      continue;
    }
    const month = transaction.occurredOn.slice(0, 7);
    allMonths.set(month, (allMonths.get(month) ?? 0) + converted.minor);
    if (!inside) continue;
    totalMinor += converted.minor;
    count += 1;
    seen.push(month);
    add(maps.categories, transaction.categoryId, categoryPath(transaction.categoryId, transaction.categoryName) || t("reports.income.uncategorized"), converted.minor);
    const source = tickers.get(transaction.instrumentId);
    add(maps.sources, source ? transaction.instrumentId : "__none", source ?? t("charts.income.noSource"), converted.minor);
    add(maps.currencies, transaction.currency, transaction.currency, converted.minor);
    add(maps.accounts, transaction.accountId, accountLabel(transaction.accountId, transaction.accountName), converted.minor);
    const key = `${month}|${transaction.accountId}`;
    byAccount.set(key, (byAccount.get(key) ?? 0) + converted.minor);
  }
  const sorted = (map: Map<string, IncomeSlice>) => [...map.values()].sort((left, right) => right.minor - left.minor);
  const accounts = sorted(maps.accounts);
  seen.sort();
  const months: IncomeMonth[] = [];
  let cumulative = 0;
  for (let month = seen[0]; month && month <= seen[seen.length - 1]; month = addMonths(`${month}-01`, 1).slice(0, 7)) {
    const split = accounts.map((account) => byAccount.get(`${month}|${account.id}`) ?? 0);
    const minor = split.reduce((sum, value) => sum + value, 0);
    cumulative += minor;
    months.push({
      month,
      minor,
      previous: allMonths.get(addMonths(`${month}-01`, -12).slice(0, 7)) ?? 0,
      cumulative,
      byAccount: split,
    });
  }
  return {
    currency: snapshot.baseCurrency,
    scale: snapshot.baseScale,
    totalMinor,
    count,
    categories: sorted(maps.categories),
    sources: sorted(maps.sources),
    currencies: sorted(maps.currencies),
    accounts,
    months,
    missingFx,
  };
}

/** What a closing trade gained after its own fee, in the currency its
 * instrument is valued in. */
export function realizedOf(transaction: Transaction): number {
  return transaction.realizedMinor - (transaction.tradeSide === "sell" ? transaction.tradeFeeMinor : 0);
}

export interface RealizedReport {
  totalMinor: number;
  gainMinor: number;
  lossMinor: number;
  /** Every month from the first to the last with a closed trade. */
  months: MonthIncome[];
  instruments: { id: string; name: string; minor: number }[];
  missingFx: boolean;
}

/** Realized gains and losses in `[start, end)`, in the base currency at the
 * book's current rates, as the investment income report converts. */
export function realizedReport(snapshot: Snapshot, start: string, end: string): RealizedReport {
  const instruments = new Map(snapshot.instruments.map((item) => [item.id, item]));
  const byInstrument = new Map<string, number>();
  const byMonth = new Map<string, number>();
  const report: RealizedReport = {
    totalMinor: 0, gainMinor: 0, lossMinor: 0, months: [], instruments: [], missingFx: false,
  };
  for (const transaction of snapshot.transactions) {
    if (!active(transaction) || transaction.occurredOn < start || transaction.occurredOn >= end) continue;
    if (transaction.tradeSide !== "sell" && transaction.realizedMinor === 0) continue;
    const item = instruments.get(transaction.instrumentId);
    if (!item) continue;
    const currency = item.instrumentType === "crypto" ? snapshot.baseCurrency : item.currency;
    const converted = convertMinor(realizedOf(transaction), currency, snapshot.baseCurrency, snapshot.fxRates);
    if (converted.missing) {
      report.missingFx = true;
      continue;
    }
    report.totalMinor += converted.minor;
    if (converted.minor > 0) report.gainMinor += converted.minor;
    else report.lossMinor += converted.minor;
    byInstrument.set(item.id, (byInstrument.get(item.id) ?? 0) + converted.minor);
    const month = transaction.occurredOn.slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0) + converted.minor);
  }
  const traded = [...byMonth.keys()].sort();
  for (let month = traded[0]; month && month <= traded[traded.length - 1]; month = addMonths(`${month}-01`, 1).slice(0, 7)) {
    report.months.push({ month, minor: byMonth.get(month) ?? 0 });
  }
  report.instruments = [...byInstrument]
    .map(([id, minor]) => ({ id, name: instruments.get(id)?.ticker ?? id, minor }))
    .sort((left, right) => Math.abs(right.minor) - Math.abs(left.minor));
  return report;
}

export interface YearReturns {
  year: string;
  /** January to December; `null` where nothing was valued. */
  months: (number | null)[];
  total: number;
}

/** Calendar-month returns out of a daily return path, newest year first. */
export function monthlyReturns(points: PerformancePoint[]): YearReturns[] {
  const years = new Map<string, YearReturns>();
  let base: number | null = null;
  let last = 0;
  let month = "";
  const close = () => {
    if (base === null || base <= 0) return;
    const change = last / base;
    const year = month.slice(0, 4);
    const row = years.get(year) ?? { year, months: Array<number | null>(12).fill(null), total: 0 };
    row.months[Number(month.slice(5)) - 1] = change - 1;
    row.total = (1 + row.total) * change - 1;
    years.set(year, row);
  };
  for (const point of points) {
    if (!point.priced) continue;
    const index = 1 + point.twr;
    if (base === null) base = index;
    else if (point.day.slice(0, 7) !== month) {
      close();
      base = last;
    }
    month = point.day.slice(0, 7);
    last = index;
  }
  close();
  return [...years.values()].reverse();
}

export interface AllocationRow {
  id: string;
  name: string;
  minor: number;
  /** Shares of the whole portfolio, 0 to 1. */
  weight: number;
  target: number;
  /** What to add (positive) or take away to reach the target. */
  tradeMinor: number;
  outOfRange: boolean;
}

export interface AllocationReport {
  rows: AllocationRow[];
  totalMinor: number;
  missing: boolean;
}

/** One holding of the investment accounts, or their cash in one currency. */
interface InvestmentPart {
  account: Account;
  holding: Holding | null;
  currency: string;
  /** In the base currency; null without a price or an exchange rate. */
  minor: number | null;
}

/** What the investment accounts hold, with perpetual futures taken off credit:
 * the ledger has the dollars beside one less by what it is worth, which is
 * neither money owed nor a coin sold. Here those dollars are the margin that
 * is there. A perpetual future is at its market value, so the parts add up to
 * more than the accounts are worth, by just the perpetual futures. */
function investmentParts(snapshot: Snapshot): InvestmentPart[] {
  return snapshot.accounts.filter((account) => account.kind === "investment").flatMap((account) => {
    const parts: InvestmentPart[] = snapshot.holdings
      .filter((holding) => holding.accountId === account.id)
      .map((holding) => ({
        account, holding, currency: holding.currency,
        minor: holding.missingPrice || holding.missingFx ? null : holding.marketValueBaseMinor,
      }));
    for (const { currency, amountMinor } of account.balances) {
      if (amountMinor === 0) continue;
      const converted = convertMinor(amountMinor, currency, snapshot.baseCurrency, snapshot.fxRates);
      parts.push({ account, holding: null, currency, minor: converted.missing ? null : converted.minor });
    }
    const credit = parts.reduce((sum, { holding, minor }) => sum + (holding?.instrumentType === "perp" ? minor ?? 0 : 0), 0);
    if (credit === 0) return parts;
    const cash = parts.find((part) => !part.holding && part.currency === "USD" && part.minor !== null);
    const coin = parts.find((part) => part.holding?.instrumentType === "crypto" && part.holding.ticker === "USDC" && part.minor !== null);
    // Where the debt is; of a short, which has none, where the venue keeps its dollars.
    const dollars = cash && (cash.minor ?? 0) < 0 ? cash : coin ?? cash;
    if (dollars) dollars.minor = (dollars.minor ?? 0) + credit;
    else parts.push({ account, holding: null, currency: "USD", minor: credit });
    return parts;
  });
}

/** The investment portfolio by `dimension` against the book's targets. */
export function allocationReport(snapshot: Snapshot, dimension: string): AllocationReport {
  const saved = snapshot.allocationTargets;
  const targets = new Map(
    saved.dimension === dimension ? saved.targets.map((target) => [target.id, target.weightBps / 10_000]) : [],
  );
  const values = new Map<string, number>([...targets.keys()].map((id) => [id, 0]));
  const add = (id: string, minor: number) => values.set(id, (values.get(id) ?? 0) + minor);
  let missing = false;
  for (const { holding, minor } of investmentParts(snapshot)) {
    if (minor === null) missing = true;
    // No money is in a perpetual future but its margin, which is counted.
    else if (holding?.instrumentType === "perp") continue;
    else add(!holding ? "cash" : dimension === "type" ? holding.instrumentType : holding.instrumentId, minor);
  }
  const totalMinor = [...values.values()].reduce((sum, minor) => sum + minor, 0);
  const rows = [...values].map(([id, minor]): AllocationRow => {
    const weight = totalMinor > 0 ? minor / totalMinor : 0;
    const target = targets.get(id) ?? 0;
    return {
      id,
      name: allocationName(snapshot, dimension, id),
      minor,
      weight,
      target,
      tradeMinor: Math.round(target * totalMinor) - minor,
      outOfRange: targets.size > 0 && Math.abs(weight - target) > saved.toleranceBps / 10_000 + 1e-9,
    };
  });
  rows.sort((left, right) => right.target - left.target || right.minor - left.minor);
  return { rows, totalMinor, missing };
}

export function allocationName(snapshot: Snapshot, dimension: string, id: string): string {
  if (id === "cash") return t("portfolio.cash");
  if (dimension === "type") return instrumentName(id);
  return snapshot.instruments.find((item) => item.id === id)?.ticker ?? id;
}

/** What a target can be set for. Not perpetual futures: the money is in their margin. */
export const INSTRUMENT_TYPES = ["stock", "etf", "fund", "bond", "crypto", "metal_g", "metal_oz", "option", "event"];

const INSTRUMENT_LABELS: Record<string, string> = {
  stock: "reports.instrument.stock",
  etf: "reports.instrument.etf",
  fund: "reports.instrument.fund",
  crypto: "reports.instrument.crypto",
  metal_g: "reports.instrument.metal_g",
  metal_oz: "reports.instrument.metal_oz",
  option: "reports.instrument.option",
  bond: "reports.instrument.bond",
  perp: "reports.instrument.perp",
  event: "reports.instrument.event",
};

export function instrumentName(typeId: string): string {
  const key = INSTRUMENT_LABELS[typeId];
  return key ? t(key) : typeId;
}

export const SECTORS = [
  "technology", "communication", "consumer_cyclical", "consumer_defensive", "healthcare",
  "financials", "industrials", "energy", "utilities", "materials", "real_estate", "diversified",
];
export const REGIONS = ["us", "cn", "hk", "jp", "uk", "eu", "ca", "au", "sg", "emerging", "global"];

const CURRENCY_REGIONS: Record<string, string> = {
  USD: "us", CNY: "cn", HKD: "hk", JPY: "jp", GBP: "uk", EUR: "eu", CHF: "eu", CAD: "ca", AUD: "au", SGD: "sg",
};

/** Where a holding belongs: what the user chose, else for a stock or bond the
 * region it is listed in. A fund's listing says nothing about what it holds,
 * so that one stays open. An option goes with its underlying asset. */
export function instrumentClass(
  snapshot: Snapshot,
  item: Instrument,
): { sector: string; region: string } {
  const underlying = item.instrumentType === "option"
    ? snapshot.instruments.find((other) => other.id === item.underlyingInstrumentId)
    : undefined;
  if (underlying && underlying.instrumentType !== "option") return instrumentClass(snapshot, underlying);
  const listed = item.instrumentType === "stock" || item.instrumentType === "bond"
    ? CURRENCY_REGIONS[inferInstrumentCurrency(item.mic, item.instrumentType, item.currency)] ?? ""
    : "";
  return { sector: item.sector, region: item.region || listed };
}

/** The types that are neither a company's nor a country's. */
const UNCLASSED = ["crypto", "metal_g", "metal_oz", "perp", "event"];

export const EXPOSURE_LENSES = ["type", "asset", "account", "currency", "region", "sector"] as const;
export type ExposureLens = (typeof EXPOSURE_LENSES)[number];

export interface ExposureSlice {
  id: string;
  name: string;
  minor: number;
  /** Something in it has no price or exchange rate and is left out. */
  missing: boolean;
}

export interface ExposureGroup extends ExposureSlice {
  /** The assets and cash in it; an asset's id is its instrument's. */
  parts: ExposureSlice[];
}

/** The investment portfolio, cash included, grouped by one property. Values
 * are absolute, so a short does not quietly cancel a long. */
export function exposureBy(snapshot: Snapshot, lens: ExposureLens): ExposureGroup[] {
  const instruments = new Map(snapshot.instruments.map((item) => [item.id, item]));
  const groups = new Map<string, ExposureGroup>();
  const add = (group: [string, string], part: [string, string], minor: number | null) => {
    const entry = groups.get(group[0]) ?? { id: group[0], name: group[1], minor: 0, missing: false, parts: [] };
    groups.set(group[0], entry);
    let slice = entry.parts.find((item) => item.id === part[0]);
    if (!slice) {
      slice = { id: part[0], name: part[1], minor: 0, missing: false };
      entry.parts.push(slice);
    }
    for (const target of [entry, slice]) {
      if (minor === null) target.missing = true;
      else target.minor += Math.abs(minor);
    }
  };
  const classed = (kind: "region" | "sector", id: string): [string, string] =>
    id ? [id, t(`charts.${kind}.${id}`)] : ["__open", t("charts.explorer.unclassified")];
  for (const { account, holding, currency, minor } of investmentParts(snapshot)) {
    if (!holding) {
      const group: [string, string] =
        lens === "account" ? [account.id, account.name]
        : lens === "currency" ? [currency, currency]
        : ["__cash", t("portfolio.cash")];
      add(group, [`cash:${currency}`, `${t("portfolio.cash")} · ${currency}`], minor);
      continue;
    }
    const item = instruments.get(holding.instrumentId);
    if (!item) continue;
    const group = (): [string, string] => {
      switch (lens) {
        case "type": return [holding.instrumentType, instrumentName(holding.instrumentType)];
        case "asset": return [holding.instrumentId, holding.ticker];
        case "account": return [account.id, account.name];
        case "currency": return [currency, currency || t("reports.exposure.unknownCurrency")];
        default: {
          const id = instrumentClass(snapshot, item)[lens];
          // These belong to no region or industry.
          return !id && UNCLASSED.includes(item.instrumentType)
            ? [item.instrumentType, instrumentName(item.instrumentType)]
            : classed(lens, id);
        }
      }
    };
    add(group(), [holding.instrumentId, holding.ticker], minor);
  }
  const order = (left: ExposureSlice, right: ExposureSlice) => right.minor - left.minor;
  for (const group of groups.values()) group.parts.sort(order);
  return [...groups.values()].filter((group) => group.minor !== 0 || group.missing).sort(order);
}

export interface InvestmentExposure {
  currency: string;
  scale: number;
  /** Absolute market value of holdings and investment cash. */
  grossMinor: number;
  /** Signed holdings and cash value. */
  netMinor: number;
  topOneMinor: number;
  topFiveMinor: number;
  holdingValueMinor: number;
  missingPrices: boolean;
  missingFx: boolean;
}

/** How much the investment portfolio is exposed to the market in all, and how
 * concentrated it is. */
export function investmentExposure(snapshot: Snapshot): InvestmentExposure {
  let grossMinor = 0;
  let netMinor = 0;
  let holdingValueMinor = 0;
  let missingPrices = false;
  let missingFx = false;
  const byAsset = new Map<string, number>();
  for (const { holding, minor } of investmentParts(snapshot)) {
    if (holding && (holding.missingPrice || holding.priceSource === "trade")) missingPrices = true;
    if (minor === null) {
      if (!holding?.missingPrice) missingFx = true;
      continue;
    }
    grossMinor += Math.abs(minor);
    const perp = holding?.instrumentType === "perp";
    // The parts add up to the accounts' worth without the perpetual futures.
    if (!perp) netMinor += minor;
    if (!holding) continue;
    holdingValueMinor += perp ? Math.abs(minor) : minor;
    byAsset.set(holding.instrumentId, (byAsset.get(holding.instrumentId) ?? 0) + minor);
  }
  const holdingValues = [...byAsset.values()].map(Math.abs).sort((left, right) => right - left);
  return {
    currency: snapshot.baseCurrency,
    scale: snapshot.baseScale,
    grossMinor,
    netMinor,
    topOneMinor: holdingValues[0] ?? 0,
    topFiveMinor: holdingValues.slice(0, 5).reduce((sum, value) => sum + value, 0),
    holdingValueMinor,
    missingPrices,
    missingFx,
  };
}

/** Annual return and volatility of a value over time, or `null` when it is too
 * short to say: under a quarter, or fewer than 20 steps. Steps may be calendar
 * or trading days; the volatility counts how many there are in a year. */
export function riskReturn(points: { day: string; value: number }[]): { annual: number; volatility: number } | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || points.length < 21 || !(first.value > 0)) return null;
  const days = (Date.parse(last.day) - Date.parse(first.day)) / 86_400_000;
  if (days < 90) return null;
  const steps: number[] = [];
  for (let index = 1; index < points.length; index += 1) {
    if (!(points[index].value > 0)) return null;
    steps.push(points[index].value / points[index - 1].value - 1);
  }
  const mean = steps.reduce((sum, step) => sum + step, 0) / steps.length;
  const variance = steps.reduce((sum, step) => sum + (step - mean) ** 2, 0) / (steps.length - 1);
  return {
    annual: (last.value / first.value) ** (365 / days) - 1,
    volatility: Math.sqrt(variance * steps.length * (365 / days)),
  };
}

export interface RiskMetrics {
  annual: number;
  volatility: number;
  /** Return over the risk-free rate per unit of volatility, of downside
   * volatility, and annual return per unit of the largest drawdown; NaN where
   * there is none to divide by. */
  sharpe: number;
  sortino: number;
  calmar: number;
  /** The largest fall from a peak, 0 to 1. */
  drawdown: number;
  peakOn: string;
  troughOn: string;
  /** The first day back at that peak, or empty while below it. */
  recoveredOn: string;
}

/** The risk of a value over time against a yearly `riskFree` rate, or `null`
 * where `riskReturn` is. */
export function riskMetrics(points: { day: string; value: number }[], riskFree: number): RiskMetrics | null {
  const base = riskReturn(points);
  if (!base) return null;
  const days = (Date.parse(points[points.length - 1].day) - Date.parse(points[0].day)) / 86_400_000;
  const perYear = ((points.length - 1) * 365) / days;
  const freeStep = (1 + riskFree) ** (1 / perYear) - 1;
  let shortfall = 0;
  let peak = points[0];
  let drawdown = 0;
  let peakOn = "";
  let peakValue = 0;
  let troughOn = "";
  let recoveredOn = "";
  for (let index = 1; index < points.length; index += 1) {
    const point = points[index];
    shortfall += Math.min(0, point.value / points[index - 1].value - 1 - freeStep) ** 2;
    if (point.value >= peak.value) peak = point;
    const fall = 1 - point.value / peak.value;
    if (fall > drawdown + 1e-12) {
      drawdown = fall;
      peakOn = peak.day;
      peakValue = peak.value;
      troughOn = point.day;
      recoveredOn = "";
    } else if (troughOn && !recoveredOn && point.value >= peakValue) {
      recoveredOn = point.day;
    }
  }
  const downside = Math.sqrt((shortfall / (points.length - 1)) * perYear);
  const per = (value: number, risk: number) => (risk > 0 ? value / risk : Number.NaN);
  return {
    ...base,
    sharpe: per(base.annual - riskFree, base.volatility),
    sortino: per(base.annual - riskFree, downside),
    calmar: per(base.annual, drawdown),
    drawdown,
    peakOn,
    troughOn,
    recoveredOn,
  };
}

/** Calendar bounds of a report year; `end` is exclusive. */
export function yearBounds(year: number): { start: string; end: string } {
  return { start: `${year}-01-01`, end: `${year + 1}-01-01` };
}

/** The last day net worth can be valued in `year`: the year end or today. */
export function yearEndFor(year: number, today: string): string {
  return today < `${year}-12-31` ? today : `${year}-12-31`;
}
