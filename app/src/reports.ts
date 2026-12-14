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
import type {
  Account,
  Budget,
  FxRate,
  Snapshot,
  Transaction,
} from "wealth-native";

export type AnalyticsPage = "consumption" | "investment" | "networth";
export type ConsumptionPeriod = "all" | "month" | "quarter" | "year";

export const ANALYTICS_PAGES: { id: AnalyticsPage; label: string }[] = [
  { id: "consumption", label: "reports.page.consumption" },
  { id: "investment", label: "reports.page.investment" },
  { id: "networth", label: "reports.page.networth" },
];

export const CONSUMPTION_PERIODS: { id: ConsumptionPeriod; label: string }[] = [
  { id: "all", label: "reports.period.all" },
  { id: "month", label: "reports.period.month" },
  { id: "quarter", label: "reports.period.quarter" },
  { id: "year", label: "reports.period.year" },
];

export interface PanelDefinition {
  id: string;
  title: string;
  note: string;
}

export const PANELS: Record<AnalyticsPage, PanelDefinition[]> = {
  consumption: [
    {
      id: "summary",
      title: "reports.panel.consumption.summary.title",
      note: "reports.panel.consumption.summary.note",
    },
    {
      id: "category",
      title: "reports.panel.consumption.category.title",
      note: "reports.panel.consumption.category.note",
    },
    {
      id: "trend",
      title: "reports.panel.consumption.trend.title",
      note: "reports.panel.consumption.trend.note",
    },
    {
      id: "accounts",
      title: "reports.panel.consumption.accounts.title",
      note: "reports.panel.consumption.accounts.note",
    },
    {
      id: "top",
      title: "reports.panel.consumption.top.title",
      note: "reports.panel.consumption.top.note",
    },
    {
      id: "budgets",
      title: "reports.panel.consumption.budgets.title",
      note: "reports.panel.consumption.budgets.note",
    },
  ],
  investment: [
    {
      id: "overview",
      title: "reports.panel.investment.overview.title",
      note: "reports.panel.investment.overview.note",
    },
    {
      id: "performance",
      title: "reports.panel.investment.performance.title",
      note: "reports.panel.investment.performance.note",
    },
    {
      id: "income",
      title: "reports.panel.investment.income.title",
      note: "reports.panel.investment.income.note",
    },
    {
      id: "holdings",
      title: "reports.panel.investment.holdings.title",
      note: "reports.panel.investment.holdings.note",
    },
    {
      id: "exposure",
      title: "reports.panel.investment.exposure.title",
      note: "reports.panel.investment.exposure.note",
    },
  ],
  networth: [
    {
      id: "trend",
      title: "reports.panel.networth.trend.title",
      note: "reports.panel.networth.trend.note",
    },
    {
      id: "attribution",
      title: "reports.panel.networth.attribution.title",
      note: "reports.panel.networth.attribution.note",
    },
    {
      id: "summary",
      title: "reports.panel.networth.summary.title",
      note: "reports.panel.networth.summary.note",
    },
    {
      id: "accounts",
      title: "reports.panel.networth.accounts.title",
      note: "reports.panel.networth.accounts.note",
    },
    {
      id: "mix",
      title: "reports.panel.networth.mix.title",
      note: "reports.panel.networth.mix.note",
    },
  ],
};

export type PanelLayout = Record<AnalyticsPage, string[]>;

export const DEFAULT_LAYOUT: PanelLayout = {
  consumption: PANELS.consumption.map((panel) => panel.id),
  investment: PANELS.investment.map((panel) => panel.id),
  networth: PANELS.networth.map((panel) => panel.id),
};

/** Rebuilds a stored layout, dropping unknown ids and duplicate panels. An
 * empty page array is respected: the user may hide every panel. */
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
  if (from === to) return { minor: amount, missing: false };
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

/** Calendar bounds of a report period. `end` is exclusive. */
export function periodBounds(period: ConsumptionPeriod, today: string): PeriodBounds {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const iso = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}-01`;
  if (period === "month") {
    const nextYear = month === 12 ? year + 1 : year;
    const nextMonth = month === 12 ? 1 : month + 1;
    return {
      start: iso(year, month),
      end: iso(nextYear, nextMonth),
      label: t("reports.period.month"),
    };
  }
  if (period === "quarter") {
    const startMonth = month - 2;
    const startYear = startMonth < 1 ? year - 1 : year;
    const normalized = startMonth < 1 ? startMonth + 12 : startMonth;
    const nextYear = month === 12 ? year + 1 : year;
    const nextMonth = month === 12 ? 1 : month + 1;
    return {
      start: iso(startYear, normalized),
      end: iso(nextYear, nextMonth),
      label: t("reports.period.quarter"),
    };
  }
  if (period === "year") {
    return {
      start: iso(year, 1),
      end: iso(year + 1, 1),
      label: t("reports.period.year"),
    };
  }
  return { start: "", end: "9999-12-31", label: t("reports.period.all") };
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
    const category = categoryMap.get(transaction.categoryId) ?? {
      id: transaction.categoryId,
      name: transaction.categoryName || t("reports.consumption.uncategorized"),
      minor: 0,
      missingFx: false,
    };
    category.minor += row.baseMinor;
    categoryMap.set(transaction.categoryId, category);
    const month = transaction.occurredOn.slice(0, 7);
    monthMap.set(month, (monthMap.get(month) ?? 0) + row.baseMinor);
    const account = accountMap.get(transaction.accountId) ?? {
      id: transaction.accountId,
      name: transaction.accountName || transaction.accountId,
      minor: 0,
      missingFx: false,
    };
    account.minor += row.baseMinor;
    accountMap.set(transaction.accountId, account);
  }

  let incomeMinor = 0;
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
    accounts: [...accountMap.values()]
      .filter((account) => account.minor !== 0)
      .sort((left, right) => right.minor - left.minor),
    top,
    count: rows.length,
    missingFx,
  };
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

export function investmentSummary(snapshot: Snapshot): InvestmentSummary {
  const investmentAccounts = new Set(
    snapshot.accounts.filter((account) => account.kind === "investment").map((account) => account.id),
  );
  let holdingsMinor = 0;
  let missingPrices = false;
  let missingFx = false;
  let holdingCount = 0;
  for (const holding of snapshot.holdings) {
    holdingCount += 1;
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
    add(value.account.kind, value.minor);
  }
  for (const holding of snapshot.holdings) {
    if (holding.missingPrice || holding.missingFx) continue;
    const account = snapshot.accounts.find((item) => item.id === holding.accountId);
    if (!account || !investmentAccounts.has(account.id)) continue;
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
  months: MonthIncome[];
  missingFx: boolean;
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
  const categories = new Map<string, IncomeSlice>();
  const months = new Map<string, number>();
  let totalMinor = 0;
  let count = 0;
  let missingFx = false;
  for (const transaction of snapshot.transactions) {
    if (!active(transaction) || transaction.excludeFromIncomeExpense) continue;
    if (transaction.occurredOn < start || transaction.occurredOn >= end) continue;
    if (transaction.primitive !== "income" || transaction.categoryKind !== "income") continue;
    if (!investmentAccounts.has(transaction.accountId)) continue;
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
    totalMinor += converted.minor;
    count += 1;
    const category = categories.get(transaction.categoryId) ?? {
      id: transaction.categoryId,
      name: transaction.categoryName || t("reports.income.uncategorized"),
      minor: 0,
      missingFx: false,
    };
    category.minor += converted.minor;
    categories.set(transaction.categoryId, category);
    const month = transaction.occurredOn.slice(0, 7);
    months.set(month, (months.get(month) ?? 0) + converted.minor);
  }
  return {
    currency: snapshot.baseCurrency,
    scale: snapshot.baseScale,
    totalMinor,
    count,
    categories: [...categories.values()].sort((left, right) => right.minor - left.minor),
    months: [...months.entries()]
      .map(([month, minor]) => ({ month, minor }))
      .sort((left, right) => left.month.localeCompare(right.month)),
    missingFx,
  };
}

const INSTRUMENT_LABELS: Record<string, string> = {
  stock: "reports.instrument.stock",
  etf: "reports.instrument.etf",
  fund: "reports.instrument.fund",
  crypto: "reports.instrument.crypto",
  option: "reports.instrument.option",
  bond: "reports.instrument.bond",
};

export function instrumentName(typeId: string): string {
  const key = INSTRUMENT_LABELS[typeId];
  return key ? t(key) : typeId;
}

export interface ExposureSlice {
  id: string;
  name: string;
  minor: number;
  missing: boolean;
}

export interface InvestmentExposure {
  currency: string;
  scale: number;
  /** Absolute market value of holdings and investment cash. */
  grossMinor: number;
  /** Signed holdings and cash value. */
  netMinor: number;
  byType: ExposureSlice[];
  byCurrency: ExposureSlice[];
  byAccount: ExposureSlice[];
  topOneMinor: number;
  topFiveMinor: number;
  holdingValueMinor: number;
  missingPrices: boolean;
  missingFx: boolean;
}

/** Long and short exposure by type, currency and account. Slices use absolute
 * values, so a short does not quietly cancel a long in the exposure view. */
export function investmentExposure(snapshot: Snapshot): InvestmentExposure {
  const typeSlices = new Map<string, ExposureSlice>();
  const currencySlices = new Map<string, ExposureSlice>();
  const accountSlices = new Map<string, ExposureSlice>();
  const investmentAccounts = snapshot.accounts.filter((account) => account.kind === "investment");
  const investmentIds = new Set(investmentAccounts.map((account) => account.id));
  let grossMinor = 0;
  let netMinor = 0;
  let holdingValueMinor = 0;
  let missingPrices = false;
  let missingFx = false;
  const addSlice = (map: Map<string, ExposureSlice>, id: string, name: string, minor: number, missing: boolean) => {
    const slice = map.get(id) ?? { id, name, minor: 0, missing: false };
    if (missing) slice.missing = true;
    else slice.minor += Math.abs(minor);
    map.set(id, slice);
  };
  const holdingValues: number[] = [];
  for (const holding of snapshot.holdings) {
    const account = snapshot.accounts.find((item) => item.id === holding.accountId);
    if (!account || !investmentIds.has(account.id)) continue;
    const typeId = holding.instrumentType || "other";
    if (holding.missingPrice) {
      missingPrices = true;
      addSlice(typeSlices, typeId, instrumentName(typeId), 0, true);
      addSlice(
        currencySlices,
        holding.currency || "?",
        holding.currency || t("reports.exposure.unknownCurrency"),
        0,
        true,
      );
      addSlice(accountSlices, account.id, account.name, 0, true);
      continue;
    }
    if (holding.missingFx) {
      missingFx = true;
      addSlice(typeSlices, typeId, instrumentName(typeId), 0, true);
      addSlice(
        currencySlices,
        holding.currency || "?",
        holding.currency || t("reports.exposure.unknownCurrency"),
        0,
        true,
      );
      addSlice(accountSlices, account.id, account.name, 0, true);
      continue;
    }
    const value = holding.marketValueBaseMinor;
    grossMinor += Math.abs(value);
    netMinor += value;
    holdingValueMinor += value;
    holdingValues.push(Math.abs(value));
    addSlice(typeSlices, typeId, instrumentName(typeId), value, false);
    addSlice(
      currencySlices,
      holding.currency || "?",
      holding.currency || t("reports.exposure.unknownCurrency"),
      value,
      false,
    );
    addSlice(accountSlices, account.id, account.name, value, false);
  }
  for (const account of investmentAccounts) {
    for (const balance of account.balances) {
      const converted = convertMinor(
        balance.amountMinor,
        balance.currency,
        snapshot.baseCurrency,
        snapshot.fxRates,
      );
      if (converted.missing) {
        missingFx = true;
        addSlice(currencySlices, balance.currency, balance.currency, 0, true);
        addSlice(accountSlices, account.id, account.name, 0, true);
        continue;
      }
      grossMinor += Math.abs(converted.minor);
      netMinor += converted.minor;
      addSlice(currencySlices, balance.currency, balance.currency, converted.minor, false);
      addSlice(accountSlices, account.id, account.name, converted.minor, false);
    }
  }
  holdingValues.sort((left, right) => right - left);
  return {
    currency: snapshot.baseCurrency,
    scale: snapshot.baseScale,
    grossMinor,
    netMinor,
    byType: [...typeSlices.values()].filter((slice) => slice.minor !== 0 || slice.missing).sort((left, right) => right.minor - left.minor),
    byCurrency: [...currencySlices.values()].filter((slice) => slice.minor !== 0 || slice.missing).sort((left, right) => right.minor - left.minor),
    byAccount: [...accountSlices.values()].filter((slice) => slice.minor !== 0 || slice.missing).sort((left, right) => right.minor - left.minor),
    topOneMinor: holdingValues[0] ?? 0,
    topFiveMinor: holdingValues.slice(0, 5).reduce((sum, value) => sum + value, 0),
    holdingValueMinor,
    missingPrices,
    missingFx,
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
