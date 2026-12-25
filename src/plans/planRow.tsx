// One plan in the list, with what can be done to it.

import { Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Plan } from "wealth-native";
import { canWrite, money } from "../data/state";
import { categoryPath } from "../ui/pickers";
import { Button } from "../ui/ui";
import {
  LoanChart,
  loanMethodLabel,
  loanRateLabel,
  nextLoanPayment,
  reviseFrom,
  reviseLoan,
  reviseRate,
  settleLoan,
  settleOn,
} from "./loans";
import { setPaused } from "./recurring";
import { savingProgress } from "./savings";
import { frequencyLabel } from "./shared";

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
                              : `${plan().accountName} · ${categoryPath(plan().categoryId, plan().categoryName)}`,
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
