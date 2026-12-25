// Recurring plans. A plan is a signed book command; its occurrences have
// deterministic ids, so any device may materialize them and the ledger keeps
// one transaction per occurrence. Due occurrences post automatically when the
// plan says so and the gap is short; everything else waits in the review list.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Plan } from "wealth-native";
import {
  apply,
  canWrite,
  catchUpPlans,
  decimalText,
  nextCommandId,
  parseMinor,
  shown,
  today,
  validDate,
} from "../data/state";
import { Button, Card, Chip, SectionLabel } from "../ui/ui";
import { CategoryPicker } from "../ui/pickers";
import type { RecurringGuess } from "./bills";
import { FREQUENCIES, accounts, message } from "./shared";
import { PayeeSuggestions } from "../transactions/payees";

type PlanKind = "expense" | "income" | "transfer";

const KINDS: { id: PlanKind; label: string }[] = [
  { id: "expense", label: "plans.kind.expense" },
  { id: "income", label: "plans.kind.income" },
  { id: "transfer", label: "plans.kind.transfer" },
];

const name = signal("");
const payee = signal("");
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

/** Fills the form in from a payment that comes back; the user still saves. */
export function prefillPlan(guess: RecurringGuess): void {
  const account = accounts().find((item) => item.id === guess.accountId);
  name.set(guess.payee);
  payee.set(guess.payee);
  kind.set("expense");
  accountId.set(guess.accountId);
  categoryId.set(guess.categoryId);
  // A plan pays in its account's main currency.
  amount.set(account?.primaryCurrency === guess.currency ? decimalText(guess.amountMinor, guess.scale) : "");
  frequency.set(guess.frequency);
  interval.set("1");
  startOn.set(guess.nextOn);
  endOn.set("");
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
        payee: kind() === "transfer" ? "" : payee().trim(),
      },
    }),
  );
  if (!ok) {
    message.set(t("plans.plan.error.save"));
    return;
  }
  name.set("");
  payee.set("");
  amount.set("");
  const failure = catchUpPlans();
  message.set(failure ?? t("plans.plan.saved"));
}

export function setPaused(plan: Plan, paused: boolean, catchUp: boolean) {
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
        <Input
          testID="plan-payee"
          value={payee()}
          placeholder={t("plans.plan.payeePlaceholder")}
          onChange={(event) => payee.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <PayeeSuggestions testID="plan-payee-pick" value={payee()} onPick={(picked) => payee.set(picked)} />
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
