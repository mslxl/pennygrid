// Due occurrences waiting for a decision.

import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import { canWrite, catchUpPlans, money, planDue, resolvePlans } from "../data/state";
import { lt } from "../i18n/runtime";
import { Button, Card, SectionLabel } from "../ui/ui";
import { message } from "./shared";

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

export function Review() {
  const review = () => planDue()?.review ?? [];
  return (
    <Card testID="plan-review" class="gap-2">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="gap-0.5">
          <SectionLabel>{t("plans.sections.review")}</SectionLabel>
          <Text testID="plan-due-message" class="text-xs text-muted-foreground">
            {lt(planDue()?.message ?? "") || t("plans.review.notChecked")}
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
