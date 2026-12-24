// Opening the plans page at one plan, budget or goal.

import { signal } from "nsh";
import { t } from "nsh/i18n";
import { shown } from "../data/state";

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
