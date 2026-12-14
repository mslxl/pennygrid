// The ledger list and one transaction's detail. Editing writes a command that
// rewrites the postings; refunds, reimbursements and reversals are their own
// transactions linked to the original, so nothing is deleted and every total
// is derived again, never patched in place.

import { Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Transaction } from "wealth-native";
import {
  apply,
  bulkReverseTransactions,
  bulkUpdateTransactions,
  decimalText,
  money,
  nextCommandId,
  parseMinor,
  shown,
  today,
  validDate,
} from "./state";
import { filterTransactions, type TransactionFilter } from "./search";
import { Button, Card, Chip } from "./ui";

const opened = signal<Transaction | null>(null);
const PAGE = 200;
const query = signal("");
const kindFilter = signal("all");
const accountFilter = signal("");
const categoryFilter = signal("");
const fromFilter = signal("");
const toFilter = signal("");
const minFilter = signal("");
const maxFilter = signal("");
const filtersOpen = signal(false);
const limit = signal(PAGE);
const selecting = signal(false);
const selectedIds = signal<string[]>([]);
const batchCategory = signal("");
const batchDate = signal("");
const batchDescription = signal("");
const batchMessage = signal<string | null>(null);
const confirmingReverse = signal(false);

function primitiveLabel(primitive: string): string {
  return primitive === "expense"
    ? t("activity.primitive.expense")
    : primitive === "income"
      ? t("activity.primitive.income")
      : primitive === "transfer"
        ? t("activity.primitive.transfer")
        : t("activity.primitive.adjustment");
}

function labelOf(transaction: Transaction): string {
  if (transaction.reverses) return t("activity.label.reverse");
  if (transaction.recoveryKind === "refund") return t("activity.label.refund");
  if (transaction.recoveryKind === "reimbursement") return t("activity.label.reimbursement");
  return primitiveLabel(transaction.primitive);
}

function reimbursementLabel(status: string): string {
  return status === "full"
    ? t("activity.reimbursement.full")
    : status === "partial"
      ? t("activity.reimbursement.partial")
      : t("activity.reimbursement.none");
}

function Row(props: {
  transaction: Transaction;
  selecting: boolean;
  selected: boolean;
  onPress: () => void;
}) {
  const route = () =>
    props.transaction.primitive === "transfer"
      ? `${props.transaction.accountName} → ${props.transaction.toAccountName}`
      : `${props.transaction.accountName}${props.transaction.categoryName ? ` · ${props.transaction.categoryName}` : ""}`;

  return (
    <View
      role="button"
      testID={`tx-${props.transaction.id}`}
      onPress={props.onPress}
      class="flex-row items-center gap-3 border-border px-4 py-3.5 active:opacity-70"
      classList={{ "bg-muted": props.selecting && props.selected }}
    >
      <If when={props.selecting}>
        <Text
          testID={`tx-check-${props.transaction.id}`}
          class="text-base text-foreground"
        >
          {props.selected ? "☑" : "☐"}
        </Text>
      </If>
      <View class="flex-1 gap-1">
        <Text class="text-sm font-medium text-foreground">{props.transaction.description}</Text>
        <Text class="text-xs text-muted-foreground">
          {props.transaction.reversedBy
            ? t("activity.row.metaReversed", {
                label: labelOf(props.transaction),
                route: route(),
                date: props.transaction.occurredOn,
              })
            : t("activity.row.meta", {
                label: labelOf(props.transaction),
                route: route(),
                date: props.transaction.occurredOn,
              })}
        </Text>
      </View>
      <Text class="text-sm font-semibold text-foreground">
        {money(props.transaction.amountMinor, props.transaction.scale, props.transaction.currency)}
      </Text>
    </View>
  );
}

function Detail(props: { transaction: Transaction }) {
  const transaction = props.transaction;
  const editable =
    (transaction.primitive === "expense" || transaction.primitive === "income") &&
    transaction.reversedBy === "" &&
    transaction.reverses === "";
  const amount = signal(decimalText(transaction.amountMinor, transaction.scale));
  const categoryId = signal(transaction.categoryId);
  const date = signal(transaction.occurredOn);
  const description = signal(transaction.description);
  const formError = signal<string | null>(null);
  const categories = () => shown().categories.filter((category) => category.kind === transaction.primitive);
  const category = () => categories().find((item) => item.id === categoryId()) ?? categories()[0];
  const original = () =>
    shown().transactions.find(
      (item) => item.id === (transaction.recovers || transaction.reverses),
    );
  const hasRecoveries = () =>
    transaction.primitive === "expense" &&
    transaction.refundedMinor + transaction.reimbursedMinor > 0;
  const canReverse = () =>
    transaction.reversedBy === "" && transaction.reverses === "" && !hasRecoveries();

  const context = () => {
    if (transaction.reversedBy) {
      return t("activity.context.reversed");
    }
    if (transaction.reverses) {
      return t("activity.context.reverseOffsets", {
        description: original()?.description ?? transaction.reverses,
      });
    }
    if (transaction.recoveryKind) {
      return transaction.recovers
        ? t("activity.context.linkedOriginal", {
            description: original()?.description ?? transaction.recovers,
          })
        : t("activity.context.unlinkedOriginal");
    }
    return t("activity.context.openingAdjustment");
  };

  const save = () => {
    const target = category();
    if (!target) {
      formError.set(t("activity.error.noCategory"));
      return;
    }
    const minor = parseMinor(amount(), transaction.scale);
    if (minor === null) {
      formError.set(t("activity.error.amountFormat"));
      return;
    }
    if (minor <= 0) {
      formError.set(t("activity.error.amountPositive"));
      return;
    }
    if (minor < transaction.refundedMinor + transaction.reimbursedMinor) {
      formError.set(t("activity.error.amountBelowRecovered"));
      return;
    }
    if (
      transaction.refundedMinor + transaction.reimbursedMinor > 0 &&
      target.id !== transaction.categoryId
    ) {
      formError.set(t("activity.error.categoryLocked"));
      return;
    }
    if (!validDate(date())) {
      formError.set(t("activity.error.dateFormat"));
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
          type: "update_transaction",
          transaction_id: transaction.id,
          amount_minor: minor,
          category_id: target.id,
          occurred_on: date(),
          description: description(),
        },
      }),
    );
    if (ok) {
      opened.set(null);
    } else {
      formError.set(t("activity.error.saveFailed"));
    }
  };

  const reverse = () => {
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: {
          type: "reverse_transaction",
          transaction_id: transaction.id,
          occurred_on: today(),
        },
      }),
    );
    if (ok) {
      opened.set(null);
    } else {
      formError.set(t("activity.error.reverseFailed"));
    }
  };

  return (
    <Scroll testID="tx-detail" class="flex-1">
      <View class="gap-5 p-5 pt-6">
        <View class="gap-3">
          <View
            role="button"
            testID="back-to-activity"
            onPress={() => opened.set(null)}
            class="self-start rounded-(--radius) border border-border bg-card px-3 py-1.5 active:opacity-70"
          >
            <Text class="text-sm text-foreground">{t("activity.detail.back")}</Text>
          </View>
          <View class="gap-1">
            <Text class="text-2xl font-semibold text-foreground">{t("activity.detail.title")}</Text>
            <Text class="text-sm text-muted-foreground">
              {t("activity.detail.subtitle", {
                label: labelOf(transaction),
                account: transaction.accountName,
              })}
            </Text>
          </View>
        </View>

        <If when={transaction.primitive === "expense"}>
          <Card class="gap-3">
            <View class="flex-row items-center justify-between">
              <Text class="text-sm text-muted-foreground">{t("activity.detail.reimbursementStatus")}</Text>
              <Text testID="reimbursement-status" class="text-sm font-medium text-foreground">
                {reimbursementLabel(transaction.reimbursementStatus)}
              </Text>
            </View>
            <View class="flex-row items-center justify-between">
              <Text class="text-sm text-muted-foreground">{t("activity.detail.refunded")}</Text>
              <Text class="text-sm text-foreground">
                {money(transaction.refundedMinor, transaction.scale, transaction.currency)}
              </Text>
            </View>
            <View class="flex-row items-center justify-between">
              <Text class="text-sm text-muted-foreground">{t("activity.detail.reimbursed")}</Text>
              <Text class="text-sm text-foreground">
                {money(transaction.reimbursedMinor, transaction.scale, transaction.currency)}
              </Text>
            </View>
            <View class="flex-row items-center justify-between">
              <Text class="text-sm text-muted-foreground">{t("activity.detail.unreimbursed")}</Text>
              <Text testID="unreimbursed" class="text-sm font-semibold text-foreground">
                {money(
                  transaction.amountMinor - transaction.reimbursedMinor,
                  transaction.scale,
                  transaction.currency,
                )}
              </Text>
            </View>
          </Card>
        </If>

        <If
          when={editable}
          else={
            <Card class="gap-2">
              <Text class="text-sm text-muted-foreground">{context()}</Text>
              <Text class="text-base font-semibold text-foreground">
                {money(transaction.amountMinor, transaction.scale, transaction.currency)}
              </Text>
              <If when={transaction.primitive === "transfer"}>
                <Text class="text-sm text-foreground">
                  {`${transaction.accountName} → ${transaction.toAccountName}`}
                </Text>
                <If when={transaction.toCurrency !== transaction.currency}>
                  <Text testID="transfer-to-amount" class="text-sm text-foreground">
                    {t("activity.detail.received", {
                      amount: money(
                        transaction.toAmountMinor,
                        transaction.toScale,
                        transaction.toCurrency,
                      ),
                    })}
                  </Text>
                </If>
              </If>
              <Text class="text-sm text-foreground">{transaction.occurredOn}</Text>
              <Text class="text-sm text-muted-foreground">{transaction.description}</Text>
              <If when={transaction.reversedBy !== ""}>
                <Text testID="tx-reversed" class="text-sm text-down">
                  {t("activity.detail.reversed")}
                </Text>
              </If>
            </Card>
          }
        >
          <Card class="gap-4">
            <View class="flex-col gap-3 sm:flex-row">
              <View class="flex-1 gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">
                  {t("activity.field.amountWithCurrency", { currency: transaction.currency })}
                </Text>
                <Input
                  testID="edit-amount"
                  value={amount()}
                  keyboardType="decimal-pad"
                  onChange={(event) => amount.set(event.value)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
                />
              </View>
              <View class="flex-1 gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">{t("activity.field.date")}</Text>
                <Input
                  testID="edit-date"
                  value={date()}
                  onChange={(event) => date.set(event.value)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
                />
              </View>
            </View>

            <View class="gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("activity.field.category")}</Text>
              <View class="flex-row flex-wrap gap-2">
                <Each of={categories()} key={(item) => item.id}>
                  {(item) => (
                    <View
                      role="button"
                      testID={`edit-category-${item().id}`}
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

            <View class="gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("activity.field.description")}</Text>
              <Input
                testID="edit-description"
                value={description()}
                onChange={(event) => description.set(event.value)}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
              />
            </View>

            <If when={formError() !== null}>
              <Text class="text-xs text-down">{formError() ?? ""}</Text>
            </If>
            <Button label={t("activity.action.save")} testID="save-edit" onPress={save} />
          </Card>
        </If>

        <If when={canReverse()}>
          <Card class="gap-2">
            <Text class="text-xs text-muted-foreground">
              {t("activity.detail.reverseHint")}
            </Text>
            <Button
              label={t("activity.action.reverse")}
              testID="reverse-tx"
              variant="ghost"
              onPress={reverse}
            />
          </Card>
        </If>
        <If when={hasRecoveries() && transaction.reversedBy === ""}>
          <Text class="text-xs text-muted-foreground">
            {t("activity.detail.recoveriesHint")}
          </Text>
        </If>
      </View>
    </Scroll>
  );
}

function amountValue(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function HistoryList() {
  const resetPage = () => limit.set(PAGE);
  const filter = (): TransactionFilter => ({
    query: query(),
    kind: kindFilter(),
    accountId: accountFilter(),
    categoryId: categoryFilter(),
    from: fromFilter().trim(),
    to: toFilter().trim(),
    minAmount: amountValue(minFilter()),
    maxAmount: amountValue(maxFilter()),
  });
  const filtered = () => filterTransactions(shown().transactions, filter());
  const visible = () => filtered().slice(0, limit());
  const filteredActive = () =>
    Boolean(
      query().trim() ||
        kindFilter() !== "all" ||
        accountFilter() ||
        categoryFilter() ||
        fromFilter().trim() ||
        toFilter().trim() ||
        minFilter().trim() ||
        maxFilter().trim(),
    );
  const advancedFilterCount = () =>
    [
      kindFilter() !== "all",
      Boolean(accountFilter()),
      Boolean(categoryFilter()),
      Boolean(fromFilter().trim()),
      Boolean(toFilter().trim()),
      Boolean(minFilter().trim()),
      Boolean(maxFilter().trim()),
    ].filter(Boolean).length;
  const selectedRows = () => {
    const ids = new Set(selectedIds());
    return shown().transactions.filter((transaction) => ids.has(transaction.id));
  };
  const selectedKind = () => {
    const rows = selectedRows();
    if (rows.length === 0) return "";
    const kind = rows[0].primitive;
    return rows.every((transaction) => transaction.primitive === kind) ? kind : "";
  };
  const batchCategories = () =>
    shown().categories.filter((category) => category.kind === selectedKind());

  const clearFilters = () => {
    query.set("");
    kindFilter.set("all");
    accountFilter.set("");
    categoryFilter.set("");
    fromFilter.set("");
    toFilter.set("");
    minFilter.set("");
    maxFilter.set("");
    resetPage();
  };

  const toggleSelection = (id: string) => {
    if (selectedIds().includes(id)) {
      selectedIds.set(selectedIds().filter((value) => value !== id));
    } else {
      selectedIds.set([...selectedIds(), id]);
    }
    confirmingReverse.set(false);
  };

  const toggleSelecting = () => {
    selecting.set(!selecting());
    selectedIds.set([]);
    batchMessage.set(null);
    confirmingReverse.set(false);
  };

  const applyBatch = () => {
    const ids = selectedIds();
    if (ids.length === 0) {
      batchMessage.set(t("activity.batch.noSelectionEdit"));
      return;
    }
    const fields = {
      categoryId: batchCategory() || undefined,
      occurredOn: batchDate().trim() || undefined,
      description: batchDescription().trim() || undefined,
    };
    if (!fields.categoryId && !fields.occurredOn && !fields.description) {
      batchMessage.set(t("activity.batch.nothingToEdit"));
      return;
    }
    const failure = bulkUpdateTransactions(ids, fields);
    if (failure) {
      batchMessage.set(failure);
      return;
    }
    batchMessage.set(t("activity.batch.updated", { count: ids.length }));
    batchCategory.set("");
    batchDate.set("");
    batchDescription.set("");
    confirmingReverse.set(false);
  };

  const reverseBatch = () => {
    const ids = selectedIds();
    if (ids.length === 0) {
      batchMessage.set(t("activity.batch.noSelectionReverse"));
      return;
    }
    if (!confirmingReverse()) {
      confirmingReverse.set(true);
      batchMessage.set(t("activity.batch.confirmReverse", { count: ids.length }));
      return;
    }
    const failure = bulkReverseTransactions(ids);
    if (failure) {
      batchMessage.set(failure);
      confirmingReverse.set(false);
      return;
    }
    batchMessage.set(t("activity.batch.reversed", { count: ids.length }));
    selectedIds.set([]);
    confirmingReverse.set(false);
  };

  const kinds = [
    { id: "all", labelKey: "activity.kind.all" },
    { id: "expense", labelKey: "activity.primitive.expense" },
    { id: "income", labelKey: "activity.primitive.income" },
    { id: "transfer", labelKey: "activity.primitive.transfer" },
    { id: "trade", labelKey: "activity.kind.trade" },
    { id: "adjustment", labelKey: "activity.primitive.adjustment" },
  ];
  const accounts = shown().accounts.filter((account) => !account.archived);
  const categories = shown()
    .categories
    .filter((category) => kindFilter() === "all" || category.kind === kindFilter());

  return (
    <Scroll testID="activity-scroll" class="flex-1">
      <View class="gap-1 px-5 pt-6 pb-4">
        <Text class="text-2xl font-semibold text-foreground">{t("activity.title")}</Text>
        <Text testID="activity-count" class="text-sm text-muted-foreground">
          {filteredActive()
            ? t("activity.count.filtered", {
                filtered: filtered().length,
                total: shown().transactions.length,
              })
            : t("activity.count.total", { count: shown().transactions.length })}
        </Text>
      </View>
      <View class="gap-4 px-5 pb-8">
        <View class="gap-4 rounded-(--radius) border border-border bg-card p-4">
          <Input
            testID="filter-query"
            value={query()}
            placeholder={t("activity.filter.queryPlaceholder")}
            onChange={(event) => {
              query.set(event.value);
              resetPage();
            }}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
          />
          <View class="flex-row items-center justify-between gap-3">
            <Text class="flex-1 text-xs text-muted-foreground">
              {advancedFilterCount() > 0
                ? t("activity.filter.activeCount", { count: advancedFilterCount() })
                : t("activity.filter.hint")}
            </Text>
            <Button
              label={
                filtersOpen()
                  ? t("activity.filter.collapse")
                  : advancedFilterCount() > 0
                    ? t("activity.filter.showCount", { count: advancedFilterCount() })
                    : t("activity.filter.show")
              }
              testID="filter-toggle"
              variant="ghost"
              onPress={() => filtersOpen.set(!filtersOpen())}
            />
          </View>
          <If when={filtersOpen()}>
            <View class="gap-4">
              <View class="gap-2">
                <Text class="text-xs font-medium text-muted-foreground">{t("activity.filter.kind")}</Text>
            <View class="flex-row flex-wrap gap-2">
              <Each of={kinds} key={(item) => item.id}>
                {(item) => (
                  <Chip
                    label={t(item().labelKey)}
                    testID={`filter-kind-${item().id}`}
                    selected={kindFilter() === item().id}
                    onPress={() => {
                      kindFilter.set(item().id);
                      categoryFilter.set("");
                      resetPage();
                    }}
                  />
                )}
              </Each>
            </View>
          </View>
          <View class="flex-row gap-3">
            <View class="flex-1 gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("activity.filter.from")}</Text>
              <Input
                testID="filter-from"
                value={fromFilter()}
                placeholder="2026-12-01"
                onChange={(event) => {
                  fromFilter.set(event.value);
                  resetPage();
                }}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground"
              />
            </View>
            <View class="flex-1 gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("activity.filter.to")}</Text>
              <Input
                testID="filter-to"
                value={toFilter()}
                placeholder="2026-12-31"
                onChange={(event) => {
                  toFilter.set(event.value);
                  resetPage();
                }}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground"
              />
            </View>
          </View>
          <View class="gap-2">
            <Text class="text-xs font-medium text-muted-foreground">{t("activity.filter.account")}</Text>
            <View class="flex-row flex-wrap gap-2">
              <Chip
                label={t("activity.filter.allAccounts")}
                testID="filter-account-all"
                selected={accountFilter() === ""}
                onPress={() => {
                  accountFilter.set("");
                  resetPage();
                }}
              />
              <Each of={accounts} key={(account) => account.id}>
                {(account) => (
                  <Chip
                    label={account().name}
                    testID={`filter-account-${account().id}`}
                    selected={accountFilter() === account().id}
                    onPress={() => {
                      accountFilter.set(accountFilter() === account().id ? "" : account().id);
                      resetPage();
                    }}
                  />
                )}
              </Each>
            </View>
          </View>
          <View class="gap-2">
            <Text class="text-xs font-medium text-muted-foreground">{t("activity.field.category")}</Text>
            <View class="flex-row flex-wrap gap-2">
              <Chip
                label={t("activity.filter.allCategories")}
                testID="filter-category-all"
                selected={categoryFilter() === ""}
                onPress={() => {
                  categoryFilter.set("");
                  resetPage();
                }}
              />
              <Each of={categories} key={(category) => category.id}>
                {(category) => (
                  <Chip
                    label={category().name}
                    testID={`filter-category-${category().id}`}
                    selected={categoryFilter() === category().id}
                    onPress={() => {
                      categoryFilter.set(
                        categoryFilter() === category().id ? "" : category().id,
                      );
                      resetPage();
                    }}
                  />
                )}
              </Each>
            </View>
          </View>
          <View class="flex-row gap-3">
            <View class="flex-1 gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("activity.filter.min")}</Text>
              <Input
                testID="filter-min"
                value={minFilter()}
                keyboardType="decimal-pad"
                onChange={(event) => {
                  minFilter.set(event.value);
                  resetPage();
                }}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground"
              />
            </View>
            <View class="flex-1 gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("activity.filter.max")}</Text>
              <Input
                testID="filter-max"
                value={maxFilter()}
                keyboardType="decimal-pad"
                onChange={(event) => {
                  maxFilter.set(event.value);
                  resetPage();
                }}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground"
              />
            </View>
          </View>
              <Button
                label={t("activity.filter.clear")}
                testID="filter-clear"
                variant="ghost"
                onPress={clearFilters}
              />
            </View>
          </If>
        </View>

        <View class="flex-row items-center justify-between gap-3">
          <Text class="flex-1 text-sm text-muted-foreground">
            {selecting()
              ? t("activity.batch.selected", { count: selectedIds().length })
              : t("activity.batch.hint")}
          </Text>
          <Button
            label={selecting() ? t("activity.batch.exitSelect") : t("activity.action.batchSelect")}
            testID="batch-toggle"
            variant="ghost"
            onPress={toggleSelecting}
          />
        </View>

        <If when={selecting()}>
          <View class="gap-4 rounded-(--radius) border border-primary bg-card p-4">
            <Text class="text-base font-semibold text-foreground">{t("activity.batch.title")}</Text>
            <Text testID="batch-count" class="text-sm text-muted-foreground">
              {t("activity.batch.selected", { count: selectedIds().length })}
            </Text>
            <Button
              label={t("activity.batch.selectAll")}
              testID="batch-select-all"
              variant="ghost"
              onPress={() =>
                selectedIds.set([
                  ...new Set([...selectedIds(), ...visible().map((row) => row.id)]),
                ])
              }
            />
            <If
              when={
                selectedIds().length > 0 &&
                selectedKind() !== "expense" &&
                selectedKind() !== "income"
              }
            >
              <Text class="text-xs text-muted-foreground">
                {t("activity.batch.editScopeHint")}
              </Text>
            </If>
            <If when={selectedKind() === "expense" || selectedKind() === "income"}>
              <View class="gap-2">
                <Text class="text-xs font-medium text-muted-foreground">{t("activity.batch.category")}</Text>
                <View class="flex-row flex-wrap gap-2">
                  <Each of={batchCategories()} key={(category) => category.id}>
                    {(category) => (
                      <Chip
                        label={category().name}
                        testID={`batch-category-${category().id}`}
                        selected={batchCategory() === category().id}
                        onPress={() =>
                          batchCategory.set(
                            batchCategory() === category().id ? "" : category().id,
                          )
                        }
                      />
                    )}
                  </Each>
                </View>
              </View>
            </If>
            <View class="flex-row gap-3">
              <View class="flex-1 gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">{t("activity.batch.date")}</Text>
                <Input
                  testID="batch-date"
                  value={batchDate()}
                  placeholder="2026-12-08"
                  onChange={(event) => batchDate.set(event.value)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground"
                />
              </View>
              <View class="flex-1 gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">{t("activity.batch.description")}</Text>
                <Input
                  testID="batch-desc"
                  value={batchDescription()}
                  onChange={(event) => batchDescription.set(event.value)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground"
                />
              </View>
            </View>
            <Button label={t("activity.batch.apply")} testID="batch-apply" onPress={applyBatch} />
            <If when={confirmingReverse()}>
              <Button
                label={t("activity.batch.confirmReverseButton", {
                  count: selectedIds().length,
                })}
                testID="batch-reverse-confirm"
                onPress={reverseBatch}
              />
            </If>
            <If when={!confirmingReverse()}>
              <Button
                label={t("activity.batch.reverseSelected")}
                testID="batch-reverse"
                variant="ghost"
                onPress={reverseBatch}
              />
            </If>
            <Button
              label={t("activity.batch.clearSelection")}
              testID="batch-cancel"
              variant="quiet"
              onPress={() => {
                selectedIds.set([]);
                confirmingReverse.set(false);
              }}
            />
            <If when={batchMessage() !== null}>
              <Text testID="batch-message" class="text-xs text-foreground">
                {batchMessage() ?? ""}
              </Text>
            </If>
          </View>
        </If>

        <View class="rounded-(--radius) border border-border bg-card">
          <If when={filtered().length === 0}>
            <View class="px-4 py-8">
              <Text class="text-sm text-muted-foreground">
                {shown().transactions.length === 0
                  ? t("activity.empty.none")
                  : t("activity.empty.filtered")}
              </Text>
            </View>
          </If>
          <Each of={visible()} key={(transaction) => transaction.id}>
            {(transaction) => (
              <Row
                transaction={transaction()}
                selecting={selecting()}
                selected={selectedIds().includes(transaction().id)}
                onPress={() =>
                  selecting()
                    ? toggleSelection(transaction().id)
                    : opened.set(transaction())
                }
              />
            )}
          </Each>
        </View>

        <If when={filtered().length > visible().length}>
          <Button
            label={t("activity.action.loadMore", {
              count: filtered().length - visible().length,
            })}
            testID="activity-more"
            variant="ghost"
            onPress={() => limit.set(limit() + PAGE)}
          />
        </If>

      </View>
    </Scroll>
  );
}

export function Activity() {
  return (
    <View class="flex-1">
      <If when={opened()} else={<HistoryList />}>
        {(transaction) => <Detail transaction={transaction()} />}
      </If>
    </View>
  );
}
