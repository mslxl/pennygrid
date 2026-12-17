// The analytics screen: consumption, investment and net-worth subpages. Every
// panel is a view over the current snapshot, so the numbers are the ledger's
// own; only the panel order and visibility are saved, per device.

import { Clipboard, effect, Scroll, Share, signal, Text, token, View } from "nsh";
import type { JSX } from "nsh";
import { DatePicker, Input } from "nsh/base";
import { t } from "nsh/i18n";
import { secureGet, secureSet } from "./security";
import type { Holding, NetWorthPoint, NetWorthReport } from "wealth-native";
import {
  ANALYTICS_PAGES,
  customPeriod,
  LAST_UNITS,
  parsePeriods,
  periodLabel,
  THIS_UNITS,
  type PeriodUnit,
  PANELS,
  accountValues,
  assetMix,
  budgetsMissingFx,
  consumptionBetween,
  consumptionReport,
  DEFAULT_LAYOUT,
  investmentExposure,
  investmentIncomeReport,
  investmentSummary,
  parseLayout,
  periodBounds,
  yearBounds,
  yearEndFor,
  type AnalyticsPage,
  type ConsumptionPeriod,
  type ExposureSlice,
  type PanelLayout,
} from "./reports";
import { kindLabel, money, netWorthReport, shown, today } from "./state";
import { Button, Card, Chip, SectionLabel } from "./ui";

const LAYOUT_KEY = "wealth.analytics.panels";
const PERIODS_KEY = "wealth.analytics.periods";
const QUANTITY_SCALE = 8;

export const page = signal<AnalyticsPage>("consumption");
export const period = signal<ConsumptionPeriod>("all");
const investmentPeriod = signal<ConsumptionPeriod>("all");
const nwPeriod = signal<"6m" | "1y" | "all">("1y");
const nwReport = signal<NetWorthReport | null>(null);
const nwError = signal<string | null>(null);
export const reportOpen = signal(false);
const reportYear = signal(Number(today().slice(0, 4)));
const reportTemplate = signal<ShareTemplate>("annual");
const reportMessage = signal<string | null>(null);
const savedLayout = signal<PanelLayout | null>(null);
const savedPeriods = signal<ConsumptionPeriod[] | null>(null);

/** The period presets this device offers, in the user's order. */
export function periodList(): ConsumptionPeriod[] {
  return savedPeriods() ?? parsePeriods(null);
}

function savePeriods(next: ConsumptionPeriod[]) {
  savedPeriods.set(next);
  void secureSet(PERIODS_KEY, JSON.stringify(next));
}

type ShareTemplate = "annual" | "monthly" | "daily" | "networth" | "investment";

const SHARE_TEMPLATES: { id: ShareTemplate; label: string }[] = [
  { id: "annual", label: "analytics.template.annual" },
  { id: "monthly", label: "analytics.template.monthly" },
  { id: "daily", label: "analytics.template.daily" },
  { id: "networth", label: "analytics.template.networth" },
  { id: "investment", label: "analytics.template.investment" },
];

function panelTitleKey(page: AnalyticsPage, id: string): string {
  return `analytics.panels.${page}.${id}.title`;
}

function panelNoteKey(page: AnalyticsPage, id: string): string {
  return `analytics.panels.${page}.${id}.note`;
}

function performanceStatusKey(
  missingPrices: boolean,
  missingFx: boolean,
  estimatedFx: boolean,
): string {
  if (missingPrices && missingFx && estimatedFx) return "analytics.performance.incompletePricesFxEstimated";
  if (missingPrices && missingFx) return "analytics.performance.incompletePricesFx";
  if (missingPrices && estimatedFx) return "analytics.performance.incompletePricesEstimated";
  if (missingFx && estimatedFx) return "analytics.performance.incompleteFxEstimated";
  if (missingPrices) return "analytics.performance.incompletePrices";
  if (missingFx) return "analytics.performance.incompleteFx";
  if (estimatedFx) return "analytics.performance.incompleteEstimated";
  return "analytics.performance.incomplete";
}

function holdingStatusKey(missingPrice: boolean, missingFx: boolean): string {
  if (missingPrice && missingFx) return "analytics.holding.incompletePriceFx";
  if (missingPrice) return "analytics.holding.incompletePrice";
  if (missingFx) return "analytics.holding.incompleteFx";
  return "analytics.holding.incomplete";
}

function accountLineKey(archived: boolean, missingFx: boolean): string {
  if (archived && missingFx) return "analytics.networth.accountLineArchivedMissingFx";
  if (archived) return "analytics.networth.accountLineArchived";
  if (missingFx) return "analytics.networth.accountLineMissingFx";
  return "analytics.networth.accountLine";
}

function shiftDays(day: string, delta: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function shiftMonths(day: string, delta: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 10);
}

function netWorthBounds(): { from: string; to: string } {
  const end = today();
  if (nwPeriod() === "all") return { from: "2000-01-01", to: end };
  return { from: shiftDays(end, nwPeriod() === "1y" ? -365 : -183), to: end };
}

let layoutLoaded = false;

/** Loads the saved panel layout once, after the app lock is cleared. */
export async function loadAnalyticsLayout(): Promise<void> {
  if (layoutLoaded) return;
  layoutLoaded = true;
  try {
    const raw = await secureGet(LAYOUT_KEY);
    if (savedLayout() === null) savedLayout.set(parseLayout(raw));
  } catch {
    if (savedLayout() === null) savedLayout.set(DEFAULT_LAYOUT);
  }
  try {
    const raw = await secureGet(PERIODS_KEY);
    if (savedPeriods() === null) savedPeriods.set(parsePeriods(raw));
  } catch {
    if (savedPeriods() === null) savedPeriods.set(parsePeriods(null));
  }
}

export function layout(): PanelLayout {
  return savedLayout() ?? DEFAULT_LAYOUT;
}

function saveLayout(next: PanelLayout) {
  savedLayout.set(next);
  void secureSet(LAYOUT_KEY, JSON.stringify(next));
}

function movePanel(target: AnalyticsPage, id: string, delta: number) {
  const current = layout()[target];
  const index = current.indexOf(id);
  const next = index + delta;
  if (index < 0 || next < 0 || next >= current.length) return;
  const ordered = [...current];
  ordered.splice(index, 1);
  ordered.splice(next, 0, id);
  saveLayout({ ...layout(), [target]: ordered });
}

function removePanel(target: AnalyticsPage, id: string) {
  saveLayout({
    ...layout(),
    [target]: layout()[target].filter((panel) => panel !== id),
  });
}

function addPanel(target: AnalyticsPage, id: string) {
  saveLayout({ ...layout(), [target]: [...layout()[target], id] });
}

function quantityText(scaled: number): string {
  const sign = scaled < 0 ? "-" : "";
  const abs = Math.abs(scaled);
  const whole = Math.floor(abs / 10 ** QUANTITY_SCALE);
  const fraction = String(abs % 10 ** QUANTITY_SCALE).padStart(QUANTITY_SCALE, "0");
  const trimmed = fraction.replace(/0+$/, "");
  return trimmed ? `${sign}${whole}.${trimmed}` : `${sign}${whole}`;
}

function percent(value: number): string {
  if (!Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 10) return `${(value * 100).toFixed(0)}%`;
  return `${(value * 100).toFixed(2)}%`;
}

function budgetScopeLabel(scope: string): string {
  if (scope === "category") return t("analytics.budget.scope.category");
  if (scope === "group") return t("analytics.budget.scope.group");
  return t("analytics.budget.scope.total");
}

function budgetStateLabel(state: string): string {
  if (state === "over") return t("analytics.budget.state.over");
  if (state === "warning") return t("analytics.budget.state.warning");
  return t("analytics.budget.state.normal");
}

function reportYears(): number[] {
  const current = Number(today().slice(0, 4));
  const years = new Set<number>([current]);
  for (const transaction of shown().transactions) {
    const year = Number(transaction.occurredOn.slice(0, 4));
    if (Number.isFinite(year) && year > 0) years.add(year);
  }
  return [...years].sort((left, right) => right - left).slice(0, 8);
}

function yearTransactions(): { day: string }[] {
  const bounds = yearBounds(reportYear());
  return shown()
    .transactions.filter(
      (transaction) =>
        transaction.status === "posted" &&
        transaction.reversedBy === "" &&
        transaction.occurredOn >= bounds.start &&
        transaction.occurredOn < bounds.end,
    )
    .map((transaction) => ({ day: transaction.occurredOn }));
}

function latestActivityDay(): string {
  const days = yearTransactions().map((entry) => entry.day);
  return days.length > 0 ? days.reduce((latest, day) => (day > latest ? day : latest)) : "";
}

function monthEnd(day: string): string {
  const start = `${day.slice(0, 7)}-01`;
  const next = shiftMonths(start, 1);
  return next;
}

function templateText(template: ShareTemplate): string {
  const snapshot = shown();
  const scale = snapshot.baseScale;
  const currency = snapshot.baseCurrency;
  const amount = (minor: number) => money(minor, scale, currency);
  const year = reportYear();
  const bounds = yearBounds(year);
  const annual = () => consumptionBetween(snapshot, bounds.start, bounds.end);
  const annualNw = annualReport();
  switch (template) {
    case "monthly": {
      const day = latestActivityDay();
      if (!day) return t("analytics.report.monthly.empty", { year });
      const month = day.slice(0, 7);
      const report = consumptionBetween(snapshot, `${month}-01`, nextMonthStart(month));
      const top = report.categories[0];
      const rate = report.incomeMinor > 0
        ? `${Math.round(((report.incomeMinor - report.expenseMinor) / report.incomeMinor) * 100)}%`
        : "—";
      const lines = [
        t("analytics.report.monthly.title", { month }),
        t("analytics.report.monthly.income", { amount: amount(report.incomeMinor) }),
        t("analytics.report.monthly.expense", { amount: amount(report.expenseMinor) }),
        t("analytics.report.monthly.net", { amount: amount(report.netMinor), rate }),
        top
          ? t("analytics.report.monthly.topCategory", { name: top.name, amount: amount(top.minor) })
          : t("analytics.report.monthly.noCategory"),
      ];
      if (report.missingFx) lines.push(t("analytics.report.shareMissingFx"));
      return lines.join("\n");
    }
    case "daily": {
      const day = latestActivityDay();
      if (!day) return t("analytics.report.daily.empty", { year });
      const report = consumptionBetween(snapshot, day, shiftDays(day, 1));
      const top = report.categories[0];
      const lines = [
        t("analytics.report.daily.title", { day }),
        t("analytics.report.daily.expenseIncome", {
          expense: amount(report.expenseMinor),
          income: amount(report.incomeMinor),
        }),
        top
          ? t("analytics.report.daily.topCategory", { name: top.name, amount: amount(top.minor) })
          : t("analytics.report.daily.noCategory"),
      ];
      if (report.missingFx) lines.push(t("analytics.report.shareMissingFx"));
      return lines.join("\n");
    }
    case "networth": {
      const report = annualNw;
      if (!report) return t("analytics.report.networth.unavailable", { year });
      const attribution = report.attribution;
      const lines = [
        t("analytics.report.networth.title", { year }),
        t("analytics.report.networth.netWorth", { amount: amount(attribution.endMinor) }),
        t("analytics.report.networth.yearChange", { amount: amount(attribution.changeMinor) }),
        t("analytics.report.networth.pnlFx", {
          pnl: amount(attribution.investmentPnlMinor),
          fx: amount(attribution.fxMinor),
        }),
        t("analytics.report.networth.flowOther", {
          flow: amount(attribution.netFlowMinor),
          other: amount(attribution.otherMinor),
        }),
      ];
      if (report.missingFx) lines.push(t("analytics.report.networth.missingFx"));
      if (report.missingPrices) lines.push(t("analytics.report.networth.missingPrices"));
      return lines.join("\n");
    }
    case "investment": {
      const report = annualNw;
      const income = investmentIncomeReport(snapshot, bounds.start, bounds.end);
      const summary = investmentSummary(snapshot);
      const pnl = report ? report.attribution.investmentPnlMinor : 0;
      const lines = [
        t("analytics.report.investment.title", { year }),
        t("analytics.report.investment.holdingsCash", {
          holdings: amount(summary.holdingsMinor),
          cash: amount(summary.cashMinor),
        }),
        t("analytics.report.investment.pnl", { amount: amount(pnl) }),
        t("analytics.report.investment.income", { amount: amount(income.totalMinor) }),
      ];
      if (snapshot.performance.length === 0) {
        lines.push(t("analytics.report.investment.noPerformance"));
      }
      for (const row of snapshot.performance) {
        lines.push(
          row.hasBenchmark
            ? t("analytics.report.investment.performanceBenchmark", {
                account: row.accountName,
                twr: percent(row.twr),
                benchmark: percent(row.benchmarkReturn),
              })
            : t("analytics.report.investment.performance", {
                account: row.accountName,
                twr: percent(row.twr),
              }),
        );
      }
      if (summary.missingPrices) lines.push(t("analytics.report.investment.missingPrices"));
      if (summary.missingFx || income.missingFx) {
        lines.push(t("analytics.report.shareMissingFx"));
      }
      return lines.join("\n");
    }
    case "annual":
    default: {
      const report = annual();
      const top = report.categories[0];
      const largest = report.top[0];
      const txCount = yearTransactions().length;
      const rate = report.incomeMinor > 0
        ? `${Math.round(((report.incomeMinor - report.expenseMinor) / report.incomeMinor) * 100)}%`
        : "—";
      const lines = [
        year === Number(today().slice(0, 4))
          ? t("analytics.report.annual.titleYtd", { year })
          : t("analytics.report.annual.title", { year }),
        t("analytics.report.annual.totals", {
          income: amount(report.incomeMinor),
          expense: amount(report.expenseMinor),
          net: amount(report.netMinor),
        }),
        t("analytics.report.annual.savings", { rate, count: txCount }),
        top
          ? t("analytics.report.annual.topCategory", { name: top.name, amount: amount(top.minor) })
          : t("analytics.report.annual.noCategory"),
        largest
          ? t("analytics.report.annual.largest", {
              name: largest.transaction.description || largest.transaction.categoryName,
              amount: amount(largest.baseMinor),
            })
          : t("analytics.report.annual.noLargest"),
      ];
      if (annualNw) {
        lines.push(
          t("analytics.report.annual.netWorthChange", {
            start: amount(annualNw.attribution.startMinor),
            end: amount(annualNw.attribution.endMinor),
            change: amount(annualNw.attribution.changeMinor),
          }),
        );
        lines.push(
          t("analytics.report.annual.pnl", {
            pnl: amount(annualNw.attribution.investmentPnlMinor),
            fx: amount(annualNw.attribution.fxMinor),
            flow: amount(annualNw.attribution.netFlowMinor),
          }),
        );
      }
      if (report.missingFx || (annualNw?.missingFx ?? false)) {
        lines.push(t("analytics.report.shareMissingFx"));
      }
      if (annualNw?.missingPrices ?? false) {
        lines.push(t("analytics.report.annual.missingPrices"));
      }
      return lines.join("\n");
    }
  }
}

function nextMonthStart(month: string): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 7) + "-01";
}

const annualReport = signal<NetWorthReport | null>(null);

async function shareCurrentReport() {
  const text = templateText(reportTemplate());
  try {
    if (await Share.available()) {
      await Share.show({ title: t("analytics.report.shareTitle", { year: reportYear() }), text });
      reportMessage.set(t("analytics.report.message.shared"));
    } else {
      await Clipboard.writeText(text);
      reportMessage.set(t("analytics.report.message.unsupported"));
    }
  } catch (reason) {
    reportMessage.set(String(reason).replace(/^Error: /, ""));
  }
}

async function copyCurrentReport() {
  try {
    await Clipboard.writeText(templateText(reportTemplate()));
    reportMessage.set(t("analytics.report.message.copied"));
  } catch (reason) {
    reportMessage.set(String(reason).replace(/^Error: /, ""));
  }
}

function Stat(props: { label: string; value: string; testID: string; accent?: string }) {
  return (
    <View class="min-w-32 flex-1 gap-1">
      <Text class="text-xs font-medium tracking-wider text-muted-foreground">{props.label}</Text>
      <Text testID={props.testID} class="text-xl font-semibold text-foreground" style={{ color: props.accent }}>
        {props.value}
      </Text>
    </View>
  );
}

function PanelButton(props: {
  label: string;
  testID: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      disabled={props.disabled}
      onPress={props.onPress}
      class="items-center justify-center rounded-md border border-border px-2 py-1 active:opacity-70"
      classList={{ "opacity-30": props.disabled }}
    >
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
    </View>
  );
}

function Panel(props: { page: AnalyticsPage; id: string; children?: JSX.Element }) {
  const index = () => layout()[props.page].indexOf(props.id);
  const count = () => layout()[props.page].length;
  const definition = PANELS[props.page].find((panel) => panel.id === props.id);
  return (
    <Card testID={`panel-${props.page}-${props.id}`} class="gap-3">
      <View class="flex-row items-start justify-between gap-2">
        <View class="flex-1 gap-0.5">
          <Text class="text-sm font-semibold text-foreground">
            {definition ? t(panelTitleKey(props.page, props.id)) : props.id}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {definition ? t(panelNoteKey(props.page, props.id)) : ""}
          </Text>
        </View>
        <View class="flex-row gap-1">
          <PanelButton
            label="↑"
            testID={`panel-up-${props.page}-${props.id}`}
            disabled={index() <= 0}
            onPress={() => movePanel(props.page, props.id, -1)}
          />
          <PanelButton
            label="↓"
            testID={`panel-down-${props.page}-${props.id}`}
            disabled={index() < 0 || index() >= count() - 1}
            onPress={() => movePanel(props.page, props.id, 1)}
          />
          <PanelButton
            label={t("analytics.panel.remove")}
            testID={`panel-remove-${props.page}-${props.id}`}
            onPress={() => removePanel(props.page, props.id)}
          />
        </View>
      </View>
      {props.children}
    </Card>
  );
}

export function PanelManager(props: { page: AnalyticsPage }) {
  const hidden = () => PANELS[props.page].filter((panel) => !layout()[props.page].includes(panel.id));
  return (
    <Card testID={`panel-manager-${props.page}`} class="gap-3">
      <SectionLabel>{t("analytics.panel.add")}</SectionLabel>
      <If
        when={hidden().length > 0}
        else={<Text class="text-xs text-muted-foreground">{t("analytics.panel.allShown")}</Text>}
      >
        <View class="flex-row flex-wrap gap-2">
          <Each of={hidden()} key={(panel) => panel.id}>
            {(panel) => (
              <Chip
                label={t("analytics.panel.addChip", {
                  title: t(panelTitleKey(props.page, panel().id)),
                })}
                selected={false}
                testID={`panel-add-${props.page}-${panel().id}`}
                onPress={() => addPanel(props.page, panel().id)}
              />
            )}
          </Each>
        </View>
      </If>
    </Card>
  );
}

function CategoryRank() {
  const report = () => consumptionReport(shown(), period(), today());
  return (
    <View class="gap-2">
      <If
        when={report().categories.length > 0}
        else={<Text class="text-sm text-muted-foreground">{t("analytics.consumption.empty")}</Text>}
      >
        <Each of={report().categories} key={(category) => category.id}>
          {(category) => {
            const width = (): `${number}%` => {
              const total = report().expenseMinor;
              if (total <= 0) return "0%";
              return `${Math.max(0, Math.min(100, (category().minor / total) * 100))}%`;
            };
            return (
              <View testID={`analytics-category-${category().id}`} class="gap-1">
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-sm text-foreground">{category().name}</Text>
                  <Text class="text-sm font-medium text-foreground">
                    {money(category().minor, report().scale, report().currency)}
                  </Text>
                </View>
                <View class="h-1.5 overflow-hidden rounded-full bg-muted">
                  <View class="h-1.5 rounded-full bg-primary" style={{ width: width() }} />
                </View>
              </View>
            );
          }}
        </Each>
      </If>
    </View>
  );
}

function MonthlyTrend() {
  const report = () => consumptionReport(shown(), period(), today());
  const max = () => Math.max(0, ...report().months.map((month) => Math.abs(month.minor)));
  return (
    <View class="gap-2">
      <If
        when={report().months.length > 0}
        else={<Text class="text-sm text-muted-foreground">{t("analytics.consumption.empty")}</Text>}
      >
        <Each of={report().months.slice(-6)} key={(month) => month.month}>
          {(month) => {
            const width = (): `${number}%` => {
              if (max() <= 0) return "0%";
              return `${Math.max(0, Math.min(100, (Math.abs(month().minor) / max()) * 100))}%`;
            };
            return (
              <View testID={`analytics-month-${month().month}`} class="gap-1">
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-xs text-muted-foreground">{month().month}</Text>
                  <Text
                    class="text-xs font-medium"
                    classList={{ "text-foreground": month().minor >= 0, "text-up": month().minor < 0 }}
                  >
                    {money(month().minor, report().scale, report().currency)}
                  </Text>
                </View>
                <View class="h-1 overflow-hidden rounded-full bg-muted">
                  <View class="h-1 rounded-full bg-primary" style={{ width: width() }} />
                </View>
              </View>
            );
          }}
        </Each>
      </If>
    </View>
  );
}

function BudgetUsage() {
  const budgets = () => shown().budgets;
  return (
    <View class="gap-3">
      <If
        when={budgets().length > 0}
        else={<Text class="text-sm text-muted-foreground">{t("analytics.budget.empty")}</Text>}
      >
        <Each of={budgets()} key={(budget) => budget.id}>
          {(budget) => (
            <View testID={`analytics-budget-${budget().id}`} class="gap-1 border-b border-border py-2 last:border-b-0">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-sm font-medium text-foreground">
                  {`${budget().name} · ${budget().periodKey}`}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {`${money(budget().totalActualMinor, budget().scale, budget().currency)} / ${money(
                    budget().totalBudgetMinor,
                    budget().scale,
                    budget().currency,
                  )}`}
                </Text>
              </View>
              <Each of={budget().targets} key={(target) => `${target.scope}:${target.targetId}`}>
                {(target) => (
                  <View class="flex-row flex-wrap items-center justify-between gap-2">
                    <Text class="flex-1 text-xs text-muted-foreground">
                      {target().missingFx
                        ? t("analytics.budget.targetMissingFx", {
                            scope: budgetScopeLabel(target().scope),
                            name: target().name,
                          })
                        : t("analytics.budget.target", {
                            scope: budgetScopeLabel(target().scope),
                            name: target().name,
                          })}
                    </Text>
                    <Text class="text-xs text-foreground">
                      {t("analytics.budget.progress", {
                        actual: money(target().actualMinor, budget().scale, budget().currency),
                        budget: money(
                          target().amountMinor + target().carryMinor,
                          budget().scale,
                          budget().currency,
                        ),
                        percent: target().usedPercent,
                        state: budgetStateLabel(target().state),
                      })}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          )}
        </Each>
      </If>
      <If when={budgetsMissingFx(budgets())}>
        <Text testID="analytics-budget-missing-fx" class="text-xs text-down">
          {t("analytics.budget.missingFx")}
        </Text>
      </If>
    </View>
  );
}

/** The saved presets as chips, then a date-range picker for a one-off range. */
export function PeriodChooser(props: {
  value: ConsumptionPeriod;
  onChange: (period: ConsumptionPeriod) => void;
  testPrefix: string;
}) {
  const custom = () => props.value.startsWith("custom:");
  const range = (): [string, string] | null => {
    const parts = props.value.split(":");
    return custom() ? [parts[1], parts[2]] : null;
  };
  return (
    <View class="flex-row flex-wrap items-center gap-2">
      <Each of={periodList()} key={(id) => id}>
        {(id) => (
          <Chip
            label={periodLabel(id())}
            selected={props.value === id()}
            testID={`${props.testPrefix}-${id()}`}
            onPress={() => props.onChange(id())}
          />
        )}
      </Each>
      <DatePicker
        range
        testID={`${props.testPrefix}-custom`}
        accessibilityLabel={t("analytics.period.custom")}
        value={range()}
        onChange={(event) => {
          const value = event.value;
          if (!Array.isArray(value) || !value[0] || !value[1]) return;
          const next = customPeriod(value[0].slice(0, 10), value[1].slice(0, 10));
          if (next) props.onChange(next);
        }}
        class="rounded-full border px-3 py-1.5"
        classList={{ "border-primary bg-muted": custom(), "border-input": !custom() }}
      />
    </View>
  );
}

const newPeriodKind = signal<"this" | "last">("this");
const newPeriodUnit = signal<PeriodUnit>("week");
const newPeriodCount = signal("7");

/** Settings: add, remove and reorder the period presets. */
export function PeriodSettings() {
  const list = () => periodList();
  const move = (index: number, delta: number) => {
    const next = [...list()];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    savePeriods(next);
  };
  const units = () => (newPeriodKind() === "this" ? THIS_UNITS : LAST_UNITS);
  const candidate = () => {
    const count = Number(newPeriodCount());
    if (newPeriodKind() === "this") return `this-${newPeriodUnit()}`;
    return Number.isInteger(count) && count >= 1 && count <= 999 ? `last-${count}-${newPeriodUnit()}` : null;
  };
  const canAdd = () => {
    const next = candidate();
    return next !== null && units().includes(newPeriodUnit()) && !list().includes(next);
  };
  return (
    <View class="gap-5">
      <View testID="period-settings-list" class="rounded-(--radius) border border-border bg-card px-4">
        <Each of={list()} key={(id) => id}>
          {(id, index) => (
            <View class="flex-row items-center gap-2 border-b border-border py-2.5">
              <Text class="flex-1 text-sm text-foreground">{periodLabel(id())}</Text>
              <Button label="↑" variant="quiet" testID={`period-up-${id()}`} disabled={index() === 0} onPress={() => move(index(), -1)} />
              <Button label="↓" variant="quiet" testID={`period-down-${id()}`} disabled={index() === list().length - 1} onPress={() => move(index(), 1)} />
              <Button
                label={t("analytics.period.remove")}
                variant="quiet"
                testID={`period-remove-${id()}`}
                disabled={list().length === 1}
                onPress={() => savePeriods(list().filter((item) => item !== id()))}
              />
            </View>
          )}
        </Each>
      </View>
      <View class="gap-3">
        <Text class="text-sm font-semibold text-foreground">{t("analytics.period.add")}</Text>
        <View class="flex-row gap-2">
          <Chip label={t("analytics.period.kindThis")} selected={newPeriodKind() === "this"} testID="period-kind-this" onPress={() => { newPeriodKind.set("this"); newPeriodUnit.set("week"); }} />
          <Chip label={t("analytics.period.kindLast")} selected={newPeriodKind() === "last"} testID="period-kind-last" onPress={() => { newPeriodKind.set("last"); newPeriodUnit.set("day"); }} />
        </View>
        <View class="flex-row flex-wrap items-center gap-2">
          <If when={newPeriodKind() === "last"}>
            <Input
              testID="period-count"
              value={newPeriodCount()}
              onChange={(event) => newPeriodCount.set(event.value)}
              class="w-16 rounded-(--radius) border border-input bg-background px-3 py-1.5 text-sm text-foreground"
            />
          </If>
          <Each of={units()} key={(unit) => unit}>
            {(unit) => (
              <Chip
                label={t(`analytics.period.unit.${unit()}`)}
                selected={newPeriodUnit() === unit()}
                testID={`period-unit-${unit()}`}
                onPress={() => newPeriodUnit.set(unit())}
              />
            )}
          </Each>
        </View>
        <Button
          label={candidate() && canAdd() ? `${t("analytics.period.add")}「${periodLabel(candidate()!)}」` : t("analytics.period.add")}
          testID="period-add"
          disabled={!canAdd()}
          onPress={() => {
            const next = candidate();
            if (next && canAdd()) savePeriods([...list(), next]);
          }}
        />
      </View>
    </View>
  );
}

export function ConsumptionPanel(props: { id: string }) {
  const report = () => consumptionReport(shown(), period(), today());
  switch (props.id) {
    case "summary":
      return (
        <Panel page="consumption" id={props.id}>
          <View class="flex-row flex-wrap gap-4">
            <Stat
              label={t("analytics.consumption.expense")}
              testID="analytics-expense"
              value={money(report().expenseMinor, report().scale, report().currency)}
            />
            <Stat
              label={t("analytics.consumption.income")}
              testID="analytics-income"
              value={money(report().incomeMinor, report().scale, report().currency)}
            />
            <Stat
              label={t("analytics.consumption.recovery")}
              testID="analytics-recovery"
              value={money(report().recoveryMinor, report().scale, report().currency)}
            />
            <Stat
              label={t("analytics.consumption.net")}
              testID="analytics-net"
              value={money(report().netMinor, report().scale, report().currency)}
              accent={token(report().netMinor >= 0 ? "up" : "down")}
            />
          </View>
          <If when={report().missingFx}>
            <Text testID="analytics-missing-fx" class="text-xs text-down">
              {t("analytics.consumption.missingFx")}
            </Text>
          </If>
        </Panel>
      );
    case "category":
      return (
        <Panel page="consumption" id={props.id}>
          <CategoryRank />
        </Panel>
      );
    case "trend":
      return (
        <Panel page="consumption" id={props.id}>
          <MonthlyTrend />
        </Panel>
      );
    case "accounts":
      return (
        <Panel page="consumption" id={props.id}>
          <View class="gap-2">
            <If
              when={report().accounts.length > 0}
              else={<Text class="text-sm text-muted-foreground">{t("analytics.consumption.empty")}</Text>}
            >
              <Each of={report().accounts} key={(account) => account.id}>
                {(account) => (
                  <View
                    testID={`analytics-account-spend-${account().id}`}
                    class="flex-row items-center justify-between gap-2"
                  >
                    <Text class="text-sm text-foreground">{account().name}</Text>
                    <Text class="text-sm font-medium text-foreground">
                      {money(account().minor, report().scale, report().currency)}
                    </Text>
                  </View>
                )}
              </Each>
            </If>
          </View>
        </Panel>
      );
    case "top":
      return (
        <Panel page="consumption" id={props.id}>
          <View class="gap-2">
            <If
              when={report().top.length > 0}
              else={<Text class="text-sm text-muted-foreground">{t("analytics.consumption.empty")}</Text>}
            >
              <Each of={report().top} key={(row) => row.transaction.id}>
                {(row) => (
                  <View
                    testID={`analytics-top-${row().transaction.id}`}
                    class="flex-row items-center justify-between gap-2"
                  >
                    <View class="flex-1 gap-0.5">
                      <Text class="text-sm text-foreground">
                        {row().transaction.description ||
                          row().transaction.categoryName ||
                          t("analytics.consumption.topFallback")}
                      </Text>
                      <Text class="text-xs text-muted-foreground">
                        {t("analytics.consumption.topMeta", {
                          date: row().transaction.occurredOn,
                          category:
                            row().transaction.categoryName || t("reports.consumption.uncategorized"),
                          account: row().transaction.accountName,
                        })}
                      </Text>
                    </View>
                    <Text class="text-sm font-medium text-foreground">
                      {money(row().baseMinor, report().scale, report().currency)}
                    </Text>
                  </View>
                )}
              </Each>
            </If>
          </View>
        </Panel>
      );
    case "budgets":
      return (
        <Panel page="consumption" id={props.id}>
          <BudgetUsage />
        </Panel>
      );
    default:
      return null;
  }
}

function InvestmentSummaryPanel() {
  const summary = () => investmentSummary(shown());
  return (
    <View class="gap-3">
      <View class="flex-row flex-wrap gap-4">
        <Stat
          label={t("analytics.investment.holdingsValue")}
          testID="analytics-holdings-value"
          value={money(summary().holdingsMinor, summary().scale, summary().currency)}
        />
        <Stat
          label={t("analytics.investment.cash")}
          testID="analytics-investment-cash"
          value={money(summary().cashMinor, summary().scale, summary().currency)}
        />
        <Stat
          label={t("analytics.investment.total")}
          testID="analytics-investment-total"
          value={money(summary().totalMinor, summary().scale, summary().currency)}
        />
        <Stat
          label={t("analytics.investment.holdingCount")}
          testID="analytics-holding-count"
          value={String(summary().holdingCount)}
        />
      </View>
      <If when={summary().missingPrices}>
        <Text testID="analytics-investment-missing-prices" class="text-xs text-down">
          {t("analytics.investment.missingPrices")}
        </Text>
      </If>
      <If when={summary().missingFx}>
        <Text testID="analytics-investment-missing-fx" class="text-xs text-down">
          {t("analytics.investment.missingFx")}
        </Text>
      </If>
    </View>
  );
}

function IncomePanel() {
  const bounds = () => periodBounds(investmentPeriod(), today());
  const report = () => investmentIncomeReport(shown(), bounds().start, bounds().end);
  return (
    <View class="gap-3">
      <PeriodChooser value={investmentPeriod()} onChange={(next) => investmentPeriod.set(next)} testPrefix="analytics-investment-period" />
      <View class="flex-row flex-wrap gap-4">
        <Stat
          label={t("analytics.investment.incomeLabel")}
          testID="analytics-investment-income"
          value={money(report().totalMinor, report().scale, report().currency)}
        />
        <Stat
          label={t("analytics.investment.incomeCount")}
          testID="analytics-investment-income-count"
          value={String(report().count)}
        />
      </View>
      <If
        when={report().categories.length > 0}
        else={<Text class="text-sm text-muted-foreground">{t("analytics.investment.incomeEmpty")}</Text>}
      >
        <Each of={report().categories} key={(category) => category.id}>
          {(category) => (
            <View
              testID={`analytics-income-${category().id}`}
              class="flex-row items-center justify-between gap-2"
            >
              <Text class="text-sm text-foreground">{category().name}</Text>
              <Text class="text-sm font-medium text-foreground">
                {money(category().minor, report().scale, report().currency)}
              </Text>
            </View>
          )}
        </Each>
      </If>
      <If when={report().months.length > 0}>
        <View class="flex-row flex-wrap gap-2">
          <Each of={report().months} key={(month) => month.month}>
            {(month) => (
              <Text class="text-xs text-muted-foreground">
                {`${month().month} ${money(month().minor, report().scale, report().currency)}`}
              </Text>
            )}
          </Each>
        </View>
      </If>
      <If when={report().missingFx}>
        <Text testID="analytics-income-missing-fx" class="text-xs text-down">
          {t("analytics.investment.incomeMissingFx")}
        </Text>
      </If>
    </View>
  );
}

function ExposureRows(props: { title: string; prefix: string; slices: ExposureSlice[]; grossMinor: number }) {
  const width = (minor: number): `${number}%` => {
    if (props.grossMinor <= 0) return "0%";
    return `${Math.max(0, Math.min(100, (minor / props.grossMinor) * 100))}%`;
  };
  return (
    <View class="gap-2">
      <Text class="text-xs font-medium text-muted-foreground">{props.title}</Text>
      <Each of={props.slices} key={(slice) => slice.id}>
        {(slice) => (
          <View testID={`${props.prefix}-${slice().id}`} class="gap-1">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-sm text-foreground">
                {slice().missing
                  ? t("analytics.exposure.sliceIncomplete", { name: slice().name })
                  : slice().name}
              </Text>
              <Text class="text-sm font-medium text-foreground">
                {money(slice().minor, shown().baseScale, shown().baseCurrency)}
              </Text>
            </View>
            <View class="h-1.5 overflow-hidden rounded-full bg-muted">
              <View class="h-1.5 rounded-full bg-primary" style={{ width: width(slice().minor) }} />
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}

function ExposurePanel() {
  const exposure = () => investmentExposure(shown());
  const share = (minor: number) => {
    if (exposure().holdingValueMinor <= 0) return "—";
    return percent(minor / exposure().holdingValueMinor);
  };
  return (
    <View class="gap-3">
      <View class="flex-row flex-wrap gap-4">
        <Stat
          label={t("analytics.exposure.gross")}
          testID="analytics-exposure-gross"
          value={money(exposure().grossMinor, exposure().scale, exposure().currency)}
        />
        <Stat
          label={t("analytics.exposure.net")}
          testID="analytics-exposure-net"
          value={money(exposure().netMinor, exposure().scale, exposure().currency)}
        />
        <Stat
          label={t("analytics.exposure.top1")}
          testID="analytics-exposure-top1"
          value={share(exposure().topOneMinor)}
        />
        <Stat
          label={t("analytics.exposure.top5")}
          testID="analytics-exposure-top5"
          value={share(exposure().topFiveMinor)}
        />
      </View>
      <ExposureRows
        title={t("analytics.exposure.byType")}
        prefix="analytics-exposure-type"
        slices={exposure().byType}
        grossMinor={exposure().grossMinor}
      />
      <ExposureRows
        title={t("analytics.exposure.byCurrency")}
        prefix="analytics-exposure-currency"
        slices={exposure().byCurrency}
        grossMinor={exposure().grossMinor}
      />
      <ExposureRows
        title={t("analytics.exposure.byAccount")}
        prefix="analytics-exposure-account"
        slices={exposure().byAccount}
        grossMinor={exposure().grossMinor}
      />
      <If when={exposure().missingPrices}>
        <Text testID="analytics-exposure-missing-prices" class="text-xs text-down">
          {t("analytics.exposure.missingPrices")}
        </Text>
      </If>
      <If when={exposure().missingFx}>
        <Text testID="analytics-exposure-missing-fx" class="text-xs text-down">
          {t("analytics.exposure.missingFx")}
        </Text>
      </If>
    </View>
  );
}

function PerformancePanel() {
  const performance = () => shown().performance;
  return (
    <View class="gap-3">
      <If
        when={performance().length > 0}
        else={<Text class="text-sm text-muted-foreground">{t("analytics.performance.empty")}</Text>}
      >
        <Each of={performance()} key={(row) => row.accountId}>
          {(row) => (
            <View testID={`analytics-performance-${row().accountId}`} class="gap-1 border-b border-border py-2 last:border-b-0">
              <Text class="text-sm font-medium text-foreground">{row().accountName}</Text>
              <Text class="text-xs text-muted-foreground">
                {t("analytics.performance.metrics", {
                  twr: percent(row().twr),
                  irr: row().hasIrr ? percent(row().irr) : "—",
                  drawdown: percent(row().maxDrawdown),
                })}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {row().hasBenchmark
                  ? t("analytics.performance.volatilityWithBenchmark", {
                      volatility: percent(row().volatility),
                      annualized: percent(row().annualizedReturn),
                      benchmarkName: row().benchmarkName || "—",
                      benchmarkReturn: percent(row().benchmarkReturn),
                      excess: percent(row().excessReturn),
                    })
                  : t("analytics.performance.volatility", {
                      volatility: percent(row().volatility),
                      annualized: percent(row().annualizedReturn),
                    })}
              </Text>
              <If when={row().partial || row().missingPrices || row().missingFx}>
                <Text class="text-xs text-down">
                  {t(performanceStatusKey(row().missingPrices, row().missingFx, row().estimatedFx))}
                </Text>
              </If>
            </View>
          )}
        </Each>
      </If>
    </View>
  );
}

function HoldingRow(props: { holding: Holding }) {
  const holding = () => props.holding;
  return (
    <View testID={`analytics-holding-${holding().instrumentId}`} class="gap-1 border-b border-border py-2 last:border-b-0">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-sm font-medium text-foreground">
          {holding().short
            ? t("analytics.holding.nameShort", { name: holding().ticker || holding().name })
            : holding().ticker || holding().name}
        </Text>
        <Text class="text-sm font-medium text-foreground">
          {money(holding().marketValueBaseMinor, shown().baseScale, shown().baseCurrency)}
        </Text>
      </View>
      <Text class="text-xs text-muted-foreground">
        {t("analytics.holding.detail", {
          quantity: quantityText(holding().quantityScaled),
          value: money(holding().marketValueMinor, holding().scale, holding().currency),
          unrealized: money(holding().unrealizedMinor, holding().scale, holding().currency),
        })}
      </Text>
      <If when={holding().missingPrice || holding().missingFx}>
        <Text class="text-xs text-down">
          {t(holdingStatusKey(holding().missingPrice, holding().missingFx))}
        </Text>
      </If>
    </View>
  );
}

function HoldingsPanel() {
  const holdings = () => shown().holdings;
  return (
    <View class="gap-2">
      <If
        when={holdings().length > 0}
        else={<Text class="text-sm text-muted-foreground">{t("analytics.holding.empty")}</Text>}
      >
        <Each of={holdings()} key={(holding) => `${holding.accountId}:${holding.instrumentId}`}>
          {(holding) => <HoldingRow holding={holding()} />}
        </Each>
      </If>
    </View>
  );
}

export function InvestmentPanel(props: { id: string }) {
  switch (props.id) {
    case "overview":
      return (
        <Panel page="investment" id={props.id}>
          <InvestmentSummaryPanel />
        </Panel>
      );
    case "performance":
      return (
        <Panel page="investment" id={props.id}>
          <PerformancePanel />
        </Panel>
      );
    case "income":
      return (
        <Panel page="investment" id={props.id}>
          <IncomePanel />
        </Panel>
      );
    case "holdings":
      return (
        <Panel page="investment" id={props.id}>
          <HoldingsPanel />
        </Panel>
      );
    case "exposure":
      return (
        <Panel page="investment" id={props.id}>
          <ExposurePanel />
        </Panel>
      );
    default:
      return null;
  }
}

function NetWorthSummaryPanel() {
  const totals = () => shown().totals;
  return (
    <View class="gap-3">
      <View class="flex-row flex-wrap gap-4">
        <Stat
          label={t("analytics.networth.assets")}
          testID="analytics-assets"
          value={money(totals().assetsMinor, totals().scale, totals().currency)}
        />
        <Stat
          label={t("analytics.networth.liabilities")}
          testID="analytics-liabilities"
          value={money(totals().liabilitiesMinor, totals().scale, totals().currency)}
        />
        <Stat
          label={t("analytics.networth.netWorth")}
          testID="analytics-networth"
          value={money(totals().netWorthMinor, totals().scale, totals().currency)}
          accent={token(totals().netWorthMinor >= 0 ? "up" : "down")}
        />
      </View>
      <If when={totals().missingFx}>
        <Text testID="analytics-networth-missing-fx" class="text-xs text-down">
          {t("analytics.networth.missingFx")}
        </Text>
      </If>
      <If when={totals().missingPrices}>
        <Text testID="analytics-networth-missing-prices" class="text-xs text-down">
          {t("analytics.networth.missingPrices")}
        </Text>
      </If>
    </View>
  );
}

function AccountBalancesPanel() {
  const values = () => accountValues(shown());
  return (
    <View class="gap-2">
      <If
        when={values().length > 0}
        else={<Text class="text-sm text-muted-foreground">{t("analytics.networth.accountsEmpty")}</Text>}
      >
        <Each of={values()} key={(value) => value.account.id}>
          {(value) => (
            <View testID={`analytics-account-${value().account.id}`} class="gap-0.5 border-b border-border py-2 last:border-b-0">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-sm text-foreground">{value().account.name}</Text>
                <Text
                  class="text-sm font-medium"
                  classList={{ "text-foreground": value().minor >= 0, "text-down": value().minor < 0 }}
                >
                  {money(value().minor, shown().baseScale, shown().baseCurrency)}
                </Text>
              </View>
              <Text class="text-xs text-muted-foreground">
                {t(accountLineKey(value().account.archived, value().missingFx), {
                  kind: kindLabel(value().account.kind),
                })}
              </Text>
            </View>
          )}
        </Each>
      </If>
    </View>
  );
}

function AssetMixPanel() {
  const slices = () => assetMix(shown());
  return (
    <View class="gap-2">
      <If
        when={slices().length > 0}
        else={<Text class="text-sm text-muted-foreground">{t("analytics.networth.mixEmpty")}</Text>}
      >
        <Each of={slices()} key={(slice) => slice.kind}>
          {(slice) => (
            <View testID={`analytics-mix-${slice().kind}`} class="gap-0.5 border-b border-border py-2 last:border-b-0">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-sm text-foreground">{kindLabel(slice().kind)}</Text>
                <Text class="text-sm font-medium text-foreground">
                  {money(slice().assetsMinor, shown().baseScale, shown().baseCurrency)}
                </Text>
              </View>
              <If when={slice().liabilitiesMinor > 0}>
                <Text class="text-xs text-muted-foreground">
                  {t("analytics.networth.liabilityLine", {
                    amount: money(slice().liabilitiesMinor, shown().baseScale, shown().baseCurrency),
                  })}
                </Text>
              </If>
            </View>
          )}
        </Each>
      </If>
    </View>
  );
}

function recentPoints(report: NetWorthReport | null): NetWorthPoint[] {
  return report ? report.points.slice(-12) : [];
}

function TrendPanel() {
  const report = () => nwReport();
  const last = () => {
    const points = report()?.points ?? [];
    return points.length > 0 ? points[points.length - 1] : null;
  };
  const first = () => {
    const points = report()?.points ?? [];
    return points.length > 0 ? points[0] : null;
  };
  const span = () => {
    const points = recentPoints(report());
    if (points.length === 0) return { min: 0, max: 0 };
    const values = points.map((point) => point.netWorthMinor);
    return { min: Math.min(...values), max: Math.max(...values) };
  };
  return (
    <View class="gap-3">
      <View class="flex-row flex-wrap gap-2">
        <Chip
          label={t("analytics.trend.period6m")}
          selected={nwPeriod() === "6m"}
          testID="analytics-nw-period-6m"
          onPress={() => nwPeriod.set("6m")}
        />
        <Chip
          label={t("analytics.trend.period1y")}
          selected={nwPeriod() === "1y"}
          testID="analytics-nw-period-1y"
          onPress={() => nwPeriod.set("1y")}
        />
        <Chip
          label={t("analytics.trend.periodAll")}
          selected={nwPeriod() === "all"}
          testID="analytics-nw-period-all"
          onPress={() => nwPeriod.set("all")}
        />
      </View>
      <If
        when={report() !== null}
        else={
          <Text testID="analytics-nw-loading" class="text-sm text-muted-foreground">
            {nwError() ?? t("analytics.trend.loading")}
          </Text>
        }
      >
        <View class="flex-row flex-wrap gap-4">
          <Stat
            label={t("analytics.trend.endNetWorth")}
            testID="analytics-nw-end"
            value={money(last()?.netWorthMinor ?? 0, report()?.scale ?? 0, report()?.currency ?? "")}
          />
          <Stat
            label={t("analytics.trend.change")}
            testID="analytics-nw-change"
            value={money(
              (last()?.netWorthMinor ?? 0) - (first()?.netWorthMinor ?? 0),
              report()?.scale ?? 0,
              report()?.currency ?? "",
            )}
          />
          <Stat
            label={t("analytics.trend.pointCount")}
            testID="analytics-nw-points"
            value={String(report()?.points.length ?? 0)}
          />
          <Stat
            label={t("analytics.trend.lastValuation")}
            testID="analytics-nw-end-on"
            value={report()?.endOn || "—"}
          />
        </View>
        <Each of={recentPoints(report())} key={(point) => point.day}>
          {(point) => {
            const width = (): `${number}%` => {
              const { min, max } = span();
              if (max <= min) return "100%";
              return `${Math.max(0, Math.min(100, ((point().netWorthMinor - min) / (max - min)) * 100))}%`;
            };
            return (
              <View testID={`analytics-nw-point-${point().day}`} class="gap-1">
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-xs text-muted-foreground">{point().day}</Text>
                  <Text class="text-xs font-medium text-foreground">
                    {money(point().netWorthMinor, report()?.scale ?? 0, report()?.currency ?? "")}
                  </Text>
                </View>
                <View class="h-1 overflow-hidden rounded-full bg-muted">
                  <View class="h-1 rounded-full bg-primary" style={{ width: width() }} />
                </View>
              </View>
            );
          }}
        </Each>
      </If>
      <If when={report()?.estimatedFx ?? false}>
        <Text testID="analytics-nw-estimated-fx" class="text-xs text-down">
          {t("analytics.trend.estimatedFx")}
        </Text>
      </If>
      <If when={report()?.missingPrices ?? false}>
        <Text testID="analytics-nw-missing-prices" class="text-xs text-down">
          {t("analytics.trend.missingPrices")}
        </Text>
      </If>
      <If when={report()?.missingFx ?? false}>
        <Text testID="analytics-nw-missing-fx" class="text-xs text-down">
          {t("analytics.trend.missingFx")}
        </Text>
      </If>
    </View>
  );
}

function AttributionPanel() {
  const report = () => nwReport();
  const attribution = () => report()?.attribution;
  const amount = (minor: number) =>
    money(minor, report()?.scale ?? shown().baseScale, report()?.currency ?? shown().baseCurrency);
  const rows = () => {
    const value = attribution();
    if (!value) return [];
    return [
      { id: "start", labelKey: "analytics.attribution.start", minor: value.startMinor },
      { id: "end", labelKey: "analytics.attribution.end", minor: value.endMinor },
      { id: "change", labelKey: "analytics.attribution.change", minor: value.changeMinor },
      { id: "assets", labelKey: "analytics.attribution.assets", minor: value.assetChangeMinor },
      { id: "liabilities", labelKey: "analytics.attribution.liabilities", minor: value.liabilityChangeMinor },
      { id: "investment", labelKey: "analytics.attribution.investment", minor: value.investmentPnlMinor },
      { id: "fx", labelKey: "analytics.attribution.fx", minor: value.fxMinor },
      { id: "flow", labelKey: "analytics.attribution.flow", minor: value.netFlowMinor },
      { id: "other", labelKey: "analytics.attribution.other", minor: value.otherMinor },
    ];
  };
  return (
    <View class="gap-3">
      <If
        when={attribution() !== undefined}
        else={<Text class="text-sm text-muted-foreground">{nwError() ?? t("analytics.attribution.loading")}</Text>}
      >
        <Each of={rows()} key={(row) => row.id}>
          {(row) => (
            <View
              testID={`analytics-attribution-${row().id}`}
              class="flex-row items-center justify-between gap-2 border-b border-border py-1.5 last:border-b-0"
            >
              <Text class="text-sm text-muted-foreground">{t(row().labelKey)}</Text>
              <Text
                class="text-sm font-medium"
                classList={{ "text-foreground": row().minor >= 0, "text-down": row().minor < 0 }}
              >
                {amount(row().minor)}
              </Text>
            </View>
          )}
        </Each>
      </If>
      <If when={report()?.missingPrices ?? false}>
        <Text testID="analytics-attribution-missing-prices" class="text-xs text-down">
          {t("analytics.attribution.missingPrices")}
        </Text>
      </If>
      <If when={report()?.missingFx ?? false}>
        <Text testID="analytics-attribution-missing-fx" class="text-xs text-down">
          {t("analytics.attribution.missingFx")}
        </Text>
      </If>
      <If when={report()?.estimatedFx ?? false}>
        <Text testID="analytics-attribution-estimated-fx" class="text-xs text-down">
          {t("analytics.attribution.estimatedFx")}
        </Text>
      </If>
    </View>
  );
}

export function NetWorthPanel(props: { id: string }) {
  switch (props.id) {
    case "trend":
      return (
        <Panel page="networth" id={props.id}>
          <TrendPanel />
        </Panel>
      );
    case "attribution":
      return (
        <Panel page="networth" id={props.id}>
          <AttributionPanel />
        </Panel>
      );
    case "summary":
      return (
        <Panel page="networth" id={props.id}>
          <NetWorthSummaryPanel />
        </Panel>
      );
    case "accounts":
      return (
        <Panel page="networth" id={props.id}>
          <AccountBalancesPanel />
        </Panel>
      );
    case "mix":
      return (
        <Panel page="networth" id={props.id}>
          <AssetMixPanel />
        </Panel>
      );
    default:
      return null;
  }
}

function templateLines(): { id: string; text: string }[] {
  return templateText(reportTemplate())
    .split("\n")
    .map((text, index) => ({ id: String(index), text }));
}

export function AnnualReport() {
  const report = () => annualReport();
  return (
    <View class="gap-4">
      <View class="flex-row items-start justify-between gap-2">
        <View class="flex-1 gap-1">
          <Text class="text-xl font-semibold text-foreground">{t("analytics.report.heading")}</Text>
          <Text class="text-sm text-muted-foreground">
            {t("analytics.report.subtitle")}
          </Text>
        </View>
        <Button
          label={t("analytics.report.back")}
          variant="ghost"
          testID="analytics-report-close"
          onPress={() => {
            reportOpen.set(false);
            reportMessage.set(null);
          }}
        />
      </View>
      <View class="gap-2">
        <SectionLabel>{t("analytics.report.year")}</SectionLabel>
        <View class="flex-row flex-wrap gap-2">
          <Each of={reportYears()} key={(year) => String(year)}>
            {(year) => (
              <Chip
                label={String(year())}
                selected={reportYear() === year()}
                testID={`analytics-report-year-${year()}`}
                onPress={() => reportYear.set(year())}
              />
            )}
          </Each>
        </View>
      </View>
      <View class="gap-2">
        <SectionLabel>{t("analytics.report.template")}</SectionLabel>
        <View class="flex-row flex-wrap gap-2">
          <Each of={SHARE_TEMPLATES} key={(template) => template.id}>
            {(template) => (
              <Chip
                label={t(template().label)}
                selected={reportTemplate() === template().id}
                testID={`analytics-report-template-${template().id}`}
                onPress={() => {
                  reportTemplate.set(template().id);
                  reportMessage.set(null);
                }}
              />
            )}
          </Each>
        </View>
      </View>
      <Card testID="analytics-report-preview" class="gap-1.5">
        <Each of={templateLines()} key={(line) => line.id}>
          {(line) => <Text class="text-sm text-foreground">{line().text}</Text>}
        </Each>
      </Card>
      <View class="flex-row flex-wrap gap-2">
        <Button
          label={t("analytics.report.share")}
          testID="analytics-report-share"
          onPress={() => void shareCurrentReport()}
        />
        <Button
          label={t("analytics.report.copy")}
          variant="ghost"
          testID="analytics-report-copy"
          onPress={() => void copyCurrentReport()}
        />
      </View>
      <If when={reportMessage() !== null}>
        <Text testID="analytics-report-message" class="text-xs text-muted-foreground">
          {reportMessage()}
        </Text>
      </If>
      <If when={reportTemplate() === "annual" && report() === null}>
        <Text testID="analytics-report-networth-loading" class="text-xs text-muted-foreground">
          {t("analytics.report.nwLoading")}
        </Text>
      </If>
      <If when={report()?.missingPrices ?? false}>
        <Text testID="analytics-report-missing-prices" class="text-xs text-down">
          {t("analytics.report.missingPrices")}
        </Text>
      </If>
      <If when={report()?.missingFx ?? false}>
        <Text testID="analytics-report-missing-fx" class="text-xs text-down">
          {t("analytics.report.missingFx")}
        </Text>
      </If>
    </View>
  );
}

/** The report effects the analytics screen needs: run once while it is mounted. */
export function analyticsEffects() {
  effect(() => {
    if (page() !== "networth" && !reportOpen()) return;
    const snapshot = shown();
    void snapshot.transactions.length;
    const bounds = netWorthBounds();
    try {
      nwReport.set(netWorthReport(bounds.from, bounds.to));
      nwError.set(null);
    } catch (reason) {
      nwReport.set(null);
      nwError.set(String(reason).replace(/^Error: /, ""));
    }
  });
  effect(() => {
    if (!reportOpen()) return;
    const snapshot = shown();
    void snapshot.transactions.length;
    const year = reportYear();
    try {
      annualReport.set(netWorthReport(`${year}-01-01`, yearEndFor(year, today())));
    } catch {
      annualReport.set(null);
    }
  });
}
