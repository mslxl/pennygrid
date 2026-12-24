// Recurring plans. A plan is a signed book command; its occurrences have
// deterministic ids, so any device may materialize them and the ledger keeps
// one transaction per occurrence. Due occurrences post automatically when the
// plan says so and the gap is short; everything else waits in the review list.

import { computed, effect, Scroll, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { Area, Bar, Dot, Line, Plot, PlotAxis } from "nsh/base/plot";
import { t } from "nsh/i18n";
import { secureGet, secureSet } from "./security";
import { Wealth } from "wealth-native";
import type {
  Budget,
  FireIncomeStream,
  FirePlan,
  Goal,
  Plan,
  RiskLabReport,
} from "wealth-native";
import {
  apply,
  canWrite,
  catchUpPlans,
  money,
  nextCommandId,
  parseMinor,
  planDue,
  resolvePlans,
  shown,
  today,
  validDate,
} from "./state";
import { Button, Card, Chip, SectionLabel } from "./ui";
import {
  compactMoney,
  dayLabel,
  LegendChip,
  MarkerRule,
  sample,
  tickIndices,
  TooltipCard,
} from "./charts";
import { CategoryPicker, CurrencyPicker } from "./pickers";

type PlanKind = "expense" | "income" | "transfer";

const FREQUENCIES: { id: string; label: string }[] = [
  { id: "daily", label: "plans.frequency.daily" },
  { id: "weekly", label: "plans.frequency.weekly" },
  { id: "monthly", label: "plans.frequency.monthly" },
  { id: "yearly", label: "plans.frequency.yearly" },
];

const KINDS: { id: PlanKind; label: string }[] = [
  { id: "expense", label: "plans.kind.expense" },
  { id: "income", label: "plans.kind.income" },
  { id: "transfer", label: "plans.kind.transfer" },
];

const name = signal("");
const kind = signal<PlanKind>("expense");
const accountId = signal("");
const toAccountId = signal("");
const categoryId = signal("");
const amount = signal("");
const frequency = signal("monthly");
const interval = signal("1");
const startOn = signal(today());
const endOn = signal("");
const autoPost = signal(true);
export const message = signal<string | null>(null);

const installName = signal("");
const installKind = signal<"merchant" | "bill">("merchant");
const installCardId = signal("");
const installFromId = signal("");
const installCategoryId = signal("");
const installPrincipal = signal("");
const installPeriods = signal("12");
const installFee = signal("0");
const installFeeMode = signal<"spread" | "first">("spread");
const installPurchaseOn = signal(today());
const installStartOn = signal(today());
const installMessage = signal<string | null>(null);

const loanName = signal("");
const loanAccountId = signal("");
const loanFromId = signal("");
const loanCategoryId = signal("");
const loanPrincipal = signal("");
const loanRate = signal("4.9");
const loanPeriods = signal("12");
const loanMethod = signal<"annuity" | "equal_principal">("annuity");
const loanStart = signal(today());
const loanMessage = signal<string | null>(null);
const reviseRate = signal("4.9");
const reviseFrom = signal("1");
const settleOn = signal(today());

const savingName = signal("");
const savingFromId = signal("");
const savingAccountId = signal("");
const savingAmount = signal("");
const savingFrequency = signal("monthly");
const savingInterval = signal("1");
const savingStart = signal(today());
const savingEnd = signal("");
const savingTarget = signal("");
const savingTargetOn = signal("");
const savingGoal = signal("");
const savingMessage = signal<string | null>(null);

type GoalType = "retirement" | "education" | "wedding" | "home" | "car" | "custom";

const GOAL_TYPES: { id: GoalType; label: string }[] = [
  { id: "retirement", label: "plans.goalType.retirement" },
  { id: "education", label: "plans.goalType.education" },
  { id: "wedding", label: "plans.goalType.wedding" },
  { id: "home", label: "plans.goalType.home" },
  { id: "car", label: "plans.goalType.car" },
  { id: "custom", label: "plans.goalType.custom" },
];

const goalView = signal<"real" | "nominal">("real");
const goalType = signal<GoalType>("custom");
const goalName = signal("");
const goalCurrency = signal("");
const goalTarget = signal("");
const goalTargetOn = signal("");
const goalAmountMode = signal<"real" | "nominal">("real");
const goalExpected = signal("6");
const goalInflation = signal("2.5");
const goalMonthly = signal("");
const goalAccountIds = signal<string[]>([]);
const goalGroupIds = signal<string[]>([]);
const goalPlanIds = signal<string[]>([]);
const goalMessage = signal<string | null>(null);

type FireStreamDraft = {
  id: string;
  name: string;
  streamType: string;
  annualAmount: number;
  startAge: number;
  endAge: number;
  inflationAdjusted: boolean;
  taxable: boolean;
};

const FIRE_STREAM_TYPES: { id: string; label: string }[] = [
  { id: "pension", label: "plans.fireStreamType.pension" },
  { id: "rental", label: "plans.fireStreamType.rental" },
  { id: "part_time", label: "plans.fireStreamType.partTime" },
  { id: "annuity", label: "plans.fireStreamType.annuity" },
  { id: "other", label: "plans.fireStreamType.other" },
];

const fireView = signal<"real" | "nominal">("real");
const fireGoalId = signal("");
const fireBirthYear = signal("");
const fireRetirementAge = signal("60");
const fireEndAge = signal("90");
const fireSpending = signal("");
const fireCurrentSpending = signal("");
const fireExpected = signal("6");
const fireInflation = signal("2.5");
const fireVolatility = signal("15");
const fireFee = signal("0.3");
const fireTax = signal("15");
const fireWithdrawal = signal("4");
const fireLean = signal("70");
const fireFat = signal("200");
const fireStreamType = signal("pension");
const fireStreamName = signal("");
const fireStreamAmount = signal("");
const fireStreamStart = signal("60");
const fireStreamEnd = signal("");
const fireStreamInflation = signal(true);
const fireStreamTaxable = signal(true);
const fireStreams = signal<FireStreamDraft[]>([]);
const fireMessage = signal<string | null>(null);

type RiskMode = "return_spending" | "inflation_withdrawal";

const riskMode = signal<RiskMode>("return_spending");
const riskNonce = signal(0);
const riskReport = signal<RiskLabReport | null>(null);
const riskMessage = signal<string | null>(null);

type BudgetDraft = { scope: string; targetId: string; amountMinor: number };
const budgetName = signal("");
const budgetPeriod = signal<"month" | "quarter" | "year">("month");
const budgetKey = signal(currentPeriodKey("month"));
const budgetRollover = signal(false);
const budgetAlerts = signal("80,100");
const budgetScope = signal<"total" | "category" | "group">("total");
const budgetTargetId = signal("");
const budgetAmount = signal("");
const budgetTargets = signal<BudgetDraft[]>([]);
const budgetMessage = signal<string | null>(null);

/** A budget, goal, plan or the review list a deep link or notification asks
 * the screen to show. */
export type PlansFocus = {
  kind: "budget" | "goal" | "plan" | "loan" | "review";
  id: string;
};
export const plansFocus = signal<PlansFocus | null>(null);

export function focusPlansItem(kind: PlansFocus["kind"], id: string): void {
  plansFocus.set({ kind, id });
}

function frequencyLabel(plan: Plan): string {
  const key = FREQUENCIES.find((item) => item.id === plan.frequency)?.label;
  const unit = key ? t(key) : plan.frequency;
  return plan.interval > 1
    ? t("plans.frequency.everyInterval", { interval: plan.interval, unit })
    : unit;
}

function accounts() {
  return shown().accounts.filter((account) => !account.archived && account.id !== "acc-clearing");
}

function cards() {
  return accounts().filter((account) => account.kind === "credit");
}

function fundingAccounts() {
  return accounts().filter(
    (account) => !["credit", "loan", "saving"].includes(account.kind),
  );
}

function loanAccounts() {
  return accounts().filter((account) => account.kind === "loan");
}

function savingAccounts() {
  return accounts().filter((account) => account.kind === "saving");
}

function goalAccounts() {
  return accounts().filter((account) => !["credit", "loan"].includes(account.kind));
}

function goalSavingPlans() {
  return shown().plans.filter((plan) => plan.planType === "saving");
}

function toggleGoalId(
  current: string[],
  id: string,
  set: (next: string[]) => void,
) {
  set(current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
}

function goalTypeLabel(type: string): string {
  const key = GOAL_TYPES.find((item) => item.id === type)?.label;
  return key ? t(key) : type;
}

function goalStateLabel(state: string): string {
  if (state === "on_track") return t("plans.goalState.onTrack");
  if (state === "at_risk") return t("plans.goalState.atRisk");
  if (state === "off_track") return t("plans.goalState.offTrack");
  if (state === "completed") return t("plans.goalState.completed");
  if (state === "archived") return t("plans.goalState.archived");
  return state;
}

function goalCurrencyCode(): string {
  return goalCurrency() || shown().baseCurrency;
}

function goalScale(): number {
  return shown().currencies.find((currency) => currency.code === goalCurrencyCode())?.scale ??
    shown().baseScale;
}

function retirementGoals(): Goal[] {
  return shown().goals.filter(
    (goal) => goal.goalType === "retirement" && goal.status !== "archived",
  );
}

function fireSelectedGoal(): Goal | null {
  const goals = retirementGoals();
  return goals.find((goal) => goal.id === fireGoalId()) ?? goals[0] ?? null;
}

function fireStreamTypeLabel(streamType: string): string {
  const key = FIRE_STREAM_TYPES.find((item) => item.id === streamType)?.label;
  return key ? t(key) : streamType;
}

function amountInput(minor: number, scale: number): string {
  const text = (minor / 10 ** scale).toFixed(scale);
  return scale > 0 ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
}

function fireInteger(text: string, fallback: number): number {
  const value = Number.parseInt(text, 10);
  return Number.isFinite(value) ? value : fallback;
}

function fireStreamDrafts(streams: FireIncomeStream[], scale: number): FireStreamDraft[] {
  return streams.map((stream) => ({
    id: stream.id,
    name: stream.name,
    streamType: stream.streamType,
    annualAmount: stream.annualAmountMinor,
    startAge: stream.startAge,
    endAge: stream.endAge,
    inflationAdjusted: stream.inflationAdjusted,
    taxable: stream.taxable,
  }));
}

function loadFirePlan(plan: FirePlan, scale: number) {
  fireBirthYear.set(String(plan.birthYear));
  fireRetirementAge.set(String(plan.retirementAge));
  fireEndAge.set(String(plan.endAge));
  fireSpending.set(amountInput(plan.retirementSpendingMinor, scale));
  fireCurrentSpending.set(
    plan.currentSpendingMinor > 0 ? amountInput(plan.currentSpendingMinor, scale) : "",
  );
  fireExpected.set(ratePercent(plan.expectedReturnBps));
  fireInflation.set(ratePercent(plan.inflationBps));
  fireVolatility.set(ratePercent(plan.volatilityBps));
  fireFee.set(ratePercent(plan.feeBps));
  fireTax.set(ratePercent(plan.effectiveTaxBps));
  fireWithdrawal.set(ratePercent(plan.withdrawalBps));
  fireLean.set(String(plan.leanPercent));
  fireFat.set(String(plan.fatPercent));
  fireStreams.set(fireStreamDrafts(plan.incomeStreams, scale));
}

function textHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function firePlanForSelectedGoal(): FirePlan | null {
  const goal = fireSelectedGoal();
  if (goal === null) return null;
  return shown().firePlans.find((plan) => plan.goalId === goal.id) ?? null;
}

function riskRequestJson(plan: FirePlan, nonce: number): string {
  return JSON.stringify({
    current_liquid_minor: plan.currentLiquidMinor,
    planned_monthly_minor: plan.plannedMonthlyMinor,
    current_age: plan.currentAge,
    retirement_age: plan.retirementAge,
    end_age: plan.endAge,
    retirement_spending_minor: plan.retirementSpendingMinor,
    expected_return_bps: plan.expectedReturnBps,
    volatility_bps: plan.volatilityBps,
    inflation_bps: plan.inflationBps,
    fee_bps: plan.feeBps,
    effective_tax_bps: plan.effectiveTaxBps,
    withdrawal_bps: plan.withdrawalBps,
    income_streams: plan.incomeStreams.map((stream) => ({
      annual_amount_minor: stream.annualAmountMinor,
      start_age: stream.startAge,
      end_age: stream.endAge,
      inflation_adjusted: stream.inflationAdjusted,
      taxable: stream.taxable,
    })),
    missing_fx: plan.missingFx,
    missing_prices: plan.missingPrices,
    nonce,
    sensitivity_mode: riskMode(),
  });
}

function riskCacheKey(): string {
  const plan = firePlanForSelectedGoal();
  if (plan === null) return "";
  return `risk-lab:${plan.goalId}:${textHash(riskRequestJson(plan, riskNonce()))}:${riskNonce()}`;
}

let riskLoadedKey = "";

function runRiskWith(nonce: number) {
  riskMessage.set(null);
  const plan = firePlanForSelectedGoal();
  if (plan === null) {
    riskMessage.set(t("plans.risk.needFirePlan"));
    return;
  }
  const request = riskRequestJson(plan, nonce);
  const key = `risk-lab:${plan.goalId}:${textHash(request)}:${nonce}`;
  try {
    const report = Wealth.riskLab(request);
    riskLoadedKey = key;
    riskReport.set(report);
    riskMessage.set(
      t("plans.risk.done", {
        paths: report.paths,
        elapsed: report.elapsedMs,
      }),
    );
    void secureSet(key, JSON.stringify(report));
  } catch (reason) {
    riskReport.set(null);
    riskMessage.set(String(reason).replace(/^Error: /, ""));
  }
}

function runRisk() {
  runRiskWith(riskNonce());
}

function rerunRisk() {
  const next = riskNonce() + 1;
  riskNonce.set(next);
  runRiskWith(next);
}

function addFireStream() {
  const goal = fireSelectedGoal();
  if (!goal) return;
  const scale =
    shown().currencies.find((currency) => currency.code === shown().baseCurrency)?.scale ??
    shown().baseScale;
  const amount = parseMinor(fireStreamAmount(), scale);
  if (amount === null || amount < 0) {
    fireMessage.set(t("plans.fire.error.streamAmount"));
    return;
  }
  const start = fireInteger(fireStreamStart(), -1);
  const end = fireStreamEnd().trim() === "" ? 0 : fireInteger(fireStreamEnd(), -1);
  if (start < 0 || start > 120) {
    fireMessage.set(t("plans.fire.error.streamStartAge"));
    return;
  }
  if (end !== 0 && (end <= start || end > 120)) {
    fireMessage.set(t("plans.fire.error.streamEndAge"));
    return;
  }
  const name = fireStreamName().trim() || fireStreamTypeLabel(fireStreamType());
  const draft: FireStreamDraft = {
    id: `draft-${Date.now()}`,
    name,
    streamType: fireStreamType(),
    annualAmount: amount,
    startAge: start,
    endAge: end,
    inflationAdjusted: fireStreamInflation(),
    taxable: fireStreamTaxable(),
  };
  fireStreams.set([...fireStreams(), draft]);
  fireStreamName.set("");
  fireStreamAmount.set("");
  fireStreamEnd.set("");
  fireMessage.set(t("plans.fire.info.streamAdded"));
}

function removeFireStream(id: string) {
  fireStreams.set(fireStreams().filter((stream) => stream.id !== id));
}

function saveFirePlan() {
  fireMessage.set(null);
  const goal = fireSelectedGoal();
  if (!goal) {
    fireMessage.set(t("plans.fire.error.needGoal"));
    return;
  }
  if (!canWrite()) {
    fireMessage.set(t("plans.fire.error.readOnly"));
    return;
  }
  const scale =
    shown().currencies.find((currency) => currency.code === shown().baseCurrency)?.scale ??
    shown().baseScale;
  const baseCurrency = shown().baseCurrency;
  const spending = parseMinor(fireSpending(), scale);
  if (spending === null || spending <= 0) {
    fireMessage.set(t("plans.fire.error.spending"));
    return;
  }
  const currentSpendingText = fireCurrentSpending().trim();
  const currentSpending =
    currentSpendingText === "" ? 0 : parseMinor(currentSpendingText, scale);
  if (currentSpending === null || currentSpending < 0) {
    fireMessage.set(t("plans.fire.error.currentSpending"));
    return;
  }
  const birthYear = fireInteger(fireBirthYear(), 0);
  const retirementAge = fireInteger(fireRetirementAge(), 0);
  const endAge = fireInteger(fireEndAge(), 0);
  const lean = fireInteger(fireLean(), 0);
  const fat = fireInteger(fireFat(), 0);
  if (birthYear < 1900 || birthYear > 2100) {
    fireMessage.set(t("plans.fire.error.birthYear"));
    return;
  }
  if (retirementAge < 30 || retirementAge > 100) {
    fireMessage.set(t("plans.fire.error.retirementAge"));
    return;
  }
  if (endAge <= retirementAge || endAge > 120) {
    fireMessage.set(t("plans.fire.error.endAge"));
    return;
  }
  if (lean < 1 || fat < 100 || lean > fat) {
    fireMessage.set(t("plans.fire.error.leanFat"));
    return;
  }
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "save_fire_plan",
        goal_id: goal.id,
        birth_year: birthYear,
        retirement_age: retirementAge,
        end_age: endAge,
        retirement_spending_minor: spending,
        current_spending_minor: currentSpending,
        expected_return_bps: parseBps(fireExpected(), 600),
        inflation_bps: parseBps(fireInflation(), 250),
        volatility_bps: parseBps(fireVolatility(), 1500),
        fee_bps: parseBps(fireFee(), 30),
        effective_tax_bps: parseBps(fireTax(), 1500),
        withdrawal_bps: parseBps(fireWithdrawal(), 400),
        lean_percent: lean,
        fat_percent: fat,
        income_streams: fireStreams().map((stream) => ({
          id: stream.id,
          name: stream.name,
          stream_type: stream.streamType,
          annual_amount_minor: stream.annualAmount,
          start_age: stream.startAge,
          end_age: stream.endAge,
          inflation_adjusted: stream.inflationAdjusted,
          taxable: stream.taxable,
        })),
      },
    }),
  );
  if (!ok) {
    fireMessage.set(t("plans.fire.error.save"));
    return;
  }
  fireMessage.set(t("plans.fire.saved", { currency: baseCurrency }));
}

function parseBps(text: string, fallback: number): number {
  const value = Number.parseFloat(text);
  return Number.isFinite(value) ? Math.round(value * 100) : fallback;
}

function createGoal() {
  goalMessage.set(null);
  if (!canWrite()) {
    goalMessage.set(t("plans.goal.error.readOnly"));
    return;
  }
  const name = goalName().trim();
  if (name === "") {
    goalMessage.set(t("plans.goal.error.name"));
    return;
  }
  const target = parseMinor(goalTarget(), goalScale());
  if (target === null || target <= 0) {
    goalMessage.set(t("plans.goal.error.target"));
    return;
  }
  if (!validDate(goalTargetOn())) {
    goalMessage.set(t("plans.error.targetDateFormat"));
    return;
  }
  const monthlyText = goalMonthly().trim();
  const monthly = monthlyText === "" ? 0 : parseMinor(monthlyText, goalScale());
  if (monthly === null || monthly < 0) {
    goalMessage.set(t("plans.goal.error.monthly"));
    return;
  }
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "create_goal",
        goal_type: goalType(),
        name,
        note: "",
        currency: goalCurrencyCode(),
        target_minor: target,
        amount_mode: goalAmountMode(),
        target_on: goalTargetOn().trim(),
        linked_account_ids: goalAccountIds(),
        linked_group_ids: goalGroupIds(),
        linked_saving_plan_ids: goalPlanIds(),
        monthly_contribution_minor: monthly,
        expected_return_bps: parseBps(goalExpected(), 600),
        inflation_bps: parseBps(goalInflation(), 250),
      },
    }),
  );
  if (!ok) {
    goalMessage.set(t("plans.goal.error.save"));
    return;
  }
  goalName.set("");
  goalTarget.set("");
  goalMonthly.set("");
  goalAccountIds.set([]);
  goalGroupIds.set([]);
  goalPlanIds.set([]);
  goalMessage.set(t("plans.goal.saved"));
}

function setGoalState(goal: Goal, status: "active" | "completed" | "archived") {
  if (!canWrite()) return;
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "set_goal_status",
        goal_id: goal.id,
        status,
        occurred_on: status === "completed" ? today() : "",
      },
    }),
  );
  goalMessage.set(ok ? t("plans.goal.stateUpdated") : t("plans.goal.stateUpdateFailed"));
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function currentPeriodKey(period: string): string {
  const [year, month] = today().split("-").map((part) => Number.parseInt(part, 10));
  if (period === "year") return String(year);
  if (period === "quarter") return `${year}-Q${Math.floor((month - 1) / 3) + 1}`;
  return `${year}-${pad2(month)}`;
}

function ratePercent(bps: number): string {
  return (bps / 100).toFixed(2).replace(/\.00$/, "");
}

function loanMethodLabel(method: string): string {
  return method === "equal_principal"
    ? t("plans.loan.method.equalPrincipal")
    : t("plans.loan.method.annuity");
}

function loanRateLabel(plan: Plan): string {
  const revision = plan.rateRevisions[plan.rateRevisions.length - 1];
  return ratePercent(revision?.annualRateBps ?? plan.annualRateBps);
}

function nextLoanPayment(plan: Plan): string {
  const row =
    plan.loanSchedule.find((payment) => payment.status !== "posted") ??
    plan.loanSchedule[plan.loanSchedule.length - 1];
  if (!row) return "";
  return t("plans.loan.nextPayment", {
    date: row.scheduledOn,
    payment: money(row.paymentMinor, plan.scale, plan.currency),
    principal: money(row.principalMinor, plan.scale, plan.currency),
    interest: money(row.interestMinor, plan.scale, plan.currency),
    balance: money(row.balanceMinor, plan.scale, plan.currency),
    rate: ratePercent(row.annualRateBps),
  });
}

function savingProgress(plan: Plan): string {
  if (plan.targetMinor <= 0) {
    return t("plans.saving.saved", {
      saved: money(plan.savedMinor, plan.scale, plan.currency),
    });
  }
  const percent = Math.floor((plan.savedMinor * 100) / plan.targetMinor);
  const values = {
    saved: money(plan.savedMinor, plan.scale, plan.currency),
    target: money(plan.targetMinor, plan.scale, plan.currency),
    percent,
  };
  return plan.goalId
    ? t("plans.saving.progressWithGoal", { ...values, goal: plan.goalId })
    : t("plans.saving.progress", values);
}

function budgetStateLabel(state: string): string {
  return state === "over"
    ? t("plans.budget.state.over")
    : state === "warning"
      ? t("plans.budget.state.warning")
      : t("plans.budget.state.ok");
}

function budgetScopeLabel(scope: string): string {
  return scope === "category"
    ? t("plans.budget.scope.category")
    : scope === "group"
      ? t("plans.budget.scope.group")
      : t("plans.budget.scope.total");
}

function installmentCategory() {
  return (
    shown().categories.find((item) => item.id === installCategoryId() && item.kind === "expense") ??
    shown().categories.find((item) => item.kind === "expense")
  );
}

function createInstallment() {
  installMessage.set(null);
  if (!canWrite()) {
    installMessage.set(t("plans.installment.error.readOnly"));
    return;
  }
  const card = cards().find((account) => account.id === installCardId()) ?? cards()[0];
  if (!card) {
    installMessage.set(t("plans.installment.error.card"));
    return;
  }
  const from = fundingAccounts().find((account) => account.id === installFromId()) ?? fundingAccounts()[0];
  if (!from) {
    installMessage.set(t("plans.installment.error.from"));
    return;
  }
  const principal = parseMinor(installPrincipal(), card.primaryScale);
  if (principal === null || principal <= 0) {
    installMessage.set(t("plans.error.principalPositive"));
    return;
  }
  const periods = Number.parseInt(installPeriods(), 10);
  if (!Number.isInteger(periods) || periods < 1 || periods > 120) {
    installMessage.set(t("plans.installment.error.periods"));
    return;
  }
  const fee = installFee().trim() === "" ? 0 : parseMinor(installFee(), card.primaryScale);
  if (fee === null || fee < 0) {
    installMessage.set(t("plans.installment.error.fee"));
    return;
  }
  if (!validDate(installStartOn())) {
    installMessage.set(t("plans.error.firstPeriodDate"));
    return;
  }
  if (installKind() === "merchant" && !validDate(installPurchaseOn())) {
    installMessage.set(t("plans.installment.error.purchaseDate"));
    return;
  }
  const category = installKind() === "merchant" ? installmentCategory() : undefined;
  if (installKind() === "merchant" && !category) {
    installMessage.set(t("plans.error.noExpenseCategories"));
    return;
  }
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "create_installment",
        name:
          installName().trim() ||
          (installKind() === "merchant"
            ? t("plans.installment.kind.merchant")
            : t("plans.installment.kind.bill")),
        installment_kind: installKind(),
        account_id: card.id,
        from_account_id: from.id,
        category_id: category?.id ?? "",
        principal_minor: principal,
        periods,
        fee_minor: fee,
        fee_mode: installFeeMode(),
        currency: card.primaryCurrency,
        purchase_on: installKind() === "merchant" ? installPurchaseOn().trim() : "",
        start_on: installStartOn().trim(),
        auto_post: true,
      },
    }),
  );
  if (!ok) {
    installMessage.set(t("plans.installment.error.save"));
    return;
  }
  installName.set("");
  installPrincipal.set("");
  installFee.set("0");
  installMessage.set(catchUpPlans() ?? t("plans.installment.created"));
}

function createLoan() {
  loanMessage.set(null);
  if (!canWrite()) {
    loanMessage.set(t("plans.loan.error.readOnly"));
    return;
  }
  const loan = loanAccounts().find((account) => account.id === loanAccountId()) ?? loanAccounts()[0];
  if (!loan) {
    loanMessage.set(t("plans.loan.error.account"));
    return;
  }
  const from = fundingAccounts().find((account) => account.id === loanFromId()) ?? fundingAccounts()[0];
  if (!from) {
    loanMessage.set(t("plans.loan.error.from"));
    return;
  }
  const principal = parseMinor(loanPrincipal(), loan.primaryScale);
  if (principal === null || principal <= 0) {
    loanMessage.set(t("plans.error.principalPositive"));
    return;
  }
  const percent = Number.parseFloat(loanRate());
  if (!Number.isFinite(percent) || percent < 0 || percent > 1000) {
    loanMessage.set(t("plans.error.rateRange"));
    return;
  }
  const periods = Number.parseInt(loanPeriods(), 10);
  if (!Number.isInteger(periods) || periods < 1 || periods > 600) {
    loanMessage.set(t("plans.loan.error.periods"));
    return;
  }
  if (!validDate(loanStart())) {
    loanMessage.set(t("plans.error.firstPeriodDate"));
    return;
  }
  const category =
    shown().categories.find((item) => item.id === loanCategoryId() && item.kind === "expense") ??
    shown().categories.find((item) => item.kind === "expense");
  if (!category) {
    loanMessage.set(t("plans.error.noExpenseCategories"));
    return;
  }
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "create_loan",
        name: loanName().trim() || t("plans.loan.defaultName"),
        account_id: loan.id,
        from_account_id: from.id,
        category_id: category.id,
        principal_minor: principal,
        currency: loan.primaryCurrency,
        annual_rate_bps: Math.round(percent * 100),
        periods,
        method: loanMethod(),
        start_on: loanStart().trim(),
        auto_post: true,
      },
    }),
  );
  if (!ok) {
    loanMessage.set(t("plans.loan.error.save"));
    return;
  }
  loanName.set("");
  loanPrincipal.set("");
  loanMessage.set(catchUpPlans() ?? t("plans.loan.created"));
}

function reviseLoan(plan: Plan) {
  const percent = Number.parseFloat(reviseRate());
  const fromPeriod = Number.parseInt(reviseFrom(), 10);
  if (!Number.isFinite(percent) || percent < 0 || percent > 1000) {
    loanMessage.set(t("plans.error.rateRange"));
    return;
  }
  if (!Number.isInteger(fromPeriod) || fromPeriod < 1 || fromPeriod > plan.periods) {
    loanMessage.set(t("plans.loan.error.revisePeriod", { periods: plan.periods }));
    return;
  }
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "revise_loan_rate",
        plan_id: plan.id,
        from_period: fromPeriod,
        annual_rate_bps: Math.round(percent * 100),
      },
    }),
  );
  loanMessage.set(ok ? t("plans.loan.rateRevised") : t("plans.loan.rateReviseFailed"));
}

function settleLoan(plan: Plan) {
  if (!validDate(settleOn())) {
    loanMessage.set(t("plans.loan.error.settleDate"));
    return;
  }
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "settle_loan",
        plan_id: plan.id,
        occurred_on: settleOn().trim(),
      },
    }),
  );
  loanMessage.set(ok ? t("plans.loan.settled") : t("plans.loan.settleFailed"));
}

function createSaving() {
  savingMessage.set(null);
  if (!canWrite()) {
    savingMessage.set(t("plans.saving.error.readOnly"));
    return;
  }
  const saving = savingAccounts().find((account) => account.id === savingAccountId()) ?? savingAccounts()[0];
  if (!saving) {
    savingMessage.set(t("plans.saving.error.account"));
    return;
  }
  const from = fundingAccounts().find((account) => account.id === savingFromId()) ?? fundingAccounts()[0];
  if (!from) {
    savingMessage.set(t("plans.saving.error.from"));
    return;
  }
  const amount = parseMinor(savingAmount(), saving.primaryScale);
  if (amount === null || amount <= 0) {
    savingMessage.set(t("plans.saving.error.amount"));
    return;
  }
  if (!validDate(savingStart()) || (savingEnd().trim() !== "" && !validDate(savingEnd()))) {
    savingMessage.set(t("plans.error.dateFormat"));
    return;
  }
  if (savingTargetOn().trim() !== "" && !validDate(savingTargetOn())) {
    savingMessage.set(t("plans.error.targetDateFormat"));
    return;
  }
  const every = Number.parseInt(savingInterval(), 10);
  if (!Number.isInteger(every) || every < 1) {
    savingMessage.set(t("plans.error.intervalPositive"));
    return;
  }
  const target = savingTarget().trim() === "" ? 0 : parseMinor(savingTarget(), saving.primaryScale);
  if (target === null || target < 0) {
    savingMessage.set(t("plans.saving.error.targetAmount"));
    return;
  }
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "create_saving_plan",
        name: savingName().trim() || t("plans.saving.defaultName"),
        from_account_id: from.id,
        saving_account_id: saving.id,
        amount_minor: amount,
        currency: saving.primaryCurrency,
        frequency: savingFrequency(),
        interval: every,
        start_on: savingStart().trim(),
        end_on: savingEnd().trim(),
        goal_id: savingGoal().trim(),
        target_minor: target,
        target_on: savingTargetOn().trim(),
        auto_post: true,
      },
    }),
  );
  if (!ok) {
    savingMessage.set(t("plans.saving.error.save"));
    return;
  }
  savingName.set("");
  savingAmount.set("");
  savingMessage.set(catchUpPlans() ?? t("plans.saving.created"));
}

function addBudgetTarget() {
  const amount = parseMinor(budgetAmount(), shown().baseScale);
  if (amount === null || amount <= 0) {
    budgetMessage.set(t("plans.budget.error.targetPositive"));
    return;
  }
  if (budgetScope() === "category" && !budgetTargetId()) {
    budgetMessage.set(t("plans.budget.error.chooseCategory"));
    return;
  }
  if (budgetScope() === "group" && !budgetTargetId()) {
    budgetMessage.set(t("plans.budget.error.chooseGroup"));
    return;
  }
  const targetId = budgetScope() === "total" ? "" : budgetTargetId();
  const exists = budgetTargets().some(
    (item) => item.scope === budgetScope() && item.targetId === targetId,
  );
  if (exists) {
    budgetMessage.set(t("plans.budget.error.duplicateTarget"));
    return;
  }
  budgetTargets.set([
    ...budgetTargets(),
    { scope: budgetScope(), targetId, amountMinor: amount },
  ]);
  budgetAmount.set("");
  budgetMessage.set(null);
}

function removeBudgetTarget(index: number) {
  budgetTargets.set(budgetTargets().filter((_, item) => item !== index));
}

function createBudget() {
  budgetMessage.set(null);
  if (!canWrite()) {
    budgetMessage.set(t("plans.budget.error.readOnly"));
    return;
  }
  const targets = budgetTargets();
  if (targets.length === 0) {
    budgetMessage.set(t("plans.budget.error.noTargets"));
    return;
  }
  const alerts = budgetAlerts()
    .split(/[,，\s]+/)
    .filter((item) => item !== "")
    .map((item) => Number.parseInt(item, 10));
  if (alerts.some((item) => !Number.isInteger(item) || item < 1 || item > 100)) {
    budgetMessage.set(t("plans.budget.error.alerts"));
    return;
  }
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "create_budget",
        name: budgetName().trim() || t("plans.budget.defaultName"),
        period: budgetPeriod(),
        period_key: budgetKey().trim(),
        rollover: budgetRollover(),
        alert_thresholds: alerts,
        targets: targets.map((item) => ({
          scope: item.scope,
          target_id: item.targetId,
          amount_minor: item.amountMinor,
        })),
      },
    }),
  );
  if (!ok) {
    budgetMessage.set(t("plans.budget.error.save"));
    return;
  }
  budgetName.set("");
  budgetTargets.set([]);
  budgetMessage.set(t("plans.budget.saved"));
}

function createPlan() {
  message.set(null);
  if (!canWrite()) {
    message.set(t("plans.plan.error.readOnly"));
    return;
  }
  const from = accounts().find((account) => account.id === accountId()) ?? accounts()[0];
  if (!from) {
    message.set(t("plans.plan.error.account"));
    return;
  }
  const minor = parseMinor(amount(), from.primaryScale);
  if (minor === null || minor <= 0) {
    message.set(t("plans.plan.error.amount"));
    return;
  }
  if (!validDate(startOn()) || (endOn().trim() !== "" && !validDate(endOn()))) {
    message.set(t("plans.error.dateFormat"));
    return;
  }
  const every = Number.parseInt(interval(), 10);
  if (!Number.isInteger(every) || every < 1) {
    message.set(t("plans.error.intervalPositive"));
    return;
  }
  const category =
    kind() === "transfer"
      ? undefined
      : (shown().categories.find((item) => item.id === categoryId() && item.kind === kind()) ??
        shown().categories.find((item) => item.kind === kind()));
  if (kind() !== "transfer" && !category) {
    message.set(t("plans.plan.error.category"));
    return;
  }
  const to = kind() === "transfer" ? accounts().find((account) => account.id === toAccountId()) : undefined;
  if (kind() === "transfer" && (!to || to.id === from.id)) {
    message.set(t("plans.plan.error.toAccount"));
    return;
  }
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "create_plan",
        name: name().trim() || t("plans.plan.defaultName"),
        kind: kind(),
        account_id: from.id,
        to_account_id: to?.id ?? "",
        category_id: category?.id ?? "",
        amount_minor: minor,
        currency: from.primaryCurrency,
        description: name().trim(),
        frequency: frequency(),
        interval: every,
        start_on: startOn().trim(),
        end_on: endOn().trim(),
        auto_post: autoPost(),
      },
    }),
  );
  if (!ok) {
    message.set(t("plans.plan.error.save"));
    return;
  }
  name.set("");
  amount.set("");
  const failure = catchUpPlans();
  message.set(failure ?? t("plans.plan.saved"));
}

function setPaused(plan: Plan, paused: boolean, catchUp: boolean) {
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "set_plan_paused",
        plan_id: plan.id,
        paused,
        on: today(),
        catch_up: catchUp,
      },
    }),
  );
  if (!ok) {
    message.set(t("plans.plan.error.operation"));
    return;
  }
  message.set(catchUpPlans() ?? (paused ? t("plans.plan.paused") : t("plans.plan.resumed")));
}

function resolve(items: { planId: string; scheduledOn: string }[], action: "post" | "skip") {
  if (items.length === 0) return;
  message.set(
    resolvePlans(items, action) ??
      (action === "post" ? t("plans.plan.postedAction") : t("plans.plan.skippedAction")),
  );
}

function allReview() {
  return (planDue()?.review ?? []).map((item) => ({
    planId: item.planId,
    scheduledOn: item.scheduledOn,
  }));
}

export function InstallmentForm() {
  const categories = () => shown().categories.filter((item) => item.kind === "expense");
  return (
    <Card testID="install-form" class="gap-3">
      <SectionLabel>{t("plans.installment.title")}</SectionLabel>
      <Input
        testID="install-name"
        value={installName()}
        placeholder={t("plans.installment.namePlaceholder")}
        onChange={(event) => installName.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label={t("plans.installment.kind.merchant")}
          selected={installKind() === "merchant"}
          testID="install-kind-merchant"
          onPress={() => installKind.set("merchant")}
        />
        <Chip
          label={t("plans.installment.kind.bill")}
          selected={installKind() === "bill"}
          testID="install-kind-bill"
          onPress={() => installKind.set("bill")}
        />
      </View>
      <Text class="text-xs text-muted-foreground">{t("plans.installment.label.card")}</Text>
      <If
        when={cards().length > 0}
        else={<Text class="text-xs text-down">{t("plans.installment.empty.card")}</Text>}
      >
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={cards()} key={(account) => account.id}>
            {(account) => (
              <Chip
                label={account().name}
                selected={(installCardId() || cards()[0]?.id) === account().id}
                testID={`install-card-${account().id}`}
                onPress={() => installCardId.set(account().id)}
              />
            )}
          </Each>
        </View>
      </If>
      <Text class="text-xs text-muted-foreground">{t("plans.installment.label.repayFrom")}</Text>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={fundingAccounts()} key={(account) => account.id}>
          {(account) => (
            <Chip
              label={account().name}
              selected={(installFromId() || fundingAccounts()[0]?.id) === account().id}
              testID={`install-from-${account().id}`}
              onPress={() => installFromId.set(account().id)}
            />
          )}
        </Each>
      </View>
      <If when={installKind() === "merchant"}>
        <Text class="text-xs text-muted-foreground">{t("plans.installment.label.purchaseCategory")}</Text>
        <CategoryPicker
          testID="install-category"
          categories={categories()}
          selected={installCategoryId() || categories()[0]?.id || ""}
          onPick={(id) => installCategoryId.set(id)}
        />
        <Input
          testID="install-purchase"
          value={installPurchaseOn()}
          placeholder={t("plans.installment.purchasePlaceholder")}
          onChange={(event) => installPurchaseOn.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </If>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="install-principal"
          value={installPrincipal()}
          placeholder={t("plans.placeholder.principal")}
          keyboardType="decimal-pad"
          onChange={(event) => installPrincipal.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="install-periods"
          value={installPeriods()}
          placeholder={t("plans.placeholder.periods")}
          keyboardType="number-pad"
          onChange={(event) => installPeriods.set(event.value)}
          class="w-16 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="install-fee"
          value={installFee()}
          placeholder={t("plans.installment.feePlaceholder")}
          keyboardType="decimal-pad"
          onChange={(event) => installFee.set(event.value)}
          class="w-24 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label={t("plans.installment.feeMode.spread")}
          selected={installFeeMode() === "spread"}
          testID="install-fee-spread"
          onPress={() => installFeeMode.set("spread")}
        />
        <Chip
          label={t("plans.installment.feeMode.first")}
          selected={installFeeMode() === "first"}
          testID="install-fee-first"
          onPress={() => installFeeMode.set("first")}
        />
      </View>
      <Input
        testID="install-start"
        value={installStartOn()}
        placeholder={t("plans.placeholder.startDate")}
        onChange={(event) => installStartOn.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Button
        label={t("plans.installment.save")}
        testID="install-save"
        disabled={!canWrite() || cards().length === 0}
        onPress={createInstallment}
      />
      <If when={installMessage() !== null}>
        <Text testID="install-message" class="text-sm text-muted-foreground">
          {installMessage() ?? ""}
        </Text>
      </If>
    </Card>
  );
}

export function LoanForm() {
  const categories = () => shown().categories.filter((item) => item.kind === "expense");
  return (
    <Card testID="loan-form" class="gap-3">
      <SectionLabel>{t("plans.loan.title")}</SectionLabel>
      <Input
        testID="loan-name"
        value={loanName()}
        placeholder={t("plans.loan.namePlaceholder")}
        onChange={(event) => loanName.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Text class="text-xs text-muted-foreground">{t("plans.loan.label.account")}</Text>
      <If
        when={loanAccounts().length > 0}
        else={<Text class="text-xs text-down">{t("plans.loan.empty.account")}</Text>}
      >
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={loanAccounts()} key={(account) => account.id}>
            {(account) => (
              <Chip
                label={account().name}
                selected={(loanAccountId() || loanAccounts()[0]?.id) === account().id}
                testID={`loan-account-${account().id}`}
                onPress={() => loanAccountId.set(account().id)}
              />
            )}
          </Each>
        </View>
      </If>
      <Text class="text-xs text-muted-foreground">{t("plans.installment.label.repayFrom")}</Text>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={fundingAccounts()} key={(account) => account.id}>
          {(account) => (
            <Chip
              label={account().name}
              selected={(loanFromId() || fundingAccounts()[0]?.id) === account().id}
              testID={`loan-from-${account().id}`}
              onPress={() => loanFromId.set(account().id)}
            />
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">{t("plans.loan.label.interestCategory")}</Text>
      <CategoryPicker
        testID="loan-category"
        categories={categories()}
        selected={loanCategoryId() || categories()[0]?.id || ""}
        onPick={(id) => loanCategoryId.set(id)}
      />
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="loan-principal"
          value={loanPrincipal()}
          placeholder={t("plans.placeholder.principal")}
          keyboardType="decimal-pad"
          onChange={(event) => loanPrincipal.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="loan-rate"
          value={loanRate()}
          placeholder={t("plans.loan.ratePlaceholder")}
          keyboardType="decimal-pad"
          onChange={(event) => loanRate.set(event.value)}
          class="w-24 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="loan-periods"
          value={loanPeriods()}
          placeholder={t("plans.placeholder.periods")}
          keyboardType="number-pad"
          onChange={(event) => loanPeriods.set(event.value)}
          class="w-16 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label={t("plans.loan.method.annuity")}
          selected={loanMethod() === "annuity"}
          testID="loan-method-annuity"
          onPress={() => loanMethod.set("annuity")}
        />
        <Chip
          label={t("plans.loan.method.equalPrincipal")}
          selected={loanMethod() === "equal_principal"}
          testID="loan-method-equal"
          onPress={() => loanMethod.set("equal_principal")}
        />
      </View>
      <Input
        testID="loan-start"
        value={loanStart()}
        placeholder={t("plans.placeholder.startDate")}
        onChange={(event) => loanStart.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Button
        label={t("plans.loan.save")}
        testID="loan-save"
        disabled={!canWrite() || loanAccounts().length === 0}
        onPress={createLoan}
      />
      <If when={loanMessage() !== null}>
        <Text testID="loan-message" class="text-sm text-muted-foreground">
          {loanMessage() ?? ""}
        </Text>
      </If>
    </Card>
  );
}

export function SavingForm() {
  return (
    <Card testID="saving-form" class="gap-3">
      <SectionLabel>{t("plans.saving.title")}</SectionLabel>
      <Input
        testID="saving-name"
        value={savingName()}
        placeholder={t("plans.saving.namePlaceholder")}
        onChange={(event) => savingName.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Text class="text-xs text-muted-foreground">{t("plans.saving.label.account")}</Text>
      <If
        when={savingAccounts().length > 0}
        else={<Text class="text-xs text-down">{t("plans.saving.empty.account")}</Text>}
      >
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={savingAccounts()} key={(account) => account.id}>
            {(account) => (
              <Chip
                label={account().name}
                selected={(savingAccountId() || savingAccounts()[0]?.id) === account().id}
                testID={`saving-account-${account().id}`}
                onPress={() => savingAccountId.set(account().id)}
              />
            )}
          </Each>
        </View>
      </If>
      <Text class="text-xs text-muted-foreground">{t("plans.saving.label.from")}</Text>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={fundingAccounts()} key={(account) => account.id}>
          {(account) => (
            <Chip
              label={account().name}
              selected={(savingFromId() || fundingAccounts()[0]?.id) === account().id}
              testID={`saving-from-${account().id}`}
              onPress={() => savingFromId.set(account().id)}
            />
          )}
        </Each>
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="saving-amount"
          value={savingAmount()}
          placeholder={t("plans.saving.amountPlaceholder")}
          keyboardType="decimal-pad"
          onChange={(event) => savingAmount.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="saving-target"
          value={savingTarget()}
          placeholder={t("plans.placeholder.targetAmount")}
          keyboardType="decimal-pad"
          onChange={(event) => savingTarget.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap items-center gap-1.5">
        <Each of={FREQUENCIES} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={t(item().label)}
              selected={savingFrequency() === item().id}
              testID={`saving-frequency-${item().id}`}
              onPress={() => savingFrequency.set(item().id)}
            />
          )}
        </Each>
        <Input
          testID="saving-interval"
          value={savingInterval()}
          placeholder={t("plans.placeholder.interval")}
          keyboardType="number-pad"
          onChange={(event) => savingInterval.set(event.value)}
          class="w-16 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="saving-start"
          value={savingStart()}
          placeholder={t("plans.placeholder.startOn")}
          onChange={(event) => savingStart.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="saving-end"
          value={savingEnd()}
          placeholder={t("plans.placeholder.endOn")}
          onChange={(event) => savingEnd.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="saving-target-on"
          value={savingTargetOn()}
          placeholder={t("plans.saving.targetOnPlaceholder")}
          onChange={(event) => savingTargetOn.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="saving-goal"
          value={savingGoal()}
          placeholder={t("plans.saving.goalIdPlaceholder")}
          onChange={(event) => savingGoal.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <Button
        label={t("plans.saving.save")}
        testID="saving-save"
        disabled={!canWrite() || savingAccounts().length === 0}
        onPress={createSaving}
      />
      <If when={savingMessage() !== null}>
        <Text testID="saving-message" class="text-sm text-muted-foreground">
          {savingMessage() ?? ""}
        </Text>
      </If>
    </Card>
  );
}

export function BudgetForm() {
  const categories = () => shown().categories.filter((item) => item.kind === "expense");
  const groups = () => shown().groups;
  return (
    <Card testID="budget-form" class="gap-3">
      <SectionLabel>{t("plans.budget.title")}</SectionLabel>
      <Input
        testID="budget-name"
        value={budgetName()}
        placeholder={t("plans.budget.namePlaceholder")}
        onChange={(event) => budgetName.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label={t("plans.budget.period.month")}
          selected={budgetPeriod() === "month"}
          testID="budget-period-month"
          onPress={() => {
            budgetPeriod.set("month");
            budgetKey.set(currentPeriodKey("month"));
          }}
        />
        <Chip
          label={t("plans.budget.period.quarter")}
          selected={budgetPeriod() === "quarter"}
          testID="budget-period-quarter"
          onPress={() => {
            budgetPeriod.set("quarter");
            budgetKey.set(currentPeriodKey("quarter"));
          }}
        />
        <Chip
          label={t("plans.budget.period.year")}
          selected={budgetPeriod() === "year"}
          testID="budget-period-year"
          onPress={() => {
            budgetPeriod.set("year");
            budgetKey.set(currentPeriodKey("year"));
          }}
        />
        <Input
          testID="budget-key"
          value={budgetKey()}
          placeholder="2026-12 / 2026-Q4 / 2026"
          onChange={(event) => budgetKey.set(event.value)}
          class="w-40 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label={t("plans.budget.rollover")}
          selected={budgetRollover()}
          testID="budget-rollover"
          onPress={() => budgetRollover.set(!budgetRollover())}
        />
        <Input
          testID="budget-alerts"
          value={budgetAlerts()}
          placeholder={t("plans.budget.alertsPlaceholder")}
          onChange={(event) => budgetAlerts.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label={t("plans.budget.scope.total")}
          selected={budgetScope() === "total"}
          testID="budget-scope-total"
          onPress={() => budgetScope.set("total")}
        />
        <Chip
          label={t("plans.budget.scope.category")}
          selected={budgetScope() === "category"}
          testID="budget-scope-category"
          onPress={() => budgetScope.set("category")}
        />
        <Chip
          label={t("plans.budget.scope.group")}
          selected={budgetScope() === "group"}
          testID="budget-scope-group"
          onPress={() => budgetScope.set("group")}
        />
      </View>
      <If when={budgetScope() === "category"}>
        <CategoryPicker
          testID="budget-category"
          categories={categories()}
          selected={budgetTargetId()}
          onPick={(id) => budgetTargetId.set(id)}
        />
      </If>
      <If when={budgetScope() === "group"}>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={groups()} key={(group) => group.id}>
            {(group) => (
              <Chip
                label={group().name}
                selected={budgetTargetId() === group().id}
                testID={`budget-group-${group().id}`}
                onPress={() => budgetTargetId.set(group().id)}
              />
            )}
          </Each>
        </View>
      </If>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="budget-amount"
          value={budgetAmount()}
          placeholder={t("plans.placeholder.targetAmount")}
          keyboardType="decimal-pad"
          onChange={(event) => budgetAmount.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Button label={t("plans.budget.addTarget")} variant="ghost" testID="budget-add-target" onPress={addBudgetTarget} />
      </View>
      <Each of={budgetTargets()} key={(item) => `${item.scope}:${item.targetId}`}>
        {(item, index) => (
          <View class="flex-row items-center justify-between gap-2 border-b border-border py-1.5 last:border-b-0">
            <Text class="text-sm text-foreground">
              {t("plans.budget.targetLine", {
                scope: budgetScopeLabel(item().scope),
                target:
                  item().targetId === "" ? t("plans.budget.allExpenses") : item().targetId,
                amount: money(
                  item().amountMinor,
                  shown().baseScale,
                  shown().baseCurrency,
                ),
              })}
            </Text>
            <Button
              label={t("plans.remove")}
              variant="quiet"
              testID={`budget-remove-${item().scope}-${item().targetId || "total"}`}
              onPress={() => removeBudgetTarget(index())}
            />
          </View>
        )}
      </Each>
      <Button label={t("plans.budget.save")} testID="budget-save" disabled={!canWrite()} onPress={createBudget} />
      <If when={budgetMessage() !== null}>
        <Text testID="budget-message" class="text-sm text-muted-foreground">
          {budgetMessage() ?? ""}
        </Text>
      </If>
    </Card>
  );
}

export function BudgetRow(props: { budget: Budget }) {
  const budget = () => props.budget;
  return (
    <View testID={`budget-${budget().id}`} class="gap-1.5 border-b border-border py-2 last:border-b-0">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-sm font-medium text-foreground">
          {`${budget().name} · ${budget().periodKey}`}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {budget().rollover
            ? t("plans.budget.rowTotalsRollover", {
                actual: money(
                  budget().totalActualMinor,
                  budget().scale,
                  budget().currency,
                ),
                budget: money(
                  budget().totalBudgetMinor,
                  budget().scale,
                  budget().currency,
                ),
              })
            : t("plans.budget.rowTotals", {
                actual: money(
                  budget().totalActualMinor,
                  budget().scale,
                  budget().currency,
                ),
                budget: money(
                  budget().totalBudgetMinor,
                  budget().scale,
                  budget().currency,
                ),
              })}
        </Text>
      </View>
      <Each of={budget().targets} key={(target) => `${target.scope}:${target.targetId}`}>
        {(target) => (
          <View
            testID={`budget-target-${budget().id}-${target().scope}-${target().targetId || "total"}`}
            class="flex-row flex-wrap items-center justify-between gap-2"
          >
            <Text class="flex-1 text-xs text-muted-foreground">
              {t("plans.budget.targetLineWithStatus", {
                scope: budgetScopeLabel(target().scope),
                name: target().name,
                carry:
                  target().carryMinor > 0
                    ? t("plans.budget.carry", {
                        amount: money(
                          target().carryMinor,
                          budget().scale,
                          budget().currency,
                        ),
                      })
                    : "",
                missingFx: target().missingFx ? t("plans.missingFx") : "",
              })}
            </Text>
            <Text class="text-xs text-foreground">
              {t("plans.budget.targetUsage", {
                actual: money(
                  target().actualMinor,
                  budget().scale,
                  budget().currency,
                ),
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
  );
}

export function PlanForm() {
  const categories = () => shown().categories.filter((item) => item.kind === kind());
  return (
    <Card class="gap-3">
      <SectionLabel>{t("plans.plan.title")}</SectionLabel>
      <Input
        testID="plan-name"
        value={name()}
        placeholder={t("plans.plan.namePlaceholder")}
        onChange={(event) => name.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={KINDS} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={t(item().label)}
              selected={kind() === item().id}
              testID={`plan-kind-${item().id}`}
              onPress={() => kind.set(item().id)}
            />
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">{t(kind() === "income" ? "plans.plan.accountIncome" : "plans.plan.accountPayment")}</Text>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={accounts()} key={(account) => account.id}>
          {(account) => (
            <Chip
              label={account().name}
              selected={(accountId() || accounts()[0]?.id) === account().id}
              testID={`plan-account-${account().id}`}
              onPress={() => accountId.set(account().id)}
            />
          )}
        </Each>
      </View>
      <If when={kind() === "transfer"}>
        <Text class="text-xs text-muted-foreground">{t("plans.plan.label.toAccount")}</Text>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={accounts()} key={(account) => account.id}>
            {(account) => (
              <Chip
                label={account().name}
                selected={toAccountId() === account().id}
                testID={`plan-to-${account().id}`}
                onPress={() => toAccountId.set(account().id)}
              />
            )}
          </Each>
        </View>
      </If>
      <If when={kind() !== "transfer"}>
        <CategoryPicker
          testID="plan-category"
          categories={categories()}
          selected={categoryId() || categories()[0]?.id || ""}
          onPick={(id) => categoryId.set(id)}
        />
      </If>
      <Input
        testID="plan-amount"
        value={amount()}
        placeholder={t("plans.plan.amountPlaceholder")}
        keyboardType="decimal-pad"
        onChange={(event) => amount.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row flex-wrap items-center gap-1.5">
        <Each of={FREQUENCIES} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={t(item().label)}
              selected={frequency() === item().id}
              testID={`plan-frequency-${item().id}`}
              onPress={() => frequency.set(item().id)}
            />
          )}
        </Each>
        <Input
          testID="plan-interval"
          value={interval()}
          placeholder={t("plans.placeholder.interval")}
          keyboardType="number-pad"
          onChange={(event) => interval.set(event.value)}
          class="w-16 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="plan-start"
          value={startOn()}
          placeholder={t("plans.placeholder.startOn")}
          onChange={(event) => startOn.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="plan-end"
          value={endOn()}
          placeholder={t("plans.placeholder.endOn")}
          onChange={(event) => endOn.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label={t("plans.plan.autoPost")}
          selected={autoPost()}
          testID="plan-auto"
          onPress={() => autoPost.set(true)}
        />
        <Chip
          label={t("plans.plan.confirmEach")}
          selected={!autoPost()}
          testID="plan-confirm"
          onPress={() => autoPost.set(false)}
        />
      </View>
      <Button label={t("plans.plan.save")} testID="plan-save" disabled={!canWrite()} onPress={createPlan} />
    </Card>
  );
}

function countsLabel(plan: Plan): string {
  const progress = ["installment", "loan"].includes(plan.planType)
    ? t("plans.plan.postedOfPeriods", {
        posted: plan.postedCount,
        periods: plan.periods,
      })
    : t("plans.plan.postedCount", { posted: plan.postedCount });
  return t("plans.plan.counts", {
    progress,
    skipped: plan.skippedCount,
    conflict:
      plan.conflictCount > 0
        ? t("plans.plan.conflict", { count: plan.conflictCount })
        : "",
    paused: plan.pausedOn
      ? t("plans.plan.pausedSince", { date: plan.pausedOn })
      : "",
    settled: plan.settledOn
      ? t("plans.plan.settledSince", { date: plan.settledOn })
      : "",
  });
}

interface LoanRow {
  day: string;
  balance: number;
  posted: number;
  planned: number;
}

/** Paid periods solid, scheduled ones dashed; the last paid period starts
 * the dashed line so the two meet. */
function loanRows(plan: Plan): LoanRow[] {
  const schedule = plan.loanSchedule;
  const lastPosted = schedule.map((payment) => payment.status).lastIndexOf("posted");
  return schedule.map((payment, index) => ({
    day: payment.scheduledOn,
    balance: payment.balanceMinor,
    posted: index <= lastPosted ? payment.balanceMinor : Number.NaN,
    planned: index >= lastPosted ? payment.balanceMinor : Number.NaN,
  }));
}

function LoanChart(props: { plan: Plan }) {
  const hover = signal<number | null>(null);
  const rows = () => loanRows(props.plan);
  const amount = (minor: number) => money(minor, props.plan.scale, props.plan.currency);
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  const ticks = () => tickIndices(rows().length);
  const first = () => rows()[0]?.day ?? "";
  const last = () => rows()[rows().length - 1]?.day ?? "";
  return (
    <If when={rows().length >= 2}>
      <Plot
        testID={`loan-chart-${props.plan.id}`}
        data={rows()}
        y="balance"
        class="h-28 mb-6 ml-11 text-muted-foreground"
        accessibilityLabel={t("charts.loan.label")}
        crossLineClass="w-px bg-border"
        onHoverChange={(event) => hover.set(event.index)}
        tooltipContent={
          <TooltipCard
            title={hovered()?.day ?? ""}
            rows={[
              {
                label: Number.isNaN(hovered()?.posted ?? Number.NaN) ? t("charts.loan.planned") : t("charts.loan.posted"),
                value: amount(hovered()?.balance ?? 0),
              },
            ]}
          />
        }
      >
        <Area
          y1="posted"
          y0={0}
          curve="linear"
          class="stroke-chart-4"
          style={{ strokeWidth: 2 }}
          backgroundClass="bg-linear-to-b from-chart-4/25 to-chart-4/0"
          hoverDotClass="h-2 w-2 rounded-full bg-chart-4 border border-card"
        />
        <Line
          y="planned"
          curve="linear"
          class="stroke-chart-4/60"
          style={{ strokeWidth: 1.5, strokeDasharray: "4 4" }}
          hoverDotClass="h-2 w-2 rounded-full bg-chart-4 border border-card"
        />
        <PlotAxis
          placement="left"
          ticks={3}
          format={(value) => compactMoney(value, props.plan.scale, props.plan.currency)}
          labelClass="pr-1.5 text-[10px] text-muted-foreground"
        />
        <PlotAxis
          placement="bottom"
          tickValues={ticks()}
          format={(value) => dayLabel(rows()[value]?.day ?? "", first(), last())}
          labelClass="pt-1 text-[10px] text-muted-foreground"
        />
      </Plot>
    </If>
  );
}

interface GoalRowPoint {
  month: string;
  projected: number;
  low: number;
  high: number;
  target: number;
}

const GOAL_BAND = 0.02;

/** Month-by-month growth of the linked value at the goal's expected return
 * with its planned contribution, to the target date. The real view uses the
 * inflation-adjusted return and flat contributions; the nominal view grows the
 * contributions with inflation instead. The band is the return ±2%. */
function goalProjection(goal: Goal, view: "real" | "nominal"): GoalRowPoint[] {
  const start = today();
  if (goal.status !== "active" || !goal.targetOn || goal.targetOn <= start) return [];
  const months = Math.min(
    600,
    (Number(goal.targetOn.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
      Number(goal.targetOn.slice(5, 7)) -
      Number(start.slice(5, 7)),
  );
  if (months < 1) return [];
  const inflation = goal.inflationBps / 10_000;
  const annual = goal.expectedReturnBps / 10_000;
  const rate = (offset: number) => {
    const nominal = annual + offset;
    const yearly = view === "real" ? (1 + nominal) / (1 + inflation) - 1 : nominal;
    return Math.pow(1 + yearly, 1 / 12) - 1;
  };
  const rates = [rate(0), rate(-GOAL_BAND), rate(GOAL_BAND)];
  const values = [goal.currentMinor, goal.currentMinor, goal.currentMinor];
  const target = view === "real" ? goal.targetRealMinor : goal.targetNominalMinor;
  const monthOf = (offset: number) => {
    const date = new Date(`${start.slice(0, 7)}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + offset);
    return date.toISOString().slice(0, 7);
  };
  const rows: GoalRowPoint[] = [
    { month: monthOf(0), projected: values[0], low: values[1], high: values[2], target },
  ];
  for (let month = 1; month <= months; month += 1) {
    const contribution =
      view === "real"
        ? goal.plannedMonthlyMinor
        : goal.plannedMonthlyMinor * Math.pow(1 + inflation, month / 12);
    for (let index = 0; index < values.length; index += 1) {
      values[index] = values[index] * (1 + rates[index]) + contribution;
    }
    rows.push({
      month: monthOf(month),
      projected: Math.round(values[0]),
      low: Math.round(values[1]),
      high: Math.round(values[2]),
      target,
    });
  }
  return rows;
}

function GoalProjectionChart(props: { goal: Goal }) {
  const hover = signal<number | null>(null);
  const rows = () => sample(goalProjection(props.goal, goalView()), 240);
  const amount = (minor: number) => money(minor, props.goal.scale, props.goal.currency);
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  return (
    <If when={rows().length >= 2}>
      <View class="gap-1">
        <Plot
          testID={`goal-chart-${props.goal.id}`}
          data={rows()}
          class="h-32 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.goal.label")}
          crossLineClass="w-px bg-border"
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={hovered()?.month ?? ""}
              rows={[
                { label: t("charts.goal.projected"), value: amount(hovered()?.projected ?? 0), color: token("chart-2") },
                { label: t("charts.goal.range"), value: `${amount(hovered()?.low ?? 0)} – ${amount(hovered()?.high ?? 0)}` },
                { label: t("charts.goal.target"), value: amount(hovered()?.target ?? 0), color: token("foreground") },
              ]}
            />
          }
        >
          <Area y1="high" y0="low" curve="linear" class="fill-chart-2/15" hoverDotClass="hidden" />
          <Line
            y="projected"
            curve="linear"
            class="stroke-chart-2"
            style={{ strokeWidth: 2 }}
            hoverDotClass="h-2 w-2 rounded-full bg-chart-2 border border-card"
          />
          <Line
            y="target"
            curve="linear"
            class="stroke-foreground/60"
            style={{ strokeDasharray: "6 4" }}
            hoverDotClass="hidden"
          />
          <PlotAxis
            placement="left"
            ticks={3}
            format={(value) => compactMoney(value, props.goal.scale, props.goal.currency)}
            labelClass="pr-1.5 text-[10px] text-muted-foreground"
          />
          <PlotAxis
            placement="bottom"
            tickValues={tickIndices(rows().length)}
            format={(value) => rows()[value]?.month ?? ""}
            labelClass="pt-1 text-[10px] text-muted-foreground"
          />
        </Plot>
        <View class="flex-row flex-wrap gap-3">
          <LegendChip color={token("chart-2")} label={t("charts.goal.projected")} />
          <LegendChip color={token("foreground")} label={t("charts.goal.target")} dashed />
        </View>
      </View>
    </If>
  );
}

function RiskFanChart(props: { report: RiskLabReport }) {
  const hover = signal<number | null>(null);
  const rows = () => props.report.bands;
  const amount = (minor: number) => money(minor, shown().baseScale, shown().baseCurrency);
  const retirementIndex = () => rows().findIndex((band) => band.age === props.report.retirementAge);
  const top = () => Math.max(props.report.fiTargetMinor, ...rows().map((band) => band.p90));
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  return (
    <If when={rows().length >= 2}>
      <View class="gap-1">
        <Plot
          testID="risk-fan-chart"
          data={rows()}
          class="h-48 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.risk.label")}
          crossLineClass="w-px bg-border"
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={t("charts.risk.age", { age: hovered()?.age ?? 0 })}
              rows={[
                { label: "P90", value: amount(hovered()?.p90 ?? 0) },
                { label: "P75", value: amount(hovered()?.p75 ?? 0) },
                { label: t("charts.risk.median"), value: amount(hovered()?.p50 ?? 0), color: token("chart-1") },
                { label: "P25", value: amount(hovered()?.p25 ?? 0) },
                { label: "P10", value: amount(hovered()?.p10 ?? 0) },
              ]}
            />
          }
        >
          <Area y1="p90" y0="p10" curve="linear" class="fill-chart-1/12" hoverDotClass="hidden" />
          <Area y1="p75" y0="p25" curve="linear" class="fill-chart-1/25" hoverDotClass="hidden" />
          <Line
            y="p50"
            curve="linear"
            class="stroke-chart-1"
            style={{ strokeWidth: 2 }}
            hoverDotClass="h-2 w-2 rounded-full bg-chart-1 border border-card"
          />
          <Line
            y={() => props.report.fiTargetMinor}
            curve="linear"
            class="stroke-foreground/60"
            style={{ strokeDasharray: "6 4" }}
            hoverDotClass="hidden"
          />
          <If when={retirementIndex() >= 0}>
            <MarkerRule at={retirementIndex()} top={top()} />
          </If>
          <PlotAxis
            placement="left"
            ticks={4}
            format={(value) => compactMoney(value, shown().baseScale, shown().baseCurrency)}
            labelClass="pr-1.5 text-[10px] text-muted-foreground"
          />
          <PlotAxis
            placement="bottom"
            tickValues={tickIndices(rows().length, 5)}
            format={(value) => String(rows()[value]?.age ?? "")}
            labelClass="pt-1 text-[10px] text-muted-foreground"
          />
        </Plot>
        <View class="flex-row flex-wrap gap-3">
          <LegendChip color={token("chart-1")} label={t("charts.risk.median")} />
          <LegendChip color={token("chart-1")} label={t("charts.risk.band50")} dashed />
          <LegendChip color={token("foreground")} label={t("charts.risk.target")} dashed />
        </View>
      </View>
    </If>
  );
}

function RiskStressChart(props: { report: RiskLabReport }) {
  const rows = () => props.report.stress.map((item) => ({ ...item, outcome: item.success ? "survived" : "depleted" }));
  return (
    <If when={rows().length > 0}>
      <Plot
        testID="risk-stress-chart"
        data={rows()}
        interactive={false}
        yScale={{ type: "band", paddingInner: 0.3 }}
        colorScale={{ type: "ordinal", domain: ["survived", "depleted"], range: [token("up"), token("down")] }}
        class="h-36 ml-36 mr-14 text-muted-foreground"
        accessibilityLabel={t("charts.risk.stressLabel")}
      >
        <Bar
          value="terminalMinor"
          color="outcome"
          cornerRadii={2}
          label={(item) => compactMoney(item.terminalMinor, shown().baseScale, shown().baseCurrency)}
          labelClass="pl-1 text-[10px] text-muted-foreground"
        />
        <PlotAxis
          placement="left"
          format={(value) => rows()[value]?.name ?? ""}
          labelClass="pr-1.5 text-[10px] text-muted-foreground"
        />
      </Plot>
    </If>
  );
}

/** The median portfolio when the crash comes right at retirement and when it
 * comes four years later. */
function SorrChart(props: { report: RiskLabReport }) {
  const hover = signal<number | null>(null);
  const rows = () => {
    // A report cached by an earlier version has no paths.
    const early = props.report.sorr.early.path ?? [];
    const late = props.report.sorr.late.path ?? [];
    return props.report.bands.slice(0, early.length).map((band, index) => ({
      age: band.age, early: early[index], late: late[index],
    }));
  };
  const amount = (minor: number) => money(minor, shown().baseScale, shown().baseCurrency);
  const hovered = () => rows()[hover() ?? -1] ?? null;
  const retirementIndex = () => rows().findIndex((row) => row.age === props.report.retirementAge);
  return (
    <If when={rows().length >= 2}>
      <View class="gap-1">
        <Plot
          testID="risk-sorr-chart"
          data={rows()}
          class="h-40 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("plans.risk.sorrTitle")}
          crossLineClass="w-px bg-border"
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={t("charts.risk.age", { age: hovered()?.age ?? 0 })}
              rows={[
                { label: t("plans.risk.sorrEarly"), value: amount(hovered()?.early ?? 0), color: token("chart-4") },
                { label: t("plans.risk.sorrLate"), value: amount(hovered()?.late ?? 0), color: token("chart-1") },
              ]}
            />
          }
        >
          <Line y="late" curve="linear" class="stroke-chart-1" style={{ strokeWidth: 2 }}
            hoverDotClass="h-2 w-2 rounded-full bg-chart-1 border border-card" />
          <Line y="early" curve="linear" class="stroke-chart-4" style={{ strokeWidth: 2 }}
            hoverDotClass="h-2 w-2 rounded-full bg-chart-4 border border-card" />
          <If when={retirementIndex() >= 0}>
            <MarkerRule at={retirementIndex()} top={Math.max(...rows().map((row) => Math.max(row.early, row.late)))} />
          </If>
          <PlotAxis placement="left" ticks={4}
            format={(value) => compactMoney(value, shown().baseScale, shown().baseCurrency)}
            labelClass="pr-1.5 text-[10px] text-muted-foreground" />
          <PlotAxis placement="bottom" tickValues={tickIndices(rows().length, 5)}
            format={(value) => String(rows()[value]?.age ?? "")}
            labelClass="pt-1 text-[10px] text-muted-foreground" />
        </Plot>
        <View class="flex-row flex-wrap gap-3">
          <LegendChip color={token("chart-4")} label={t("plans.risk.sorrEarly")} />
          <LegendChip color={token("chart-1")} label={t("plans.risk.sorrLate")} />
        </View>
      </View>
    </If>
  );
}

/** A sensitivity cell's tint: green where most paths survive, amber in
 * between, red where most fail. */
function successTint(percent: number): string {
  const color = percent >= 85 ? token("up") : percent >= 70 ? token("chart-3") : token("down");
  return `${color.slice(0, 7)}2e`;
}

export function PlanRow(props: { plan: Plan }) {
  const plan = () => props.plan;
  return (
    <View testID={`plan-${plan().id}`} class="gap-1.5 border-b border-border py-2 last:border-b-0">
      <View class="flex-row items-center justify-between gap-2">
        <View class="flex-1 gap-0.5">
          <Text class="text-sm font-medium text-foreground">
            {`${plan().name} · ${money(plan().amountMinor, plan().scale, plan().currency)}`}
          </Text>
          <If
            when={plan().planType === "installment"}
            else={
              <If
                when={plan().planType === "loan"}
                else={
                  <If
                    when={plan().planType === "saving"}
                    else={
                      <Text class="text-xs text-muted-foreground">
                        {t("plans.plan.summary", {
                          frequency: frequencyLabel(plan()),
                          start: plan().startOn,
                          end: plan().endOn
                            ? t("plans.plan.endSuffix", { date: plan().endOn })
                            : "",
                          target:
                            plan().kind === "transfer"
                              ? `${plan().accountName} → ${plan().toAccountName}`
                              : `${plan().accountName} · ${plan().categoryName}`,
                          status: plan().autoPost
                            ? t("plans.status.auto")
                            : t("plans.status.pendingConfirm"),
                        })}
                      </Text>
                    }
                  >
                    <Text class="text-xs text-muted-foreground">
                      {t("plans.plan.savingSummary", {
                        frequency: frequencyLabel(plan()),
                        from: plan().accountName,
                        to: plan().toAccountName,
                        start: plan().startOn,
                        targetDate: plan().targetOn
                          ? t("plans.plan.targetDateSuffix", { date: plan().targetOn })
                          : "",
                      })}
                    </Text>
                  </If>
                }
              >
                <View class="gap-0.5">
                  <Text class="text-xs text-muted-foreground">
                    {t("plans.plan.loanSummary", {
                      method: loanMethodLabel(plan().loanMethod),
                      periods: plan().periods,
                      rate: loanRateLabel(plan()),
                      account: plan().accountName,
                      from: plan().toAccountName,
                      start: plan().startOn,
                    })}
                  </Text>
                  <Text testID={`loan-next-${plan().id}`} class="text-xs text-muted-foreground">
                    {nextLoanPayment(plan())}
                  </Text>
                  <LoanChart plan={plan()} />
                </View>
              </If>
            }
          >
            <Text class="text-xs text-muted-foreground">
              {plan().feeMinor > 0
                ? t("plans.plan.installmentSummaryFee", {
                    kind:
                      plan().installmentKind === "merchant"
                        ? t("plans.installment.kind.merchant")
                        : t("plans.installment.kind.bill"),
                    periods: plan().periods,
                    fee: money(plan().feeMinor, plan().scale, plan().currency),
                    account: plan().accountName,
                    from: plan().toAccountName,
                    start: plan().startOn,
                  })
                : t("plans.plan.installmentSummary", {
                    kind:
                      plan().installmentKind === "merchant"
                        ? t("plans.installment.kind.merchant")
                        : t("plans.installment.kind.bill"),
                    periods: plan().periods,
                    account: plan().accountName,
                    from: plan().toAccountName,
                    start: plan().startOn,
                  })}
            </Text>
          </If>
          <If when={plan().planType === "saving"}>
            <Text testID={`saving-progress-${plan().id}`} class="text-xs text-muted-foreground">
              {savingProgress(plan())}
            </Text>
          </If>
          <Text testID={`plan-counts-${plan().id}`} class="text-xs text-muted-foreground">
            {countsLabel(plan())}
          </Text>
          <If when={plan().planType === "loan" && plan().settledOn === ""}>
            <View class="flex-row flex-wrap items-center gap-1.5">
              <Input
                testID="loan-revise-rate"
                value={reviseRate()}
                placeholder={t("plans.plan.reviseRatePlaceholder")}
                keyboardType="decimal-pad"
                onChange={(event) => reviseRate.set(event.value)}
                class="w-28 rounded-(--radius) border border-input bg-background px-2 py-1.5 text-xs text-foreground"
              />
              <Input
                testID="loan-revise-from"
                value={reviseFrom()}
                placeholder={t("plans.plan.reviseFromPlaceholder")}
                keyboardType="number-pad"
                onChange={(event) => reviseFrom.set(event.value)}
                class="w-20 rounded-(--radius) border border-input bg-background px-2 py-1.5 text-xs text-foreground"
              />
              <Button
                label={t("plans.plan.reviseRate")}
                variant="ghost"
                testID={`loan-revise-${plan().id}`}
                disabled={!canWrite()}
                onPress={() => reviseLoan(plan())}
              />
              <Input
                testID="loan-settle-on"
                value={settleOn()}
                placeholder={t("plans.plan.settleOnPlaceholder")}
                onChange={(event) => settleOn.set(event.value)}
                class="w-28 rounded-(--radius) border border-input bg-background px-2 py-1.5 text-xs text-foreground"
              />
              <Button
                label={t("plans.plan.settleEarly")}
                variant="quiet"
                testID={`loan-settle-${plan().id}`}
                disabled={!canWrite()}
                onPress={() => settleLoan(plan())}
              />
            </View>
          </If>
        </View>
      </View>
      <View class="flex-row flex-wrap gap-2">
        <If
          when={plan().pausedOn === ""}
          else={
            <View class="flex-row flex-wrap gap-2">
              <Button
                label={t("plans.plan.resumeSkipPaused")}
                variant="ghost"
                testID={`plan-resume-${plan().id}`}
                disabled={!canWrite()}
                onPress={() => setPaused(plan(), false, false)}
              />
              <Button
                label={t("plans.plan.resumeCatchUp")}
                variant="quiet"
                testID={`plan-resume-catchup-${plan().id}`}
                disabled={!canWrite()}
                onPress={() => setPaused(plan(), false, true)}
              />
            </View>
          }
        >
          <Button
            label={t("plans.plan.pause")}
            variant="ghost"
            testID={`plan-pause-${plan().id}`}
            disabled={!canWrite()}
            onPress={() => setPaused(plan(), true, false)}
          />
        </If>
      </View>
    </View>
  );
}

export function Review() {
  const review = () => planDue()?.review ?? [];
  return (
    <Card testID="plan-review" class="gap-2">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="gap-0.5">
          <SectionLabel>{t("plans.sections.review")}</SectionLabel>
          <Text testID="plan-due-message" class="text-xs text-muted-foreground">
            {planDue()?.message ?? t("plans.review.notChecked")}
          </Text>
        </View>
        <Button label={t("plans.review.checkDue")} variant="ghost" testID="plan-check" onPress={() => message.set(catchUpPlans())} />
      </View>
      <If when={review().length > 0}>
        <View class="flex-row flex-wrap gap-2">
          <Button
            label={t("plans.review.postAll", { count: planDue()?.reviewCount ?? 0 })}
            testID="plan-post-all"
            disabled={!canWrite()}
            onPress={() => resolve(allReview(), "post")}
          />
          <Button
            label={t("plans.review.skipAll")}
            variant="ghost"
            testID="plan-skip-all"
            disabled={!canWrite()}
            onPress={() => resolve(allReview(), "skip")}
          />
        </View>
        <Each of={review().slice(0, 50)} key={(item) => item.id}>
          {(item) => (
            <View class="flex-row items-center gap-2 border-b border-border py-1.5 last:border-b-0">
              <Text class="flex-1 text-sm text-foreground">
                {`${item().scheduledOn} · ${item().planName} · ${money(item().amountMinor, item().scale, item().currency)}`}
              </Text>
              <Button
                label={t("plans.review.post")}
                variant="quiet"
                testID={`plan-post-${item().planId}-${item().scheduledOn}`}
                disabled={!canWrite()}
                onPress={() => resolve([{ planId: item().planId, scheduledOn: item().scheduledOn }], "post")}
              />
              <Button
                label={t("plans.review.skip")}
                variant="quiet"
                testID={`plan-skip-${item().planId}-${item().scheduledOn}`}
                disabled={!canWrite()}
                onPress={() => resolve([{ planId: item().planId, scheduledOn: item().scheduledOn }], "skip")}
              />
            </View>
          )}
        </Each>
      </If>
    </Card>
  );
}

export function GoalRow(props: { goal: Goal }) {
  const goal = () => props.goal;
  const current = () =>
    goalView() === "nominal" ? goal().currentNominalMinor : goal().currentMinor;
  const target = () =>
    goalView() === "nominal" ? goal().targetNominalMinor : goal().targetRealMinor;
  const gap = () =>
    goalView() === "nominal" ? goal().monthlyGapNominalMinor : goal().monthlyGapMinor;
  const linked = () => {
    const accountNames = goal()
      .linkedAccountIds.map(
        (id) => shown().accounts.find((account) => account.id === id)?.name ?? id,
      )
      .filter((name) => name !== "");
    const groupNames = goal()
      .linkedGroupIds.map(
        (id) => shown().groups.find((group) => group.id === id)?.name ?? id,
      )
      .filter((name) => name !== "");
    const planNames = goal()
      .linkedSavingPlanIds.map(
        (id) => shown().plans.find((plan) => plan.id === id)?.name ?? id,
      )
      .filter((name) => name !== "");
    return [...accountNames, ...groupNames, ...planNames];
  };
  return (
    <View testID={`goal-${goal().id}`} class="gap-1.5 border-b border-border py-2 last:border-b-0">
      <View class="flex-row items-start justify-between gap-2">
        <View class="flex-1 gap-0.5">
          <Text class="text-sm font-medium text-foreground">{goal().name}</Text>
          <Text class="text-xs text-muted-foreground">
            {goal().status === "completed" && goal().completedOn
              ? t("plans.goal.summaryCompleted", {
                  type: goalTypeLabel(goal().goalType),
                  targetOn: goal().targetOn,
                  completedOn: goal().completedOn,
                })
              : t("plans.goal.summary", {
                  type: goalTypeLabel(goal().goalType),
                  targetOn: goal().targetOn,
                })}
          </Text>
        </View>
        <Text
          testID={`goal-state-${goal().id}`}
          class="text-xs font-medium"
          classList={{
            "text-up": goal().state === "on_track",
            "text-down": goal().state === "off_track",
            "text-muted-foreground": goal().state !== "on_track" && goal().state !== "off_track",
          }}
        >
          {goalStateLabel(goal().state)}
        </Text>
      </View>
      <View class="flex-row items-center justify-between gap-2">
        <Text testID={`goal-progress-${goal().id}`} class="text-sm text-foreground">
          {`${money(current(), goal().scale, goal().currency)} / ${money(
            target(),
            goal().scale,
            goal().currency,
          )} · ${goal().progressPercent}%`}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {goalView() === "nominal" ? t("plans.view.nominal") : t("plans.view.real")}
        </Text>
      </View>
      <View class="h-1.5 overflow-hidden rounded-full bg-muted">
        <View
          class="h-1.5 rounded-full bg-primary"
          style={{
            width: `${Math.max(0, Math.min(100, goal().progressPercent))}%` as `${number}%`,
          }}
        />
      </View>
      <GoalProjectionChart goal={goal()} />
      <Text testID={`goal-gap-${goal().id}`} class="text-xs text-muted-foreground">
        {t("plans.goal.monthlyLine", {
          planned: money(
            goal().plannedMonthlyMinor,
            goal().scale,
            goal().currency,
          ),
          required: money(
            goal().requiredMonthlyMinor,
            goal().scale,
            goal().currency,
          ),
          gap: money(gap(), goal().scale, goal().currency),
        })}
      </Text>
      <If when={linked().length > 0}>
        <Text class="text-xs text-muted-foreground">{t("plans.goal.linked", { names: linked().join(t("plans.listSeparator")) })}</Text>
      </If>
      <If when={goal().missingFx || goal().missingPrices}>
        <Text testID={`goal-missing-${goal().id}`} class="text-xs text-down">
          {t("plans.goal.missing", {
            prices: goal().missingPrices ? t("plans.missingPrices") : "",
            fx: goal().missingFx ? t("plans.missingFx") : "",
          })}
        </Text>
      </If>
      <View class="flex-row flex-wrap gap-2">
        <If
          when={goal().status === "active"}
          else={
            <Button
              label={t("plans.goal.reactivate")}
              variant="ghost"
              testID={`goal-reactivate-${goal().id}`}
              disabled={!canWrite()}
              onPress={() => setGoalState(goal(), "active")}
            />
          }
        >
          <Button
            label={t("plans.goal.complete")}
            variant="ghost"
            testID={`goal-complete-${goal().id}`}
            disabled={!canWrite()}
            onPress={() => setGoalState(goal(), "completed")}
          />
        </If>
        <If when={goal().status !== "archived"}>
          <Button
            label={t("plans.goal.archive")}
            variant="quiet"
            testID={`goal-archive-${goal().id}`}
            disabled={!canWrite()}
            onPress={() => setGoalState(goal(), "archived")}
          />
        </If>
      </View>
    </View>
  );
}

interface FireYear {
  age: number;
  balance: number;
  /** What it takes at this age to last to the end of the plan. */
  needed: number;
  contribution: number;
  spending: number;
  /** After tax, up to the spending. */
  income: number;
  /** Taken from the portfolio, after tax. */
  withdrawal: number;
  /** Spending that nothing covers. */
  uncovered: number;
  /** The FI milestone first reached this year, 0 for none. */
  milestone: number;
  milestoneAt: number;
}

/** The retirement plan year by year at its expected return, on the same
 * assumptions as the ledger's projection: contributions through the
 * retirement age, then withdrawals for what income does not cover. */
function fireYears(plan: FirePlan, view: "real" | "nominal"): FireYear[] {
  if (plan.endAge <= plan.currentAge) return [];
  const inflation = 1 + plan.inflationBps / 10_000;
  const growth = (1 + (plan.expectedReturnBps - plan.feeBps) / 10_000) / inflation;
  if (!(inflation > 0) || !(growth > 0)) return [];
  const tax = plan.effectiveTaxBps / 10_000;
  const monthly = growth ** (1 / 12) - 1;
  const yearOfContributions = plan.plannedMonthlyMinor * (Math.abs(monthly) < 1e-12 ? 12 : (growth - 1) / monthly);
  const factor = (age: number) => inflation ** (age - plan.currentAge);
  const incomeAt = (age: number) =>
    plan.incomeStreams
      .filter((stream) => age >= stream.startAge && (stream.endAge === 0 || age <= stream.endAge))
      .reduce((sum, stream) => {
        const real = stream.inflationAdjusted ? stream.annualAmountMinor : stream.annualAmountMinor / factor(age);
        return sum + real * (stream.taxable ? 1 - tax : 1);
      }, 0);
  // Everything below is in today's money; the view converts it at the end.
  let balance = plan.currentLiquidMinor;
  const rows: FireYear[] = [{
    age: plan.currentAge, balance, needed: 0, contribution: 0, spending: 0,
    income: 0, withdrawal: 0, uncovered: 0, milestone: 0, milestoneAt: Number.NaN,
  }];
  let reached = Math.floor((balance / plan.fiTargetMinor) * 4) * 25;
  for (let age = plan.currentAge + 1; age <= plan.endAge; age += 1) {
    const row: FireYear = {
      age, balance: 0, needed: 0, contribution: 0, spending: 0,
      income: 0, withdrawal: 0, uncovered: 0, milestone: 0, milestoneAt: Number.NaN,
    };
    balance *= growth;
    if (age <= plan.retirementAge) {
      row.contribution = plan.plannedMonthlyMinor * 12;
      balance += yearOfContributions;
      const percent = Math.min(100, Math.floor((balance / plan.fiTargetMinor) * 4) * 25);
      if (percent > reached) {
        reached = percent;
        row.milestone = percent;
      }
    } else {
      row.spending = plan.retirementSpendingMinor;
      row.income = Math.min(row.spending, incomeAt(age));
      row.withdrawal = Math.min(row.spending - row.income, Math.max(0, balance) * (1 - tax));
      row.uncovered = row.spending - row.income - row.withdrawal;
      balance = Math.max(0, balance - row.withdrawal / (1 - tax));
    }
    row.balance = balance;
    rows.push(row);
  }
  for (let index = rows.length - 1; index > 0; index -= 1) {
    const row = rows[index];
    const out = row.age <= plan.retirementAge ? -yearOfContributions : (row.spending - row.income) / (1 - tax);
    rows[index - 1].needed = Math.max(0, (row.needed + out) / growth);
  }
  return rows.map((row) => {
    const by = view === "nominal" ? factor(row.age) : 1;
    const minor = (value: number) => Math.round(value * by);
    return {
      ...row,
      balance: minor(row.balance),
      needed: minor(row.needed),
      contribution: minor(row.contribution),
      spending: minor(row.spending),
      income: minor(row.income),
      withdrawal: minor(row.withdrawal),
      uncovered: minor(row.uncovered),
      milestoneAt: row.milestone > 0 ? minor(row.balance) : Number.NaN,
    };
  });
}

/** The portfolio over the whole plan and, below it, what pays for each year of
 * retirement. */
function FireCharts(props: { plan: FirePlan }) {
  const hover = signal<number | null>(null);
  const hoverCover = signal<number | null>(null);
  const rows = computed(() => fireYears(props.plan, fireView()));
  const retired = computed(() => rows().filter((row) => row.age > props.plan.retirementAge));
  const amount = (minor: number) => money(minor, props.plan.scale, props.plan.currency);
  const axis = (value: number) => compactMoney(value, props.plan.scale, props.plan.currency);
  const retirementIndex = () => rows().findIndex((row) => row.age === props.plan.retirementAge);
  const top = () => Math.max(...rows().map((row) => Math.max(row.balance, row.needed)));
  const shortAge = () => retired().find((row) => row.uncovered > 0)?.age ?? null;
  const hovered = () => rows()[hover() ?? -1] ?? null;
  const covered = () => retired()[hoverCover() ?? -1] ?? null;
  const tooltipRows = () => {
    const row = hovered();
    if (!row) return [];
    const lines: { label: string; value: string; color?: string }[] = [
      { label: t("charts.fire.balance"), value: amount(row.balance), color: token("chart-1") },
      { label: t("charts.fire.needed"), value: amount(row.needed), color: token("foreground") },
    ];
    if (row.contribution > 0) lines.push({ label: t("charts.fire.contribution"), value: amount(row.contribution) });
    if (row.spending > 0) {
      lines.push({ label: t("charts.fire.spending"), value: amount(row.spending) });
      lines.push({ label: t("charts.fire.withdrawal"), value: amount(row.withdrawal) });
    }
    if (row.milestone > 0) lines.push({ label: t("charts.fire.milestone"), value: `${row.milestone}%`, color: token("chart-3") });
    return lines;
  };
  return (
    <If when={rows().length >= 2}>
      <View class="gap-2">
        <Text class="text-xs text-muted-foreground">{t("charts.fire.projection")}</Text>
        <Plot
          testID={`fire-chart-${props.plan.goalId}`}
          data={rows()}
          class="h-40 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.fire.projection")}
          crossLineClass="w-px bg-border"
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={<TooltipCard title={t("charts.risk.age", { age: hovered()?.age ?? 0 })} rows={tooltipRows()} />}
        >
          <Area y1="balance" y0={0} curve="linear" class="stroke-chart-1" style={{ strokeWidth: 2 }}
            backgroundClass="bg-linear-to-b from-chart-1/20 to-chart-1/0"
            hoverDotClass="h-2 w-2 rounded-full bg-chart-1 border border-card" />
          <Line y="needed" curve="linear" class="stroke-foreground/60" style={{ strokeDasharray: "6 4" }} hoverDotClass="hidden" />
          <If when={retirementIndex() >= 0}>
            <MarkerRule at={retirementIndex()} top={top()} />
          </If>
          <Dot value="milestoneAt" r={4} class="fill-chart-3" />
          <PlotAxis placement="left" ticks={4} format={axis} labelClass="pr-1.5 text-[10px] text-muted-foreground" />
          <PlotAxis
            placement="bottom"
            tickValues={tickIndices(rows().length, 5)}
            format={(value) => String(rows()[value]?.age ?? "")}
            labelClass="pt-1 text-[10px] text-muted-foreground"
          />
        </Plot>
        <View class="flex-row flex-wrap gap-3">
          <LegendChip color={token("chart-1")} label={t("charts.fire.balance")} />
          <LegendChip color={token("foreground")} label={t("charts.fire.needed")} dashed />
          <If when={rows().some((row) => row.milestone > 0)}>
            <LegendChip color={token("chart-3")} label={t("charts.fire.milestone")} />
          </If>
        </View>
        <Text testID={`fire-lasts-${props.plan.goalId}`} class={`text-xs ${shortAge() === null ? "text-muted-foreground" : "text-down"}`}>
          {shortAge() === null
            ? t("charts.fire.lasts", { age: props.plan.endAge })
            : t("charts.fire.short", { age: shortAge() ?? 0 })}
        </Text>
        <Text class="text-xs text-muted-foreground">{t("charts.fire.coverage")}</Text>
        <Plot
          testID={`fire-coverage-chart-${props.plan.goalId}`}
          data={retired()}
          xScale={{ type: "band", paddingInner: 0.2, maxBandWidth: 24 }}
          class="h-32 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.fire.coverage")}
          crossLineClass="w-full bg-muted/60"
          onHoverChange={(event) => hoverCover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={t("charts.risk.age", { age: covered()?.age ?? 0 })}
              rows={[
                { label: t("charts.fire.spending"), value: amount(covered()?.spending ?? 0) },
                { label: t("charts.fire.income"), value: amount(covered()?.income ?? 0), color: token("chart-2") },
                { label: t("charts.fire.withdrawal"), value: amount(covered()?.withdrawal ?? 0), color: token("chart-1") },
                { label: t("charts.fire.uncovered"), value: amount(covered()?.uncovered ?? 0), color: token("down") },
              ]}
            />
          }
        >
          <Bar value="income" stack="cover" class="fill-chart-2" />
          <Bar value="withdrawal" stack="cover" class="fill-chart-1" />
          <Bar value="uncovered" stack="cover" class="fill-down" />
          <PlotAxis placement="left" ticks={3} format={axis} labelClass="pr-1.5 text-[10px] text-muted-foreground" />
          <PlotAxis
            placement="bottom"
            tickValues={tickIndices(retired().length, 5)}
            format={(value) => String(retired()[value]?.age ?? "")}
            labelClass="pt-1 text-[10px] text-muted-foreground"
          />
        </Plot>
        <View class="flex-row flex-wrap gap-3">
          <LegendChip color={token("chart-2")} label={t("charts.fire.income")} />
          <LegendChip color={token("chart-1")} label={t("charts.fire.withdrawal")} />
          <If when={shortAge() !== null}>
            <LegendChip color={token("down")} label={t("charts.fire.uncovered")} />
          </If>
        </View>
      </View>
    </If>
  );
}

function FirePlanCard(props: { plan: FirePlan }) {
  const plan = () => props.plan;
  const fi = () =>
    fireView() === "nominal" ? plan().fiTargetNominalMinor : plan().fiTargetMinor;
  const coast = () =>
    fireView() === "nominal" ? plan().coastFiNominalMinor : plan().coastFiMinor;
  const portfolio = () =>
    fireView() === "nominal"
      ? plan().projectedPortfolioNominalMinor
      : plan().projectedPortfolioMinor;
  const gap = () =>
    fireView() === "nominal" ? plan().monthlyGapNominalMinor : plan().monthlyGapMinor;
  const income = () =>
    fireView() === "nominal"
      ? plan().guaranteedIncomeNominalMinor
      : plan().guaranteedIncomeMinor;
  const milestoneTarget = (milestone: FirePlan["milestones"][number]) =>
    fireView() === "nominal" ? milestone.targetNominalMinor : milestone.targetMinor;
  const scenarioTarget = (scenario: FirePlan["scenarios"][number]) =>
    fireView() === "nominal" ? scenario.fiTargetNominalMinor : scenario.fiTargetMinor;
  return (
    <View
      testID={`fire-plan-${plan().goalId}`}
      class="gap-2 rounded-(--radius) border border-border p-3"
    >
      <View class="flex-row items-start justify-between gap-2">
        <View class="flex-1 gap-0.5">
          <Text class="text-sm font-medium text-foreground">{plan().goalName}</Text>
          <Text class="text-xs text-muted-foreground">
            {t("plans.fire.card.summary", {
              currentAge: plan().currentAge,
              retirementAge: plan().retirementAge,
              endAge: plan().endAge,
              currency: plan().currency,
            })}
          </Text>
        </View>
        <Text
          testID={`fire-state-${plan().goalId}`}
          class="text-xs font-medium"
          classList={{
            "text-up": plan().state === "on_track",
            "text-down": plan().state === "off_track",
            "text-muted-foreground":
              plan().state !== "on_track" && plan().state !== "off_track",
          }}
        >
          {goalStateLabel(plan().state)}
        </Text>
      </View>
      <View class="gap-1">
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-muted-foreground">{t("plans.fire.label.fiTarget")}</Text>
          <Text testID={`fire-fi-${plan().goalId}`} class="text-sm text-foreground">
            {money(fi(), plan().scale, plan().currency)}
          </Text>
        </View>
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-muted-foreground">Coast FI</Text>
          <Text testID={`fire-coast-${plan().goalId}`} class="text-sm text-foreground">
            {money(coast(), plan().scale, plan().currency)}
          </Text>
        </View>
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-muted-foreground">{t("plans.fire.label.retirementPortfolio")}</Text>
          <Text testID={`fire-portfolio-${plan().goalId}`} class="text-sm text-foreground">
            {money(portfolio(), plan().scale, plan().currency)}
          </Text>
        </View>
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-muted-foreground">{t("plans.fire.label.guaranteedIncome")}</Text>
          <Text class="text-sm text-foreground">
            {money(income(), plan().scale, plan().currency)}
          </Text>
        </View>
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-muted-foreground">{t("plans.fire.label.coverage")}</Text>
          <Text testID={`fire-coverage-${plan().goalId}`} class="text-sm text-foreground">
            {t("plans.fire.coverageValue", {
              percent: plan().coveragePercent,
              state: goalStateLabel(plan().state),
            })}
          </Text>
        </View>
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-muted-foreground">{t("plans.fire.label.monthlyGap")}</Text>
          <Text testID={`fire-gap-${plan().goalId}`} class="text-sm text-foreground">
            {t("plans.fire.monthlyGapValue", {
              amount: money(gap(), plan().scale, plan().currency),
              planned: money(
                plan().plannedMonthlyMinor,
                plan().scale,
                plan().currency,
              ),
            })}
          </Text>
        </View>
      </View>
      <FireCharts plan={plan()} />
      <Text class="text-xs text-muted-foreground">Lean / Standard / Fat</Text>
      <View class="gap-1">
        <Each of={plan().scenarios} key={(scenario) => scenario.id}>
          {(scenario) => (
            <View
              testID={`fire-scenario-${plan().goalId}-${scenario().id}`}
              class="flex-row items-center justify-between gap-2"
            >
              <Text class="text-xs text-foreground">
                {t("plans.fire.scenarioLine", {
                  name: scenario().name,
                  amount: money(
                    fireView() === "nominal"
                      ? scenario().annualSpendingNominalMinor
                      : scenario().annualSpendingMinor,
                    plan().scale,
                    plan().currency,
                  ),
                })}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {`${money(scenarioTarget(scenario()), plan().scale, plan().currency)} · ${scenario().coveragePercent}%`}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">{t("plans.fire.label.milestones")}</Text>
      <View class="gap-1">
        <Each of={plan().milestones} key={(milestone) => milestone.percent}>
          {(milestone) => (
            <View
              testID={`fire-milestone-${plan().goalId}-${milestone().percent}`}
              class="flex-row items-center justify-between gap-2"
            >
              <Text class="text-xs text-foreground">
                {`${milestone().percent}% · ${money(
                  milestoneTarget(milestone()),
                  plan().scale,
                  plan().currency,
                )}`}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {milestone().reached
                  ? t("plans.fire.milestoneReached", { date: milestone().reachedOn })
                  : milestone().projectedOn
                    ? t("plans.fire.milestoneProjected", {
                        date: milestone().projectedOn,
                      })
                    : t("plans.fire.milestoneNotReached")}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <If when={plan().currentIlliquidMinor > 0}>
        <Text class="text-xs text-muted-foreground">
          {t("plans.fire.illiquid", {
            amount: money(
              plan().currentIlliquidMinor,
              plan().scale,
              plan().currency,
            ),
          })}
        </Text>
      </If>
      <If when={plan().missingFx || plan().missingPrices}>
        <Text testID={`fire-missing-${plan().goalId}`} class="text-xs text-down">
          {t("plans.fire.missing", {
            prices: plan().missingPrices ? t("plans.missingPrices") : "",
            fx: plan().missingFx ? t("plans.missingFx") : "",
          })}
        </Text>
      </If>
    </View>
  );
}

let fireLoadedKey = "";

export function FirePlanSection() {
  const plans = () => shown().firePlans;
  const planFor = (goal: Goal | null) =>
    goal === null ? undefined : plans().find((plan) => plan.goalId === goal.id);
  effect(() => {
    const goal = fireSelectedGoal();
    if (goal === null) return;
    const plan = planFor(goal);
    // Only reload when the selected goal changes between configured and
    // unconfigured; an unrelated snapshot update must not wipe in-progress
    // edits to the assumptions.
    const key = `${goal.id}:${plan ? "plan" : "none"}`;
    if (key === fireLoadedKey) return;
    fireLoadedKey = key;
    if (plan) {
      loadFirePlan(plan, plan.scale);
    } else {
      fireStreams.set([]);
    }
  });
  return (
    <Card testID="fire-card" class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <SectionLabel>{t("plans.sections.fire")}</SectionLabel>
        <View class="flex-row gap-1.5">
          <Chip
            label={t("plans.view.real")}
            selected={fireView() === "real"}
            testID="fire-view-real"
            onPress={() => fireView.set("real")}
          />
          <Chip
            label={t("plans.view.nominal")}
            selected={fireView() === "nominal"}
            testID="fire-view-nominal"
            onPress={() => fireView.set("nominal")}
          />
        </View>
      </View>
      <If
        when={retirementGoals().length > 0}
        else={
          <Text class="text-sm text-muted-foreground">
            {t("plans.fire.empty")}
          </Text>
        }
      >
        <If when={retirementGoals().length > 1}>
          <View class="flex-row flex-wrap gap-1.5">
            <Each of={retirementGoals()} key={(goal) => goal.id}>
              {(goal) => (
                <Chip
                  label={goal().name}
                  selected={fireSelectedGoal()?.id === goal().id}
                  testID={`fire-goal-${goal().id}`}
                  onPress={() => fireGoalId.set(goal().id)}
                />
              )}
            </Each>
          </View>
        </If>
        <Each of={plans()} key={(plan) => plan.goalId}>
          {(plan) => <FirePlanCard plan={plan()} />}
        </Each>
        <View class="gap-2 border-t border-border pt-3">
          <Text class="text-xs text-muted-foreground">
            {t("plans.fire.assumptions", { currency: shown().baseCurrency })}
          </Text>
          <View class="flex-row flex-wrap gap-2">
            <Input
              testID="fire-birth-year"
              value={fireBirthYear()}
              placeholder={t("plans.fire.birthYearPlaceholder")}
              keyboardType="number-pad"
              onChange={(event) => fireBirthYear.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-retirement-age"
              value={fireRetirementAge()}
              placeholder={t("plans.fire.retirementAgePlaceholder")}
              keyboardType="number-pad"
              onChange={(event) => fireRetirementAge.set(event.value)}
              class="w-28 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-end-age"
              value={fireEndAge()}
              placeholder={t("plans.fire.endAgePlaceholder")}
              keyboardType="number-pad"
              onChange={(event) => fireEndAge.set(event.value)}
              class="w-28 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Input
              testID="fire-spending"
              value={fireSpending()}
              placeholder={t("plans.fire.spendingPlaceholder")}
              keyboardType="decimal-pad"
              onChange={(event) => fireSpending.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-current-spending"
              value={fireCurrentSpending()}
              placeholder={t("plans.fire.currentSpendingPlaceholder")}
              keyboardType="decimal-pad"
              onChange={(event) => fireCurrentSpending.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Input
              testID="fire-expected"
              value={fireExpected()}
              placeholder={t("plans.placeholder.expectedReturn")}
              keyboardType="decimal-pad"
              onChange={(event) => fireExpected.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-inflation"
              value={fireInflation()}
              placeholder={t("plans.placeholder.inflation")}
              keyboardType="decimal-pad"
              onChange={(event) => fireInflation.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-volatility"
              value={fireVolatility()}
              placeholder={t("plans.fire.volatilityPlaceholder")}
              keyboardType="decimal-pad"
              onChange={(event) => fireVolatility.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-fee"
              value={fireFee()}
              placeholder={t("plans.fire.feePlaceholder")}
              keyboardType="decimal-pad"
              onChange={(event) => fireFee.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Input
              testID="fire-tax"
              value={fireTax()}
              placeholder={t("plans.fire.taxPlaceholder")}
              keyboardType="decimal-pad"
              onChange={(event) => fireTax.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-withdrawal"
              value={fireWithdrawal()}
              placeholder={t("plans.fire.withdrawalPlaceholder")}
              keyboardType="decimal-pad"
              onChange={(event) => fireWithdrawal.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-lean"
              value={fireLean()}
              placeholder="Lean %"
              keyboardType="decimal-pad"
              onChange={(event) => fireLean.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-fat"
              value={fireFat()}
              placeholder="Fat %"
              keyboardType="decimal-pad"
              onChange={(event) => fireFat.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <Text class="text-xs text-muted-foreground">{t("plans.fire.incomeStreamsLabel")}</Text>
          <View class="flex-row flex-wrap gap-1.5">
            <Each of={FIRE_STREAM_TYPES} key={(item) => item.id}>
              {(item) => (
                <Chip
                  label={t(item().label)}
                  selected={fireStreamType() === item().id}
                  testID={`fire-stream-type-${item().id}`}
                  onPress={() => fireStreamType.set(item().id)}
                />
              )}
            </Each>
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Input
              testID="fire-stream-name"
              value={fireStreamName()}
              placeholder={t("plans.fire.streamNamePlaceholder")}
              onChange={(event) => fireStreamName.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-stream-amount"
              value={fireStreamAmount()}
              placeholder={t("plans.fire.streamAmountPlaceholder")}
              keyboardType="decimal-pad"
              onChange={(event) => fireStreamAmount.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Input
              testID="fire-stream-start"
              value={fireStreamStart()}
              placeholder={t("plans.fire.streamStartPlaceholder")}
              keyboardType="number-pad"
              onChange={(event) => fireStreamStart.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-stream-end"
              value={fireStreamEnd()}
              placeholder={t("plans.fire.streamEndPlaceholder")}
              keyboardType="number-pad"
              onChange={(event) => fireStreamEnd.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <View class="flex-row flex-wrap gap-1.5">
            <Chip
              label={t("plans.fire.streamInflation")}
              selected={fireStreamInflation()}
              testID="fire-stream-inflation"
              onPress={() => fireStreamInflation.set(!fireStreamInflation())}
            />
            <Chip
              label={t("plans.fire.streamTaxable")}
              selected={fireStreamTaxable()}
              testID="fire-stream-taxable"
              onPress={() => fireStreamTaxable.set(!fireStreamTaxable())}
            />
            <Button label={t("plans.fire.addStream")} variant="ghost" testID="fire-stream-add" onPress={addFireStream} />
          </View>
          <If when={fireStreams().length > 0}>
            <View class="gap-1">
              <Each of={fireStreams()} key={(stream) => stream.id}>
                {(stream) => (
                  <View
                    testID={`fire-stream-${stream().id}`}
                    class="flex-row items-center justify-between gap-2"
                  >
                    <Text class="text-xs text-foreground">
                      {t("plans.fire.streamLine", {
                        name: stream().name,
                        amount: money(
                          stream().annualAmount,
                          shown().baseScale,
                          shown().baseCurrency,
                        ),
                        ageRange:
                          stream().endAge === 0
                            ? t("plans.fire.streamAgeRangeLifetime", {
                                start: stream().startAge,
                              })
                            : t("plans.fire.streamAgeRange", {
                                start: stream().startAge,
                                end: stream().endAge,
                              }),
                        taxable: stream().taxable
                          ? t("plans.fire.streamTaxableSuffix")
                          : "",
                      })}
                    </Text>
                    <Button
                      label={t("plans.remove")}
                      variant="quiet"
                      testID={`fire-stream-remove-${stream().id}`}
                      onPress={() => removeFireStream(stream().id)}
                    />
                  </View>
                )}
              </Each>
            </View>
          </If>
          <Button
            label={t("plans.fire.save")}
            testID="fire-save"
            disabled={!canWrite()}
            onPress={saveFirePlan}
          />
        </View>
      </If>
      <If when={fireMessage() !== null}>
        <Text testID="fire-message" class="text-sm text-muted-foreground">
          {fireMessage() ?? ""}
        </Text>
      </If>
    </Card>
  );
}

function riskBands(report: RiskLabReport) {
  return report.bands.filter(
    (band) =>
      band.age === report.retirementAge ||
      band.age === report.endAge ||
      band.age % 5 === 0,
  );
}

function signed(value: number): string {
  return `${value >= 0 ? "+" : ""}${value}`;
}

function RiskReportView(props: { report: RiskLabReport }) {
  const report = () => props.report;
  const amount = (value: number) => money(value, shown().baseScale, shown().baseCurrency);
  return (
    <View class="gap-2">
      <View class="gap-1 rounded-(--radius) bg-muted/40 p-3">
        <Text testID="risk-summary" class="text-sm text-foreground">
          {t("plans.risk.summary", {
            success: report().successPercent,
            paths: report().paths,
            median: amount(report().terminal.p50),
          })}
        </Text>
        <Text testID="risk-seed" class="text-xs text-muted-foreground">
          {t("plans.risk.seed", {
            seed: report().seed,
            hash: report().inputHash,
            elapsed: report().elapsedMs,
          })}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {`P10 ${amount(report().terminal.p10)} · P25 ${amount(report().terminal.p25)} · P50 ${amount(
            report().terminal.p50,
          )} · P75 ${amount(report().terminal.p75)} · P90 ${amount(report().terminal.p90)}`}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {t("plans.risk.lines", {
            age: report().retirementAge,
            target: amount(report().fiTargetMinor),
          })}
        </Text>
      </View>
      <RiskFanChart report={report()} />
      <Text class="text-xs text-muted-foreground">{t("plans.risk.bandsTitle")}</Text>
      <View class="gap-0.5">
        <Each of={riskBands(report())} key={(band) => band.age}>
          {(band) => (
            <Text testID={`risk-band-${band().age}`} class="text-xs text-foreground">
              {t("plans.risk.bandLine", {
                age: band().age,
                p10: amount(band().p10),
                median: amount(band().p50),
                p90: amount(band().p90),
                retired: band().retirement ? t("plans.risk.retiredSuffix") : "",
              })}
            </Text>
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">{t("plans.risk.stressTitle")}</Text>
      <RiskStressChart report={report()} />
      <View class="gap-0.5">
        <Each of={report().stress} key={(item) => item.id}>
          {(item) => (
            <View
              testID={`risk-stress-${item().id}`}
              class="flex-row items-center justify-between gap-2"
            >
              <Text class="text-xs text-foreground">{item().name}</Text>
              <Text class="text-xs text-muted-foreground">
                {t("plans.risk.stressLine", {
                  status: item().success
                    ? t("plans.risk.survived")
                    : t("plans.risk.depleted", { age: item().depletionAge }),
                  amount: amount(item().terminalMinor),
                })}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">{t("plans.risk.sorrTitle")}</Text>
      <SorrChart report={report()} />
      <View class="gap-0.5">
        <View testID="risk-sorr-early" class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-foreground">{t("plans.risk.sorrEarly")}</Text>
          <Text class="text-xs text-muted-foreground">
            {t("plans.risk.sorrValue", {
              success: report().sorr.early.successPercent,
              median: amount(report().sorr.early.medianTerminalMinor),
            })}
          </Text>
        </View>
        <View testID="risk-sorr-late" class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-foreground">{t("plans.risk.sorrLate")}</Text>
          <Text class="text-xs text-muted-foreground">
            {t("plans.risk.sorrValue", {
              success: report().sorr.late.successPercent,
              median: amount(report().sorr.late.medianTerminalMinor),
            })}
          </Text>
        </View>
        <Text testID="risk-sorr-delta" class="text-xs text-muted-foreground">
          {t("plans.risk.sorrDelta", {
            delta: signed(report().sorr.deltaSuccess),
            median: amount(report().sorr.deltaMedianMinor),
          })}
        </Text>
      </View>
      <Text class="text-xs text-muted-foreground">
        {report().sensitivity.mode === "return_spending"
          ? t("plans.risk.sensitivityMode.return")
          : t("plans.risk.sensitivityMode.inflation")}
      </Text>
      <View class="flex-row gap-2">
        <Text class="w-16 text-xs text-muted-foreground" />
        <Each of={report().sensitivity.columnLabels} key={(label) => label}>
          {(label) => (
            <Text class="flex-1 text-center text-xs text-muted-foreground">{label()}</Text>
          )}
        </Each>
      </View>
      <View class="gap-0.5">
        <Each of={report().sensitivity.rows} key={(row) => row.index}>
          {(row) => (
            <View testID={`risk-row-${row().index}`} class="flex-row items-center gap-2">
              <Text class="w-16 text-xs text-muted-foreground">{row().label}</Text>
              <Each of={row().cells} key={(cell) => cell.column}>
                {(cell) => (
                  <Text
                    testID={`risk-cell-${row().index}-${cell().column}`}
                    class="flex-1 rounded-sm py-1 text-center text-xs"
                    style={{
                      backgroundColor: successTint(cell().successPercent),
                      borderWidth: cell().baseline ? 1 : 0,
                      borderColor: token("foreground"),
                    }}
                    classList={{
                      "text-foreground": cell().baseline,
                      "text-muted-foreground": !cell().baseline,
                    }}
                  >
                    {`${cell().successPercent}%`}
                  </Text>
                )}
              </Each>
            </View>
          )}
        </Each>
      </View>
      <If when={report().warnings.length > 0}>
        <View testID="risk-warnings" class="gap-0.5">
          <Each of={report().warnings} key={(line) => line}>
            {(line) => <Text class="text-xs text-down">{line()}</Text>}
          </Each>
        </View>
      </If>
    </View>
  );
}

export function RiskLabSection() {
  const plan = () => firePlanForSelectedGoal();
  effect(() => {
    const key = riskCacheKey();
    if (key === "" || key === riskLoadedKey) return;
    riskLoadedKey = key;
    riskReport.set(null);
    riskMessage.set(null);
    void secureGet(key)
      .then((raw) => {
        if (raw === null || riskCacheKey() !== key) return;
        try {
          const parsed = JSON.parse(raw) as RiskLabReport;
          if (parsed && parsed.inputHash) {
            riskReport.set(parsed);
            riskMessage.set(t("plans.risk.cacheRestored"));
          }
        } catch {
          // A corrupt cache entry is ignored; the next run rewrites it.
        }
      })
      .catch(() => {});
  });
  return (
    <Card testID="risk-card" class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <SectionLabel>Risk Lab</SectionLabel>
        <View class="flex-row gap-1.5">
          <Chip
            label={t("plans.risk.mode.return")}
            selected={riskMode() === "return_spending"}
            testID="risk-mode-return"
            onPress={() => riskMode.set("return_spending")}
          />
          <Chip
            label={t("plans.risk.mode.inflation")}
            selected={riskMode() === "inflation_withdrawal"}
            testID="risk-mode-inflation"
            onPress={() => riskMode.set("inflation_withdrawal")}
          />
        </View>
      </View>
      <If
        when={plan() !== null}
        else={
          <Text class="text-sm text-muted-foreground">
            {t("plans.risk.empty")}
          </Text>
        }
      >
        <View class="flex-row flex-wrap gap-2">
          <Button label={t("plans.risk.run")} testID="risk-run" onPress={runRisk} />
          <Button
            label={t("plans.risk.rerun")}
            variant="ghost"
            testID="risk-rerun"
            onPress={rerunRisk}
          />
        </View>
        <If when={riskMessage() !== null}>
          <Text testID="risk-message" class="text-sm text-muted-foreground">
            {riskMessage() ?? ""}
          </Text>
        </If>
        <If when={riskReport() !== null}>
          <RiskReportView report={riskReport() as RiskLabReport} />
        </If>
      </If>
    </Card>
  );
}

export function GoalsSection() {
  return (
    <Card testID="goals-card" class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <SectionLabel>{t("plans.sections.goals")}</SectionLabel>
        <View class="flex-row gap-1.5">
          <Chip
            label={t("plans.view.real")}
            selected={goalView() === "real"}
            testID="goal-view-real"
            onPress={() => goalView.set("real")}
          />
          <Chip
            label={t("plans.view.nominal")}
            selected={goalView() === "nominal"}
            testID="goal-view-nominal"
            onPress={() => goalView.set("nominal")}
          />
        </View>
      </View>
      <If
        when={shown().goals.length > 0}
        else={<Text class="text-sm text-muted-foreground">{t("plans.goal.empty")}</Text>}
      >
        <Each of={shown().goals} key={(goal) => goal.id}>
          {(goal) => <GoalRow goal={goal()} />}
        </Each>
      </If>
      <If when={goalMessage() !== null}>
        <Text testID="goal-message" class="text-sm text-muted-foreground">{goalMessage() ?? ""}</Text>
      </If>
    </Card>
  );
}

export function GoalForm() {
  return (
    <Card testID="goal-form" class="gap-3">
      <SectionLabel>{t("plans.goal.formTitle")}</SectionLabel>
      <Input
        testID="goal-name"
        value={goalName()}
        placeholder={t("plans.goal.namePlaceholder")}
        onChange={(event) => goalName.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={GOAL_TYPES} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={t(item().label)}
              selected={goalType() === item().id}
              testID={`goal-type-${item().id}`}
              onPress={() => goalType.set(item().id)}
            />
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">{t("plans.goal.label.currency")}</Text>
      <CurrencyPicker testID="goal-currency" value={goalCurrencyCode()} onPick={(code) => goalCurrency.set(code)} />
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="goal-target"
          value={goalTarget()}
          placeholder={t("plans.placeholder.targetAmount")}
          keyboardType="decimal-pad"
          onChange={(event) => goalTarget.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="goal-target-on"
          value={goalTargetOn()}
          placeholder={t("plans.goal.targetDatePlaceholder")}
          onChange={(event) => goalTargetOn.set(event.value)}
          class="w-48 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label={t("plans.goal.amountMode.real")}
          selected={goalAmountMode() === "real"}
          testID="goal-mode-real"
          onPress={() => goalAmountMode.set("real")}
        />
        <Chip
          label={t("plans.goal.amountMode.nominal")}
          selected={goalAmountMode() === "nominal"}
          testID="goal-mode-nominal"
          onPress={() => goalAmountMode.set("nominal")}
        />
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="goal-expected"
          value={goalExpected()}
          placeholder={t("plans.placeholder.expectedReturn")}
          keyboardType="decimal-pad"
          onChange={(event) => goalExpected.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="goal-inflation"
          value={goalInflation()}
          placeholder={t("plans.placeholder.inflation")}
          keyboardType="decimal-pad"
          onChange={(event) => goalInflation.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="goal-monthly"
          value={goalMonthly()}
          placeholder={t("plans.goal.monthlyPlaceholder")}
          keyboardType="decimal-pad"
          onChange={(event) => goalMonthly.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <Text class="text-xs text-muted-foreground">{t("plans.goal.label.accounts")}</Text>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={goalAccounts()} key={(account) => account.id}>
          {(account) => (
            <Chip
              label={account().name}
              selected={goalAccountIds().includes(account().id)}
              testID={`goal-account-${account().id}`}
              onPress={() =>
                toggleGoalId(goalAccountIds(), account().id, (next) => goalAccountIds.set(next))
              }
            />
          )}
        </Each>
      </View>
      <If when={shown().groups.length > 0}>
        <Text class="text-xs text-muted-foreground">{t("plans.goal.label.groups")}</Text>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={shown().groups} key={(group) => group.id}>
            {(group) => (
              <Chip
                label={group().name}
                selected={goalGroupIds().includes(group().id)}
                testID={`goal-group-${group().id}`}
                onPress={() =>
                  toggleGoalId(goalGroupIds(), group().id, (next) => goalGroupIds.set(next))
                }
              />
            )}
          </Each>
        </View>
      </If>
      <If when={goalSavingPlans().length > 0}>
        <Text class="text-xs text-muted-foreground">{t("plans.goal.label.plans")}</Text>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={goalSavingPlans()} key={(plan) => plan.id}>
            {(plan) => (
              <Chip
                label={plan().name}
                selected={goalPlanIds().includes(plan().id)}
                testID={`goal-plan-${plan().id}`}
                onPress={() =>
                  toggleGoalId(goalPlanIds(), plan().id, (next) => goalPlanIds.set(next))
                }
              />
            )}
          </Each>
        </View>
      </If>
      <Button label={t("plans.goal.save")} testID="goal-save" disabled={!canWrite()} onPress={createGoal} />
    </Card>
  );
}

export function focusText(focus: PlansFocus): string {
  if (focus.kind === "review") return t("plans.focus.review");
  if (focus.kind === "budget") {
    const budget = shown().budgets.find((entry) => entry.id === focus.id);
    return budget
      ? t("plans.focus.budget", {
          name: budget.name,
          period: budget.periodKey,
        })
      : t("plans.focus.budgetUnavailable");
  }
  if (focus.kind === "goal") {
    const goal = shown().goals.find((entry) => entry.id === focus.id);
    return goal
      ? t("plans.focus.goal", { name: goal.name })
      : t("plans.focus.goalUnavailable");
  }
  const plan = shown().plans.find((entry) => entry.id === focus.id);
  return plan
    ? t(focus.kind === "loan" ? "plans.focus.loan" : "plans.focus.plan", {
        name: plan.name,
      })
    : t("plans.focus.planUnavailable");
}
