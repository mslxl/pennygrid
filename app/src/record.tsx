// The capture screen: an expense, income, transfer, refund or reimbursement.
// It builds the same signed command envelope every write uses; the ledger turns
// an expense or income into two balanced postings, a transfer into an
// account-only pair, and a refund or reimbursement into an account credit plus
// a debit of the original expense's category (never income).

import { Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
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
      formError.set("当前角色是只读，不能写入账本");
      return;
    }
    const from = account();
    if (!from) {
      formError.set("先创建一个账户");
      return;
    }
    const minor = parseMinor(amount(), entryScale());
    if (minor === null) {
      formError.set("金额格式不正确，最多两位小数");
      return;
    }
    if (minor <= 0) {
      formError.set("金额必须大于零");
      return;
    }
    if (!validDate(date())) {
      formError.set("日期格式应为 2026-12-07");
      return;
    }
    if (isTransfer()) {
      const to = targetAccount();
      if (!to) {
        formError.set("转账需要两个账户");
        return;
      }
      if (to.id === from.id) {
        formError.set("转账需要两个不同的账户");
        return;
      }
      const targetCurrency = transferCurrency();
      let targetMinor = minor;
      if (targetCurrency !== entryCurrency()) {
        const parsed = parseMinor(toAmount(), transferScale());
        if (parsed === null || parsed <= 0) {
          formError.set("跨币种转账需要填写到账金额");
          return;
        }
        if (!hasBaseRate(entryCurrency()) || !hasBaseRate(targetCurrency)) {
          formError.set("先在首页设置这两个币种的汇率");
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
        formError.set("保存失败，请检查账户与金额");
      }
      return;
    }
    if (isRecovery()) {
      const original = recovers();
      if (original) {
        if (original.currency !== entryCurrency()) {
          formError.set("退款/报销必须与原支出一致币种");
          return;
        }
        const remaining =
          original.amountMinor - original.refundedMinor - original.reimbursedMinor;
        if (minor > remaining) {
          formError.set("超过这笔支出剩余可关联的金额");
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
        formError.set("保存失败，请检查账户、原支出与金额");
      }
      return;
    }

    const targetCategory = category();
    if (!targetCategory) {
      formError.set("这个方向还没有分类");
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
      formError.set("保存失败，请检查账户、分类与金额");
    }
  };

  const saveLabel = () => {
    if (isTransfer()) return "保存转账";
    if (kind() === "expense") return "保存支出";
    if (kind() === "income") return "保存收入";
    return kind() === "refund" ? "保存退款" : "保存报销";
  };

  const summary = () => {
    if (isTransfer()) return "转账只在账户之间移动价值，不计入支出。";
    if (isRecovery()) return "退款和报销冲减原支出的分类合计，不计入收入。";
    return "支出和收入由账户与分类两条分录推导。";
  };

  return (
    <Scroll testID="record-scroll" class="flex-1">
      <View class="gap-5 p-5 pt-6">
        <View class="gap-1">
          <Text class="text-2xl font-semibold text-foreground">记一笔</Text>
          <Text class="text-sm text-muted-foreground">{summary()}</Text>
        </View>

        <View class="flex-row flex-wrap gap-2">
          <KindButton value="expense" label="支出" />
          <KindButton value="income" label="收入" />
          <KindButton value="transfer" label="转账" />
          <KindButton value="refund" label="退款" />
          <KindButton value="reimbursement" label="报销" />
        </View>

        <Card class="gap-4">
          <If
            when={isTransfer()}
            else={
              <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">
                  {isRecovery() ? "到账账户" : "账户"}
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
                <Text class="text-xs font-medium text-muted-foreground">从</Text>
                <View class="flex-row flex-wrap gap-2">
                  <Each of={accounts()} key={(item) => item.id}>
                    {(item) => (
                      <AccountChip
                        account={item()}
                        selected={account()?.id === item().id}
                        testID={`transfer-from-${item().id}`}
                        label={`从 ${item().name}`}
                        onPress={() => accountId.set(item().id)}
                      />
                    )}
                  </Each>
                </View>
              </View>
              <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">到</Text>
                <View class="flex-row flex-wrap gap-2">
                  <Each of={accounts()} key={(item) => item.id}>
                    {(item) => (
                      <AccountChip
                        account={item()}
                        selected={targetAccount()?.id === item().id}
                        testID={`transfer-to-${item().id}`}
                        label={`到 ${item().name}`}
                        onPress={() => toAccountId.set(item().id)}
                      />
                    )}
                  </Each>
                </View>
                <If when={targetAccount()?.kind === "credit" || targetAccount()?.kind === "loan"}>
                  <Text class="text-xs text-muted-foreground">
                    这是一笔还款：资产减少、负债减少，不计入支出。
                  </Text>
                </If>
              </View>
              <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">转出币种</Text>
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
                <Text class="text-xs font-medium text-muted-foreground">转入币种</Text>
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
                    按首页的汇率记汇兑损益；没有汇率时不会按 1:1 记账。
                  </Text>
                </If>
              </View>
            </View>
          </If>

          <If when={!isTransfer()}>
            <View class="gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">币种</Text>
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
              <Text class="text-xs font-medium text-muted-foreground">分类</Text>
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
              <Text class="text-xs font-medium text-muted-foreground">关联原支出（可选）</Text>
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
                  <Text class="text-sm text-foreground">不关联</Text>
                </View>
                <Each of={linkableExpenses()} key={(transaction) => transaction.id}>
                  {(transaction) => (
                    <View
                      role="button"
                      testID={`recovers-${transaction().id}`}
                      accessibilityLabel={`关联 ${transaction().description}`}
                      onPress={() => recoversId.set(transaction().id)}
                      class="rounded-full border px-3 py-1.5 active:opacity-70"
                      classList={{
                        "border-primary bg-muted": recovers()?.id === transaction().id,
                        "border-input": recovers()?.id !== transaction().id,
                      }}
                    >
                      <Text class="text-sm text-foreground">
                        {`${transaction().description} · 剩 ${money(
                          transaction().amountMinor -
                            transaction().refundedMinor -
                            transaction().reimbursedMinor,
                          transaction().scale,
                          transaction().currency,
                        )}`}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
              <Text class="text-xs text-muted-foreground">
                {recovers()
                  ? "这笔退款/报销会冲减原支出的分类合计。"
                  : "不关联时进入「待解释」调整，不算作收入。"}
              </Text>
            </View>
          </If>

          <View class="flex-col gap-3 sm:flex-row">
            <View class="flex-1 gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">
                {`${isTransfer() ? "转出金额" : "金额"}（${entryCurrency()}）`}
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
                  {`到账金额（${transferCurrency()}）`}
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
              <Text class="text-xs font-medium text-muted-foreground">日期</Text>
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
            <Text class="text-xs font-medium text-muted-foreground">备注</Text>
            <Input
              testID="record-description"
              value={description()}
              placeholder={
                isTransfer()
                  ? "可留空，默认按转账/还款命名"
                  : isRecovery()
                    ? "可留空，默认用退款/报销"
                    : "可留空，默认用分类名"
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
              已保存，余额已按分录重算。
            </Text>
          </If>
          <If when={!canWrite()}>
            <Text testID="record-read-only" class="text-xs text-down">
              当前角色是只读，不能写入账本。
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
