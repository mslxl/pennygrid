// The screens of the app: 概览 (home), 分析, 规划 and 资产 with the account
// detail. Each follows the same rules: one hero number, segmented sub-views,
// forms and details on demand in a side sheet (full screen on phones), rare
// actions behind ⋮. The ledger screen lives in `activity.tsx`.

import { Canvas, effect, Scroll, signal, Text, token, View } from "nsh";
import type { JSX } from "nsh";
import { t } from "nsh/i18n";
import type { Account, Budget } from "wealth-native";
import { TransactionDays } from "./activity";
import {
  AnnualReport,
  analyticsEffects,
  ConsumptionPanel,
  InvestmentPanel,
  layout as panelLayout,
  NetWorthPanel,
  PanelManager,
  PeriodChooser,
  page as analyticsPage,
  period as analyticsPeriod,
  reportOpen,
} from "./analytics";
import {
  AccountBalances,
  AccountForm,
  CreditCardCard,
  CrossBookCard,
  FxRates,
  InvestmentCard,
  type InvestmentSection,
  OpeningForm,
  AccountSettings,
  PerformanceCard,
} from "./overview";
import {
  BudgetForm,
  BudgetRow,
  FirePlanSection,
  focusText,
  plansFocus,
  GoalForm,
  GoalsSection,
  InstallmentForm,
  LoanForm,
  message as planMessage,
  PlanForm,
  PlanRow,
  Review,
  RiskLabSection,
  SavingForm,
} from "./plans";
import { accountColor, accountIcon, categoryColor, categoryIcon, Icon, IconBadge } from "./icons";
import { openedAccount } from "./links";
import { kindLabel, money, netWorthReport, shown, switchBook, today } from "./state";
import { Action, Columns, EmptyState, Hero, layout, More, pad, SectionTitle, Segmented, WithSheet } from "./ui";


const fmt = (minor: number) => money(minor, shown().totals.scale, shown().totals.currency);
const thisMonth = () => today().slice(0, 7);

function monthTotals() {
  const tx = shown().transactions.filter((item) => item.occurredOn.startsWith(thisMonth()));
  const sum = (kind: string) =>
    tx.filter((item) => item.primitive === kind).reduce((total, item) => total + item.amountMinor, 0);
  return { expense: sum("expense"), income: sum("income") };
}

/** Where a page asks the shell to go (tab + optional settings row). */
export type Navigate = (tab: string, setting?: string) => void;

// ---------- accounts grouped, with subtotals ----------


function primary(account: Account) {
  return account.balances.find((balance) => balance.currency === account.primaryCurrency) ?? account.balances[0];
}

function accountGroups() {
  const accounts = shown().accounts.filter((account) => !account.archived);
  const archived = shown().accounts.filter((account) => account.archived);
  const sections = shown().groups.map((group) => ({
    id: group.id,
    name: group.name,
    accounts: accounts.filter((account) => account.groupId === group.id),
  }));
  const known = shown().groups.map((group) => group.id);
  sections.push({ id: "", name: t("pages.accounts.ungrouped"), accounts: accounts.filter((account) => !known.includes(account.groupId)) });
  return sections
    .concat(archived.length > 0 ? [{ id: "archived", name: t("pages.accounts.archived"), accounts: archived }] : [])
    .filter((section) => section.accounts.length > 0)
    .map((section) => ({
      ...section,
      // Subtotal in the book currency; other currencies are left out of it.
      subtotal: section.accounts
        .flatMap((account) => account.balances)
        .filter((balance) => balance.currency === shown().totals.currency)
        .reduce((total, balance) => total + balance.amountMinor, 0),
    }));
}

function AccountList(props: { onOpen: (id: string) => void }) {
  return (
    <View class="gap-5">
      <Each of={accountGroups()} key={(section) => section.id || "none"}>
        {(section) => (
          <View class="gap-1">
            <SectionTitle right={fmt(section().subtotal)}>{section().name}</SectionTitle>
            <View class="rounded-(--radius) border border-border bg-card px-4">
              <Each of={section().accounts} key={(account) => account.id}>
                {(account) => (
                  <View
                    role="button"
                    testID={`account-open-${account().id}`}
                    onPress={() => props.onOpen(account().id)}
                    class="flex-row items-center gap-3 border-b border-border py-3 active:opacity-70"
                  >
                    <IconBadge name={accountIcon(account().kind)} color={accountColor(account().kind)} />
                    <View class="flex-1">
                      <Text class="text-sm text-foreground">{account().name}</Text>
                      <View class="flex-row items-center gap-1.5">
                        <Text class="text-xs text-muted-foreground">{kindLabel(account().kind)}</Text>
                        <If when={account().hidden}>
                          <Text class="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{t("pages.accounts.hidden")}</Text>
                        </If>
                        <If when={account().archived}>
                          <Text class="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{t("pages.accounts.archived")}</Text>
                        </If>
                      </View>
                    </View>
                    <Text class="text-sm font-medium text-foreground">
                      {primary(account()) ? money(primary(account())!.amountMinor, primary(account())!.scale, primary(account())!.currency) : "—"}
                    </Text>
                    <Text class="text-sm text-muted-foreground">›</Text>
                  </View>
                )}
              </Each>
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}

// ---------- budgets as progress bars ----------

function barColor(percent: number): string {
  return percent >= 100 ? token("down") : percent >= 80 ? token("chart-4") : token("primary");
}

function BudgetBars(props: { budgets: Budget[]; limit?: number }) {
  const shownBudgets = () => props.budgets.slice(0, props.limit ?? props.budgets.length);
  return (
    <View class="gap-3">
      <Each of={shownBudgets()} key={(budget) => budget.id}>
        {(budget) => {
          const percent = () =>
            budget().totalBudgetMinor > 0 ? Math.round((budget().totalActualMinor / budget().totalBudgetMinor) * 100) : 0;
          const cash = (minor: number) => money(minor, budget().scale, budget().currency);
          return (
            <View testID={`home-budget-${budget().id}`} class="gap-1.5">
              <View class="flex-row items-center gap-2">
                <Icon size="sm" name="budget" color={barColor(percent())} />
                <Text class="flex-1 text-sm text-foreground">{budget().name}</Text>
                <Text class="text-xs text-muted-foreground">{`${cash(budget().totalActualMinor)} / ${cash(budget().totalBudgetMinor)}`}</Text>
              </View>
              <View class="h-1.5 w-full rounded-full bg-muted">
                <View class="h-1.5 rounded-full" style={{ width: `${Math.min(100, percent())}%` as `${number}%`, backgroundColor: barColor(percent()) }} />
              </View>
              <Text class="text-xs" style={{ color: budget().totalRemainingMinor < 0 ? token("down") : token("muted-foreground") }}>
                {budget().totalRemainingMinor < 0
                  ? t("pages.budget.over", { amount: cash(-budget().totalRemainingMinor), period: budget().periodKey })
                  : t("pages.budget.left", { amount: cash(budget().totalRemainingMinor), percent: percent(), period: budget().periodKey })}
              </Text>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

/** Warnings about the net worth (missing FX rates or prices, hidden accounts):
 * small chips next to the number, nothing when all is well. */
function StatusHints() {
  const hints = () =>
    [
      shown().totals.missingFx ? { id: "missing-fx", label: t("pages.home.missingFx") } : null,
      shown().totals.missingPrices ? { id: "missing-prices", label: t("pages.home.missingPrices") } : null,
      shown().accounts.some((account) => account.hidden) ? { id: "hidden", label: t("pages.home.hidden") } : null,
    ].filter((hint) => hint !== null);
  return (
    <If when={hints().length > 0}>
              <View class="flex-row gap-2">
                <Each of={hints()} key={(hint) => hint.id}>
                  {(hint) => (
                    <View testID={hint().id === "hidden" ? "hidden-note" : `hint-${hint().id}`} class="rounded-full border border-border px-2 py-0.5">
                      <Text class="text-xs text-down">{`● ${hint().label}`}</Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>
  );
}

// ---------- 05 首页 ----------

const homeRange = signal("1y");
const homeMenu = signal(false);
const RANGES = [
  { id: "1m", label: "1M", days: 31 },
  { id: "3m", label: "3M", days: 92 },
  { id: "1y", label: "1Y", days: 365 },
  { id: "all", label: "pages.home.rangeAll", days: 0 },
];

function shiftDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function trendPoints(): number[] {
  void shown().transactions.length;
  const range = RANGES.find((item) => item.id === homeRange()) ?? RANGES[2];
  try {
    const report = netWorthReport(range.days ? shiftDays(today(), range.days) : "2000-01-01", today());
    return report.points.map((point) => point.netWorthMinor);
  } catch {
    return [];
  }
}

/** An axis-less area chart of net worth. */
function TrendChart() {
  return (
    <View class="gap-3">
      <Canvas
        class="h-40 w-full"
        draw={(cx, size) => {
          const values = trendPoints();
          if (values.length < 2) return;
          const min = Math.min(...values);
          const max = Math.max(...values);
          const spread = max - min || 1;
          const x = (index: number) => (index / (values.length - 1)) * size.width;
          const y = (value: number) => size.height - 8 - ((value - min) / spread) * (size.height - 16);
          cx.beginPath();
          cx.moveTo(0, size.height);
          values.forEach((value, index) => cx.lineTo(x(index), y(value)));
          cx.lineTo(size.width, size.height);
          cx.closePath();
          cx.fillStyle = `${token("chart-1").slice(0, 7)}22`;
          cx.fill();
          cx.beginPath();
          values.forEach((value, index) => (index === 0 ? cx.moveTo(x(index), y(value)) : cx.lineTo(x(index), y(value))));
          cx.strokeStyle = token("chart-1");
          cx.lineWidth = 2;
          cx.stroke();
        }}
      />
      <If when={trendPoints().length < 2}>
        <Text class="text-xs text-muted-foreground">{t("pages.home.trendEmpty")}</Text>
      </If>
      <View class="flex-row gap-1">
        <Each of={RANGES} key={(item) => item.id}>
          {(item) => (
            <View
              role="button"
              onPress={() => homeRange.set(item().id)}
              class="rounded-full px-3 py-1 active:opacity-70"
              classList={{ "bg-muted": homeRange() === item().id }}
            >
              <Text class="text-xs text-foreground">{item().label.startsWith("pages.") ? t(item().label) : item().label}</Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}

export function HomePage(props: { navigate: Navigate }) {
  return (
    <Scroll class="flex-1">
      <View class={`gap-8 ${pad()}`}>
        <View class="flex-row items-start justify-between">
          <View class="flex-1 gap-1">
            <Text testID="home-book" class="text-xs text-muted-foreground">{shown().bookName}</Text>
            <Hero
              label={t("pages.netWorth")}
              value={fmt(shown().totals.netWorthMinor)}
              sub={t("pages.home.month", { expense: fmt(monthTotals().expense), income: fmt(monthTotals().income) })}
            />
            <StatusHints />
          </View>
          <More
            testID="home-more"
            open={homeMenu}
            setOpen={(open) => homeMenu.set(open)}
            items={[
              ...shown().books.filter((book) => !book.active).map((book) => ({ label: t("pages.home.switchBook", { name: book.name }), icon: "books", testID: `menu-switch-${book.id}`, onPress: () => void switchBook(book.id) })),
              { label: t("app.settings.import"), icon: "import", testID: "menu-import", onPress: () => props.navigate("settings", "import") },
              { label: t("pages.home.syncNow"), icon: "sync", testID: "menu-sync", onPress: () => props.navigate("settings", "sync") },
            ]}
          />
        </View>
        <If when={shown().budgets.length > 0}>
          <View class="gap-3">
            <SectionTitle right={shown().budgets.length > 3 ? t("pages.budget.count", { count: shown().budgets.length }) : undefined}>{t("pages.budget.title")}</SectionTitle>
            <View class="rounded-(--radius) border border-border bg-card p-4">
              <BudgetBars budgets={shown().budgets} limit={3} />
            </View>
            <View role="button" onPress={() => props.navigate("plans")} class="self-start active:opacity-70">
              <Text class="text-xs text-primary">{t("pages.budget.all")}</Text>
            </View>
          </View>
        </If>
        <TrendChart />
        <Columns
          left={
            <>
              <SectionTitle>{t("pages.accounts.title")}</SectionTitle>
              <AccountList onOpen={(id) => { openedAccount.set(id); props.navigate("assets"); }} />
            </>
          }
          right={
            <>
              <SectionTitle>{t("pages.recent")}</SectionTitle>
              <TransactionDays transactions={shown().transactions.slice(0, 10)} />
            </>
          }
        />
      </View>
    </Scroll>
  );
}

// ---------- 08 分析 ----------

/** Every category's all-time total, income and expense alike (adjustments left out). */
function CategoryTotals() {
  const rows = () => shown().categories.filter((category) => category.kind !== "adjustment" && category.totalMinor !== 0);
  return (
    <View testID="category-totals" class="gap-3 rounded-(--radius) border border-border bg-card p-4">
      <SectionTitle right={t("pages.categories.allTime")}>{t("pages.categories.title")}</SectionTitle>
      <If when={rows().length > 0} else={<Text class="text-sm text-muted-foreground">{t("pages.categories.empty")}</Text>}>
        <Each of={rows()} key={(category) => category.id}>
          {(category) => (
            <View testID={`category-total-${category().id}`} class="flex-row items-center gap-3 border-b border-border py-2">
              <IconBadge name={categoryIcon(category().id, category().name)} color={categoryColor(categoryIcon(category().id, category().name))} />
              <Text class="flex-1 text-sm text-foreground">{category().name}</Text>
              <Text class="text-sm font-medium" style={{ color: category().kind === "income" ? token("up") : token("foreground") }}>
                {category().missingFx ? t("pages.home.missingFx") : money(category().totalMinor, category().scale, category().currency)}
              </Text>
            </View>
          )}
        </Each>
      </If>
    </View>
  );
}

const analyticsMenu = signal(false);
const analyticsSheet = signal<"panels" | null>(null);

function PanelGrid(props: { ids: string[]; render: (id: string) => JSX.Element }) {
  const wide = () => layout() === "wide";
  const column = (side: number) => props.ids.filter((_, index) => !wide() || index % 2 === side);
  return (
    <View class="gap-4" classList={{ "flex-row items-start": wide() }}>
      <View class="gap-4" classList={{ "flex-1": wide() }}>
        <Each of={column(0)} key={(id) => id}>{(id) => props.render(id())}</Each>
      </View>
      <If when={wide()}>
        <View class="flex-1 gap-4">
          <Each of={column(1)} key={(id) => id}>{(id) => props.render(id())}</Each>
        </View>
      </If>
    </View>
  );
}

export function AnalyticsPage() {
  analyticsEffects();
  const pageItems = () => [
    { id: "consumption", label: t("pages.analytics.consumption") },
    { id: "investment", label: t("pages.analytics.investment") },
    { id: "networth", label: t("pages.netWorth") },
  ];
  return (
    <WithSheet
      title={analyticsSheet() === "panels" ? t("pages.analytics.editPanels") : null}
      onClose={() => analyticsSheet.set(null)}
      sheet={() => <PanelManager page={analyticsPage()} />}
    >
      <Scroll class="flex-1">
        <View class={`gap-5 ${pad()}`}>
          <If when={reportOpen()}>
            <View role="button" testID="report-back" onPress={() => reportOpen.set(false)} class="active:opacity-70">
              <Text class="text-sm text-primary">{t("pages.analytics.back")}</Text>
            </View>
            <AnnualReport />
          </If>
          <If when={!reportOpen()}>
            <View class="flex-row items-start justify-between gap-3">
              <View class="flex-1 gap-3">
                <Text class="text-xl font-semibold text-foreground">{t("app.nav.analytics")}</Text>
                <View class="flex-row flex-wrap items-center gap-3">
                  <Segmented items={pageItems()} value={analyticsPage()} onChange={(id) => analyticsPage.set(id as ReturnType<typeof pageItems>[number]["id"] as never)} />
                  <If when={analyticsPage() === "consumption"}>
                    <PeriodChooser value={analyticsPeriod()} onChange={(next) => analyticsPeriod.set(next)} testPrefix="analytics-period" />
                  </If>
                </View>
              </View>
              <More
                testID="analytics-more"
                open={analyticsMenu}
                setOpen={(open) => analyticsMenu.set(open)}
                items={[
                  { label: t("pages.analytics.editPanels"), icon: "widgets", testID: "menu-panels", onPress: () => analyticsSheet.set("panels") },
                  { label: t("pages.analytics.report"), icon: "audit", testID: "menu-report", onPress: () => reportOpen.set(true) },
                ]}
              />
            </View>
            <If when={analyticsPage() === "consumption"}>
              <PanelGrid
                ids={panelLayout().consumption}
                render={(id) =>
                  id === "budgets" ? (
                    <View testID="panel-consumption-budgets" class="gap-3 rounded-(--radius) border border-border bg-card p-4">
                      <SectionTitle>{t("pages.budget.usage")}</SectionTitle>
                      <If when={shown().budgets.length > 0} else={<Text class="text-sm text-muted-foreground">{t("pages.budget.empty")}</Text>}>
                        <BudgetBars budgets={shown().budgets} />
                      </If>
                    </View>
                  ) : (
                    <ConsumptionPanel id={id} />
                  )
                }
              />
              <CategoryTotals />
            </If>
            <If when={analyticsPage() === "investment"}>
              <PanelGrid ids={panelLayout().investment} render={(id) => <InvestmentPanel id={id} />} />
            </If>
            <If when={analyticsPage() === "networth"}>
              <PanelGrid ids={panelLayout().networth} render={(id) => <NetWorthPanel id={id} />} />
            </If>
          </If>
        </View>
      </Scroll>
    </WithSheet>
  );
}

// ---------- 09 规划 ----------

const plansTab = signal("budgets");
const newKind = signal<string | null>(null);
const goalDetail = signal(false);
const NEW_KINDS = [
  { id: "plan", icon: "repeat", label: "pages.plans.kind.plan", form: () => <PlanForm /> },
  { id: "installment", icon: "installment", label: "pages.plans.kind.installment", form: () => <InstallmentForm /> },
  { id: "loan", icon: "loan", label: "pages.plans.kind.loan", form: () => <LoanForm /> },
  { id: "saving", icon: "saving", label: "pages.plans.kind.saving", form: () => <SavingForm /> },
  { id: "budget", icon: "budget", label: "pages.plans.kind.budget", form: () => <BudgetForm /> },
  { id: "goal", icon: "goal", label: "pages.plans.kind.goal", form: () => <GoalForm /> },
];
const PLAN_TYPE: Record<string, string> = { installment: "pages.plans.kind.installment", loan: "pages.plans.kind.loan", saving: "pages.plans.kind.saving" };

export function PlansPage() {
  // A link or reminder focuses one item: show the sub-view that holds it.
  effect(() => {
    const focus = plansFocus();
    if (!focus) return;
    plansTab.set(focus.kind === "budget" ? "budgets" : focus.kind === "goal" ? "goals" : "plans");
  });
  const sheetTitle = () => {
    if (goalDetail()) return t("pages.plans.fire");
    if (newKind() === null) return null;
    return newKind() === ""
      ? t("pages.plans.new")
      : t("pages.plans.newKind", { kind: t(NEW_KINDS.find((item) => item.id === newKind())?.label ?? "") });
  };
  return (
    <WithSheet
      title={sheetTitle()}
      onClose={() => { newKind.set(null); goalDetail.set(false); }}
      sheet={() => (
        <If when={goalDetail()} else={
          <If when={newKind() === ""} else={NEW_KINDS.find((item) => item.id === newKind())?.form()}>
            <View class="rounded-(--radius) border border-border bg-card">
              <Each of={NEW_KINDS} key={(item) => item.id}>
                {(item) => (
                  <View role="button" testID={`plans-new-${item().id}`} onPress={() => newKind.set(item().id)} class="flex-row items-center gap-3 border-b border-border px-4 py-3 active:opacity-70">
                    <Icon name={item().icon} />
                    <Text class="flex-1 text-sm text-foreground">{t(item().label)}</Text>
                    <Text class="text-sm text-muted-foreground">›</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
        }>
          <FirePlanSection />
          <RiskLabSection />
        </If>
      )}
    >
      <Scroll class="flex-1">
        <View class={`gap-5 ${pad()}`}>
          <View class="flex-row items-center justify-between">
            <Text class="text-xl font-semibold text-foreground">{t("app.nav.plans")}</Text>
            <Action primary testID="plans-new" icon="record" label={t("pages.plans.new")} onPress={() => { goalDetail.set(false); newKind.set(""); }} />
          </View>
          <If when={plansFocus()}>
            {(focus) => (
              <View testID="plans-focus" class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-muted px-3 py-2">
                <Text class="flex-1 text-sm text-foreground">{focusText(focus())}</Text>
                <Action testID="plans-focus-close" label={t("app.sheet.close")} onPress={() => plansFocus.set(null)} />
              </View>
            )}
          </If>
          <Segmented
            items={[{ id: "budgets", label: t("pages.budget.title") }, { id: "plans", label: t("pages.plans.plans") }, { id: "goals", label: t("pages.plans.goals") }]}
            value={plansTab()}
            onChange={(id) => plansTab.set(id)}
          />
          <If when={planMessage() !== null}>
            <Text class="text-sm text-muted-foreground">{planMessage() ?? ""}</Text>
          </If>
          <If when={plansTab() === "budgets"}>
            <If when={shown().budgets.length > 0} else={<EmptyState text={t("pages.budget.empty")} action={t("pages.budget.new")} onPress={() => newKind.set("budget")} />}>
              <View class="gap-3">
                <Each of={shown().budgets} key={(budget) => budget.id}>{(budget) => <BudgetRow budget={budget()} />}</Each>
              </View>
            </If>
          </If>
          <If when={plansTab() === "plans"}>
            <Review />
            <If when={shown().plans.length > 0} else={<EmptyState text={t("pages.plans.empty")} action={t("pages.plans.newPlan")} onPress={() => newKind.set("")} />}>
              <View class="gap-3">
                <Each of={shown().plans} key={(plan) => plan.id}>
                  {(plan) => (
                    <View class="gap-1">
                      <View class="flex-row items-center gap-1.5">
                        <Icon size="sm" name={plan().planType && PLAN_TYPE[plan().planType] ? plan().planType : "repeat"} />
                        <Text class="text-xs text-muted-foreground">{t(PLAN_TYPE[plan().planType] ?? "pages.plans.kind.plan")}</Text>
                      </View>
                      <PlanRow plan={plan()} />
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </If>
          <If when={plansTab() === "goals"}>
            <GoalsSection />
            <Action testID="plans-fire" icon="goal" label={t("pages.plans.fireOpen")} onPress={() => { newKind.set(null); goalDetail.set(true); }} />
          </If>
        </View>
      </Scroll>
    </WithSheet>
  );
}

// ---------- 10 资产 + 账户详情 ----------

const assetsSheet = signal<string | null>(null);
const assetsMenu = signal(false);
const ASSET_SHEETS: Record<string, { title: string; body: () => JSX.Element }> = {
  new: { title: "pages.assets.new", body: () => <AccountForm /> },
  opening: { title: "pages.assets.opening", body: () => <OpeningForm /> },
  fx: { title: "pages.assets.fx", body: () => <FxRates /> },
  cross: { title: "pages.assets.cross", body: () => <CrossBookCard /> },
};

export function AssetsPage() {
  const account = () => shown().accounts.find((item) => item.id === openedAccount());
  return (
    <If when={account()} else={
      <WithSheet
        title={assetsSheet() ? t(ASSET_SHEETS[assetsSheet()!]?.title ?? "") : null}
        onClose={() => assetsSheet.set(null)}
        sheet={() => ASSET_SHEETS[assetsSheet() ?? ""]?.body()}
      >
        <Scroll class="flex-1">
          <View class={`gap-6 ${pad()}`}>
            <View class="flex-row items-start justify-between gap-3">
              <View class="flex-1">
                <Hero
                  small
                  label={t("pages.netWorth")}
                  value={fmt(shown().totals.netWorthMinor)}
                  sub={t("pages.assets.totals", { assets: fmt(shown().totals.assetsMinor), liabilities: fmt(shown().totals.liabilitiesMinor) })}
                />
                <StatusHints />
              </View>
              <View class="flex-row items-start gap-1">
                <Action primary testID="assets-new-account" icon="record" label={t("pages.assets.new")} onPress={() => assetsSheet.set("new")} />
                <More
                  testID="assets-more"
                  open={assetsMenu}
                  setOpen={(open) => assetsMenu.set(open)}
                  items={[
                    { label: t("pages.assets.opening"), icon: "opening", testID: "menu-opening", onPress: () => assetsSheet.set("opening") },
                    { label: t("pages.assets.fx"), icon: "fx", testID: "menu-fx", onPress: () => assetsSheet.set("fx") },
                    { label: t("pages.assets.cross"), icon: "books", testID: "menu-cross", onPress: () => assetsSheet.set("cross") },
                  ]}
                />
              </View>
            </View>
            <AccountList onOpen={(id) => { assetsSheet.set(null); openedAccount.set(id); }} />
          </View>
        </Scroll>
      </WithSheet>
    }>
      {(item) => <AccountPage account={item()} />}
    </If>
  );
}

const detailTab = signal("overview");
const recordSheet = signal(false);
const recordSection = signal<InvestmentSection>("trade");
const RECORD_SECTIONS: { id: InvestmentSection; icon: string; label: string }[] = [
  { id: "trade", icon: "trade", label: "pages.account.records.trade" },
  { id: "action", icon: "split", label: "pages.account.records.action" },
  { id: "option", icon: "option", label: "pages.account.records.option" },
  { id: "bond", icon: "bond", label: "pages.account.records.bond" },
  { id: "income", icon: "dividend", label: "pages.account.records.income" },
  { id: "price", icon: "price", label: "pages.account.records.price" },
];

/** Opens the record sheet on one of the six records. */
function openRecordSection(section: InvestmentSection) {
  recordSection.set(section);
  recordSheet.set(true);
  // The holdings stay in view behind the sheet while records change them.
  detailTab.set("holdings");
}
function AccountPage(props: { account: Account }) {
  const investment = () => props.account.kind === "investment";
  const tabs = () => [
    { id: "overview", label: t("pages.account.overview") },
    { id: "activity", label: t("pages.account.activity") },
    ...(investment() ? [{ id: "holdings", label: t("pages.account.holdings") }] : []),
    ...(props.account.kind === "credit" ? [{ id: "bills", label: t("pages.account.bills") }] : []),
    { id: "settings", label: t("pages.account.settings") },
  ];
  const related = () =>
    shown().transactions.filter((item) => item.accountId === props.account.id || item.toAccountId === props.account.id);
  const balance = () => primary(props.account);
  return (
    <WithSheet
      title={recordSheet() ? t("pages.account.recordTitle") : null}
      onClose={() => recordSheet.set(false)}
      sheet={() => (
        <>
          <View class="flex-row flex-wrap gap-2">
            <Each of={RECORD_SECTIONS} key={(item) => item.id}>
              {(item) => (
                <View
                  role="button"
                  testID={`record-${item().id}`}
                  onPress={() => recordSection.set(item().id)}
                  class="w-24 items-center gap-1.5 rounded-(--radius) border py-2.5 active:opacity-70"
                  classList={{
                    "border-primary bg-muted": recordSection() === item().id,
                    "border-border bg-card": recordSection() !== item().id,
                  }}
                >
                  <Icon name={item().icon} color={recordSection() === item().id ? token("primary") : undefined} />
                  <Text class="text-xs text-foreground">{t(item().label)}</Text>
                </View>
              )}
            </Each>
          </View>
          <Action
            testID="record-instrument"
            icon="record"
            active={recordSection() === "instrument"}
            label={t("pages.account.records.instrument")}
            onPress={() => recordSection.set("instrument")}
          />
          <InvestmentCard account={props.account} section={recordSection()} />
        </>
      )}
    >
      <Scroll class="flex-1">
        <View class={`gap-5 ${pad()}`}>
          <View role="button" testID="account-back" onPress={() => { openedAccount.set(null); detailTab.set("overview"); }} class="active:opacity-70">
            <Text class="text-sm text-primary">{t("pages.account.back")}</Text>
          </View>
          <View class="flex-row items-end justify-between gap-3">
            <IconBadge name={accountIcon(props.account.kind)} color={accountColor(props.account.kind)} />
            <View class="flex-1">
            <Hero
              small
              label={`${props.account.name} · ${kindLabel(props.account.kind)}`}
              value={balance() ? money(balance()!.amountMinor, balance()!.scale, balance()!.currency) : "—"}
            />
            </View>
            <If when={investment()}>
              <Action primary testID="account-record" icon="record" label={t("pages.account.record")} onPress={() => openRecordSection(recordSection())} />
            </If>
          </View>
          <Segmented items={tabs()} value={tabs().some((tab) => tab.id === detailTab()) ? detailTab() : "overview"} onChange={(id) => detailTab.set(id)} />
          <If when={detailTab() === "overview" || !tabs().some((tab) => tab.id === detailTab())}>
            <AccountBalances account={props.account} />
            <If when={investment()}>
              <PerformanceCard account={props.account} />
            </If>
            <SectionTitle>{t("pages.recent")}</SectionTitle>
            <TransactionDays transactions={related().slice(0, 8)} />
          </If>
          <If when={detailTab() === "activity"}>
            <TransactionDays transactions={related()} />
          </If>
          <If when={detailTab() === "holdings"}>
            <InvestmentCard account={props.account} section="holdings" />
          </If>
          <If when={detailTab() === "bills"}>
            <CreditCardCard account={props.account} />
          </If>
          <If when={detailTab() === "settings"}>
            <AccountSettings account={props.account} />
            <If when={investment()}>
              <View class="gap-4 rounded-(--radius) border border-border bg-card p-4">
                <InvestmentCard account={props.account} section="costBasis" />
              </View>
            </If>
          </If>
        </View>
      </Scroll>
    </WithSheet>
  );
}
