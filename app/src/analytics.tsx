// The analytics screen: consumption, investment and net-worth subpages. Every
// panel is a view over the current snapshot, so the numbers are the ledger's
// own; only the panel order and visibility are saved, per device.

import { Clipboard, effect, Scroll, Share, signal, Text, token, View } from "nsh";
import type { JSX } from "nsh";
import { secureGet, secureSet } from "./security";
import type { Holding, NetWorthPoint, NetWorthReport } from "wealth-native";
import {
  ANALYTICS_PAGES,
  CONSUMPTION_PERIODS,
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
  kindName,
  panelTitle,
  parseLayout,
  periodBounds,
  yearBounds,
  yearEndFor,
  type AnalyticsPage,
  type ConsumptionPeriod,
  type ExposureSlice,
  type PanelLayout,
} from "./reports";
import { money, netWorthReport, shown, today } from "./state";
import { Button, Card, Chip, SectionLabel } from "./ui";

const LAYOUT_KEY = "wealth.analytics.panels";
const QUANTITY_SCALE = 8;

const page = signal<AnalyticsPage>("consumption");
const period = signal<ConsumptionPeriod>("all");
const investmentPeriod = signal<ConsumptionPeriod>("all");
const nwPeriod = signal<"6m" | "1y" | "all">("1y");
const nwReport = signal<NetWorthReport | null>(null);
const nwError = signal<string | null>(null);
const reportOpen = signal(false);
const reportYear = signal(Number(today().slice(0, 4)));
const reportTemplate = signal<ShareTemplate>("annual");
const reportMessage = signal<string | null>(null);
const savedLayout = signal<PanelLayout | null>(null);

type ShareTemplate = "annual" | "monthly" | "daily" | "networth" | "investment";

const SHARE_TEMPLATES: { id: ShareTemplate; label: string }[] = [
  { id: "annual", label: "年度报告" },
  { id: "monthly", label: "月度总结" },
  { id: "daily", label: "每日账单" },
  { id: "networth", label: "净资产卡片" },
  { id: "investment", label: "投资绩效卡片" },
];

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
}

function layout(): PanelLayout {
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
  if (scope === "category") return "分类";
  if (scope === "group") return "分组";
  return "总额";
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
      if (!day) return `Wealth 月度总结 · ${year}\n本月还没有流水。`;
      const month = day.slice(0, 7);
      const report = consumptionBetween(snapshot, `${month}-01`, nextMonthStart(month));
      const top = report.categories[0];
      const rate = report.incomeMinor > 0
        ? `${Math.round(((report.incomeMinor - report.expenseMinor) / report.incomeMinor) * 100)}%`
        : "—";
      const lines = [
        `Wealth 月度总结 · ${month}`,
        `收入 ${amount(report.incomeMinor)}`,
        `支出 ${amount(report.expenseMinor)}`,
        `结余 ${amount(report.netMinor)} · 储蓄率 ${rate}`,
        `${top ? `最大分类 ${top.name} ${amount(top.minor)}` : "本月没有分类支出"}`,
      ];
      if (report.missingFx) lines.push("口径提示：有外币金额缺少汇率，未折算部分已排除。");
      return lines.join("\n");
    }
    case "daily": {
      const day = latestActivityDay();
      if (!day) return `Wealth 每日账单 · ${year}\n这一天还没有流水。`;
      const report = consumptionBetween(snapshot, day, shiftDays(day, 1));
      const top = report.categories[0];
      const lines = [
        `Wealth 每日账单 · ${day}`,
        `支出 ${amount(report.expenseMinor)} · 收入 ${amount(report.incomeMinor)}`,
        `${top ? `最大分类 ${top.name} ${amount(top.minor)}` : "这一天没有分类支出"}`,
      ];
      if (report.missingFx) lines.push("口径提示：有外币金额缺少汇率，未折算部分已排除。");
      return lines.join("\n");
    }
    case "networth": {
      const report = annualNw;
      if (!report) return `Wealth 净资产卡片 · ${year}\n净资产数据暂不可用。`;
      const attribution = report.attribution;
      const lines = [
        `Wealth 净资产卡片 · ${year}`,
        `净资产 ${amount(attribution.endMinor)}`,
        `年内变化 ${amount(attribution.changeMinor)}`,
        `投资损益 ${amount(attribution.investmentPnlMinor)} · FX ${amount(attribution.fxMinor)}`,
        `净流入 ${amount(attribution.netFlowMinor)} · 收支与其他 ${amount(attribution.otherMinor)}`,
      ];
      if (report.missingFx) lines.push("口径提示：有余额或持仓缺少汇率，结果可能不完整。");
      if (report.missingPrices) lines.push("口径提示：有持仓缺少价格，结果可能不完整。");
      return lines.join("\n");
    }
    case "investment": {
      const report = annualNw;
      const income = investmentIncomeReport(snapshot, bounds.start, bounds.end);
      const summary = investmentSummary(snapshot);
      const pnl = report ? report.attribution.investmentPnlMinor : 0;
      const lines = [
        `Wealth 投资绩效卡片 · ${year}`,
        `持仓市值 ${amount(summary.holdingsMinor)} · 投资现金 ${amount(summary.cashMinor)}`,
        `年内投资损益 ${amount(pnl)}`,
        `投资收入 ${amount(income.totalMinor)}`,
      ];
      if (snapshot.performance.length === 0) {
        lines.push("还没有绩效数据");
      }
      for (const row of snapshot.performance) {
        lines.push(
          `${row.accountName} TWR ${percent(row.twr)}${row.hasBenchmark ? ` · 基准 ${percent(row.benchmarkReturn)}` : ""}`,
        );
      }
      if (summary.missingPrices) lines.push("口径提示：有持仓缺少价格，市值与损益可能不完整。");
      if (summary.missingFx || income.missingFx) {
        lines.push("口径提示：有外币金额缺少汇率，未折算部分已排除。");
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
        `Wealth 年度报告 · ${year}${year === Number(today().slice(0, 4)) ? "（YTD）" : ""}`,
        `收入 ${amount(report.incomeMinor)} · 支出 ${amount(report.expenseMinor)} · 结余 ${amount(report.netMinor)}`,
        `储蓄率 ${rate} · 已入账 ${txCount} 笔`,
        `${top ? `支出最多 ${top.name} ${amount(top.minor)}` : "今年没有分类支出"}`,
        `${largest ? `最大一笔 ${largest.transaction.description || largest.transaction.categoryName} ${amount(largest.baseMinor)}` : "今年没有单笔支出"}`,
      ];
      if (annualNw) {
        lines.push(
          `净资产 ${amount(annualNw.attribution.startMinor)} → ${amount(annualNw.attribution.endMinor)}（${amount(annualNw.attribution.changeMinor)}）`,
        );
        lines.push(
          `投资损益 ${amount(annualNw.attribution.investmentPnlMinor)} · FX ${amount(annualNw.attribution.fxMinor)} · 净流入 ${amount(annualNw.attribution.netFlowMinor)}`,
        );
      }
      if (report.missingFx || (annualNw?.missingFx ?? false)) {
        lines.push("口径提示：有外币金额缺少汇率，未折算部分已排除。");
      }
      if (annualNw?.missingPrices ?? false) {
        lines.push("口径提示：有持仓缺少价格，净资产与投资损益可能不完整。");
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
      await Share.show({ title: `Wealth 报告 · ${reportYear()}`, text });
      reportMessage.set("已打开系统分享面板");
    } else {
      await Clipboard.writeText(text);
      reportMessage.set("当前平台不支持分享，报告已复制到剪贴板");
    }
  } catch (reason) {
    reportMessage.set(String(reason).replace(/^Error: /, ""));
  }
}

async function copyCurrentReport() {
  try {
    await Clipboard.writeText(templateText(reportTemplate()));
    reportMessage.set("报告已复制到剪贴板");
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
          <Text class="text-sm font-semibold text-foreground">{panelTitle(props.page, props.id)}</Text>
          <Text class="text-xs text-muted-foreground">{definition?.note ?? ""}</Text>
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
            label="移除"
            testID={`panel-remove-${props.page}-${props.id}`}
            onPress={() => removePanel(props.page, props.id)}
          />
        </View>
      </View>
      {props.children}
    </Card>
  );
}

function PanelManager(props: { page: AnalyticsPage }) {
  const hidden = () => PANELS[props.page].filter((panel) => !layout()[props.page].includes(panel.id));
  return (
    <Card testID={`panel-manager-${props.page}`} class="gap-3">
      <SectionLabel>添加面板</SectionLabel>
      <Text class="text-xs text-muted-foreground">
        面板顺序和显示状态保存在这台设备；报表数字始终来自账本。
      </Text>
      <If
        when={hidden().length > 0}
        else={<Text class="text-xs text-muted-foreground">全部面板都已显示</Text>}
      >
        <View class="flex-row flex-wrap gap-2">
          <Each of={hidden()} key={(panel) => panel.id}>
            {(panel) => (
              <Chip
                label={`+ ${panel().title}`}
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
        else={<Text class="text-sm text-muted-foreground">这个期间还没有消费</Text>}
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
        else={<Text class="text-sm text-muted-foreground">这个期间还没有消费</Text>}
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
        else={<Text class="text-sm text-muted-foreground">在计划页创建预算后，这里显示预算口径的实际支出。</Text>}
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
                      {`${budgetScopeLabel(target().scope)} · ${target().name}${target().missingFx ? " · 缺汇率" : ""}`}
                    </Text>
                    <Text class="text-xs text-foreground">
                      {`${money(target().actualMinor, budget().scale, budget().currency)} / ${money(
                        target().amountMinor + target().carryMinor,
                        budget().scale,
                        budget().currency,
                      )} · ${target().usedPercent}% · ${target().state === "over" ? "超支" : target().state === "warning" ? "接近上限" : "正常"}`}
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
          有预算目标缺少汇率，未折算的分录没有进入实际支出。
        </Text>
      </If>
    </View>
  );
}

function ConsumptionPanel(props: { id: string }) {
  const report = () => consumptionReport(shown(), period(), today());
  switch (props.id) {
    case "summary":
      return (
        <Panel page="consumption" id={props.id}>
          <View class="flex-row flex-wrap gap-4">
            <Stat
              label="消费支出"
              testID="analytics-expense"
              value={money(report().expenseMinor, report().scale, report().currency)}
            />
            <Stat
              label="收入"
              testID="analytics-income"
              value={money(report().incomeMinor, report().scale, report().currency)}
            />
            <Stat
              label="退款与报销"
              testID="analytics-recovery"
              value={money(report().recoveryMinor, report().scale, report().currency)}
            />
            <Stat
              label="结余"
              testID="analytics-net"
              value={money(report().netMinor, report().scale, report().currency)}
              accent={token(report().netMinor >= 0 ? "up" : "down")}
            />
          </View>
          <Text class="text-xs text-muted-foreground">
            收支口径：不计收支的流水已排除；转账和投资买卖不算消费；退款、报销只冲减关联分类。
          </Text>
          <If when={report().missingFx}>
            <Text testID="analytics-missing-fx" class="text-xs text-down">
              有外币消费缺少汇率，未折算的金额没有进入报表。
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
              else={<Text class="text-sm text-muted-foreground">这个期间还没有消费</Text>}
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
              else={<Text class="text-sm text-muted-foreground">这个期间还没有消费</Text>}
            >
              <Each of={report().top} key={(row) => row.transaction.id}>
                {(row) => (
                  <View
                    testID={`analytics-top-${row().transaction.id}`}
                    class="flex-row items-center justify-between gap-2"
                  >
                    <View class="flex-1 gap-0.5">
                      <Text class="text-sm text-foreground">
                        {row().transaction.description || row().transaction.categoryName || "支出"}
                      </Text>
                      <Text class="text-xs text-muted-foreground">
                        {`${row().transaction.occurredOn} · ${row().transaction.categoryName || "未分类"} · ${row().transaction.accountName}`}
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
          label="持仓市值"
          testID="analytics-holdings-value"
          value={money(summary().holdingsMinor, summary().scale, summary().currency)}
        />
        <Stat
          label="投资账户现金"
          testID="analytics-investment-cash"
          value={money(summary().cashMinor, summary().scale, summary().currency)}
        />
        <Stat
          label="投资资产合计"
          testID="analytics-investment-total"
          value={money(summary().totalMinor, summary().scale, summary().currency)}
        />
        <Stat label="持仓数" testID="analytics-holding-count" value={String(summary().holdingCount)} />
      </View>
      <If when={summary().missingPrices}>
        <Text testID="analytics-investment-missing-prices" class="text-xs text-down">
          有持仓缺少价格，未定价的市值没有进入合计。
        </Text>
      </If>
      <If when={summary().missingFx}>
        <Text testID="analytics-investment-missing-fx" class="text-xs text-down">
          有外币余额或持仓缺少汇率，未折算的金额没有进入合计。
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
      <View class="flex-row flex-wrap gap-2">
        <Each of={CONSUMPTION_PERIODS} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={item().label}
              selected={investmentPeriod() === item().id}
              testID={`analytics-investment-period-${item().id}`}
              onPress={() => investmentPeriod.set(item().id)}
            />
          )}
        </Each>
      </View>
      <View class="flex-row flex-wrap gap-4">
        <Stat
          label="投资收入"
          testID="analytics-investment-income"
          value={money(report().totalMinor, report().scale, report().currency)}
        />
        <Stat label="收入笔数" testID="analytics-investment-income-count" value={String(report().count)} />
      </View>
      <If
        when={report().categories.length > 0}
        else={<Text class="text-sm text-muted-foreground">这个期间还没有股息或利息收入</Text>}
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
          有投资收入缺少汇率，未折算的金额没有进入合计。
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
                {`${slice().name}${slice().missing ? " · 数据不完整" : ""}`}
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
          label="总敞口"
          testID="analytics-exposure-gross"
          value={money(exposure().grossMinor, exposure().scale, exposure().currency)}
        />
        <Stat
          label="净敞口"
          testID="analytics-exposure-net"
          value={money(exposure().netMinor, exposure().scale, exposure().currency)}
        />
        <Stat label="Top 1 集中度" testID="analytics-exposure-top1" value={share(exposure().topOneMinor)} />
        <Stat label="Top 5 集中度" testID="analytics-exposure-top5" value={share(exposure().topFiveMinor)} />
      </View>
      <ExposureRows
        title="按证券类型"
        prefix="analytics-exposure-type"
        slices={exposure().byType}
        grossMinor={exposure().grossMinor}
      />
      <ExposureRows
        title="按币种（含投资现金）"
        prefix="analytics-exposure-currency"
        slices={exposure().byCurrency}
        grossMinor={exposure().grossMinor}
      />
      <ExposureRows
        title="按账户"
        prefix="analytics-exposure-account"
        slices={exposure().byAccount}
        grossMinor={exposure().grossMinor}
      />
      <Text class="text-xs text-muted-foreground">
        敞口按绝对值统计，做空不会抵消多头；净敞口保留方向。
      </Text>
      <If when={exposure().missingPrices}>
        <Text testID="analytics-exposure-missing-prices" class="text-xs text-down">
          有持仓缺少价格，未定价的市值没有进入敞口。
        </Text>
      </If>
      <If when={exposure().missingFx}>
        <Text testID="analytics-exposure-missing-fx" class="text-xs text-down">
          有持仓或现金缺少汇率，未折算的部分没有进入敞口。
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
        else={<Text class="text-sm text-muted-foreground">还没有投资账户的表现数据</Text>}
      >
        <Each of={performance()} key={(row) => row.accountId}>
          {(row) => (
            <View testID={`analytics-performance-${row().accountId}`} class="gap-1 border-b border-border py-2 last:border-b-0">
              <Text class="text-sm font-medium text-foreground">{row().accountName}</Text>
              <Text class="text-xs text-muted-foreground">
                {`TWR ${percent(row().twr)} · IRR ${row().hasIrr ? percent(row().irr) : "—"} · 最大回撤 ${percent(row().maxDrawdown)}`}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {`波动 ${percent(row().volatility)} · 年化 ${percent(row().annualizedReturn)}${
                  row().hasBenchmark
                    ? ` · 基准 ${row().benchmarkName || "—"} ${percent(row().benchmarkReturn)} · 超额 ${percent(row().excessReturn)}`
                    : ""
                }`}
              </Text>
              <If when={row().partial || row().missingPrices || row().missingFx}>
                <Text class="text-xs text-down">
                  {`数据不完整${row().missingPrices ? " · 缺价格" : ""}${row().missingFx ? " · 缺汇率" : ""}${
                    row().estimatedFx ? " · 汇率由最新值回推" : ""
                  }`}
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
          {`${holding().ticker || holding().name}${holding().short ? " · 空头" : ""}`}
        </Text>
        <Text class="text-sm font-medium text-foreground">
          {money(holding().marketValueBaseMinor, shown().baseScale, shown().baseCurrency)}
        </Text>
      </View>
      <Text class="text-xs text-muted-foreground">
        {`${quantityText(holding().quantityScaled)} 股 · 市值 ${money(
          holding().marketValueMinor,
          holding().scale,
          holding().currency,
        )} · 未实现 ${money(holding().unrealizedMinor, holding().scale, holding().currency)}`}
      </Text>
      <If when={holding().missingPrice || holding().missingFx}>
        <Text class="text-xs text-down">
          {`数据不完整${holding().missingPrice ? " · 缺价格" : ""}${holding().missingFx ? " · 缺汇率" : ""}`}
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
        else={<Text class="text-sm text-muted-foreground">还没有持仓</Text>}
      >
        <Each of={holdings()} key={(holding) => `${holding.accountId}:${holding.instrumentId}`}>
          {(holding) => <HoldingRow holding={holding()} />}
        </Each>
      </If>
    </View>
  );
}

function InvestmentPanel(props: { id: string }) {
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
          label="资产"
          testID="analytics-assets"
          value={money(totals().assetsMinor, totals().scale, totals().currency)}
        />
        <Stat
          label="负债"
          testID="analytics-liabilities"
          value={money(totals().liabilitiesMinor, totals().scale, totals().currency)}
        />
        <Stat
          label="净资产"
          testID="analytics-networth"
          value={money(totals().netWorthMinor, totals().scale, totals().currency)}
          accent={token(totals().netWorthMinor >= 0 ? "up" : "down")}
        />
      </View>
      <If when={totals().missingFx}>
        <Text testID="analytics-networth-missing-fx" class="text-xs text-down">
          有账户余额缺少汇率，未折算的余额没有进入资产和负债。
        </Text>
      </If>
      <If when={totals().missingPrices}>
        <Text testID="analytics-networth-missing-prices" class="text-xs text-down">
          有持仓缺少价格，未定价的市值没有进入净资产。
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
        else={<Text class="text-sm text-muted-foreground">还没有账户</Text>}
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
                {`${kindName(value().account.kind)}${value().account.archived ? " · 已归档" : ""}${
                  value().missingFx ? " · 缺汇率" : ""
                }`}
              </Text>
            </View>
          )}
        </Each>
      </If>
      <Text class="text-xs text-muted-foreground">投资账户这里只列现金余额；持仓市值在投资子页。</Text>
    </View>
  );
}

function AssetMixPanel() {
  const slices = () => assetMix(shown());
  return (
    <View class="gap-2">
      <If
        when={slices().length > 0}
        else={<Text class="text-sm text-muted-foreground">还没有资产或负债</Text>}
      >
        <Each of={slices()} key={(slice) => slice.kind}>
          {(slice) => (
            <View testID={`analytics-mix-${slice().kind}`} class="gap-0.5 border-b border-border py-2 last:border-b-0">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-sm text-foreground">{kindName(slice().kind)}</Text>
                <Text class="text-sm font-medium text-foreground">
                  {money(slice().assetsMinor, shown().baseScale, shown().baseCurrency)}
                </Text>
              </View>
              <If when={slice().liabilitiesMinor > 0}>
                <Text class="text-xs text-muted-foreground">
                  {`负债 ${money(slice().liabilitiesMinor, shown().baseScale, shown().baseCurrency)}`}
                </Text>
              </If>
            </View>
          )}
        </Each>
      </If>
      <Text class="text-xs text-muted-foreground">投资账户的持仓市值计入投资类资产，不会和现金余额重复。</Text>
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
          label="近 6 月"
          selected={nwPeriod() === "6m"}
          testID="analytics-nw-period-6m"
          onPress={() => nwPeriod.set("6m")}
        />
        <Chip
          label="近 1 年"
          selected={nwPeriod() === "1y"}
          testID="analytics-nw-period-1y"
          onPress={() => nwPeriod.set("1y")}
        />
        <Chip
          label="全部"
          selected={nwPeriod() === "all"}
          testID="analytics-nw-period-all"
          onPress={() => nwPeriod.set("all")}
        />
      </View>
      <If
        when={report() !== null}
        else={
          <Text testID="analytics-nw-loading" class="text-sm text-muted-foreground">
            {nwError() ?? "正在计算净资产趋势…"}
          </Text>
        }
      >
        <View class="flex-row flex-wrap gap-4">
          <Stat
            label="期末净资产"
            testID="analytics-nw-end"
            value={money(last()?.netWorthMinor ?? 0, report()?.scale ?? 0, report()?.currency ?? "")}
          />
          <Stat
            label="区间变化"
            testID="analytics-nw-change"
            value={money(
              (last()?.netWorthMinor ?? 0) - (first()?.netWorthMinor ?? 0),
              report()?.scale ?? 0,
              report()?.currency ?? "",
            )}
          />
          <Stat label="数据天数" testID="analytics-nw-points" value={String(report()?.points.length ?? 0)} />
          <Stat label="最后估值日" testID="analytics-nw-end-on" value={report()?.endOn || "—"} />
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
        <Text class="text-xs text-muted-foreground">
          逐日按收盘价和当日汇率估值；这里只展示最近的 12 个数据点。
        </Text>
      </If>
      <If when={report()?.estimatedFx ?? false}>
        <Text testID="analytics-nw-estimated-fx" class="text-xs text-down">
          区间开始前的汇率由最早一条历史记录回推，结果可能有偏差。
        </Text>
      </If>
      <If when={report()?.missingPrices ?? false}>
        <Text testID="analytics-nw-missing-prices" class="text-xs text-down">
          有持仓在估值日缺少价格，未定价的市值没有进入趋势。
        </Text>
      </If>
      <If when={report()?.missingFx ?? false}>
        <Text testID="analytics-nw-missing-fx" class="text-xs text-down">
          有余额或持仓在估值日缺少汇率，未折算的金额没有进入趋势。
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
      { id: "start", label: "期初净资产", minor: value.startMinor },
      { id: "end", label: "期末净资产", minor: value.endMinor },
      { id: "change", label: "净资产变化", minor: value.changeMinor },
      { id: "assets", label: "资产变化", minor: value.assetChangeMinor },
      { id: "liabilities", label: "负债变化", minor: value.liabilityChangeMinor },
      { id: "investment", label: "投资损益", minor: value.investmentPnlMinor },
      { id: "fx", label: "汇率影响", minor: value.fxMinor },
      { id: "flow", label: "净流入", minor: value.netFlowMinor },
      { id: "other", label: "收支与其他", minor: value.otherMinor },
    ];
  };
  return (
    <View class="gap-3">
      <If
        when={attribution() !== undefined}
        else={<Text class="text-sm text-muted-foreground">{nwError() ?? "正在计算变动归因…"}</Text>}
      >
        <Each of={rows()} key={(row) => row.id}>
          {(row) => (
            <View
              testID={`analytics-attribution-${row().id}`}
              class="flex-row items-center justify-between gap-2 border-b border-border py-1.5 last:border-b-0"
            >
              <Text class="text-sm text-muted-foreground">{row().label}</Text>
              <Text
                class="text-sm font-medium"
                classList={{ "text-foreground": row().minor >= 0, "text-down": row().minor < 0 }}
              >
                {amount(row().minor)}
              </Text>
            </View>
          )}
        </Each>
        <Text class="text-xs text-muted-foreground">
          净资产变化 = 投资损益 + 汇率影响 + 净流入 + 收支与其他；负债增加会减少净资产。
        </Text>
      </If>
      <If when={report()?.missingPrices ?? false}>
        <Text testID="analytics-attribution-missing-prices" class="text-xs text-down">
          有持仓缺少价格，投资损益和净资产可能不完整。
        </Text>
      </If>
      <If when={report()?.missingFx ?? false}>
        <Text testID="analytics-attribution-missing-fx" class="text-xs text-down">
          有余额或持仓缺少汇率，归因可能不完整。
        </Text>
      </If>
      <If when={report()?.estimatedFx ?? false}>
        <Text testID="analytics-attribution-estimated-fx" class="text-xs text-down">
          期初汇率由最新值回推，汇率影响是估算值。
        </Text>
      </If>
    </View>
  );
}

function NetWorthPanel(props: { id: string }) {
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
function ConsumptionPage() {
  return (
    <View class="gap-4">
      <View class="flex-row flex-wrap gap-2">
        <Each of={CONSUMPTION_PERIODS} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={item().label}
              selected={period() === item().id}
              testID={`analytics-period-${item().id}`}
              onPress={() => period.set(item().id)}
            />
          )}
        </Each>
      </View>
      <Each of={layout().consumption} key={(id) => id}>
        {(id) => <ConsumptionPanel id={id()} />}
      </Each>
      <PanelManager page="consumption" />
    </View>
  );
}

function InvestmentPage() {
  return (
    <View class="gap-4">
      <Each of={layout().investment} key={(id) => id}>
        {(id) => <InvestmentPanel id={id()} />}
      </Each>
      <PanelManager page="investment" />
    </View>
  );
}

function NetWorthPage() {
  return (
    <View class="gap-4">
      <Each of={layout().networth} key={(id) => id}>
        {(id) => <NetWorthPanel id={id()} />}
      </Each>
      <PanelManager page="networth" />
    </View>
  );
}

function templateLines(): { id: string; text: string }[] {
  return templateText(reportTemplate())
    .split("\n")
    .map((text, index) => ({ id: String(index), text }));
}

function AnnualReport() {
  const report = () => annualReport();
  return (
    <View class="gap-4">
      <View class="flex-row items-start justify-between gap-2">
        <View class="flex-1 gap-1">
          <Text class="text-xl font-semibold text-foreground">年度报告与分享</Text>
          <Text class="text-sm text-muted-foreground">
            选择一个年份和分享模板；预览和导出的数字都来自当前账本。
          </Text>
        </View>
        <Button
          label="返回"
          variant="ghost"
          testID="analytics-report-close"
          onPress={() => {
            reportOpen.set(false);
            reportMessage.set(null);
          }}
        />
      </View>
      <View class="gap-2">
        <SectionLabel>年份</SectionLabel>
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
        <SectionLabel>分享模板</SectionLabel>
        <View class="flex-row flex-wrap gap-2">
          <Each of={SHARE_TEMPLATES} key={(template) => template.id}>
            {(template) => (
              <Chip
                label={template().label}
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
        <Button label="分享" testID="analytics-report-share" onPress={() => void shareCurrentReport()} />
        <Button
          label="复制文本"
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
          正在计算年度净资产数据…
        </Text>
      </If>
      <If when={report()?.missingPrices ?? false}>
        <Text testID="analytics-report-missing-prices" class="text-xs text-down">
          有持仓缺少价格，年度报告中的净资产可能不完整。
        </Text>
      </If>
      <If when={report()?.missingFx ?? false}>
        <Text testID="analytics-report-missing-fx" class="text-xs text-down">
          有余额或持仓缺少汇率，年度报告中的净资产可能不完整。
        </Text>
      </If>
    </View>
  );
}

export function Analytics() {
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
  return (
    <Scroll testID="analytics-scroll" class="flex-1">
      <View class="gap-5 p-5 pt-6">
        <View class="flex-row items-start justify-between gap-2">
          <View class="flex-1 gap-1">
            <Text class="text-2xl font-semibold text-foreground">分析</Text>
            <Text class="text-sm text-muted-foreground">
              消费、投资和净资产都从当前账本计算。面板可以增删、排序，布局保存在本机。
            </Text>
          </View>
          <If when={!reportOpen()}>
            <Button
              label="年度报告"
              variant="ghost"
              testID="analytics-report-open"
              onPress={() => {
                reportMessage.set(null);
                reportOpen.set(true);
              }}
            />
          </If>
        </View>
        <If when={reportOpen()}>
          <AnnualReport />
        </If>
        <If when={!reportOpen()}>
          <View class="flex-row flex-wrap gap-2">
            <Each of={ANALYTICS_PAGES} key={(item) => item.id}>
              {(item) => (
                <Chip
                  label={item().label}
                  selected={page() === item().id}
                  testID={`analytics-page-${item().id}`}
                  onPress={() => page.set(item().id)}
                />
              )}
            </Each>
          </View>
          <If when={page() === "consumption"}>
            <ConsumptionPage />
          </If>
          <If when={page() === "investment"}>
            <InvestmentPage />
          </If>
          <If when={page() === "networth"}>
            <NetWorthPage />
          </If>
        </If>
      </View>
    </Scroll>
  );
}
