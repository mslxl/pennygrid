// Recurring plans. A plan is a signed book command; its occurrences have
// deterministic ids, so any device may materialize them and the ledger keeps
// one transaction per occurrence. Due occurrences post automatically when the
// plan says so and the gap is short; everything else waits in the review list.

import { effect, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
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

type PlanKind = "expense" | "income" | "transfer";

const FREQUENCIES: { id: string; label: string }[] = [
  { id: "daily", label: "每天" },
  { id: "weekly", label: "每周" },
  { id: "monthly", label: "每月" },
  { id: "yearly", label: "每年" },
];

const KINDS: { id: PlanKind; label: string }[] = [
  { id: "expense", label: "支出" },
  { id: "income", label: "收入" },
  { id: "transfer", label: "转账" },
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
const message = signal<string | null>(null);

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
  { id: "retirement", label: "退休" },
  { id: "education", label: "教育" },
  { id: "wedding", label: "婚礼" },
  { id: "home", label: "购房" },
  { id: "car", label: "购车" },
  { id: "custom", label: "自定义" },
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
  { id: "pension", label: "养老金" },
  { id: "rental", label: "租金" },
  { id: "part_time", label: "兼职" },
  { id: "annuity", label: "年金" },
  { id: "other", label: "其他" },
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
  const unit = FREQUENCIES.find((item) => item.id === plan.frequency)?.label ?? plan.frequency;
  return plan.interval > 1 ? `每 ${plan.interval} 个周期（${unit}）` : unit;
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
  return GOAL_TYPES.find((item) => item.id === type)?.label ?? type;
}

function goalStateLabel(state: string): string {
  if (state === "on_track") return "按计划";
  if (state === "at_risk") return "有风险";
  if (state === "off_track") return "落后";
  if (state === "completed") return "已完成";
  if (state === "archived") return "已归档";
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
  return FIRE_STREAM_TYPES.find((item) => item.id === streamType)?.label ?? streamType;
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
    riskMessage.set("先保存 FIRE 计划，再运行 Risk Lab");
    return;
  }
  const request = riskRequestJson(plan, nonce);
  const key = `risk-lab:${plan.goalId}:${textHash(request)}:${nonce}`;
  try {
    const report = Wealth.riskLab(request);
    riskLoadedKey = key;
    riskReport.set(report);
    riskMessage.set(
      `已完成 ${report.paths} 条路径，用时 ${report.elapsedMs}ms；结果只缓存在本机，不写账本`,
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
    fireMessage.set("收入流年金额格式不正确");
    return;
  }
  const start = fireInteger(fireStreamStart(), -1);
  const end = fireStreamEnd().trim() === "" ? 0 : fireInteger(fireStreamEnd(), -1);
  if (start < 0 || start > 120) {
    fireMessage.set("收入流起始年龄应在 0–120");
    return;
  }
  if (end !== 0 && (end <= start || end > 120)) {
    fireMessage.set("收入流结束年龄应晚于起始年龄且不超过 120");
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
  fireMessage.set("收入流已加入，保存计划后生效");
}

function removeFireStream(id: string) {
  fireStreams.set(fireStreams().filter((stream) => stream.id !== id));
}

function saveFirePlan() {
  fireMessage.set(null);
  const goal = fireSelectedGoal();
  if (!goal) {
    fireMessage.set("先建一个退休目标，再配置 FIRE 计划");
    return;
  }
  if (!canWrite()) {
    fireMessage.set("当前角色是只读，不能保存 FIRE 计划");
    return;
  }
  const scale =
    shown().currencies.find((currency) => currency.code === shown().baseCurrency)?.scale ??
    shown().baseScale;
  const baseCurrency = shown().baseCurrency;
  const spending = parseMinor(fireSpending(), scale);
  if (spending === null || spending <= 0) {
    fireMessage.set("退休年支出应大于 0");
    return;
  }
  const currentSpendingText = fireCurrentSpending().trim();
  const currentSpending =
    currentSpendingText === "" ? 0 : parseMinor(currentSpendingText, scale);
  if (currentSpending === null || currentSpending < 0) {
    fireMessage.set("当前年支出格式不正确");
    return;
  }
  const birthYear = fireInteger(fireBirthYear(), 0);
  const retirementAge = fireInteger(fireRetirementAge(), 0);
  const endAge = fireInteger(fireEndAge(), 0);
  const lean = fireInteger(fireLean(), 0);
  const fat = fireInteger(fireFat(), 0);
  if (birthYear < 1900 || birthYear > 2100) {
    fireMessage.set("出生年份应在 1900–2100");
    return;
  }
  if (retirementAge < 30 || retirementAge > 100) {
    fireMessage.set("退休年龄应在 30–100");
    return;
  }
  if (endAge <= retirementAge || endAge > 120) {
    fireMessage.set("终点年龄应晚于退休年龄且不超过 120");
    return;
  }
  if (lean < 1 || fat < 100 || lean > fat) {
    fireMessage.set("Lean/Fat 比例应满足 1 ≤ Lean ≤ Fat，且 Fat ≥ 100");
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
    fireMessage.set("FIRE 计划保存失败：检查年龄、金额和比率");
    return;
  }
  fireMessage.set(`FIRE 计划已保存（${baseCurrency}），输入均为今天购买力`);
}

function parseBps(text: string, fallback: number): number {
  const value = Number.parseFloat(text);
  return Number.isFinite(value) ? Math.round(value * 100) : fallback;
}

function createGoal() {
  goalMessage.set(null);
  if (!canWrite()) {
    goalMessage.set("当前角色是只读，不能建目标");
    return;
  }
  const name = goalName().trim();
  if (name === "") {
    goalMessage.set("先给目标起个名字");
    return;
  }
  const target = parseMinor(goalTarget(), goalScale());
  if (target === null || target <= 0) {
    goalMessage.set("目标金额应大于 0");
    return;
  }
  if (!validDate(goalTargetOn())) {
    goalMessage.set("目标日期格式应为 YYYY-MM-DD");
    return;
  }
  const monthlyText = goalMonthly().trim();
  const monthly = monthlyText === "" ? 0 : parseMinor(monthlyText, goalScale());
  if (monthly === null || monthly < 0) {
    goalMessage.set("每月补充金额格式不正确");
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
    goalMessage.set("目标保存失败");
    return;
  }
  goalName.set("");
  goalTarget.set("");
  goalMonthly.set("");
  goalAccountIds.set([]);
  goalGroupIds.set([]);
  goalPlanIds.set([]);
  goalMessage.set("目标已保存；进度只读取关联余额，不会产生事务");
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
  goalMessage.set(ok ? "目标状态已更新" : "目标状态更新失败");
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
  return method === "equal_principal" ? "等额本金" : "等额本息";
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
  return `下一期 ${row.scheduledOn} · 本息 ${money(row.paymentMinor, plan.scale, plan.currency)} · 本金 ${money(
    row.principalMinor,
    plan.scale,
    plan.currency,
  )} · 利息 ${money(row.interestMinor, plan.scale, plan.currency)} · 余额 ${money(
    row.balanceMinor,
    plan.scale,
    plan.currency,
  )} · 年利率 ${ratePercent(row.annualRateBps)}%`;
}

function savingProgress(plan: Plan): string {
  if (plan.targetMinor <= 0) {
    return `已存 ${money(plan.savedMinor, plan.scale, plan.currency)}`;
  }
  const percent = Math.floor((plan.savedMinor * 100) / plan.targetMinor);
  return `已存 ${money(plan.savedMinor, plan.scale, plan.currency)} / 目标 ${money(
    plan.targetMinor,
    plan.scale,
    plan.currency,
  )}（${percent}%）${plan.goalId ? ` · 目标 ${plan.goalId}` : ""}`;
}

function budgetStateLabel(state: string): string {
  return state === "over" ? "超支" : state === "warning" ? "接近上限" : "正常";
}

function budgetScopeLabel(scope: string): string {
  return scope === "category" ? "分类" : scope === "group" ? "分组" : "总额";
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
    installMessage.set("当前角色是只读，不能建分期");
    return;
  }
  const card = cards().find((account) => account.id === installCardId()) ?? cards()[0];
  if (!card) {
    installMessage.set("先建一张信用卡");
    return;
  }
  const from = fundingAccounts().find((account) => account.id === installFromId()) ?? fundingAccounts()[0];
  if (!from) {
    installMessage.set("先建一个付款账户");
    return;
  }
  const principal = parseMinor(installPrincipal(), card.primaryScale);
  if (principal === null || principal <= 0) {
    installMessage.set("本金应大于 0");
    return;
  }
  const periods = Number.parseInt(installPeriods(), 10);
  if (!Number.isInteger(periods) || periods < 1 || periods > 120) {
    installMessage.set("期数应在 1 到 120 之间");
    return;
  }
  const fee = installFee().trim() === "" ? 0 : parseMinor(installFee(), card.primaryScale);
  if (fee === null || fee < 0) {
    installMessage.set("手续费格式不正确");
    return;
  }
  if (!validDate(installStartOn())) {
    installMessage.set("首期日期格式应为 YYYY-MM-DD");
    return;
  }
  if (installKind() === "merchant" && !validDate(installPurchaseOn())) {
    installMessage.set("消费日期格式应为 YYYY-MM-DD");
    return;
  }
  const category = installKind() === "merchant" ? installmentCategory() : undefined;
  if (installKind() === "merchant" && !category) {
    installMessage.set("还没有支出分类");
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
        name: installName().trim() || (installKind() === "merchant" ? "商户分期" : "账单分期"),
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
    installMessage.set("分期保存失败，请检查信用卡、账户和分类");
    return;
  }
  installName.set("");
  installPrincipal.set("");
  installFee.set("0");
  installMessage.set(catchUpPlans() ?? "分期已创建");
}

function createLoan() {
  loanMessage.set(null);
  if (!canWrite()) {
    loanMessage.set("当前角色是只读，不能建贷款");
    return;
  }
  const loan = loanAccounts().find((account) => account.id === loanAccountId()) ?? loanAccounts()[0];
  if (!loan) {
    loanMessage.set("先建一个贷款账户");
    return;
  }
  const from = fundingAccounts().find((account) => account.id === loanFromId()) ?? fundingAccounts()[0];
  if (!from) {
    loanMessage.set("先建一个还款账户");
    return;
  }
  const principal = parseMinor(loanPrincipal(), loan.primaryScale);
  if (principal === null || principal <= 0) {
    loanMessage.set("本金应大于 0");
    return;
  }
  const percent = Number.parseFloat(loanRate());
  if (!Number.isFinite(percent) || percent < 0 || percent > 1000) {
    loanMessage.set("年利率应在 0 到 1000 之间");
    return;
  }
  const periods = Number.parseInt(loanPeriods(), 10);
  if (!Number.isInteger(periods) || periods < 1 || periods > 600) {
    loanMessage.set("期数应在 1 到 600 之间");
    return;
  }
  if (!validDate(loanStart())) {
    loanMessage.set("首期日期格式应为 YYYY-MM-DD");
    return;
  }
  const category =
    shown().categories.find((item) => item.id === loanCategoryId() && item.kind === "expense") ??
    shown().categories.find((item) => item.kind === "expense");
  if (!category) {
    loanMessage.set("还没有支出分类");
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
        name: loanName().trim() || "贷款",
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
    loanMessage.set("贷款保存失败，请检查账户、分类和日期");
    return;
  }
  loanName.set("");
  loanPrincipal.set("");
  loanMessage.set(catchUpPlans() ?? "贷款已创建");
}

function reviseLoan(plan: Plan) {
  const percent = Number.parseFloat(reviseRate());
  const fromPeriod = Number.parseInt(reviseFrom(), 10);
  if (!Number.isFinite(percent) || percent < 0 || percent > 1000) {
    loanMessage.set("年利率应在 0 到 1000 之间");
    return;
  }
  if (!Number.isInteger(fromPeriod) || fromPeriod < 1 || fromPeriod > plan.periods) {
    loanMessage.set(`利率修订期应在 1 到 ${plan.periods} 之间`);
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
  loanMessage.set(ok ? "利率已修订" : "利率修订失败");
}

function settleLoan(plan: Plan) {
  if (!validDate(settleOn())) {
    loanMessage.set("结清日期格式应为 YYYY-MM-DD");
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
  loanMessage.set(ok ? "贷款已提前结清" : "提前结清失败");
}

function createSaving() {
  savingMessage.set(null);
  if (!canWrite()) {
    savingMessage.set("当前角色是只读，不能建存钱计划");
    return;
  }
  const saving = savingAccounts().find((account) => account.id === savingAccountId()) ?? savingAccounts()[0];
  if (!saving) {
    savingMessage.set("先建一个储蓄账户");
    return;
  }
  const from = fundingAccounts().find((account) => account.id === savingFromId()) ?? fundingAccounts()[0];
  if (!from) {
    savingMessage.set("先建一个转出账户");
    return;
  }
  const amount = parseMinor(savingAmount(), saving.primaryScale);
  if (amount === null || amount <= 0) {
    savingMessage.set("每期金额应大于 0");
    return;
  }
  if (!validDate(savingStart()) || (savingEnd().trim() !== "" && !validDate(savingEnd()))) {
    savingMessage.set("日期格式应为 YYYY-MM-DD");
    return;
  }
  if (savingTargetOn().trim() !== "" && !validDate(savingTargetOn())) {
    savingMessage.set("目标日期格式应为 YYYY-MM-DD");
    return;
  }
  const every = Number.parseInt(savingInterval(), 10);
  if (!Number.isInteger(every) || every < 1) {
    savingMessage.set("间隔应是正整数");
    return;
  }
  const target = savingTarget().trim() === "" ? 0 : parseMinor(savingTarget(), saving.primaryScale);
  if (target === null || target < 0) {
    savingMessage.set("目标金额格式不正确");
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
        name: savingName().trim() || "存钱计划",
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
    savingMessage.set("存钱计划保存失败，请检查账户和日期");
    return;
  }
  savingName.set("");
  savingAmount.set("");
  savingMessage.set(catchUpPlans() ?? "存钱计划已创建");
}

function addBudgetTarget() {
  const amount = parseMinor(budgetAmount(), shown().baseScale);
  if (amount === null || amount <= 0) {
    budgetMessage.set("目标金额应大于 0");
    return;
  }
  if (budgetScope() === "category" && !budgetTargetId()) {
    budgetMessage.set("先选一个分类");
    return;
  }
  if (budgetScope() === "group" && !budgetTargetId()) {
    budgetMessage.set("先选一个分组");
    return;
  }
  const targetId = budgetScope() === "total" ? "" : budgetTargetId();
  const exists = budgetTargets().some(
    (item) => item.scope === budgetScope() && item.targetId === targetId,
  );
  if (exists) {
    budgetMessage.set("这个目标已经添加");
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
    budgetMessage.set("当前角色是只读，不能建预算");
    return;
  }
  const targets = budgetTargets();
  if (targets.length === 0) {
    budgetMessage.set("先添加至少一个预算目标");
    return;
  }
  const alerts = budgetAlerts()
    .split(/[,，\s]+/)
    .filter((item) => item !== "")
    .map((item) => Number.parseInt(item, 10));
  if (alerts.some((item) => !Number.isInteger(item) || item < 1 || item > 100)) {
    budgetMessage.set("提醒阈值应是 1 到 100 的百分比");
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
        name: budgetName().trim() || "预算",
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
    budgetMessage.set("预算保存失败，请检查周期、目标和金额");
    return;
  }
  budgetName.set("");
  budgetTargets.set([]);
  budgetMessage.set("预算已保存");
}

function createPlan() {
  message.set(null);
  if (!canWrite()) {
    message.set("当前角色是只读，不能建计划");
    return;
  }
  const from = accounts().find((account) => account.id === accountId()) ?? accounts()[0];
  if (!from) {
    message.set("先建一个账户");
    return;
  }
  const minor = parseMinor(amount(), from.primaryScale);
  if (minor === null || minor <= 0) {
    message.set("金额应大于 0");
    return;
  }
  if (!validDate(startOn()) || (endOn().trim() !== "" && !validDate(endOn()))) {
    message.set("日期格式应为 YYYY-MM-DD");
    return;
  }
  const every = Number.parseInt(interval(), 10);
  if (!Number.isInteger(every) || every < 1) {
    message.set("间隔应是正整数");
    return;
  }
  const category =
    kind() === "transfer"
      ? undefined
      : (shown().categories.find((item) => item.id === categoryId() && item.kind === kind()) ??
        shown().categories.find((item) => item.kind === kind()));
  if (kind() !== "transfer" && !category) {
    message.set("这个方向还没有分类");
    return;
  }
  const to = kind() === "transfer" ? accounts().find((account) => account.id === toAccountId()) : undefined;
  if (kind() === "transfer" && (!to || to.id === from.id)) {
    message.set("转账计划需要另一个转入账户");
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
        name: name().trim() || "周期记账",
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
    message.set("计划保存失败，请检查账户、分类与日期");
    return;
  }
  name.set("");
  amount.set("");
  const failure = catchUpPlans();
  message.set(failure ?? "计划已保存");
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
    message.set("操作失败");
    return;
  }
  message.set(catchUpPlans() ?? (paused ? "计划已暂停" : "计划已恢复"));
}

function resolve(items: { planId: string; scheduledOn: string }[], action: "post" | "skip") {
  if (items.length === 0) return;
  message.set(resolvePlans(items, action) ?? (action === "post" ? "已记账" : "已跳过"));
}

function allReview() {
  return (planDue()?.review ?? []).map((item) => ({
    planId: item.planId,
    scheduledOn: item.scheduledOn,
  }));
}

function InstallmentForm() {
  const categories = () => shown().categories.filter((item) => item.kind === "expense");
  return (
    <Card testID="install-form" class="gap-3">
      <SectionLabel>新建分期</SectionLabel>
      <Text class="text-xs text-muted-foreground">
        商户分期会立即生成信用卡消费；账单分期只生成每期还款，不会重复计本金。创建后自动补记已到期的期次。
      </Text>
      <Input
        testID="install-name"
        value={installName()}
        placeholder="名称，如空调分期"
        onChange={(event) => installName.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label="商户分期"
          selected={installKind() === "merchant"}
          testID="install-kind-merchant"
          onPress={() => installKind.set("merchant")}
        />
        <Chip
          label="账单分期"
          selected={installKind() === "bill"}
          testID="install-kind-bill"
          onPress={() => installKind.set("bill")}
        />
      </View>
      <Text class="text-xs text-muted-foreground">信用卡</Text>
      <If
        when={cards().length > 0}
        else={<Text class="text-xs text-down">先在首页建一张信用卡</Text>}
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
      <Text class="text-xs text-muted-foreground">每期从哪个账户还款</Text>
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
        <Text class="text-xs text-muted-foreground">消费分类</Text>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={categories()} key={(category) => category.id}>
            {(category) => (
              <Chip
                label={category().name}
                selected={(installCategoryId() || categories()[0]?.id) === category().id}
                testID={`install-category-${category().id}`}
                onPress={() => installCategoryId.set(category().id)}
              />
            )}
          </Each>
        </View>
        <Input
          testID="install-purchase"
          value={installPurchaseOn()}
          placeholder="消费日期 YYYY-MM-DD"
          onChange={(event) => installPurchaseOn.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </If>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="install-principal"
          value={installPrincipal()}
          placeholder="本金总额"
          keyboardType="decimal-pad"
          onChange={(event) => installPrincipal.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="install-periods"
          value={installPeriods()}
          placeholder="期数"
          keyboardType="number-pad"
          onChange={(event) => installPeriods.set(event.value)}
          class="w-16 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="install-fee"
          value={installFee()}
          placeholder="手续费"
          keyboardType="decimal-pad"
          onChange={(event) => installFee.set(event.value)}
          class="w-24 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label="手续费分摊"
          selected={installFeeMode() === "spread"}
          testID="install-fee-spread"
          onPress={() => installFeeMode.set("spread")}
        />
        <Chip
          label="手续费首期"
          selected={installFeeMode() === "first"}
          testID="install-fee-first"
          onPress={() => installFeeMode.set("first")}
        />
      </View>
      <Input
        testID="install-start"
        value={installStartOn()}
        placeholder="首期日期 YYYY-MM-DD"
        onChange={(event) => installStartOn.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Button
        label="保存分期"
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

function LoanForm() {
  const categories = () => shown().categories.filter((item) => item.kind === "expense");
  return (
    <Card testID="loan-form" class="gap-3">
      <SectionLabel>新建贷款</SectionLabel>
      <Text class="text-xs text-muted-foreground">
        每期把本金从还款账户转到贷款账户，并把利息记成支出。利率修订只影响未来期；提前结清会还清剩余本金。
      </Text>
      <Input
        testID="loan-name"
        value={loanName()}
        placeholder="名称，如房贷"
        onChange={(event) => loanName.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Text class="text-xs text-muted-foreground">贷款账户</Text>
      <If
        when={loanAccounts().length > 0}
        else={<Text class="text-xs text-down">先在首页建一个贷款账户</Text>}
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
      <Text class="text-xs text-muted-foreground">每期从哪个账户还款</Text>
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
      <Text class="text-xs text-muted-foreground">利息分类</Text>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={categories()} key={(category) => category.id}>
          {(category) => (
            <Chip
              label={category().name}
              selected={(loanCategoryId() || categories()[0]?.id) === category().id}
              testID={`loan-category-${category().id}`}
              onPress={() => loanCategoryId.set(category().id)}
            />
          )}
        </Each>
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="loan-principal"
          value={loanPrincipal()}
          placeholder="本金总额"
          keyboardType="decimal-pad"
          onChange={(event) => loanPrincipal.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="loan-rate"
          value={loanRate()}
          placeholder="年利率 %"
          keyboardType="decimal-pad"
          onChange={(event) => loanRate.set(event.value)}
          class="w-24 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="loan-periods"
          value={loanPeriods()}
          placeholder="期数"
          keyboardType="number-pad"
          onChange={(event) => loanPeriods.set(event.value)}
          class="w-16 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label="等额本息"
          selected={loanMethod() === "annuity"}
          testID="loan-method-annuity"
          onPress={() => loanMethod.set("annuity")}
        />
        <Chip
          label="等额本金"
          selected={loanMethod() === "equal_principal"}
          testID="loan-method-equal"
          onPress={() => loanMethod.set("equal_principal")}
        />
      </View>
      <Input
        testID="loan-start"
        value={loanStart()}
        placeholder="首期日期 YYYY-MM-DD"
        onChange={(event) => loanStart.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Button
        label="保存贷款"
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

function SavingForm() {
  return (
    <Card testID="saving-form" class="gap-3">
      <SectionLabel>新建存钱计划</SectionLabel>
      <Text class="text-xs text-muted-foreground">
        存钱计划把资金从日常账户转入储蓄账户，净资产不变；进度始终来自储蓄账户余额。
      </Text>
      <Input
        testID="saving-name"
        value={savingName()}
        placeholder="名称，如应急金"
        onChange={(event) => savingName.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Text class="text-xs text-muted-foreground">储蓄账户</Text>
      <If
        when={savingAccounts().length > 0}
        else={<Text class="text-xs text-down">先在首页建一个储蓄账户</Text>}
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
      <Text class="text-xs text-muted-foreground">从哪个账户转入</Text>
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
          placeholder="每期金额"
          keyboardType="decimal-pad"
          onChange={(event) => savingAmount.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="saving-target"
          value={savingTarget()}
          placeholder="目标金额"
          keyboardType="decimal-pad"
          onChange={(event) => savingTarget.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap items-center gap-1.5">
        <Each of={FREQUENCIES} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={item().label}
              selected={savingFrequency() === item().id}
              testID={`saving-frequency-${item().id}`}
              onPress={() => savingFrequency.set(item().id)}
            />
          )}
        </Each>
        <Input
          testID="saving-interval"
          value={savingInterval()}
          placeholder="间隔"
          keyboardType="number-pad"
          onChange={(event) => savingInterval.set(event.value)}
          class="w-16 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="saving-start"
          value={savingStart()}
          placeholder="开始日 YYYY-MM-DD"
          onChange={(event) => savingStart.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="saving-end"
          value={savingEnd()}
          placeholder="结束日（可空）"
          onChange={(event) => savingEnd.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="saving-target-on"
          value={savingTargetOn()}
          placeholder="目标日期（可空）"
          onChange={(event) => savingTargetOn.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="saving-goal"
          value={savingGoal()}
          placeholder="关联目标 ID（可空）"
          onChange={(event) => savingGoal.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <Button
        label="保存存钱计划"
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

function BudgetForm() {
  const categories = () => shown().categories.filter((item) => item.kind === "expense");
  const groups = () => shown().groups;
  return (
    <Card testID="budget-form" class="gap-3">
      <SectionLabel>新建预算</SectionLabel>
      <Text class="text-xs text-muted-foreground">
        预算按发生日从分类分录派生；退款会冲减当期。结转把上期未用额度带到同目标的下期。
      </Text>
      <Input
        testID="budget-name"
        value={budgetName()}
        placeholder="名称，如十二月预算"
        onChange={(event) => budgetName.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label="按月"
          selected={budgetPeriod() === "month"}
          testID="budget-period-month"
          onPress={() => {
            budgetPeriod.set("month");
            budgetKey.set(currentPeriodKey("month"));
          }}
        />
        <Chip
          label="按季"
          selected={budgetPeriod() === "quarter"}
          testID="budget-period-quarter"
          onPress={() => {
            budgetPeriod.set("quarter");
            budgetKey.set(currentPeriodKey("quarter"));
          }}
        />
        <Chip
          label="按年"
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
          label="结转上期余额"
          selected={budgetRollover()}
          testID="budget-rollover"
          onPress={() => budgetRollover.set(!budgetRollover())}
        />
        <Input
          testID="budget-alerts"
          value={budgetAlerts()}
          placeholder="提醒阈值 %，如 80,100"
          onChange={(event) => budgetAlerts.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label="总额"
          selected={budgetScope() === "total"}
          testID="budget-scope-total"
          onPress={() => budgetScope.set("total")}
        />
        <Chip
          label="分类"
          selected={budgetScope() === "category"}
          testID="budget-scope-category"
          onPress={() => budgetScope.set("category")}
        />
        <Chip
          label="分组"
          selected={budgetScope() === "group"}
          testID="budget-scope-group"
          onPress={() => budgetScope.set("group")}
        />
      </View>
      <If when={budgetScope() === "category"}>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={categories()} key={(category) => category.id}>
            {(category) => (
              <Chip
                label={category().name}
                selected={budgetTargetId() === category().id}
                testID={`budget-category-${category().id}`}
                onPress={() => budgetTargetId.set(category().id)}
              />
            )}
          </Each>
        </View>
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
          placeholder="目标金额"
          keyboardType="decimal-pad"
          onChange={(event) => budgetAmount.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Button label="添加目标" variant="ghost" testID="budget-add-target" onPress={addBudgetTarget} />
      </View>
      <Each of={budgetTargets()} key={(item) => `${item.scope}:${item.targetId}`}>
        {(item, index) => (
          <View class="flex-row items-center justify-between gap-2 border-b border-border py-1.5 last:border-b-0">
            <Text class="text-sm text-foreground">
              {`${budgetScopeLabel(item().scope)} · ${
                item().targetId === "" ? "全部支出" : item().targetId
              } · ${money(item().amountMinor, shown().baseScale, shown().baseCurrency)}`}
            </Text>
            <Button
              label="移除"
              variant="quiet"
              testID={`budget-remove-${item().scope}-${item().targetId || "total"}`}
              onPress={() => removeBudgetTarget(index())}
            />
          </View>
        )}
      </Each>
      <Button label="保存预算" testID="budget-save" disabled={!canWrite()} onPress={createBudget} />
      <If when={budgetMessage() !== null}>
        <Text testID="budget-message" class="text-sm text-muted-foreground">
          {budgetMessage() ?? ""}
        </Text>
      </If>
    </Card>
  );
}

function BudgetRow(props: { budget: Budget }) {
  const budget = () => props.budget;
  return (
    <View testID={`budget-${budget().id}`} class="gap-1.5 border-b border-border py-2 last:border-b-0">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-sm font-medium text-foreground">
          {`${budget().name} · ${budget().periodKey}`}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {`${money(budget().totalActualMinor, budget().scale, budget().currency)} / ${money(
            budget().totalBudgetMinor,
            budget().scale,
            budget().currency,
          )}${budget().rollover ? " · 结转" : ""}`}
        </Text>
      </View>
      <Each of={budget().targets} key={(target) => `${target.scope}:${target.targetId}`}>
        {(target) => (
          <View
            testID={`budget-target-${budget().id}-${target().scope}-${target().targetId || "total"}`}
            class="flex-row flex-wrap items-center justify-between gap-2"
          >
            <Text class="flex-1 text-xs text-muted-foreground">
              {`${budgetScopeLabel(target().scope)} · ${target().name}${
                target().carryMinor > 0
                  ? ` · 结转 ${money(target().carryMinor, budget().scale, budget().currency)}`
                  : ""
              }${target().missingFx ? " · 缺汇率" : ""}`}
            </Text>
            <Text class="text-xs text-foreground">
              {`${money(target().actualMinor, budget().scale, budget().currency)} / ${money(
                target().amountMinor + target().carryMinor,
                budget().scale,
                budget().currency,
              )} · ${target().usedPercent}% · ${budgetStateLabel(target().state)}`}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

function PlanForm() {
  const categories = () => shown().categories.filter((item) => item.kind === kind());
  return (
    <Card class="gap-3">
      <SectionLabel>新建周期计划</SectionLabel>
      <Input
        testID="plan-name"
        value={name()}
        placeholder="名称，如房租"
        onChange={(event) => name.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={KINDS} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={item().label}
              selected={kind() === item().id}
              testID={`plan-kind-${item().id}`}
              onPress={() => kind.set(item().id)}
            />
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">{kind() === "income" ? "入账账户" : "付款账户"}</Text>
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
        <Text class="text-xs text-muted-foreground">转入账户</Text>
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
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={categories()} key={(category) => category.id}>
            {(category) => (
              <Chip
                label={category().name}
                selected={(categoryId() || categories()[0]?.id) === category().id}
                testID={`plan-category-${category().id}`}
                onPress={() => categoryId.set(category().id)}
              />
            )}
          </Each>
        </View>
      </If>
      <Input
        testID="plan-amount"
        value={amount()}
        placeholder="金额"
        keyboardType="decimal-pad"
        onChange={(event) => amount.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row flex-wrap items-center gap-1.5">
        <Each of={FREQUENCIES} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={item().label}
              selected={frequency() === item().id}
              testID={`plan-frequency-${item().id}`}
              onPress={() => frequency.set(item().id)}
            />
          )}
        </Each>
        <Input
          testID="plan-interval"
          value={interval()}
          placeholder="间隔"
          keyboardType="number-pad"
          onChange={(event) => interval.set(event.value)}
          class="w-16 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="plan-start"
          value={startOn()}
          placeholder="开始日 YYYY-MM-DD"
          onChange={(event) => startOn.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="plan-end"
          value={endOn()}
          placeholder="结束日（可空）"
          onChange={(event) => endOn.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label="到期自动记账"
          selected={autoPost()}
          testID="plan-auto"
          onPress={() => autoPost.set(true)}
        />
        <Chip
          label="每期待确认"
          selected={!autoPost()}
          testID="plan-confirm"
          onPress={() => autoPost.set(false)}
        />
      </View>
      <Button label="保存计划" testID="plan-save" disabled={!canWrite()} onPress={createPlan} />
    </Card>
  );
}

function countsLabel(plan: Plan): string {
  const progress = ["installment", "loan"].includes(plan.planType)
    ? `已记 ${plan.postedCount}/${plan.periods} 期`
    : `已记 ${plan.postedCount}`;
  return `${progress} · 跳过 ${plan.skippedCount}${
    plan.conflictCount > 0 ? ` · 多设备冲突 ${plan.conflictCount}（以记账为准）` : ""
  }${plan.pausedOn ? ` · 自 ${plan.pausedOn} 暂停` : ""}${
    plan.settledOn ? ` · 已于 ${plan.settledOn} 结清` : ""
  }`;
}

function PlanRow(props: { plan: Plan }) {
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
                        {`${frequencyLabel(plan())} · 自 ${plan().startOn}${plan().endOn ? ` 至 ${plan().endOn}` : ""} · ${
                          plan().kind === "transfer"
                            ? `${plan().accountName} → ${plan().toAccountName}`
                            : `${plan().accountName} · ${plan().categoryName}`
                        } · ${plan().autoPost ? "自动" : "待确认"}`}
                      </Text>
                    }
                  >
                    <Text class="text-xs text-muted-foreground">
                      {`存钱 · ${frequencyLabel(plan())} · ${plan().accountName} → ${
                        plan().toAccountName
                      } · 自 ${plan().startOn}${plan().targetOn ? ` · 目标日 ${plan().targetOn}` : ""}`}
                    </Text>
                  </If>
                }
              >
                <View class="gap-0.5">
                  <Text class="text-xs text-muted-foreground">
                    {`贷款 · ${loanMethodLabel(plan().loanMethod)} · ${plan().periods} 期 · 年利率 ${loanRateLabel(
                      plan(),
                    )}% · ${plan().accountName} ← ${plan().toAccountName} · 首期 ${plan().startOn}`}
                  </Text>
                  <Text testID={`loan-next-${plan().id}`} class="text-xs text-muted-foreground">
                    {nextLoanPayment(plan())}
                  </Text>
                </View>
              </If>
            }
          >
            <Text class="text-xs text-muted-foreground">
              {`${plan().installmentKind === "merchant" ? "商户分期" : "账单分期"} · ${plan().periods} 期 · ${
                plan().feeMinor > 0
                  ? `手续费 ${money(plan().feeMinor, plan().scale, plan().currency)} · `
                  : ""
              }${plan().accountName} ← ${plan().toAccountName} · 首期 ${plan().startOn}`}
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
                placeholder="新年利率 %"
                keyboardType="decimal-pad"
                onChange={(event) => reviseRate.set(event.value)}
                class="w-28 rounded-(--radius) border border-input bg-background px-2 py-1.5 text-xs text-foreground"
              />
              <Input
                testID="loan-revise-from"
                value={reviseFrom()}
                placeholder="从第几期"
                keyboardType="number-pad"
                onChange={(event) => reviseFrom.set(event.value)}
                class="w-20 rounded-(--radius) border border-input bg-background px-2 py-1.5 text-xs text-foreground"
              />
              <Button
                label="修订利率"
                variant="ghost"
                testID={`loan-revise-${plan().id}`}
                disabled={!canWrite()}
                onPress={() => reviseLoan(plan())}
              />
              <Input
                testID="loan-settle-on"
                value={settleOn()}
                placeholder="结清日期"
                onChange={(event) => settleOn.set(event.value)}
                class="w-28 rounded-(--radius) border border-input bg-background px-2 py-1.5 text-xs text-foreground"
              />
              <Button
                label="提前结清"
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
                label="恢复（跳过暂停期）"
                variant="ghost"
                testID={`plan-resume-${plan().id}`}
                disabled={!canWrite()}
                onPress={() => setPaused(plan(), false, false)}
              />
              <Button
                label="恢复并补课"
                variant="quiet"
                testID={`plan-resume-catchup-${plan().id}`}
                disabled={!canWrite()}
                onPress={() => setPaused(plan(), false, true)}
              />
            </View>
          }
        >
          <Button
            label="暂停"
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

function Review() {
  const review = () => planDue()?.review ?? [];
  return (
    <Card testID="plan-review" class="gap-2">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="gap-0.5">
          <SectionLabel>补课审阅</SectionLabel>
          <Text testID="plan-due-message" class="text-xs text-muted-foreground">
            {planDue()?.message ?? "尚未检查到期计划"}
          </Text>
        </View>
        <Button label="检查到期" variant="ghost" testID="plan-check" onPress={() => message.set(catchUpPlans())} />
      </View>
      <If when={review().length > 0}>
        <View class="flex-row flex-wrap gap-2">
          <Button
            label={`全部记账（${planDue()?.reviewCount ?? 0}）`}
            testID="plan-post-all"
            disabled={!canWrite()}
            onPress={() => resolve(allReview(), "post")}
          />
          <Button
            label="全部跳过"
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
                label="记账"
                variant="quiet"
                testID={`plan-post-${item().planId}-${item().scheduledOn}`}
                disabled={!canWrite()}
                onPress={() => resolve([{ planId: item().planId, scheduledOn: item().scheduledOn }], "post")}
              />
              <Button
                label="跳过"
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

function GoalRow(props: { goal: Goal }) {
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
            {`${goalTypeLabel(goal().goalType)} · 目标日 ${goal().targetOn}${
              goal().status === "completed" && goal().completedOn
                ? ` · 完成于 ${goal().completedOn}`
                : ""
            }`}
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
          {goalView() === "nominal" ? "名义值" : "实际值"}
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
      <Text testID={`goal-gap-${goal().id}`} class="text-xs text-muted-foreground">
        {`计划月供 ${money(goal().plannedMonthlyMinor, goal().scale, goal().currency)} · 所需月供 ${money(
          goal().requiredMonthlyMinor,
          goal().scale,
          goal().currency,
        )} · 月缺口 ${money(gap(), goal().scale, goal().currency)}`}
      </Text>
      <If when={linked().length > 0}>
        <Text class="text-xs text-muted-foreground">{`关联：${linked().join("、")}`}</Text>
      </If>
      <If when={goal().missingFx || goal().missingPrices}>
        <Text testID={`goal-missing-${goal().id}`} class="text-xs text-down">
          {`数据不完整${goal().missingPrices ? " · 缺价格" : ""}${goal().missingFx ? " · 缺汇率" : ""}，未折算部分没有进入进度。`}
        </Text>
      </If>
      <View class="flex-row flex-wrap gap-2">
        <If
          when={goal().status === "active"}
          else={
            <Button
              label="恢复进行中"
              variant="ghost"
              testID={`goal-reactivate-${goal().id}`}
              disabled={!canWrite()}
              onPress={() => setGoalState(goal(), "active")}
            />
          }
        >
          <Button
            label="标记完成"
            variant="ghost"
            testID={`goal-complete-${goal().id}`}
            disabled={!canWrite()}
            onPress={() => setGoalState(goal(), "completed")}
          />
        </If>
        <If when={goal().status !== "archived"}>
          <Button
            label="归档"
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
            {`${plan().currentAge} 岁 · ${plan().retirementAge} 岁退休 · 规划到 ${plan().endAge} 岁 · ${plan().currency}`}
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
          <Text class="text-xs text-muted-foreground">FI 目标</Text>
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
          <Text class="text-xs text-muted-foreground">退休组合预测</Text>
          <Text testID={`fire-portfolio-${plan().goalId}`} class="text-sm text-foreground">
            {money(portfolio(), plan().scale, plan().currency)}
          </Text>
        </View>
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-muted-foreground">保证收入（税后）</Text>
          <Text class="text-sm text-foreground">
            {money(income(), plan().scale, plan().currency)}
          </Text>
        </View>
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-muted-foreground">覆盖率</Text>
          <Text testID={`fire-coverage-${plan().goalId}`} class="text-sm text-foreground">
            {`${plan().coveragePercent}% · ${goalStateLabel(plan().state)}`}
          </Text>
        </View>
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-muted-foreground">月缺口</Text>
          <Text testID={`fire-gap-${plan().goalId}`} class="text-sm text-foreground">
            {`${money(gap(), plan().scale, plan().currency)}（计划月供 ${money(
              plan().plannedMonthlyMinor,
              plan().scale,
              plan().currency,
            )}）`}
          </Text>
        </View>
      </View>
      <Text class="text-xs text-muted-foreground">Lean / Standard / Fat</Text>
      <View class="gap-1">
        <Each of={plan().scenarios} key={(scenario) => scenario.id}>
          {(scenario) => (
            <View
              testID={`fire-scenario-${plan().goalId}-${scenario().id}`}
              class="flex-row items-center justify-between gap-2"
            >
              <Text class="text-xs text-foreground">
                {`${scenario().name} · 支出 ${money(
                  fireView() === "nominal"
                    ? scenario().annualSpendingNominalMinor
                    : scenario().annualSpendingMinor,
                  plan().scale,
                  plan().currency,
                )}`}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {`${money(scenarioTarget(scenario()), plan().scale, plan().currency)} · ${scenario().coveragePercent}%`}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">里程碑</Text>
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
                  ? `已达成 ${milestone().reachedOn}`
                  : milestone().projectedOn
                    ? `预计 ${milestone().projectedOn}`
                    : "退休前未达"}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <If when={plan().currentIlliquidMinor > 0}>
        <Text class="text-xs text-muted-foreground">
          {`已排除非流动性资产 ${money(
            plan().currentIlliquidMinor,
            plan().scale,
            plan().currency,
          )}（房产/车辆/收藏品默认不参与退休提取）。`}
        </Text>
      </If>
      <If when={plan().missingFx || plan().missingPrices}>
        <Text testID={`fire-missing-${plan().goalId}`} class="text-xs text-down">
          {`数据不完整${plan().missingPrices ? " · 缺价格" : ""}${plan().missingFx ? " · 缺汇率" : ""}，未折算部分没有进入合计。`}
        </Text>
      </If>
    </View>
  );
}

let fireLoadedKey = "";

function FirePlanSection() {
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
        <SectionLabel>FIRE 计划</SectionLabel>
        <View class="flex-row gap-1.5">
          <Chip
            label="实际值"
            selected={fireView() === "real"}
            testID="fire-view-real"
            onPress={() => fireView.set("real")}
          />
          <Chip
            label="名义值"
            selected={fireView() === "nominal"}
            testID="fire-view-nominal"
            onPress={() => fireView.set("nominal")}
          />
        </View>
      </View>
      <Text class="text-xs text-muted-foreground">
        FIRE 计划内嵌在退休目标里，只用账本本位币和流动性资产；输入按今天购买力，名义值只换算到退休时。假设推演，不构成投资建议。
      </Text>
      <If
        when={retirementGoals().length > 0}
        else={
          <Text class="text-sm text-muted-foreground">
            先新建一个「退休」目标并关联资产账户，再回来配置年龄、支出和收入流。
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
            {`假设：出生年份、退休/终点年龄、退休年支出（${shown().baseCurrency}，今天购买力）`}
          </Text>
          <View class="flex-row flex-wrap gap-2">
            <Input
              testID="fire-birth-year"
              value={fireBirthYear()}
              placeholder="出生年份"
              keyboardType="number-pad"
              onChange={(event) => fireBirthYear.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-retirement-age"
              value={fireRetirementAge()}
              placeholder="退休年龄"
              keyboardType="number-pad"
              onChange={(event) => fireRetirementAge.set(event.value)}
              class="w-28 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-end-age"
              value={fireEndAge()}
              placeholder="终点年龄"
              keyboardType="number-pad"
              onChange={(event) => fireEndAge.set(event.value)}
              class="w-28 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Input
              testID="fire-spending"
              value={fireSpending()}
              placeholder="退休年支出"
              keyboardType="decimal-pad"
              onChange={(event) => fireSpending.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-current-spending"
              value={fireCurrentSpending()}
              placeholder="当前年支出（可选）"
              keyboardType="decimal-pad"
              onChange={(event) => fireCurrentSpending.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Input
              testID="fire-expected"
              value={fireExpected()}
              placeholder="预期年化 %"
              keyboardType="decimal-pad"
              onChange={(event) => fireExpected.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-inflation"
              value={fireInflation()}
              placeholder="通胀 %"
              keyboardType="decimal-pad"
              onChange={(event) => fireInflation.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-volatility"
              value={fireVolatility()}
              placeholder="波动率 %"
              keyboardType="decimal-pad"
              onChange={(event) => fireVolatility.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-fee"
              value={fireFee()}
              placeholder="费率 %"
              keyboardType="decimal-pad"
              onChange={(event) => fireFee.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Input
              testID="fire-tax"
              value={fireTax()}
              placeholder="有效税率 %"
              keyboardType="decimal-pad"
              onChange={(event) => fireTax.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-withdrawal"
              value={fireWithdrawal()}
              placeholder="提取率 %"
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
          <Text class="text-xs text-muted-foreground">收入流（养老金、租金、兼职、年金等）</Text>
          <View class="flex-row flex-wrap gap-1.5">
            <Each of={FIRE_STREAM_TYPES} key={(item) => item.id}>
              {(item) => (
                <Chip
                  label={item().label}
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
              placeholder="名称（可选）"
              onChange={(event) => fireStreamName.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-stream-amount"
              value={fireStreamAmount()}
              placeholder="年金额"
              keyboardType="decimal-pad"
              onChange={(event) => fireStreamAmount.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Input
              testID="fire-stream-start"
              value={fireStreamStart()}
              placeholder="起始年龄"
              keyboardType="number-pad"
              onChange={(event) => fireStreamStart.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="fire-stream-end"
              value={fireStreamEnd()}
              placeholder="结束年龄（空=终身）"
              keyboardType="number-pad"
              onChange={(event) => fireStreamEnd.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <View class="flex-row flex-wrap gap-1.5">
            <Chip
              label="随通胀"
              selected={fireStreamInflation()}
              testID="fire-stream-inflation"
              onPress={() => fireStreamInflation.set(!fireStreamInflation())}
            />
            <Chip
              label="应税"
              selected={fireStreamTaxable()}
              testID="fire-stream-taxable"
              onPress={() => fireStreamTaxable.set(!fireStreamTaxable())}
            />
            <Button label="加收入流" variant="ghost" testID="fire-stream-add" onPress={addFireStream} />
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
                      {`${stream().name} · ${money(
                        stream().annualAmount,
                        shown().baseScale,
                        shown().baseCurrency,
                      )}/年 · ${stream().startAge}–${
                        stream().endAge === 0 ? "终身" : `${stream().endAge} 岁`
                      }${stream().taxable ? " · 应税" : ""}`}
                    </Text>
                    <Button
                      label="移除"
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
            label="保存 FIRE 计划"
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
          {`成功率 ${report().successPercent}% · ${report().paths} 条路径 · 终点中位数 ${amount(report().terminal.p50)}`}
        </Text>
        <Text testID="risk-seed" class="text-xs text-muted-foreground">
          {`种子 ${report().seed} · 输入 ${report().inputHash} · ${report().elapsedMs}ms`}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {`P10 ${amount(report().terminal.p10)} · P25 ${amount(report().terminal.p25)} · P50 ${amount(
            report().terminal.p50,
          )} · P75 ${amount(report().terminal.p75)} · P90 ${amount(report().terminal.p90)}`}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {`退休年龄线 ${report().retirementAge} 岁 · FI 目标线 ${amount(report().fiTargetMinor)}（名义）`}
        </Text>
      </View>
      <Text class="text-xs text-muted-foreground">扇形分位（名义值，每 5 年与退休/终点）</Text>
      <View class="gap-0.5">
        <Each of={riskBands(report())} key={(band) => band.age}>
          {(band) => (
            <Text testID={`risk-band-${band().age}`} class="text-xs text-foreground">
              {`${band().age} 岁 · P10 ${amount(band().p10)} · 中位 ${amount(band().p50)} · P90 ${amount(
                band().p90,
              )}${band().retirement ? " · 已退休" : ""}`}
            </Text>
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">压力情景</Text>
      <View class="gap-0.5">
        <Each of={report().stress} key={(item) => item.id}>
          {(item) => (
            <View
              testID={`risk-stress-${item().id}`}
              class="flex-row items-center justify-between gap-2"
            >
              <Text class="text-xs text-foreground">{item().name}</Text>
              <Text class="text-xs text-muted-foreground">
                {`${item().success ? "存活" : `耗尽于 ${item().depletionAge} 岁`} · ${amount(
                  item().terminalMinor,
                )}`}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">SORR：退休初 vs 第 5 年崩盘</Text>
      <View class="gap-0.5">
        <View testID="risk-sorr-early" class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-foreground">退休初崩盘</Text>
          <Text class="text-xs text-muted-foreground">
            {`${report().sorr.early.successPercent}% · 中位数 ${amount(
              report().sorr.early.medianTerminalMinor,
            )}`}
          </Text>
        </View>
        <View testID="risk-sorr-late" class="flex-row items-center justify-between gap-2">
          <Text class="text-xs text-foreground">第 5 年崩盘</Text>
          <Text class="text-xs text-muted-foreground">
            {`${report().sorr.late.successPercent}% · 中位数 ${amount(
              report().sorr.late.medianTerminalMinor,
            )}`}
          </Text>
        </View>
        <Text testID="risk-sorr-delta" class="text-xs text-muted-foreground">
          {`早崩 − 晚崩：成功率 ${signed(report().sorr.deltaSuccess)}pp · 中位数 ${amount(
            report().sorr.deltaMedianMinor,
          )}`}
        </Text>
      </View>
      <Text class="text-xs text-muted-foreground">
        {report().sensitivity.mode === "return_spending"
          ? "敏感性：期望收益（行）× 退休支出（列），每格 1,000 条路径"
          : "敏感性：通胀（行）× 提取率（列），每格 1,000 条路径"}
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
                    class="flex-1 text-center text-xs"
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
      <Text class="text-xs text-muted-foreground">
        固定种子 = 输入哈希 + 本地 nonce；重跑只改 nonce。结果只在本机缓存，不写入 Loro 账本。假设推演，不构成投资建议。
      </Text>
    </View>
  );
}

function RiskLabSection() {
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
            riskMessage.set("已从本机缓存恢复；结果没有写入账本");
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
            label="收益 × 支出"
            selected={riskMode() === "return_spending"}
            testID="risk-mode-return"
            onPress={() => riskMode.set("return_spending")}
          />
          <Chip
            label="通胀 × 提取率"
            selected={riskMode() === "inflation_withdrawal"}
            testID="risk-mode-inflation"
            onPress={() => riskMode.set("inflation_withdrawal")}
          />
        </View>
      </View>
      <Text class="text-xs text-muted-foreground">
        只对退休目标运行：压力情景、10,000 条 Monte Carlo、SORR 和 5×5 敏感性矩阵。结果按输入哈希和本地 nonce 可复现，只缓存本机。
      </Text>
      <If
        when={plan() !== null}
        else={
          <Text class="text-sm text-muted-foreground">
            先保存一份 FIRE 计划，Risk Lab 才能读取组合、支出和收入流。
          </Text>
        }
      >
        <View class="flex-row flex-wrap gap-2">
          <Button label="运行 Risk Lab" testID="risk-run" onPress={runRisk} />
          <Button
            label="重新模拟"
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

function GoalsSection() {
  return (
    <Card testID="goals-card" class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <SectionLabel>目标</SectionLabel>
        <View class="flex-row gap-1.5">
          <Chip
            label="实际值"
            selected={goalView() === "real"}
            testID="goal-view-real"
            onPress={() => goalView.set("real")}
          />
          <Chip
            label="名义值"
            selected={goalView() === "nominal"}
            testID="goal-view-nominal"
            onPress={() => goalView.set("nominal")}
          />
        </View>
      </View>
      <Text class="text-xs text-muted-foreground">
        目标只读取关联账户、组合和存钱计划的当前价值，不产生事务，也不改变账户归属。账户可以在多个目标中复用，所以合计不等于净资产。
      </Text>
      <If
        when={shown().goals.length > 0}
        else={<Text class="text-sm text-muted-foreground">还没有目标，可以从应急金、购房、教育或退休开始。</Text>}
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

function GoalForm() {
  return (
    <Card testID="goal-form" class="gap-3">
      <SectionLabel>新建目标</SectionLabel>
      <Input
        testID="goal-name"
        value={goalName()}
        placeholder="名称，如教育金"
        onChange={(event) => goalName.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={GOAL_TYPES} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={item().label}
              selected={goalType() === item().id}
              testID={`goal-type-${item().id}`}
              onPress={() => goalType.set(item().id)}
            />
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">目标币种</Text>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={shown().currencies} key={(currency) => currency.code}>
          {(currency) => (
            <Chip
              label={currency().code}
              selected={goalCurrencyCode() === currency().code}
              testID={`goal-currency-${currency().code}`}
              onPress={() => goalCurrency.set(currency().code)}
            />
          )}
        </Each>
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="goal-target"
          value={goalTarget()}
          placeholder="目标金额"
          keyboardType="decimal-pad"
          onChange={(event) => goalTarget.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="goal-target-on"
          value={goalTargetOn()}
          placeholder="目标日期 YYYY-MM-DD"
          onChange={(event) => goalTargetOn.set(event.value)}
          class="w-48 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label="今天购买力"
          selected={goalAmountMode() === "real"}
          testID="goal-mode-real"
          onPress={() => goalAmountMode.set("real")}
        />
        <Chip
          label="目标日名义金额"
          selected={goalAmountMode() === "nominal"}
          testID="goal-mode-nominal"
          onPress={() => goalAmountMode.set("nominal")}
        />
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="goal-expected"
          value={goalExpected()}
          placeholder="预期年化 %"
          keyboardType="decimal-pad"
          onChange={(event) => goalExpected.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="goal-inflation"
          value={goalInflation()}
          placeholder="通胀 %"
          keyboardType="decimal-pad"
          onChange={(event) => goalInflation.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="goal-monthly"
          value={goalMonthly()}
          placeholder="每月补充"
          keyboardType="decimal-pad"
          onChange={(event) => goalMonthly.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <Text class="text-xs text-muted-foreground">关联资产账户</Text>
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
        <Text class="text-xs text-muted-foreground">关联组合（账户分组）</Text>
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
        <Text class="text-xs text-muted-foreground">关联存钱计划</Text>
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
      <Button label="保存目标" testID="goal-save" disabled={!canWrite()} onPress={createGoal} />
    </Card>
  );
}

function focusText(focus: PlansFocus): string {
  if (focus.kind === "review") return "待确认的计划期次";
  if (focus.kind === "budget") {
    const budget = shown().budgets.find((entry) => entry.id === focus.id);
    return budget ? `预算 · ${budget.name} · ${budget.periodKey}` : "预算不可用";
  }
  if (focus.kind === "goal") {
    const goal = shown().goals.find((entry) => entry.id === focus.id);
    return goal ? `目标 · ${goal.name}` : "目标不可用";
  }
  const plan = shown().plans.find((entry) => entry.id === focus.id);
  return plan ? `${focus.kind === "loan" ? "贷款" : "计划"} · ${plan.name}` : "计划不可用";
}

export function Plans() {
  const focus = plansFocus();
  return (
    <Scroll testID="plans-scroll" class="flex-1">
      <View class="gap-5 p-5 pt-6">
        <View class="gap-1">
          <Text class="text-2xl font-semibold text-foreground">周期计划</Text>
          <Text class="text-sm text-muted-foreground">
            每期有确定的编号：任何设备都能记账，共享账本里也不会重复。离线太久的期次进入补课审阅。
          </Text>
        </View>
        <If when={focus !== null}>
          <View testID="plans-focus" class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-muted/40 px-3 py-2">
            <Text class="text-sm text-foreground">{focus ? focusText(focus) : ""}</Text>
            <Button label="关闭" variant="quiet" testID="plans-focus-close" onPress={() => plansFocus.set(null)} />
          </View>
        </If>
        <GoalsSection />
        <FirePlanSection />
        <RiskLabSection />
        <GoalForm />
        <If when={message() !== null}>
          <Text testID="plan-message" class="text-sm text-muted-foreground">{message() ?? ""}</Text>
        </If>
        <Review />
        <Card class="gap-1">
          <SectionLabel>计划</SectionLabel>
          <If
            when={shown().plans.length > 0}
            else={<Text class="text-sm text-muted-foreground">还没有计划</Text>}
          >
            <Each of={shown().plans} key={(plan) => plan.id}>
              {(plan) => <PlanRow plan={plan()} />}
            </Each>
          </If>
        </Card>
        <Card class="gap-1">
          <SectionLabel>预算</SectionLabel>
          <If
            when={shown().budgets.length > 0}
            else={<Text class="text-sm text-muted-foreground">还没有预算</Text>}
          >
            <Each of={shown().budgets} key={(budget) => budget.id}>
              {(budget) => <BudgetRow budget={budget()} />}
            </Each>
          </If>
        </Card>
        <PlanForm />
        <InstallmentForm />
        <LoanForm />
        <SavingForm />
        <BudgetForm />
      </View>
    </Scroll>
  );
}
