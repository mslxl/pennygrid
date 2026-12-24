// Goals, their progress and projection.

import { signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { Area, Line, Plot, PlotAxis } from "nsh/base/plot";
import { t } from "nsh/i18n";
import type { Goal } from "wealth-native";
import { apply, canWrite, money, nextCommandId, parseMinor, shown, today, validDate } from "../data/state";
import { Button, Card, Chip, SectionLabel } from "../ui/ui";
import { compactMoney, LegendChip, sample, tickIndices, TooltipCard } from "../ui/charts";
import { CurrencyPicker } from "../ui/pickers";
import { accounts, parseBps } from "./shared";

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

export function goalStateLabel(state: string): string {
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

export function retirementGoals(): Goal[] {
  return shown().goals.filter(
    (goal) => goal.goalType === "retirement" && goal.status !== "archived",
  );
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

/** A sensitivity cell's tint: green where most paths survive, amber in
 * between, red where most fail. */
export function successTint(percent: number): string {
  const color = percent >= 85 ? token("up") : percent >= 70 ? token("chart-3") : token("down");
  return `${color.slice(0, 7)}2e`;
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
