// The analytics screen: consumption, investment and net-worth subpages. Every
// panel is a view over the current snapshot, so the numbers are the ledger's
// own; only the panel order and visibility are saved, per device.

import { Clipboard, effect, locale, Scroll, Share, signal, Text, token, View } from "nsh";
import type { JSX } from "nsh";
import { DatePicker, Input } from "nsh/base";
import { t } from "nsh/i18n";
import { Arc, Bar, Cell, Grid, Line, Plot, PlotAxis, Sankey, Treemap } from "nsh/base/plot";
import { secureGet, secureSet } from "./security";
import type { Budget, Holding, NetWorthReport } from "wealth-native";
import {
  compactMoney,
  Donut,
  LegendChip,
  NetWorthChart,
  percentText,
  ReturnChart,
  SERIES,
  SERIES_FILLS,
  TooltipCard,
} from "./charts";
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
  dailySpending,
  DEFAULT_LAYOUT,
  investmentExposure,
  investmentIncomeReport,
  investmentSummary,
  parseLayout,
  serializeLayout,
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
import { categoryPath } from "./pickers";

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
  void secureSet(LAYOUT_KEY, serializeLayout(next));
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
          <If when={definition?.note}>
            {(note) => <Text class="text-xs text-muted-foreground">{t(note())}</Text>}
          </If>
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

function monthRange(start: string, count: number): string[] {
  return [...Array(count).keys()].map((offset) => shiftMonths(start, offset).slice(0, 7));
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function minDay(left: string, right: string): string {
  return left < right ? left : right;
}

/** The selected period's last day, never past today. */
function periodLastDay(): string {
  const bounds = periodBounds(period(), today());
  return minDay(shiftDays(bounds.end > "9999" ? today() : bounds.end, -1), today());
}

function reportAmount(minor: number): string {
  return money(minor, shown().baseScale, shown().baseCurrency);
}

function axisAmount(minor: number): string {
  return compactMoney(minor, shown().baseScale, shown().baseCurrency);
}

function ChartEmpty() {
  return <Text class="text-sm text-muted-foreground">{t("analytics.consumption.empty")}</Text>;
}

interface CashFlowRow {
  month: string;
  income: number;
  expense: number;
  net: number;
}

/** The trailing 12 months ending at the selected period's last month, so a
 * one-month period still shows the months around it. */
function cashFlowRows(): CashFlowRow[] {
  const lastMonthStart = `${periodLastDay().slice(0, 7)}-01`;
  const start = shiftMonths(lastMonthStart, -11);
  const report = consumptionBetween(shown(), start, shiftMonths(lastMonthStart, 1));
  const income = new Map(report.incomeMonths.map((row) => [row.month, row.minor]));
  const expense = new Map(report.months.map((row) => [row.month, row.minor]));
  return monthRange(start, 12).map((month) => {
    const monthIncome = income.get(month) ?? 0;
    const monthExpense = expense.get(month) ?? 0;
    return { month, income: monthIncome, expense: -monthExpense, net: monthIncome - monthExpense };
  });
}

function CashFlowChart() {
  const hover = signal<number | null>(null);
  const rows = () => cashFlowRows();
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  return (
    <If when={rows().some((row) => row.income !== 0 || row.expense !== 0)} else={<ChartEmpty />}>
      <View class="gap-2">
        <Plot
          testID="analytics-cashflow-chart"
          data={rows()}
          xScale={{ type: "band", paddingInner: 0.25, groupPadding: 0.1 }}
          class="h-48 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.cashflow.label")}
          crossLineClass="w-full bg-muted/60"
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={hovered()?.month ?? ""}
              rows={[
                { label: t("charts.cashflow.income"), value: reportAmount(hovered()?.income ?? 0), color: token("up") },
                { label: t("charts.cashflow.expense"), value: reportAmount(-(hovered()?.expense ?? 0)), color: token("down") },
                { label: t("charts.cashflow.net"), value: reportAmount(hovered()?.net ?? 0), color: token("foreground") },
              ]}
            />
          }
        >
          <Grid ticks={4} class="stroke-border" />
          <Bar value="income" class="fill-up" cornerRadii={2} inactiveOpacity={0.45} />
          <Bar value="expense" class="fill-down" cornerRadii={2} inactiveOpacity={0.45} />
          <Line
            y="net"
            curve="linear"
            class="stroke-foreground"
            style={{ strokeWidth: 1.5 }}
            dot
            dotClass="h-1.5 w-1.5 rounded-full bg-foreground"
            hoverDotClass="hidden"
          />
          <PlotAxis
            placement="left"
            ticks={4}
            format={(value) => axisAmount(value)}
            labelClass="pr-1.5 text-[10px] text-muted-foreground"
          />
          <PlotAxis
            placement="bottom"
            tickValues={[0, 3, 6, 9, 11]}
            format={(value) => rows()[value]?.month.slice(2) ?? ""}
            labelClass="pt-1 text-[10px] text-muted-foreground"
          />
        </Plot>
        <View class="flex-row flex-wrap gap-3">
          <LegendChip color={token("up")} label={t("charts.cashflow.income")} />
          <LegendChip color={token("down")} label={t("charts.cashflow.expense")} />
          <LegendChip color={token("foreground")} label={t("charts.cashflow.net")} />
        </View>
      </View>
    </If>
  );
}

function CategoryMap() {
  const hover = signal<number | null>(null);
  const report = () => consumptionReport(shown(), period(), today());
  const rows = () => report().categories.filter((category) => category.minor > 0).slice(0, 12);
  const total = () => rows().reduce((sum, category) => sum + category.minor, 0);
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  return (
    <If when={rows().length > 0}>
      <Plot
        testID="analytics-category-map"
        data={rows()}
        class="h-44"
        colorScale={{ type: "ordinal", range: SERIES.map((name) => token(name)) }}
        accessibilityLabel={t("charts.category.label")}
        tooltipPlacement="pointer"
        tooltipOffset={8}
        onHoverChange={(event) => hover.set(event.index)}
        tooltipContent={
          <TooltipCard
            title={hovered()?.name ?? ""}
            rows={[
              { label: t("charts.category.amount"), value: reportAmount(hovered()?.minor ?? 0) },
              {
                label: t("charts.category.share"),
                value: total() > 0 ? percentText((hovered()?.minor ?? 0) / total()) : "—",
              },
            ]}
          />
        }
      >
        <Treemap
          id="id"
          value="minor"
          color="id"
          label="name"
          valueLabel={(_category, value) => axisAmount(value)}
          paddingInner={2}
          cornerRadii={4}
          inactiveOpacity={0.55}
          labelClass="p-1.5 text-xs font-medium text-black/80 data-dark:text-white"
          valueLabelClass="text-[10px]"
          hoverClass="rounded outline-2 outline-foreground"
        />
      </Plot>
    </If>
  );
}

interface CompareRow {
  label: string;
  current: number | null;
  previous: number;
}

/** This period against the one before, aligned by position. A window of
 * whole months is compared with the same months shifted back, any other with
 * the equally long window just before it; "all" compares this year with last
 * year. Buckets are days up to a month, weeks up to four months, else months;
 * buckets after today have no current bar. */
function comparison(): { rows: CompareRow[]; current: number; previous: number } {
  const now = today();
  const bounds = periodBounds(period(), now);
  let start = bounds.start;
  let end = bounds.end;
  if (!start) {
    start = `${now.slice(0, 4)}-01-01`;
    end = shiftMonths(start, 12);
  }
  const length = daysBetween(start, end);
  const monthAligned = start.endsWith("-01") && end.endsWith("-01");
  const months =
    (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7));
  const previousStart = monthAligned ? shiftMonths(start, -months) : shiftDays(start, -length);
  const unit = length <= 31 ? "day" : length <= 120 ? "week" : "month";
  const bucketOf = (day: string, origin: string) => {
    if (unit === "day") return daysBetween(origin, day);
    if (unit === "week") return Math.floor(daysBetween(origin, day) / 7);
    return (Number(day.slice(0, 4)) - Number(origin.slice(0, 4))) * 12 + Number(day.slice(5, 7)) - Number(origin.slice(5, 7));
  };
  const bucketCount = unit === "day" ? length : unit === "week" ? Math.ceil(length / 7) : bucketOf(shiftDays(end, -1), start) + 1;
  const label = (index: number) => {
    if (unit === "day") return shiftDays(start, index).slice(8).replace(/^0/, "");
    if (unit === "week") return t("charts.compare.week", { week: index + 1 });
    return String(Number(shiftMonths(`${start.slice(0, 7)}-01`, index).slice(5, 7)));
  };
  const sums = (from: string, to: string) => {
    const buckets = new Array<number>(bucketCount).fill(0);
    for (const row of dailySpending(shown(), from, to)) {
      const index = bucketOf(row.day, from);
      if (index >= 0 && index < bucketCount) buckets[index] += row.minor;
    }
    return buckets;
  };
  const current = sums(start, end);
  const previous = sums(previousStart, monthAligned ? start : shiftDays(previousStart, length));
  const todayBucket = bucketOf(now, start);
  const rows = current.map((minor, index) => ({
    label: label(index),
    current: index <= todayBucket ? minor : null,
    previous: previous[index],
  }));
  const elapsed = rows.filter((row) => row.current !== null);
  return {
    rows,
    current: elapsed.reduce((sum, row) => sum + (row.current ?? 0), 0),
    previous: elapsed.reduce((sum, row) => sum + row.previous, 0),
  };
}

function ComparisonChart() {
  const hover = signal<number | null>(null);
  const data = () => comparison();
  const hovered = () => {
    const index = hover();
    return index === null ? null : data().rows[index] ?? null;
  };
  const delta = () => data().current - data().previous;
  const ticks = () => {
    const count = data().rows.length;
    const step = count > 14 ? 5 : count > 6 ? 2 : 1;
    return [...Array(count).keys()].filter((index) => index % step === 0);
  };
  return (
    <If when={data().current !== 0 || data().previous !== 0} else={<ChartEmpty />}>
      <View class="gap-2">
        <View class="flex-row flex-wrap gap-4">
          <Stat label={t("charts.compare.current")} testID="analytics-compare-current" value={reportAmount(data().current)} />
          <Stat label={t("charts.compare.previous")} testID="analytics-compare-previous" value={reportAmount(data().previous)} />
          <Stat
            label={t("charts.compare.delta")}
            testID="analytics-compare-delta"
            value={`${delta() > 0 ? "+" : ""}${reportAmount(delta())}`}
            accent={token(delta() > 0 ? "down" : "up")}
          />
        </View>
        <Plot
          testID="analytics-compare-chart"
          data={data().rows}
          xScale={{ type: "band", paddingInner: 0.2, groupPadding: 0.05 }}
          class="h-40 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.compare.label")}
          crossLineClass="w-full bg-muted/60"
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={hovered()?.label ?? ""}
              rows={[
                {
                  label: t("charts.compare.current"),
                  value: hovered()?.current === null ? "—" : reportAmount(hovered()?.current ?? 0),
                  color: token("chart-1"),
                },
                { label: t("charts.compare.previous"), value: reportAmount(hovered()?.previous ?? 0), color: token("muted-foreground") },
              ]}
            />
          }
        >
          <Grid ticks={3} class="stroke-border" />
          <Bar value="previous" class="fill-muted-foreground/35" cornerRadii={2} inactiveOpacity={0.5} />
          <Bar value="current" class="fill-chart-1" cornerRadii={2} inactiveOpacity={0.5} />
          <PlotAxis
            placement="left"
            ticks={3}
            format={(value) => axisAmount(value)}
            labelClass="pr-1.5 text-[10px] text-muted-foreground"
          />
          <PlotAxis
            placement="bottom"
            tickValues={ticks()}
            format={(value) => data().rows[value]?.label ?? ""}
            labelClass="pt-1 text-[10px] text-muted-foreground"
          />
        </Plot>
        <View class="flex-row flex-wrap gap-3">
          <LegendChip color={token("chart-1")} label={t("charts.compare.current")} />
          <LegendChip color={token("muted-foreground")} label={t("charts.compare.previous")} />
        </View>
      </View>
    </If>
  );
}

interface FlowNode {
  id: string;
  name: string;
  fill: string;
}

/** Income categories into one pool, the pool out to spending categories and
 * what was left; a shortfall comes in from savings so both sides balance. */
function moneyFlow(): { nodes: FlowNode[]; links: { source: number; target: number; value: number }[] } {
  const report = consumptionReport(shown(), period(), today());
  const fold = (rows: { id: string; name: string; minor: number }[], keep: number) => {
    const positive = rows.filter((row) => row.minor > 0);
    if (positive.length <= keep + 1) return positive;
    const rest = positive.slice(keep).reduce((sum, row) => sum + row.minor, 0);
    return [...positive.slice(0, keep), { id: "__other", name: t("charts.other"), minor: rest }];
  };
  const incomes = fold(report.incomeCategories, 4);
  const expenses = fold(report.categories, 4);
  const incomeTotal = incomes.reduce((sum, row) => sum + row.minor, 0);
  const expenseTotal = expenses.reduce((sum, row) => sum + row.minor, 0);
  if (incomeTotal + expenseTotal <= 0) return { nodes: [], links: [] };
  const nodes: FlowNode[] = [];
  const links: { source: number; target: number; value: number }[] = [];
  for (const row of incomes) nodes.push({ id: `in:${row.id}`, name: row.name, fill: "fill-up" });
  if (expenseTotal > incomeTotal) {
    nodes.push({ id: "shortfall", name: t("charts.flow.shortfall"), fill: "fill-down" });
  }
  const pool = nodes.length;
  nodes.push({ id: "pool", name: t("charts.flow.pool"), fill: "fill-foreground" });
  incomes.forEach((row, index) => links.push({ source: index, target: pool, value: row.minor }));
  if (expenseTotal > incomeTotal) links.push({ source: pool - 1, target: pool, value: expenseTotal - incomeTotal });
  expenses.forEach((row, index) => {
    nodes.push({ id: `out:${row.id}`, name: row.name, fill: SERIES_FILLS[index % SERIES_FILLS.length] });
    links.push({ source: pool, target: nodes.length - 1, value: row.minor });
  });
  if (incomeTotal > expenseTotal) {
    nodes.push({ id: "left", name: t("charts.flow.left"), fill: "fill-chart-2" });
    links.push({ source: pool, target: nodes.length - 1, value: incomeTotal - expenseTotal });
  }
  return { nodes, links };
}

function MoneyFlowChart() {
  const hover = signal<number | null>(null);
  const flow = () => moneyFlow();
  const throughput = (index: number) => {
    const links = flow().links;
    const incoming = links.filter((link) => link.target === index).reduce((sum, link) => sum + link.value, 0);
    const outgoing = links.filter((link) => link.source === index).reduce((sum, link) => sum + link.value, 0);
    return Math.max(incoming, outgoing);
  };
  const hovered = () => {
    const index = hover();
    return index === null ? null : flow().nodes[index] ?? null;
  };
  return (
    <If when={flow().links.length > 0} else={<ChartEmpty />}>
      <Plot
        testID="analytics-flow-chart"
        data={flow().nodes}
        class="mx-16 h-72"
        accessibilityLabel={t("charts.flow.label")}
        tooltipPlacement="pointer"
        tooltipOffset={8}
        onHoverChange={(event) => hover.set(event.index)}
        tooltipContent={
          <TooltipCard
            title={hovered()?.name ?? ""}
            rows={[{ label: t("charts.category.amount"), value: reportAmount(throughput(hover() ?? -1)) }]}
          />
        }
      >
        <Sankey
          links={flow().links}
          nodeWidth={10}
          nodePadding={28}
          nodeCornerRadius={2}
          nodeClass={(node: FlowNode) => node.fill}
          linkClass="fill-foreground/10"
          hoverDim={0.6}
          nodeLabel="name"
          valueLabel={(_node, value) => axisAmount(value)}
          nodeLabelClass="max-w-28 px-1.5 text-[11px] text-muted-foreground"
          valueLabelClass="text-foreground"
        />
      </Plot>
    </If>
  );
}

function weekdayNames(): string[] {
  const format = new Intl.DateTimeFormat(locale(), { weekday: "short", timeZone: "UTC" });
  // 2024-01-01 was a Monday.
  return [...Array(7).keys()].map((offset) => format.format(new Date(Date.UTC(2024, 0, 1 + offset))));
}

interface CalendarCell {
  day: string;
  week: string;
  weekday: string;
  minor: number;
}

/** Up to 26 weeks of the selected period, ending today or at its end, laid
 * out Monday to Sunday. */
function calendarCells(): CalendarCell[] {
  const bounds = periodBounds(period(), today());
  const last = periodLastDay();
  let first = shiftDays(last, -(26 * 7 - 1));
  if (bounds.start && bounds.start > first) first = bounds.start;
  const monday = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  first = shiftDays(first, -monday);
  const spending = new Map(dailySpending(shown(), first, shiftDays(last, 1)).map((row) => [row.day, row.minor]));
  const cells: CalendarCell[] = [];
  for (let day = first, offset = 0; day <= last; day = shiftDays(day, 1), offset += 1) {
    cells.push({
      day,
      week: String(Math.floor(offset / 7)),
      weekday: String(offset % 7),
      minor: Math.max(0, spending.get(day) ?? 0),
    });
  }
  return cells;
}

function SpendingCalendar() {
  const hover = signal<number | null>(null);
  const cells = () => calendarCells();
  const names = () => weekdayNames();
  // The 90th percentile of spending days tops the ramp, so a few large
  // payments (rent) don't wash out every other day.
  const max = () => {
    const spent = cells().map((cell) => cell.minor).filter((minor) => minor > 0).sort((a, b) => a - b);
    return Math.max(1, spent[Math.floor((spent.length - 1) * 0.9)] ?? 1);
  };
  const weeks = () => [...new Set(cells().map((cell) => cell.week))];
  const busiest = () => {
    const totals = new Array<number>(7).fill(0);
    for (const cell of cells()) totals[Number(cell.weekday)] += cell.minor;
    const top = totals.indexOf(Math.max(...totals));
    return totals[top] > 0 ? names()[top] : "";
  };
  const hovered = () => {
    const index = hover();
    return index === null ? null : cells()[index] ?? null;
  };
  return (
    <If when={cells().some((cell) => cell.minor > 0)} else={<ChartEmpty />}>
      <View class="gap-2">
        <Plot
          testID="analytics-calendar-chart"
          data={cells()}
          xScale={{ type: "band", domain: weeks(), paddingInner: 0.18 }}
          yScale={{ type: "band", domain: ["0", "1", "2", "3", "4", "5", "6"], paddingInner: 0.18 }}
          colorScale={{ type: "sequential", domain: [0, max()], range: [token("muted"), token("chart-1")] }}
          class="ml-9 h-36 text-muted-foreground"
          accessibilityLabel={t("charts.calendar.label")}
          tooltipPlacement="pointer"
          tooltipOffset={8}
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={hovered()?.day ?? ""}
              rows={[{ label: t("charts.calendar.spent"), value: reportAmount(hovered()?.minor ?? 0) }]}
            />
          }
        >
          <Cell
            x="week"
            y="weekday"
            value="minor"
            cornerRadii={2}
            hoverCellClass="rounded-sm outline-1 outline-foreground"
          />
          <PlotAxis
            placement="left"
            tickValues={[0, 2, 4, 6]}
            format={(value) => names()[value] ?? ""}
            labelClass="pr-1.5 text-[10px] text-muted-foreground"
          />
        </Plot>
        <If when={busiest() !== ""}>
          <Text testID="analytics-calendar-busiest" class="text-xs text-muted-foreground">
            {t("charts.calendar.busiest", { weekday: busiest() })}
          </Text>
        </If>
      </View>
    </If>
  );
}

function budgetFill(state: string): string {
  if (state === "over") return "fill-down";
  if (state === "warning") return "fill-chart-3";
  return "fill-up";
}

function BudgetRing(props: { budget: Budget; target: Budget["targets"][number] }) {
  const used = () => props.target.usedPercent;
  return (
    <View class="w-20 items-center gap-1">
      <View class="h-14 w-14">
        <Plot
          data={[0]}
          interactive={false}
          class="h-14 w-14"
          accessibilityLabel={`${props.target.name} ${used()}%`}
        >
          <Arc innerRadius="76%" class="fill-muted" />
          <Arc
            innerRadius="76%"
            endAngle={2 * Math.PI * Math.max(0, Math.min(1, used() / 100))}
            cornerRadius={4}
            class={budgetFill(props.target.state)}
          />
        </Plot>
        <View class="pointer-events-none absolute inset-0 items-center justify-center">
          <Text class="text-xs font-semibold text-foreground">{`${used()}%`}</Text>
        </View>
      </View>
      <Text class="line-clamp-1 text-center text-[11px] text-muted-foreground">{props.target.name}</Text>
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
              <View class="flex-row flex-wrap gap-2 py-1">
                <Each of={budget().targets} key={(target) => `${target.scope}:${target.targetId}`}>
                  {(target) => <BudgetRing budget={budget()} target={target()} />}
                </Each>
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
          <CategoryMap />
          <CategoryRank />
        </Panel>
      );
    case "trend":
      return (
        <Panel page="consumption" id={props.id}>
          <CashFlowChart />
        </Panel>
      );
    case "compare":
      return (
        <Panel page="consumption" id={props.id}>
          <ComparisonChart />
        </Panel>
      );
    case "flow":
      return (
        <Panel page="consumption" id={props.id}>
          <MoneyFlowChart />
        </Panel>
      );
    case "calendar":
      return (
        <Panel page="consumption" id={props.id}>
          <SpendingCalendar />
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
                          categoryPath(row().transaction.categoryId, row().transaction.categoryName) ||
                          t("analytics.consumption.topFallback")}
                      </Text>
                      <Text class="text-xs text-muted-foreground">
                        {t("analytics.consumption.topMeta", {
                          date: row().transaction.occurredOn,
                          category:
                            categoryPath(row().transaction.categoryId, row().transaction.categoryName) ||
                            t("reports.consumption.uncategorized"),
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

interface MonthChange {
  month: string;
  change: number;
  sign: "up" | "down";
}

/** Month-over-month change of net worth at each month's last valued day; the
 * first month is measured from the window's first day. */
function monthlyChanges(report: NetWorthReport | null): MonthChange[] {
  if (!report || report.points.length === 0) return [];
  const closes: { month: string; value: number }[] = [];
  for (const point of report.points) {
    const month = point.day.slice(0, 7);
    const last = closes[closes.length - 1];
    if (last && last.month === month) last.value = point.netWorthMinor;
    else closes.push({ month, value: point.netWorthMinor });
  }
  let previous = report.points[0].netWorthMinor;
  const changes = closes.map((close) => {
    const change = close.value - previous;
    previous = close.value;
    return { month: close.month, change, sign: change >= 0 ? ("up" as const) : ("down" as const) };
  });
  return changes.slice(-12);
}

function MomentumChart(props: { report: NetWorthReport | null }) {
  const hover = signal<number | null>(null);
  const rows = () => monthlyChanges(props.report);
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  const amount = (minor: number) =>
    money(minor, props.report?.scale ?? shown().baseScale, props.report?.currency ?? shown().baseCurrency);
  return (
    <If when={rows().length >= 2}>
      <View class="gap-1">
        <Text class="text-xs font-medium text-muted-foreground">{t("charts.momentum.title")}</Text>
        <Plot
          testID="analytics-nw-momentum"
          data={rows()}
          xScale={{ type: "band", paddingInner: 0.3 }}
          colorScale={{ type: "ordinal", domain: ["up", "down"], range: [token("up"), token("down")] }}
          class="h-28 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.momentum.title")}
          crossLineClass="w-full bg-muted/60"
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={hovered()?.month ?? ""}
              rows={[{ label: t("charts.momentum.change"), value: amount(hovered()?.change ?? 0) }]}
            />
          }
        >
          <Bar value="change" color="sign" cornerRadii={2} inactiveOpacity={0.45} />
          <PlotAxis
            placement="left"
            ticks={3}
            format={(value) => compactMoney(value, props.report?.scale ?? 0, props.report?.currency ?? "")}
            labelClass="pr-1.5 text-[10px] text-muted-foreground"
          />
          <PlotAxis
            placement="bottom"
            ticks={4}
            format={(value) => rows()[value]?.month.slice(2) ?? ""}
            labelClass="pt-1 text-[10px] text-muted-foreground"
          />
        </Plot>
      </View>
    </If>
  );
}

function MonthlyIncomeChart(props: { months: { month: string; minor: number }[] }) {
  const hover = signal<number | null>(null);
  const rows = () => props.months.slice(-24);
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  return (
    <If when={rows().length > 0}>
      <Plot
        testID="analytics-income-chart"
        data={rows()}
        xScale={{ type: "band", paddingInner: 0.3, maxBandWidth: 28 }}
        class="h-32 mb-6 ml-11 text-muted-foreground"
        accessibilityLabel={t("charts.income.label")}
        crossLineClass="w-full bg-muted/60"
        onHoverChange={(event) => hover.set(event.index)}
        tooltipContent={
          <TooltipCard
            title={hovered()?.month ?? ""}
            rows={[{ label: t("charts.income.amount"), value: reportAmount(hovered()?.minor ?? 0) }]}
          />
        }
      >
        <Grid ticks={3} class="stroke-border" />
        <Bar value="minor" class="fill-chart-2" cornerRadii={{ topLeft: 2, topRight: 2 }} inactiveOpacity={0.45} />
        <PlotAxis
          placement="left"
          ticks={3}
          format={(value) => axisAmount(value)}
          labelClass="pr-1.5 text-[10px] text-muted-foreground"
        />
        <PlotAxis
          placement="bottom"
          ticks={Math.min(6, rows().length)}
          format={(value) => rows()[value]?.month.slice(2) ?? ""}
          labelClass="pt-1 text-[10px] text-muted-foreground"
        />
      </Plot>
    </If>
  );
}

interface HoldingTile {
  id: string;
  name: string;
  minor: number;
  /** Unrealized return on remaining cost; NaN without a cost. */
  ret: number;
}

/** Holdings sized by base-currency value and colored by unrealized return,
 * red to green around zero. Short positions have no area. */
function HoldingsMap() {
  const hover = signal<number | null>(null);
  const rows = (): HoldingTile[] =>
    shown()
      .holdings.filter((holding) => !holding.short && holding.marketValueBaseMinor > 0)
      .map((holding) => {
        const cost = holding.marketValueMinor - holding.unrealizedMinor;
        return {
          id: `${holding.accountId}:${holding.instrumentId}`,
          name: holding.ticker || holding.name,
          minor: holding.marketValueBaseMinor,
          ret: cost > 0 ? holding.unrealizedMinor / cost : Number.NaN,
        };
      });
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  return (
    <If when={rows().length > 0}>
      <Plot
        testID="analytics-holdings-map"
        data={rows()}
        class="h-44"
        colorScale={{
          type: "diverging",
          domain: [-0.25, 0.25],
          pivot: 0,
          range: [token("down"), token("muted"), token("up")],
          unknown: token("muted"),
        }}
        accessibilityLabel={t("charts.holdings.label")}
        tooltipPlacement="pointer"
        tooltipOffset={8}
        onHoverChange={(event) => hover.set(event.index)}
        tooltipContent={
          <TooltipCard
            title={hovered()?.name ?? ""}
            rows={[
              { label: t("charts.holdings.value"), value: reportAmount(hovered()?.minor ?? 0) },
              { label: t("charts.holdings.return"), value: percentText(hovered()?.ret ?? Number.NaN) },
            ]}
          />
        }
      >
        <Treemap
          id="id"
          value="minor"
          colorValue={(tile: HoldingTile) => tile.ret}
          label="name"
          valueLabel={(tile: HoldingTile) => percentText(tile.ret)}
          paddingInner={2}
          cornerRadii={4}
          inactiveOpacity={0.55}
          labelClass="p-1.5 text-xs font-medium text-black/80 data-dark:text-white"
          valueLabelClass="text-[10px]"
          hoverClass="rounded outline-2 outline-foreground"
        />
      </Plot>
    </If>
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
      <MonthlyIncomeChart months={report().months} />
      <If when={report().missingFx}>
        <Text testID="analytics-income-missing-fx" class="text-xs text-down">
          {t("analytics.investment.incomeMissingFx")}
        </Text>
      </If>
    </View>
  );
}

function ExposureRows(props: { title: string; prefix: string; slices: ExposureSlice[]; grossMinor: number }) {
  return (
    <View class="gap-2">
      <Text class="text-xs font-medium text-muted-foreground">{props.title}</Text>
      <Donut
        testID={props.prefix}
        label={props.title}
        scale={shown().baseScale}
        currency={shown().baseCurrency}
        slices={props.slices.map((slice) => ({
          id: slice.id,
          name: slice.missing ? t("analytics.exposure.sliceIncomplete", { name: slice.name }) : slice.name,
          minor: slice.minor,
        }))}
      />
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
              <ReturnChart performance={row()} testID={`analytics-performance-chart-${row().accountId}`} />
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
      <If when={holding().priceSource === "trade" && !holding().missingFx}>
        <Text testID={`analytics-holding-trade-price-${holding().instrumentId}`} class="text-xs text-down">
          {t("analytics.holding.tradePrice", { date: holding().priceOn })}
        </Text>
      </If>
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
      <HoldingsMap />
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
      <Donut
        label={t("analytics.panels.networth.mix.title")}
        legend={false}
        scale={shown().baseScale}
        currency={shown().baseCurrency}
        slices={slices().map((slice) => ({ id: slice.kind, name: kindLabel(slice.kind), minor: slice.assetsMinor }))}
      />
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
        <NetWorthChart
          testID="analytics-nw-chart"
          points={report()?.points ?? []}
          scale={report()?.scale ?? 0}
          currency={report()?.currency ?? ""}
        />
        <MomentumChart report={report()} />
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
