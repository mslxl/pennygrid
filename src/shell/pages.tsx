// The screens of the app: Overview (home), Analytics, Plans and Assets with the account
// detail. Each follows the same rules: one hero number, segmented sub-views,
// forms and details on demand in a side sheet (full screen on phones), rare
// actions behind ⋮. The ledger screen lives in `activity.tsx`.

import { AccountCurrencyCard, accountTotal, accountTotalText, creditLeft } from "../accounts/accountCurrencies";
import { createMotion, effect, Scroll, signal, Text, token, View } from "nsh";
import type { JSX } from "nsh";
import { t } from "nsh/i18n";
import type { Account, Budget, NetWorthReport } from "wealth-native";
import { showEntries, TransactionDays } from "../transactions/activity";
import { awaited, openTotal } from "../transactions/reimburse";
import { NetWorthChart } from "../ui/charts";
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
} from "../analytics/analytics";
import { consumptionReport } from "../analytics/reports";
import { CreditCardCard } from "../accounts/creditCard";
import { AccountForm, accountFormBack, accountFormCanBack, accountFormTitle } from "../accounts/forms";
import { InvestmentCard, type InvestmentSection } from "../accounts/investment";
import { PerformanceCard } from "../accounts/performance";
import { AccountBalances, AccountDangerZone, AccountSettings } from "../accounts/settings";
import { CrossBookCard } from "../sharing/books";
import { BudgetForm, BudgetRow } from "../plans/budgets";
import { FirePlanSection } from "../plans/fire";
import { focusText, plansFocus } from "../plans/focus";
import { GoalForm, GoalsSection } from "../plans/goals";
import { InstallmentForm } from "../plans/installments";
import { LoanForm } from "../plans/loans";
import { PlanRow } from "../plans/planRow";
import { BillsSection } from "../plans/bills";
import { PlanForm, prefillPlan } from "../plans/recurring";
import { PortfolioChooser } from "../investments/portfolios";
import { Review } from "../plans/review";
import { RiskLabSection } from "../plans/risk";
import { SavingForm } from "../plans/savings";
import { message as planMessage } from "../plans/shared";
import { accountColor, accountIcon, categoryColor, categoryIcon, Icon, IconBadge } from "../ui/icons";
import { AccountBadge, CategoryBadge, categoryLabel, CurrencyBadge, currencyName } from "../ui/pickers";
import { holdingsOpen, marketOpen, openedAccount, recordOpen } from "./links";
import { waitingCount } from "./review";
import { prefillRecord } from "../transactions/record";
import { applyPayload, kindLabel, money, netWorthReport, shown, switchBook, today } from "../data/state";
import { Action, Chip, Columns, EmptyState, Hero, layout, More, pad, PushedPage, SectionTitle, Segmented, WithSheet } from "../ui/ui";
import { allowedAssetTypes } from "../investments/assetCatalog";
import { accountAssetNoun } from "../investments/assetPicker";
import { ALPACA } from "../brokers/alpaca";
import { BrokerSyncCard } from "../brokers/brokerSync";
import { IBKR } from "../brokers/ibkr";
import { institutionAccountSyncKind, TaxTreatment } from "../accounts/institutions";
import { AccountAllocationCard, CryptoValuationCard, HoldingsCalibrator, HoldingsPnlChart, PortfolioSummary } from "../investments/positions";
import { BalanceEditor } from "../accounts/balanceEdit";


const fmt = (minor: number) => money(minor, shown().totals.scale, shown().totals.currency);

/** This month's spending and income, as the analytics count them. */
function monthLine(): string {
  const report = consumptionReport(shown(), "this-month", today());
  return t("pages.home.month", { expense: fmt(report.expenseMinor), income: fmt(report.incomeMinor) });
}

/** Where a page asks the shell to go (tab + optional settings row). */
export type Navigate = (tab: string, setting?: string) => void;

// ---------- accounts grouped, with subtotals ----------


function primary(account: Account) {
  return account.balances.find((balance) => balance.currency === account.primaryCurrency) ?? account.balances[0];
}

function accountTotalIsNegative(account: Account): boolean {
  if (account.multiCurrency || account.kind === "investment") return accountTotal(account).minor < 0;
  return (primary(account)?.amountMinor ?? 0) < 0;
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
      subtotal: section.accounts.filter((account) => !account.outsideNetWorth).reduce((total, account) => total + accountTotal(account, shown().baseCurrency).minor, 0),
    }));
}

/** A multi-currency account's balances under its row, opened in place: one
 * line per currency, a card's limit left, and the way into its detail. */
function AccountCurrencies(props: { account: Account; onOpen: () => void }) {
  const motion = createMotion({ enter: { keyframes: { translateY: [-6, 0], opacity: [0, 1] }, duration: 180, easing: "easeOut" } });
  const left = () => creditLeft(props.account);
  return (
    <View testID={`account-currencies-${props.account.id}`} class="gap-0.5 border-b border-border pb-2 pl-12" style={motion.style}>
      <Each of={props.account.balances} key={(balance) => balance.currency}>
        {(balance) => (
          <View class="flex-row items-center gap-2 py-1">
            <CurrencyBadge size="sm" code={balance().currency} />
            <Text class="flex-1 text-sm text-muted-foreground">{currencyName(balance().currency)}</Text>
            <Text
              testID={`account-${props.account.id}-${balance().currency}`}
              class="text-sm"
              classList={{ "text-down": balance().amountMinor < 0, "text-foreground": balance().amountMinor >= 0 }}
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {money(balance().amountMinor, balance().scale, balance().currency)}
            </Text>
          </View>
        )}
      </Each>
      <If when={left() !== null}>
        <View class="flex-row items-center gap-2 py-1">
          <Text class="flex-1 text-xs text-muted-foreground">{t("pages.accounts.creditLeft")}</Text>
          <Text class="text-xs text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {t("pages.accounts.creditOf", {
              left: money(left() ?? 0, props.account.primaryScale, props.account.primaryCurrency),
              limit: money(props.account.creditLimitMinor, props.account.primaryScale, props.account.primaryCurrency),
            })}
          </Text>
        </View>
      </If>
      <View role="button" testID={`account-details-${props.account.id}`} onPress={props.onOpen} class="flex-row items-center gap-1 self-start py-1.5 active:opacity-70">
        <Text class="text-sm font-medium text-primary">{t("pages.accounts.details")}</Text>
        <Icon size="sm" name="forward" color={token("primary")} />
      </View>
    </View>
  );
}

function AccountList(props: { onOpen: (id: string) => void }) {
  // Multi-currency accounts open their balances in place first.
  const expanded = signal<string[]>([]);
  const toggle = (id: string) =>
    expanded.set(expanded().includes(id) ? expanded().filter((item) => item !== id) : [...expanded(), id]);
  return (
    <View class="gap-5">
      <Each of={accountGroups()} key={(section) => section.id || "none"}>
        {(section) => (
          <View class="gap-1">
            <SectionTitle right={fmt(section().subtotal)}>{section().name}</SectionTitle>
            <View class="rounded-(--radius) border border-border bg-card px-4">
              <Each of={section().accounts} key={(account) => account.id}>
                {(account) => (
                  <View>
                  <View
                    role="button"
                    testID={`account-open-${account().id}`}
                    accessibilityState={account().multiCurrency ? { expanded: expanded().includes(account().id) } : undefined}
                    onPress={() => (account().multiCurrency ? toggle(account().id) : props.onOpen(account().id))}
                    class="flex-row items-center gap-3 py-3 active:opacity-70"
                    classList={{ "border-b border-border": !expanded().includes(account().id) }}
                  >
                    <AccountBadge account={account()} />
                    <View class="flex-1">
                      <Text class="text-sm text-foreground">{account().name}</Text>
                      <View class="flex-row items-center gap-1.5">
                        <If when={account().hidden}>
                          <Text class="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{t("pages.accounts.hidden")}</Text>
                        </If>
                        <If when={account().outsideNetWorth}>
                          <Text class="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{t("pages.accounts.outside")}</Text>
                        </If>
                        <If when={account().archived}>
                          <Text class="rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{t("pages.accounts.archived")}</Text>
                        </If>
                      </View>
                    </View>
                    <View class="items-end">
                      <Text
                        testID={`account-total-${account().id}`}
                        class="text-sm font-medium"
                        classList={{ "text-down": accountTotalIsNegative(account()), "text-foreground": !accountTotalIsNegative(account()) }}
                      >
                        {account().multiCurrency || account().kind === "investment"
                          ? accountTotalText(account())
                          : primary(account())
                            ? money(primary(account())!.amountMinor, primary(account())!.scale, primary(account())!.currency)
                            : "—"}
                      </Text>
                      <If when={account().multiCurrency}>
                        <Text class="text-xs text-muted-foreground">{account().currencies.join(" · ")}</Text>
                      </If>
                    </View>
                    <Text class="text-sm text-muted-foreground">
                      {account().multiCurrency ? (expanded().includes(account().id) ? "⌃" : "⌄") : "›"}
                    </Text>
                  </View>
                  <If when={account().multiCurrency && expanded().includes(account().id)}>
                    <AccountCurrencies account={account()} onOpen={() => props.onOpen(account().id)} />
                  </If>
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
      shown().accounts.some((account) => account.outsideNetWorth && !account.archived)
        ? { id: "outside", label: t("pages.home.outside") }
        : null,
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

// ---------- 05 Home ----------

const homeRange = signal("1y");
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

function trendReport(): NetWorthReport | null {
  void shown().transactions.length;
  const range = RANGES.find((item) => item.id === homeRange()) ?? RANGES[2];
  try {
    return netWorthReport(range.days ? shiftDays(today(), range.days) : "2000-01-01", today());
  } catch {
    return null;
  }
}

/** Net worth over the chosen range, with each day's assets and liabilities on hover. */
function TrendChart() {
  const report = () => trendReport();
  return (
    <View class="gap-3">
      <NetWorthChart
        testID="home-networth-chart"
        class="h-40"
        points={report()?.points ?? []}
        scale={report()?.scale ?? 0}
        currency={report()?.currency ?? ""}
      />
      <If when={(report()?.points.length ?? 0) < 2}>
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
              sub={monthLine()}
            />
            <StatusHints />
          </View>
          <More
            testID="home-more"
            items={[
              ...shown().books.filter((book) => !book.active).map((book) => ({ label: t("pages.home.switchBook", { name: book.name }), icon: "books", testID: `menu-switch-${book.id}`, onPress: () => void switchBook(book.id) })),
              { label: t("market.title"), icon: "search", testID: "menu-market", onPress: () => marketOpen.set(true) },
              { label: t("app.settings.import"), icon: "import", testID: "menu-import", onPress: () => props.navigate("settings", "import") },
              { label: t("pages.home.syncNow"), icon: "sync", testID: "menu-sync", onPress: () => props.navigate("settings", "sync") },
            ]}
          />
        </View>
        <If when={awaited().length > 0}>
          <View
            role="button"
            testID="home-awaiting"
            onPress={() => showEntries({ awaiting: true })}
            class="flex-row items-center gap-3 rounded-(--radius) border border-border bg-card px-4 py-3 active:opacity-70"
          >
            <Icon size="sm" name="reimburse" color={token("primary")} />
            <Text class="flex-1 text-sm text-foreground">
              {t("reimburse.pending", { count: awaited().length, amount: openTotal(awaited()) })}
            </Text>
            <Text class="text-sm text-muted-foreground">›</Text>
          </View>
        </If>
        <If when={waitingCount() > 0}>
          <View
            role="button"
            testID="home-review"
            onPress={() => props.navigate("review")}
            class="flex-row items-center gap-3 rounded-(--radius) border border-border bg-card px-4 py-3 active:opacity-70"
          >
            <Icon size="sm" name="inbox" color={token("primary")} />
            <Text class="flex-1 text-sm text-foreground">{t("app.review.waiting", { count: waitingCount() })}</Text>
            <Text class="text-sm text-muted-foreground">›</Text>
          </View>
        </If>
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

// ---------- 08 Analytics ----------

/** Every category's all-time total, income and expense alike (adjustments left out). */
function CategoryTotals() {
  // A top-level category's row includes its subcategories.
  const rows = () => {
    const all = shown().categories.filter((category) => category.kind !== "adjustment");
    return all
      .filter((category) => !category.parentId)
      .map((category) => {
        const family = all.filter((item) => item.id === category.id || item.parentId === category.id);
        return {
          ...category,
          totalMinor: family.reduce((sum, item) => sum + item.totalMinor, 0),
          missingFx: family.some((item) => item.missingFx),
        };
      })
      .filter((category) => category.totalMinor !== 0);
  };
  return (
    <View testID="category-totals" class="gap-3 rounded-(--radius) border border-border bg-card p-4">
      <SectionTitle right={t("pages.categories.allTime")}>{t("pages.categories.title")}</SectionTitle>
      <If when={rows().length > 0} else={<Text class="text-sm text-muted-foreground">{t("pages.categories.empty")}</Text>}>
        <Each of={rows()} key={(category) => category.id}>
          {(category) => (
            <View testID={`category-total-${category().id}`} class="flex-row items-center gap-3 border-b border-border py-2">
              <CategoryBadge id={category().id} name={category().name} />
              <Text class="flex-1 text-sm text-foreground">{categoryLabel(category())}</Text>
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
              <PortfolioChooser />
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

// ---------- 09 Plans ----------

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
      entrance={goalDetail() ? "side" : "up"}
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
            items={[{ id: "budgets", label: t("pages.budget.title") }, { id: "plans", label: t("pages.plans.plans") }, { id: "bills", label: t("bills.title") }, { id: "goals", label: t("pages.plans.goals") }]}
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
          <If when={plansTab() === "bills"}>
            <BillsSection onPlan={(guess) => { prefillPlan(guess); goalDetail.set(false); newKind.set("plan"); }} />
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

// ---------- 10 Assets + account detail ----------

const assetsSheet = signal<string | null>(null);
const ASSET_SHEETS: Record<
  string,
  { title: () => string; body: () => JSX.Element; canBack?: () => boolean; onBack?: () => void }
> = {
  // Adding an account goes a page per step; back goes up one.
  new: {
    title: accountFormTitle,
    body: () => <AccountForm onCreated={() => assetsSheet.set(null)} />,
    canBack: accountFormCanBack,
    onBack: accountFormBack,
  },
  cross: { title: () => t("pages.assets.cross"), body: () => <CrossBookCard /> },
};

export function AssetsPage() {
  const account = () => shown().accounts.find((item) => item.id === openedAccount());
  return (
    <If when={account()} else={
      <WithSheet
        title={assetsSheet() ? (ASSET_SHEETS[assetsSheet()!]?.title() ?? "") : null}
        onClose={() => assetsSheet.set(null)}
        canBack={ASSET_SHEETS[assetsSheet() ?? ""]?.canBack?.() ?? false}
        onBack={() => ASSET_SHEETS[assetsSheet() ?? ""]?.onBack?.()}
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
                  items={[
                    { label: t("pages.assets.cross"), icon: "books", testID: "menu-cross", onPress: () => assetsSheet.set("cross") },
                  ]}
                />
              </View>
            </View>
            <If when={shown().accounts.some((item) => item.kind === "investment" && !item.archived)}>
              <View role="button" testID="assets-holdings" onPress={() => holdingsOpen.set(true)} class="flex-row items-center gap-3 rounded-(--radius) border border-border bg-card px-4 py-3 active:opacity-70">
                <Icon name="investment" />
                <Text class="flex-1 text-sm text-foreground">{t("holdings.title")}</Text>
                <Text class="text-sm text-muted-foreground">›</Text>
              </View>
            </If>
            <View role="button" testID="assets-market" onPress={() => marketOpen.set(true)} class="flex-row items-center gap-3 rounded-(--radius) border border-border bg-card px-4 py-3 active:opacity-70">
              <Icon name="search" />
              <Text class="flex-1 text-sm text-foreground">{t("market.entry")}</Text>
              <Text class="text-sm text-muted-foreground">›</Text>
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
/** The balance editor is open over the account. */
const balanceSheet = signal(false);
/** The holdings snapshot calibrator is open over the account. */
const calibrateSheet = signal(false);
const activityFilter = signal<"all" | "trades" | "income" | "cash">("all");
const recordSection = signal<InvestmentSection>("instrument");
const RECORD_SECTIONS: { id: InvestmentSection; icon: string; label: string }[] = [
  { id: "action", icon: "split", label: "pages.account.records.action" },
  { id: "option", icon: "option", label: "pages.account.records.option" },
  { id: "bond", icon: "bond", label: "pages.account.records.bond" },
  { id: "income", icon: "dividend", label: "pages.account.records.income" },
  { id: "price", icon: "price", label: "pages.account.records.price" },
];

/** Opens the record sheet on one of its sections. */
function openRecordSection(section: InvestmentSection) {
  balanceSheet.set(false);
  calibrateSheet.set(false);
  recordSection.set(section);
  recordSheet.set(true);
  // The holdings stay in view behind the sheet while records change them.
  detailTab.set("holdings");
}
function AccountPage(props: { account: Account }) {
  const investment = () => props.account.kind === "investment" && props.account.subtype !== "insurance";
  const allowedSections = () => {
    const allowed = allowedAssetTypes(props.account.subtype, props.account.institution);
    return RECORD_SECTIONS.filter((item) => {
      if (item.id === "option") return allowed.includes("option");
      if (item.id === "bond") return allowed.includes("bond");
      if (item.id === "action") return props.account.subtype !== "gold";
      return true;
    });
  };
  const showEditCash = () =>
    !investment() ||
    props.account.subtype !== "crypto" ||
    props.account.balances.some((b) => b.amountMinor !== 0);
  const openInvestTransfer = () => {
    prefillRecord({
      kind: "transfer",
      accountId: props.account.id,
      toAccountId: props.account.id,
      fromInstrumentId: "",
      toInstrumentId: "",
      closeAfterSave: true,
    });
    recordOpen.set(true);
  };
  const tabs = () => [
    { id: "overview", label: t("pages.account.overview") },
    { id: "activity", label: t("pages.account.activity") },
    ...(investment() ? [{ id: "holdings", label: t("pages.account.holdings") }] : []),
    ...(props.account.kind === "credit" ? [{ id: "bills", label: t("pages.account.bills") }] : []),
    { id: "settings", label: t("pages.account.settings") },
  ];
  const related = () =>
    shown().transactions.filter((item) => item.accountId === props.account.id || item.toAccountId === props.account.id);
  const filteredRelated = () => {
    const list = related();
    if (!investment() || activityFilter() === "all") return list;
    if (activityFilter() === "trades") {
      return list.filter((item) => item.tradeSide !== "" || item.primitive === "trade" || item.primitive === "corporate_action");
    }
    if (activityFilter() === "income") {
      return list.filter((item) => item.incomeMinor > 0 || item.taxMinor > 0 || item.primitive === "income" || item.primitive === "expense");
    }
    return list.filter((item) => item.primitive === "transfer" || item.primitive === "adjustment");
  };
  const balance = () => primary(props.account);
  const leave = () => {
    openedAccount.set(null);
    detailTab.set("overview");
    activityFilter.set("all");
    balanceSheet.set(false);
    calibrateSheet.set(false);
    recordSheet.set(false);
  };
  const sheetTitle = () =>
    recordSheet()
      ? t("pages.account.recordTitle")
      : calibrateSheet()
        ? t("portfolio.calibrateTitle")
        : balanceSheet()
          ? t("accounts.balance.title")
          : null;
  return (
    // The sheet goes over the whole page, its bar included, on phones.
    <WithSheet
      title={sheetTitle()}
      entrance="up"
      canBack={recordSheet() || calibrateSheet() || balanceSheet()}
      onBack={() => {
        recordSheet.set(false);
        calibrateSheet.set(false);
        balanceSheet.set(false);
      }}
      onClose={() => {
        recordSheet.set(false);
        calibrateSheet.set(false);
        balanceSheet.set(false);
      }}
      sheet={() => (
        <If when={recordSheet()} else={
          <If when={calibrateSheet()} else={
            <BalanceEditor account={props.account} onDone={() => balanceSheet.set(false)} />
          }>
            <HoldingsCalibrator account={props.account} onDone={() => calibrateSheet.set(false)} />
          </If>
        }>
        <>
          <View class="flex-row flex-wrap gap-2">
            <Each of={allowedSections()} key={(item) => item.id}>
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
            label={t("portfolio.addNoun", { noun: accountAssetNoun(props.account.subtype) })}
            onPress={() => recordSection.set("instrument")}
          />
          <InvestmentCard account={props.account} section={recordSection()} onSaved={() => recordSheet.set(false)} />
        </>
        </If>
      )}
    >
      <PushedPage title={props.account.name} backTestID="account-back" onBack={leave}>
      <Scroll class="flex-1">
        <View class={`gap-5 ${pad()}`}>
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="flex-row items-center gap-2">
            <AccountBadge account={props.account} />
            <Hero
              small
              value={
                props.account.multiCurrency || investment()
                  ? accountTotalText(props.account)
                  : balance()
                    ? money(balance()!.amountMinor, balance()!.scale, balance()!.currency)
                    : "—"
              }
            />
            </View>
            <View class="flex-row flex-wrap items-center gap-2">
            <If when={investment()}>
              <Action
                primary
                testID="account-transfer"
                icon="fx"
                label={t("pages.account.tradeTransfer")}
                onPress={openInvestTransfer}
              />
              <Action
                testID="account-calibrate"
                icon="split"
                label={t("pages.account.calibrate")}
                onPress={() => {
                  recordSheet.set(false);
                  balanceSheet.set(false);
                  calibrateSheet.set(true);
                }}
              />
              <Action testID="account-record" icon="record" label={t("pages.account.record")} onPress={() => openRecordSection("instrument")} />
            </If>
            <If when={showEditCash()}>
              <Action
                testID="account-edit-balance"
                icon="edit"
                label={t(investment() ? "portfolio.editCash" : "accounts.balance.open")}
                onPress={() => {
                  recordSheet.set(false);
                  calibrateSheet.set(false);
                  balanceSheet.set(true);
                }}
              />
            </If>
            </View>
          </View>
          <Segmented items={tabs()} value={tabs().some((tab) => tab.id === detailTab()) ? detailTab() : "overview"} onChange={(id) => detailTab.set(id)} />
          <If when={detailTab() === "overview" || !tabs().some((tab) => tab.id === detailTab())}>
            <If when={props.account.multiCurrency}>
              <AccountBalances account={props.account} />
            </If>
            <If when={investment()}>
              <PortfolioSummary account={props.account} />
              <AccountAllocationCard account={props.account} />
              <HoldingsPnlChart account={props.account} testID="account-holdings-pnl" />
              <If when={shown().performance.some(row => row.accountId === props.account.id && row.observations > 0)}>
                <PerformanceCard account={props.account} />
              </If>
            </If>
            <If when={related().length > 0}>
              <SectionTitle>{t("pages.recent")}</SectionTitle>
              <TransactionDays transactions={related().slice(0, 8)} />
            </If>
          </If>
          <If when={detailTab() === "activity"}>
            <If when={investment()}>
              <View class="flex-row flex-wrap gap-2">
                <Each
                  of={[
                    { id: "all" as const, label: "portfolio.filterAll" },
                    { id: "trades" as const, label: "portfolio.filterTrades" },
                    { id: "income" as const, label: "portfolio.filterIncome" },
                    { id: "cash" as const, label: "portfolio.filterCash" },
                  ]}
                  key={(item) => item.id}
                >
                  {(item) => (
                    <Chip
                      testID={`account-activity-filter-${item().id}`}
                      label={t(item().label)}
                      selected={activityFilter() === item().id}
                      onPress={() => activityFilter.set(item().id)}
                    />
                  )}
                </Each>
              </View>
            </If>
            <TransactionDays transactions={filteredRelated()} />
          </If>
          <If when={detailTab() === "holdings"}>
            <InvestmentCard account={props.account} section="holdings" />
          </If>
          <If when={detailTab() === "bills"}>
            <CreditCardCard account={props.account} />
          </If>
          <If when={detailTab() === "settings"}>
            <If when={institutionAccountSyncKind(props.account.institution) === "alpaca" && investment() && !props.account.archived}>
              <BrokerSyncCard provider={ALPACA} accountId={props.account.id} />
            </If>
            <If when={institutionAccountSyncKind(props.account.institution) === "ibkr-flex" && investment() && !props.account.archived}>
              <BrokerSyncCard provider={IBKR} accountId={props.account.id} />
            </If>
            <If when={investment() && !props.account.archived && institutionAccountSyncKind(props.account.institution) === "manual"}>
              <View testID="account-sync-manual" class="gap-1.5 rounded-(--radius) border border-border bg-card p-4">
                <Text class="text-sm font-medium text-foreground">{t("portfolio.accountSyncManual")}</Text>
                <Text class="text-xs leading-5 text-muted-foreground">{t("portfolio.accountSyncManualDetail")}</Text>
              </View>
            </If>
            <If when={props.account.subtype === "retirement"}>
              <TaxTreatment value={props.account.taxTreatment} onChange={value =>
                applyPayload({ type: "update_account", account_id: props.account.id, tax_treatment: value })} />
            </If>
            <If when={props.account.subtype === "crypto" || shown().holdings.some(h => h.accountId === props.account.id && h.instrumentType === "crypto")}>
              <CryptoValuationCard account={props.account} />
            </If>
            <AccountSettings account={props.account} />
            <AccountCurrencyCard account={props.account} />
            <If when={investment()}>
              <View class="gap-4 rounded-(--radius) border border-border bg-card p-4">
                <InvestmentCard account={props.account} section="costBasis" />
              </View>
            </If>
            {/* Hard to undo: last, in red. */}
            <AccountDangerZone account={props.account} />
          </If>
        </View>
      </Scroll>
      </PushedPage>
    </WithSheet>
  );
}
