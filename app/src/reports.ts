// The analytics reports. Every figure is derived from the current snapshot's
// transactions, balances and holdings, never stored separately: the analytics
// tab and the ledger cannot disagree about a number.
//
// Two report conventions stay distinct. Consumption totals follow the
// income/expense convention (`excludeFromIncomeExpense`); budget actuals come
// from the ledger's budget derivation (`excludeFromBudget`). Transfers and
// trades never count as spending, and refunds/reimbursements only reduce the
// category they were linked to.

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
  { id: "consumption", label: "消费" },
  { id: "investment", label: "投资" },
  { id: "networth", label: "净资产" },
];

export const CONSUMPTION_PERIODS: { id: ConsumptionPeriod; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "month", label: "本月" },
  { id: "quarter", label: "近三月" },
  { id: "year", label: "今年" },
];

export interface PanelDefinition {
  id: string;
  title: string;
  note: string;
}

export const PANELS: Record<AnalyticsPage, PanelDefinition[]> = {
  consumption: [
    { id: "summary", title: "消费概览", note: "收支口径的支出、收入与结余" },
    { id: "category", title: "分类排行", note: "钱迹式：按分类看净支出" },
    { id: "trend", title: "月度趋势", note: "钱迹式：逐月净支出" },
    { id: "accounts", title: "账户支出", note: "Wealthfolio Spending 式：钱从哪个账户花出" },
    { id: "top", title: "大额支出", note: "Wealthfolio Spending 式：最大单笔支出" },
    { id: "budgets", title: "预算执行", note: "预算口径：不计预算的流水不进入实际支出" },
  ],
  investment: [
    { id: "overview", title: "投资总览", note: "持仓市值、投资账户现金与缺口" },
    { id: "performance", title: "绩效", note: "TWR、IRR、回撤与基准" },
    { id: "income", title: "收入", note: "股息、利息与其他投资收入" },
    { id: "holdings", title: "持仓", note: "数量、市值与未实现盈亏" },
    { id: "exposure", title: "敞口", note: "按类型、币种、账户与集中度看暴露" },
  ],
  networth: [
    { id: "trend", title: "净资产趋势", note: "逐日资产、负债与净资产" },
    { id: "attribution", title: "变动归因", note: "投资损益、FX、净流入与收支" },
    { id: "summary", title: "净资产概览", note: "资产、负债与净资产" },
    { id: "accounts", title: "账户余额", note: "按账户折算到本位币" },
    { id: "mix", title: "资产构成", note: "按账户类型拆分资产与负债" },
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
  return PANELS[page].find((panel) => panel.id === id)?.title ?? id;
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
    return { start: iso(year, month), end: iso(nextYear, nextMonth), label: "本月" };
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
      label: "近三月",
    };
  }
  if (period === "year") {
    return { start: iso(year, 1), end: iso(year + 1, 1), label: "今年" };
  }
  return { start: "", end: "9999-12-31", label: "全部" };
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
      name: transaction.categoryName || "未分类",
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

const ASSET_KIND_LABELS: Record<string, string> = {
  cash: "现金",
  bank: "银行",
  saving: "储蓄",
  investment: "投资",
  property: "房产",
  vehicle: "车辆",
  collectible: "收藏品",
  receivable: "应收",
  other: "其他",
  credit: "信用卡",
  loan: "贷款",
  payable: "应付",
};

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
      name: transaction.categoryName || "投资收入",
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
  stock: "股票",
  etf: "ETF",
  fund: "基金",
  crypto: "加密货币",
  option: "期权",
  bond: "债券",
};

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
      addSlice(typeSlices, typeId, INSTRUMENT_LABELS[typeId] ?? typeId, 0, true);
      addSlice(currencySlices, holding.currency || "?", holding.currency || "未定币种", 0, true);
      addSlice(accountSlices, account.id, account.name, 0, true);
      continue;
    }
    if (holding.missingFx) {
      missingFx = true;
      addSlice(typeSlices, typeId, INSTRUMENT_LABELS[typeId] ?? typeId, 0, true);
      addSlice(currencySlices, holding.currency || "?", holding.currency || "未定币种", 0, true);
      addSlice(accountSlices, account.id, account.name, 0, true);
      continue;
    }
    const value = holding.marketValueBaseMinor;
    grossMinor += Math.abs(value);
    netMinor += value;
    holdingValueMinor += value;
    holdingValues.push(Math.abs(value));
    addSlice(typeSlices, typeId, INSTRUMENT_LABELS[typeId] ?? typeId, value, false);
    addSlice(currencySlices, holding.currency || "?", holding.currency || "未定币种", value, false);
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

export function kindName(kind: string): string {
  return ASSET_KIND_LABELS[kind] ?? kind;
}
