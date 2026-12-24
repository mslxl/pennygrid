// Plans that move money into a savings account.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Plan } from "wealth-native";
import {
  apply,
  canWrite,
  catchUpPlans,
  money,
  nextCommandId,
  parseMinor,
  shown,
  today,
  validDate,
} from "../data/state";
import { Button, Card, Chip, SectionLabel } from "../ui/ui";
import { FREQUENCIES, accounts, fundingAccounts } from "./shared";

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

function savingAccounts() {
  return accounts().filter((account) => account.kind === "saving");
}

export function savingProgress(plan: Plan): string {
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
