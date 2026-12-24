// The retirement plan of a goal: spending, income streams and charts.

import { computed, effect, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { Area, Bar, Dot, Line, Plot, PlotAxis } from "nsh/base/plot";
import { t } from "nsh/i18n";
import type { FireIncomeStream, FirePlan, Goal } from "wealth-native";
import { apply, canWrite, money, nextCommandId, parseMinor, shown } from "../data/state";
import { Button, Card, Chip, SectionLabel } from "../ui/ui";
import { compactMoney, LegendChip, MarkerRule, tickIndices, TooltipCard } from "../ui/charts";
import { goalStateLabel, retirementGoals } from "./goals";
import { parseBps, ratePercent } from "./shared";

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

export function firePlanForSelectedGoal(): FirePlan | null {
  const goal = fireSelectedGoal();
  if (goal === null) return null;
  return shown().firePlans.find((plan) => plan.goalId === goal.id) ?? null;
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
