// Budgets by total, category or account group.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Budget } from "wealth-native";
import { apply, canWrite, money, nextCommandId, parseMinor, shown, today } from "../data/state";
import { Button, Card, Chip, SectionLabel } from "../ui/ui";
import { categoryPath, CategoryPicker } from "../ui/pickers";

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

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function currentPeriodKey(period: string): string {
  const [year, month] = today().split("-").map((part) => Number.parseInt(part, 10));
  if (period === "year") return String(year);
  if (period === "quarter") return `${year}-Q${Math.floor((month - 1) / 3) + 1}`;
  return `${year}-${pad2(month)}`;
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

/** A target's name in the app's language; the ledger names the total target and
 * the built-in categories in Chinese only. */
export function budgetTargetName(target: { scope: string; targetId: string; name?: string }): string {
  const fallback = target.name ?? target.targetId;
  if (target.scope === "total") return t("plans.budget.allExpenses");
  if (target.scope === "category") return categoryPath(target.targetId, fallback);
  return shown().groups.find((group) => group.id === target.targetId)?.name ?? fallback;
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
                target: budgetTargetName(item()),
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
                name: budgetTargetName(target()),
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
