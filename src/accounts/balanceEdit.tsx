// Changing what an account holds from its detail: type the balance it really
// has, then either record the difference as an entry (it counts as spending
// or income, for the one that was missed) or set the balance (a correction
// outside the statistics: opening balance on a new account, balance correction after).

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Account } from "wealth-native";
import { DEBT_KINDS } from "./accountTypes";
import { CategoryPicker, CurrencyBadge, DateTimeField, nowMinute, splitDateTime } from "../ui/pickers";
import { applyPayload, money, parseMinor, shown } from "../data/state";
import { Button, Chip } from "../ui/ui";


function Choice(props: { selected: boolean; title: string; detail: string; testID: string; onPress: () => void }) {
  return (
    <View
      role="radio"
      testID={props.testID}
      accessibilityState={{ checked: props.selected }}
      onPress={props.onPress}
      class="flex-row gap-3 rounded-(--radius) border p-3 active:opacity-70"
      classList={{ "border-primary bg-muted": props.selected, "border-input": !props.selected }}
    >
      <View class="mt-0.5 h-4 w-4 items-center justify-center rounded-full border" classList={{ "border-primary": props.selected, "border-input": !props.selected }}>
        <View class="h-2 w-2 rounded-full" classList={{ "bg-primary": props.selected }} />
      </View>
      <View class="flex-1 gap-0.5">
        <Text class="text-sm font-medium text-foreground">{props.title}</Text>
        <Text class="text-xs text-muted-foreground">{props.detail}</Text>
      </View>
    </View>
  );
}

/** The balance editor of one account; `onDone` after it saved. */
export function BalanceEditor(props: { account: Account; onDone: () => void }) {
  const account = () => shown().accounts.find((item) => item.id === props.account.id) ?? props.account;
  const codes = () => account().currencies;
  const currency = signal(account().primaryCurrency);
  const typed = signal("");
  const mode = signal<"direct" | "entry">("direct");
  const categoryId = signal("");
  const when = signal(nowMinute());
  const error = signal<string | null>(null);
  const debt = () => DEBT_KINDS.includes(account().kind);
  const scale = () => shown().currencies.find((item) => item.code === currency())?.scale ?? shown().baseScale;
  const held = () => account().balances.find((balance) => balance.currency === currency())?.amountMinor ?? 0;
  /** The balance typed, signed as the ledger keeps it (a debt below zero). */
  const target = () => {
    const minor = typed().trim() ? parseMinor(typed(), scale()) : null;
    // A debt is typed as what is owed (above zero) and kept below zero.
    if (minor === null || (debt() && minor < 0)) return null;
    return debt() ? -minor : minor;
  };
  const difference = () => (target() === null ? null : (target() ?? 0) - held());
  // A rise is income, a fall spending.
  const entryKind = () => ((difference() ?? 0) > 0 ? "income" : "expense");
  const categories = () => shown().categories.filter((category) => category.kind === entryKind());
  const category = () => categories().find((item) => item.id === categoryId()) ?? categories().find((item) => !item.archived);
  const show = (minor: number) => money(minor, scale(), currency());

  const save = () => {
    const change = difference();
    if (change === null) {
      error.set(t(debt() && typed().trim().startsWith("-") ? "accounts.balance.error.owedPositive" : "accounts.balance.error.amount"));
      return;
    }
    if (change === 0) {
      error.set(t("accounts.balance.error.same"));
      return;
    }
    const moment = splitDateTime(when());
    if (!moment) return;
    const ok =
      mode() === "direct"
        ? applyPayload({
            type: "adjust_balance",
            account_id: account().id,
            amount_minor: change,
            currency: currency(),
            occurred_on: moment.date,
          })
        : applyPayload({
            type: change > 0 ? "post_income" : "post_expense",
            account_id: account().id,
            category_id: category()?.id ?? "",
            amount_minor: Math.abs(change),
            currency: currency(),
            occurred_on: moment.date,
            occurred_time: moment.time,
            description: t("accounts.balance.entryNote"),
          });
    if (ok) props.onDone();
    else error.set(t("accounts.balance.error.failed"));
  };

  return (
    <View testID="balance-editor" class="gap-5">
      <If when={codes().length > 1}>
        <View class="flex-row flex-wrap gap-2">
          <Each of={codes()} key={(code) => code}>
            {(code) => (
              <Chip
                testID={`balance-currency-${code()}`}
                label={code()}
                selected={currency() === code()}
                onPress={() => {
                  currency.set(code());
                  typed.set("");
                  error.set(null);
                }}
              />
            )}
          </Each>
        </View>
      </If>
      <View class="gap-1">
        <Text class="text-xs text-muted-foreground">{t(debt() ? "accounts.balance.owedNow" : "accounts.balance.now")}</Text>
        <View class="flex-row items-center gap-2">
          <CurrencyBadge size="sm" code={currency()} />
          <Text testID="balance-held" class="text-xl font-semibold text-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {show(debt() ? -held() : held())}
          </Text>
        </View>
      </View>
      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">{t(debt() ? "accounts.balance.owedReal" : "accounts.balance.real")}</Text>
        <Input
          testID="balance-new"
          value={typed()}
          placeholder="0.00"
          keyboardType="decimal-pad"
          onChange={(event) => {
            typed.set(event.value);
            error.set(null);
          }}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-lg text-foreground"
        />
        <If when={debt()}>
          <Text class="text-xs text-muted-foreground">{t("accounts.balance.owedHint")}</Text>
        </If>
        <If when={difference() !== null && difference() !== 0}>
          <Text testID="balance-difference" class="text-sm text-muted-foreground">
            {t("accounts.balance.difference", { amount: `${(difference() ?? 0) > 0 ? "+" : "−"}${show(Math.abs(difference() ?? 0))}` })}
          </Text>
        </If>
      </View>

      <View class="gap-2">
        <Text class="text-xs font-medium text-muted-foreground">{t("accounts.balance.how")}</Text>
        <Choice
          testID="balance-mode-direct"
          selected={mode() === "direct"}
          title={t("accounts.balance.direct")}
          detail={t("accounts.balance.directDetail")}
          onPress={() => mode.set("direct")}
        />
        <Choice
          testID="balance-mode-entry"
          selected={mode() === "entry"}
          title={t("accounts.balance.entry")}
          detail={t("accounts.balance.entryDetail")}
          onPress={() => mode.set("entry")}
        />
      </View>

      <If when={mode() === "entry"}>
        <View class="gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">
            {t(entryKind() === "income" ? "accounts.balance.asIncome" : "accounts.balance.asExpense")}
          </Text>
          <CategoryPicker testID="balance-category" categories={categories()} selected={category()?.id ?? ""} onPick={(id) => categoryId.set(id)} />
        </View>
      </If>

      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">{t("accounts.balance.when")}</Text>
        <DateTimeField
          testID="balance-date"
          value={when()}
          accessibilityLabel={t("accounts.balance.when")}
          onChange={(value) => when.set(value)}
          class="self-start rounded-full border border-input py-1.5 pl-2.5 pr-3"
        />
      </View>

      <If when={error()}>
        <Text testID="balance-error" class="text-xs text-down">{error() ?? ""}</Text>
      </If>
      <Button testID="balance-save" label={t("accounts.balance.save")} onPress={save} />
    </View>
  );
}
