// The capture screen: an expense, income, transfer, refund or reimbursement.
// It builds the same signed command envelope every write uses; the ledger turns
// an expense or income into two balanced postings, a transfer into an
// account-only pair, and a refund or reimbursement into an account credit plus
// a debit of the original expense's category (never income).

import { Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import {
  apply,
  canWrite,
  money,
  nextCommandId,
  parseMinor,
  shown,
  today,
  validDate,
} from "./state";
import { Button, Card } from "./ui";

type EntryKind = "expense" | "income" | "transfer" | "refund" | "reimbursement";

const kind = signal<EntryKind>("expense");
const accountId = signal("");
const toAccountId = signal("");
const currency = signal("");
const toCurrency = signal("");
const toAmount = signal("");
const categoryId = signal("");
const recoversId = signal("");
const amount = signal("");
const date = signal(today());
const description = signal("");
const formError = signal<string | null>(null);
const saved = signal(false);

function pickKind(next: EntryKind) {
  kind.set(next);
  categoryId.set("");
  recoversId.set("");
  toCurrency.set("");
  toAmount.set("");
  saved.set(false);
}

/** Opens the form from a shortcut or deep link, optionally with fields filled
 * in. The user still presses save: a link never writes the ledger. */
export function prefillRecord(patch: {
  kind?: EntryKind;
  accountId?: string;
  amount?: string;
  description?: string;
}): void {
  if (patch.kind) pickKind(patch.kind);
  if (patch.accountId) accountId.set(patch.accountId);
  if (patch.amount !== undefined) amount.set(patch.amount);
  if (patch.description !== undefined) description.set(patch.description);
  formError.set(null);
  saved.set(false);
}

function KindButton(props: { value: EntryKind; label: string }) {
  return (
    <View
      role="button"
      testID={`record-kind-${props.value}`}
      onPress={() => pickKind(props.value)}
      class="flex-1 items-center rounded-full border px-2 py-2 active:opacity-70"
      classList={{
        "border-primary bg-muted": kind() === props.value,
        "border-input": kind() !== props.value,
      }}
    >
      <Text class="text-sm font-medium text-foreground">{props.label}</Text>
    </View>
  );
}

function AccountChip(props: {
  account: { id: string; name: string };
  selected: boolean;
  testID: string;
  label?: string;
  onPress: () => void;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      onPress={props.onPress}
      class="rounded-full border px-3 py-1.5 active:opacity-70"
      classList={{
        "border-primary bg-muted": props.selected,
        "border-input": !props.selected,
      }}
    >
      <Text class="text-sm text-foreground">{props.account.name}</Text>
    </View>
  );
}

export function Record() {
  const accounts = () => shown().accounts.filter((account) => !account.archived);
  const account = () => accounts().find((item) => item.id === accountId()) ?? accounts()[0];
  const targetAccount = () => {
    const from = account();
    return (
      accounts().find((item) => item.id === toAccountId() && item.id !== from?.id) ??
      accounts().find((item) => item.id !== from?.id)
    );
  };
  const categories = () => shown().categories.filter((category) => category.kind === kind());
  const category = () => categories().find((item) => item.id === categoryId()) ?? categories()[0];
  const isTransfer = () => kind() === "transfer";
  const isRecovery = () => kind() === "refund" || kind() === "reimbursement";
  const entryCurrency = () =>
    currency() || account()?.primaryCurrency || shown().baseCurrency;
  const entryScale = () =>
    shown().currencies.find((item) => item.code === entryCurrency())?.scale ?? shown().baseScale;
  const transferCurrency = () => toCurrency() || entryCurrency();
  const transferScale = () =>
    shown().currencies.find((item) => item.code === transferCurrency())?.scale ?? shown().baseScale;
  const hasBaseRate = (code: string) =>
    code === shown().baseCurrency ||
    shown().fxRates.some(
      (rate) =>
        (rate.fromCurrency === code && rate.toCurrency === shown().baseCurrency) ||
        (rate.fromCurrency === shown().baseCurrency && rate.toCurrency === code),
    );
  const linkableExpenses = () =>
    shown()
      .transactions.filter(
        (transaction) =>
          transaction.primitive === "expense" &&
          transaction.reversedBy === "" &&
          transaction.amountMinor - transaction.refundedMinor - transaction.reimbursedMinor > 0,
      )
      .slice(0, 8);
  const recovers = () => linkableExpenses().find((transaction) => transaction.id === recoversId());
  const canSave = () => {
    if (!account()) return false;
    if (isTransfer()) {
      const to = targetAccount();
      return to !== undefined && to.id !== account()?.id;
    }
    if (isRecovery()) return true;
    return category() !== undefined;
  };

  const finish = () => {
    amount.set("");
    toAmount.set("");
    description.set("");
    recoversId.set("");
    formError.set(null);
    saved.set(true);
  };

  const save = () => {
    saved.set(false);
    if (!canWrite()) {
      formError.set(t("record.error.readOnly"));
      return;
    }
    const from = account();
    if (!from) {
      formError.set(t("record.error.noAccount"));
      return;
    }
    const minor = parseMinor(amount(), entryScale());
    if (minor === null) {
      formError.set(t("record.error.amountFormat"));
      return;
    }
    if (minor <= 0) {
      formError.set(t("record.error.amountPositive"));
      return;
    }
    if (!validDate(date())) {
      formError.set(t("record.error.dateFormat"));
      return;
    }
    if (isTransfer()) {
      const to = targetAccount();
      if (!to) {
        formError.set(t("record.error.transferAccounts"));
        return;
      }
      if (to.id === from.id) {
        formError.set(t("record.error.transferDistinctAccounts"));
        return;
      }
      const targetCurrency = transferCurrency();
      let targetMinor = minor;
      if (targetCurrency !== entryCurrency()) {
        const parsed = parseMinor(toAmount(), transferScale());
        if (parsed === null || parsed <= 0) {
          formError.set(t("record.error.transferTargetAmount"));
          return;
        }
        if (!hasBaseRate(entryCurrency()) || !hasBaseRate(targetCurrency)) {
          formError.set(t("record.error.missingRate"));
          return;
        }
        targetMinor = parsed;
      }
      const ok = apply(
        JSON.stringify({
          command_id: nextCommandId(),
          book_id: shown().bookId,
          device_id: shown().deviceId,
          acl_rev: shown().acl.rev,
          issued_at: new Date().toISOString(),
          payload: {
            type: "post_transfer",
            from_account_id: from.id,
            to_account_id: to.id,
            amount_minor: minor,
            currency: entryCurrency(),
            to_currency: targetCurrency,
            to_amount_minor: targetMinor,
            occurred_on: date(),
            description: description(),
          },
        }),
      );
      if (ok) {
        finish();
      } else {
        formError.set(t("record.error.saveTransferFailed"));
      }
      return;
    }
    if (isRecovery()) {
      const original = recovers();
      if (original) {
        if (original.currency !== entryCurrency()) {
          formError.set(t("record.error.recoveryCurrency"));
          return;
        }
        const remaining =
          original.amountMinor - original.refundedMinor - original.reimbursedMinor;
        if (minor > remaining) {
          formError.set(t("record.error.recoveryOverRemaining"));
          return;
        }
      }
      const ok = apply(
        JSON.stringify({
          command_id: nextCommandId(),
          book_id: shown().bookId,
          device_id: shown().deviceId,
          acl_rev: shown().acl.rev,
          issued_at: new Date().toISOString(),
          payload: {
            type: kind() === "refund" ? "post_refund" : "post_reimbursement",
            account_id: from.id,
            expense_id: original?.id ?? "",
            amount_minor: minor,
            currency: entryCurrency(),
            occurred_on: date(),
            description: description(),
          },
        }),
      );
      if (ok) {
        finish();
      } else {
        formError.set(t("record.error.saveRecoveryFailed"));
      }
      return;
    }

    const targetCategory = category();
    if (!targetCategory) {
      formError.set(t("record.error.categoryMissing"));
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
          type: kind() === "expense" ? "post_expense" : "post_income",
          account_id: from.id,
          category_id: targetCategory.id,
          amount_minor: minor,
          currency: entryCurrency(),
          occurred_on: date(),
          description: description(),
        },
      }),
    );
    if (ok) {
      finish();
    } else {
      formError.set(t("record.error.saveEntryFailed"));
    }
  };

  const saveLabel = () => {
    if (isTransfer()) return t("record.button.saveTransfer");
    if (kind() === "expense") return t("record.button.saveExpense");
    if (kind() === "income") return t("record.button.saveIncome");
    return t(
      kind() === "refund" ? "record.button.saveRefund" : "record.button.saveReimbursement",
    );
  };

  const summary = () => {
    if (isTransfer()) return t("record.summary.transfer");
    if (isRecovery()) return t("record.summary.recovery");
    return t("record.summary.standard");
  };

  return (
    <Scroll testID="record-scroll" class="flex-1">
      <View class="gap-5 p-5 pt-6">
        <View class="gap-1">
          <Text class="text-2xl font-semibold text-foreground">{t("record.heading")}</Text>
          <Text class="text-sm text-muted-foreground">{summary()}</Text>
        </View>

        <View class="flex-row flex-wrap gap-2">
          <KindButton value="expense" label={t("record.kind.expense")} />
          <KindButton value="income" label={t("record.kind.income")} />
          <KindButton value="transfer" label={t("record.kind.transfer")} />
          <KindButton value="refund" label={t("record.kind.refund")} />
          <KindButton value="reimbursement" label={t("record.kind.reimbursement")} />
        </View>

        <Card class="gap-4">
          <If
            when={isTransfer()}
            else={
              <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">
                  {t(isRecovery() ? "record.field.receivingAccount" : "record.field.account")}
                </Text>
                <View class="flex-row flex-wrap gap-2">
                  <Each of={accounts()} key={(item) => item.id}>
                    {(item) => (
                      <AccountChip
                        account={item()}
                        selected={account()?.id === item().id}
                        testID={`record-account-${item().id}`}
                        onPress={() => accountId.set(item().id)}
                      />
                    )}
                  </Each>
                </View>
              </View>
            }
          >
            <View class="gap-3">
              <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">{t("record.field.from")}</Text>
                <View class="flex-row flex-wrap gap-2">
                  <Each of={accounts()} key={(item) => item.id}>
                    {(item) => (
                      <AccountChip
                        account={item()}
                        selected={account()?.id === item().id}
                        testID={`transfer-from-${item().id}`}
                        label={t("record.field.fromAccount", { name: item().name })}
                        onPress={() => accountId.set(item().id)}
                      />
                    )}
                  </Each>
                </View>
              </View>
              <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">{t("record.field.to")}</Text>
                <View class="flex-row flex-wrap gap-2">
                  <Each of={accounts()} key={(item) => item.id}>
                    {(item) => (
                      <AccountChip
                        account={item()}
                        selected={targetAccount()?.id === item().id}
                        testID={`transfer-to-${item().id}`}
                        label={t("record.field.toAccount", { name: item().name })}
                        onPress={() => toAccountId.set(item().id)}
                      />
                    )}
                  </Each>
                </View>
                <If when={targetAccount()?.kind === "credit" || targetAccount()?.kind === "loan"}>
                  <Text class="text-xs text-muted-foreground">
                    {t("record.hint.repayment")}
                  </Text>
                </If>
              </View>
              <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">
                  {t("record.field.outgoingCurrency")}
                </Text>
                <View class="flex-row flex-wrap gap-2">
                  <Each of={shown().currencies} key={(item) => item.code}>
                    {(item) => (
                      <View
                        role="button"
                        testID={`transfer-currency-${item().code}`}
                        onPress={() => currency.set(item().code)}
                        class="rounded-full border px-3 py-1.5 active:opacity-70"
                        classList={{
                          "border-primary bg-muted": entryCurrency() === item().code,
                          "border-input": entryCurrency() !== item().code,
                        }}
                      >
                        <Text class="text-sm text-foreground">{item().code}</Text>
                      </View>
                    )}
                  </Each>
                </View>
              </View>
              <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">
                  {t("record.field.incomingCurrency")}
                </Text>
                <View class="flex-row flex-wrap gap-2">
                  <Each of={shown().currencies} key={(item) => item.code}>
                    {(item) => (
                      <View
                        role="button"
                        testID={`transfer-to-currency-${item().code}`}
                        onPress={() => toCurrency.set(item().code)}
                        class="rounded-full border px-3 py-1.5 active:opacity-70"
                        classList={{
                          "border-primary bg-muted": transferCurrency() === item().code,
                          "border-input": transferCurrency() !== item().code,
                        }}
                      >
                        <Text class="text-sm text-foreground">{item().code}</Text>
                      </View>
                    )}
                  </Each>
                </View>
                <If when={transferCurrency() !== entryCurrency()}>
                  <Text class="text-xs text-muted-foreground">
                    {t("record.hint.fx")}
                  </Text>
                </If>
              </View>
            </View>
          </If>

          <If when={!isTransfer()}>
            <View class="gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("record.field.currency")}</Text>
              <View class="flex-row flex-wrap gap-2">
                <Each of={shown().currencies} key={(item) => item.code}>
                  {(item) => (
                    <View
                      role="button"
                      testID={`record-currency-${item().code}`}
                      onPress={() => currency.set(item().code)}
                      class="rounded-full border px-3 py-1.5 active:opacity-70"
                      classList={{
                        "border-primary bg-muted": entryCurrency() === item().code,
                        "border-input": entryCurrency() !== item().code,
                      }}
                    >
                      <Text class="text-sm text-foreground">{item().code}</Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </If>

          <If when={!isTransfer() && !isRecovery()}>
            <View class="gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("record.field.category")}</Text>
              <View class="flex-row flex-wrap gap-2">
                <Each of={categories()} key={(item) => item.id}>
                  {(item) => (
                    <View
                      role="button"
                      testID={`record-category-${item().id}`}
                      onPress={() => categoryId.set(item().id)}
                      class="rounded-full border px-3 py-1.5 active:opacity-70"
                      classList={{
                        "border-primary bg-muted": category()?.id === item().id,
                        "border-input": category()?.id !== item().id,
                      }}
                    >
                      <Text class="text-sm text-foreground">{item().name}</Text>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </If>

          <If when={isRecovery()}>
            <View class="gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("record.field.linkExpense")}</Text>
              <View class="flex-row flex-wrap gap-2">
                <View
                  role="button"
                  testID="recovers-none"
                  onPress={() => recoversId.set("")}
                  class="rounded-full border px-3 py-1.5 active:opacity-70"
                  classList={{
                    "border-primary bg-muted": recovers() === undefined,
                    "border-input": recovers() !== undefined,
                  }}
                >
                  <Text class="text-sm text-foreground">{t("record.field.noLink")}</Text>
                </View>
                <Each of={linkableExpenses()} key={(transaction) => transaction.id}>
                  {(transaction) => (
                    <View
                      role="button"
                      testID={`recovers-${transaction().id}`}
                      accessibilityLabel={t("record.field.linkExpenseLabel", {
                        description: transaction().description,
                      })}
                      onPress={() => recoversId.set(transaction().id)}
                      class="rounded-full border px-3 py-1.5 active:opacity-70"
                      classList={{
                        "border-primary bg-muted": recovers()?.id === transaction().id,
                        "border-input": recovers()?.id !== transaction().id,
                      }}
                    >
                      <Text class="text-sm text-foreground">
                        {t("record.field.expenseRemaining", {
                          description: transaction().description,
                          amount: money(
                            transaction().amountMinor -
                              transaction().refundedMinor -
                              transaction().reimbursedMinor,
                            transaction().scale,
                            transaction().currency,
                          ),
                        })}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
              <Text class="text-xs text-muted-foreground">
                {t(recovers() ? "record.hint.linked" : "record.hint.unlinked")}
              </Text>
            </View>
          </If>

          <View class="flex-col gap-3 sm:flex-row">
            <View class="flex-1 gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">
                {isTransfer()
                  ? t("record.field.transferAmount", { currency: entryCurrency() })
                  : t("record.field.amount", { currency: entryCurrency() })}
              </Text>
              <Input
                testID="record-amount"
                value={amount()}
                placeholder="0.00"
                keyboardType="decimal-pad"
                onChange={(event) => amount.set(event.value)}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
              />
            </View>
            <If when={isTransfer() && transferCurrency() !== entryCurrency()}>
              <View class="flex-1 gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">
                  {t("record.field.receivedAmount", { currency: transferCurrency() })}
                </Text>
                <Input
                  testID="record-to-amount"
                  value={toAmount()}
                  placeholder="0.00"
                  keyboardType="decimal-pad"
                  onChange={(event) => toAmount.set(event.value)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
                />
              </View>
            </If>
            <View class="flex-1 gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("record.field.date")}</Text>
              <Input
                testID="record-date"
                value={date()}
                placeholder="2026-12-07"
                onChange={(event) => date.set(event.value)}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
              />
            </View>
          </View>

          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">{t("record.field.note")}</Text>
            <Input
              testID="record-description"
              value={description()}
              placeholder={
                isTransfer()
                  ? t("record.placeholder.noteTransfer")
                  : isRecovery()
                    ? t("record.placeholder.noteRecovery")
                    : t("record.placeholder.noteCategory")
              }
              onChange={(event) => description.set(event.value)}
              class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
            />
          </View>

          <If when={formError() !== null}>
            <Text class="text-xs text-down">{formError() ?? ""}</Text>
          </If>
          <If when={saved()}>
            <Text testID="record-saved" class="text-xs text-up">
              {t("record.status.saved")}
            </Text>
          </If>
          <If when={!canWrite()}>
            <Text testID="record-read-only" class="text-xs text-down">
              {t("record.status.readOnly")}
            </Text>
          </If>
          <Button
            label={saveLabel()}
            testID="save-record"
            disabled={!canSave() || !canWrite()}
            onPress={save}
          />
        </Card>
      </View>
    </Scroll>
  );
}
