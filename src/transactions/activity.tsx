// The ledger list and one transaction's detail. Editing writes a command that
// rewrites the postings; refunds, reimbursements and reversals are their own
// transactions linked to the original, and deleting an entry reverses it and
// hides both, so every total is derived again, never patched in place.

import { Scroll, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Transaction } from "wealth-native";
import {
  applyPayload,
  apply,
  bulkReverseTransactions,
  canWrite,
  bulkUpdateTransactions,
  decimalText,
  money,
  nextCommandId,
  parseMinor,
  shown,
  today,
} from "../data/state";
import { EventPicker, liveEvents } from "./events";
import { PayeeSuggestions } from "./payees";
import {
  awaited,
  canReimburse,
  openMinor,
  openTotal,
  paymentOf,
  paymentTotal,
  ReimburseForm,
  reimbursing,
  ReimbursementTag,
  reimbursementLabel,
  reimbursementState,
  startReimbursement,
} from "./reimburse";
import {
  activeFilters,
  awaitingFilter,
  clearFilters,
  closeFilters,
  filtered,
  filterOnly,
  FilterPills,
  FilterSheet,
  filtersOpen,
  filtersTitle,
  leaveOptions,
  limit,
  listed,
  pickingOption,
  query,
  resetPage,
  showMore,
} from "./filters";
import { eventName, isDeleted, keptTransactions } from "./search";
import {
  AppSwitch,
  AttachmentTile,
  CategoryBadge,
  categoryPath,
  CategoryPicker,
  DateTimeField,
  splitDateTime,
} from "../ui/pickers";

/** Its day, and its time when it has one: `2026-12-07 09:30`. */
const occurredAt = (transaction: Transaction) =>
  transaction.occurredTime ? `${transaction.occurredOn} ${transaction.occurredTime}` : transaction.occurredOn;
import { positionQuantity } from "../investments/positions";
import { Icon } from "../ui/icons";
import { closeOverlays, recordOpen, tab } from "../shell/links";
import { startRefund } from "./record";
import { accountLabel } from "../accounts/noAccount";
import { Action, Button, Card, ConfirmDialog, layout, pad, WithSheet } from "../ui/ui";

export const opened = signal<Transaction | null>(null);
/** The details passed on the way to the open one, by its linked entries. */
const trail = signal<string[]>([]);

function openDetail(transaction: Transaction | null) {
  trail.set([]);
  opened.set(transaction);
}

/** Goes from the open detail to a linked entry; back returns. */
function followLink(transaction: Transaction) {
  const from = opened();
  if (from) trail.set([...trail(), from.id]);
  opened.set(transaction);
}

function backToLinked() {
  const id = trail()[trail().length - 1];
  trail.set(trail().slice(0, -1));
  opened.set(shown().transactions.find((item) => item.id === id) ?? null);
}
const batchEditOpen = signal(false);
const selecting = signal(false);
const selectedIds = signal<string[]>([]);
const batchCategory = signal("");
const batchDate = signal("");
const batchDescription = signal("");
const batchPayee = signal("");
const batchEvent = signal("");
const batchMessage = signal<string | null>(null);
const confirmingDelete = signal(false);

/** Opens the ledger on the entries of one payee or event, or on those waiting
 * for reimbursement. */
export function showEntries(filter: { payee?: string; eventId?: string; awaiting?: boolean }): void {
  filterOnly(filter);
  openDetail(null);
  recordOpen.set(false);
  closeOverlays();
  tab.set("activity");
}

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
  if (transaction.tradeSide) return t(transaction.tradeSide === "buy" ? "overview.investment.trade.buy" : "overview.investment.trade.sell");
  if (transaction.reverses) return t("activity.label.reverse");
  if (transaction.recoveryKind === "refund") return t("activity.label.refund");
  if (transaction.recoveryKind === "reimbursement") return t("activity.label.reimbursement");
  return primitiveLabel(transaction.primitive);
}

function signedAmount(transaction: Transaction): string {
  const value = money(transaction.amountMinor, transaction.scale, transaction.currency);
  if (transaction.primitive === "expense") return `-${value}`;
  return transaction.primitive === "income" || transaction.recoveryKind ? `+${value}` : value;
}

function Row(props: {
  transaction: Transaction;
  selecting: boolean;
  selected: boolean;
  onPress: () => void;
}) {
  const place = () =>
    props.transaction.primitive === "transfer"
      ? `${accountLabel(props.transaction.accountId, props.transaction.accountName)} → ${accountLabel(props.transaction.toAccountId, props.transaction.toAccountName)}`
      : `${accountLabel(props.transaction.accountId, props.transaction.accountName)}${props.transaction.categoryName ? ` · ${categoryPath(props.transaction.categoryId, props.transaction.categoryName)}` : ""}`;
  const route = () => {
    // A payee the note already names is not said twice.
    const payee = props.transaction.description.includes(props.transaction.payee) ? "" : props.transaction.payee;
    return [
      payee,
      place(),
      eventName(props.transaction.eventId),
      props.transaction.excludeFromIncomeExpense ? t("record.field.excludeFromIncomeExpense") : "",
      props.transaction.excludeFromBudget ? t("record.field.excludeFromBudget") : "",
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const reimbursed = () => reimbursementState(props.transaction) === "done";

  return (
    <View
      role="button"
      testID={`tx-${props.transaction.id}`}
      onPress={props.onPress}
      class="flex-row items-center gap-3 rounded-(--radius) py-2 active:opacity-70"
      classList={{ "bg-muted": props.selecting && props.selected, "opacity-50": isDeleted(props.transaction) }}
    >
      <If when={props.selecting}>
        <View
          testID={`tx-check-${props.transaction.id}`}
          class="h-5 w-5 rounded-full border"
          classList={{ "border-primary bg-primary": props.selected, "border-input": !props.selected }}
        />
      </If>
      <CategoryBadge
        id={props.transaction.categoryId}
        name={props.transaction.categoryName}
        primitive={props.transaction.primitive}
      />
      <View class="flex-1 gap-0.5">
        <View class="flex-row items-center gap-1.5">
          <Text class="text-sm text-foreground">{props.transaction.description}</Text>
          <ReimbursementTag expense={props.transaction} />
          <If when={props.transaction.attachments.length > 0}>
            <Icon size="sm" name="attach" color={token("muted-foreground")} />
          </If>
        </View>
        <Text class="text-xs text-muted-foreground">
          {props.transaction.reversedBy
            ? t("activity.row.metaDeleted", {
                label: labelOf(props.transaction),
                route: route(),
                date: occurredAt(props.transaction),
              })
            : t("activity.row.meta", {
                label: labelOf(props.transaction),
                route: route(),
                date: occurredAt(props.transaction),
              })}
        </Text>
      </View>
      <View class="items-end">
        <Text
          class="text-sm font-medium"
          // Money that all came back no longer reads as spent.
          classList={{ "line-through": reimbursed() }}
          style={{
            color: reimbursed()
              ? token("muted-foreground")
              : props.transaction.primitive === "expense"
                ? token("down")
                : props.transaction.primitive === "income" || props.transaction.recoveryKind
                  ? token("up")
                  : token("foreground"),
          }}
        >
          {signedAmount(props.transaction)}
        </Text>
        <If when={reimbursementState(props.transaction) === "partial"}>
          <Text class="text-xs text-muted-foreground">
            {t("activity.net", {
              amount: money(openMinor(props.transaction), props.transaction.scale, props.transaction.currency),
            })}
          </Text>
        </If>
        <If when={props.transaction.reversedBy === "" && paymentOf(props.transaction).length > 0}>
          <Text testID={`tx-payment-${props.transaction.id}`} class="text-xs text-muted-foreground">
            {t("reimburse.payment.total", { amount: paymentTotal(paymentOf(props.transaction)) })}
          </Text>
        </If>
      </View>
    </View>
  );
}

/** Rows under one heading per day, with that day's spending and income in the
 * book currency. Spending leaves out what was refunded or reimbursed, and both
 * leave out entries kept out of income and spending. */
export function TransactionDays(props: {
  transactions: Transaction[];
  selecting?: boolean;
  isSelected?: (id: string) => boolean;
  onPress?: (transaction: Transaction) => void;
}) {
  const days = () => {
    const groups: { day: string; rows: Transaction[]; expense: number; income: number }[] = [];
    for (const transaction of props.transactions) {
      let last = groups[groups.length - 1];
      if (!last || last.day !== transaction.occurredOn) {
        last = { day: transaction.occurredOn, rows: [], expense: 0, income: 0 };
        groups.push(last);
      }
      last.rows.push(transaction);
      if (transaction.currency !== shown().totals.currency || transaction.reversedBy) continue;
      if (transaction.excludeFromIncomeExpense) continue;
      if (transaction.primitive === "expense") last.expense += openMinor(transaction);
      if (transaction.primitive === "income") last.income += transaction.amountMinor;
    }
    return groups;
  };
  const total = (minor: number) => money(minor, shown().totals.scale, shown().totals.currency);
  // Outside the ledger screen a row opens its detail there.
  const open = (transaction: Transaction) => {
    if (props.onPress) return props.onPress(transaction);
    recordOpen.set(false);
    closeOverlays();
    tab.set("activity");
    openDetail(transaction);
  };
  return (
    <View class="gap-4">
      <Each of={days()} key={(group) => group.day}>
        {(group) => (
          <View class="gap-0.5">
            <View class="flex-row justify-between border-b border-border pb-1">
              <Text class="text-xs text-muted-foreground">{group().day}</Text>
              <Text class="text-xs text-muted-foreground">
                {[
                  group().expense ? t("activity.day.expense", { amount: total(group().expense) }) : "",
                  group().income ? t("activity.day.income", { amount: total(group().income) }) : "",
                ]
                  .filter(Boolean)
                  .join("  ")}
              </Text>
            </View>
            <Each of={group().rows} key={(transaction) => transaction.id}>
              {(transaction) => (
                <Row
                  transaction={transaction()}
                  selecting={props.selecting === true}
                  selected={props.isSelected?.(transaction().id) ?? false}
                  onPress={() => open(transaction())}
                />
              )}
            </Each>
          </View>
        )}
      </Each>
    </View>
  );
}

export function Detail(props: { transaction: Transaction }) {
  const transaction = props.transaction;
  const editable =
    (transaction.primitive === "expense" || transaction.primitive === "income") &&
    transaction.reversedBy === "" &&
    transaction.reverses === "";
  const amount = signal(decimalText(transaction.amountMinor, transaction.scale));
  const categoryId = signal(transaction.categoryId);
  const when = signal(occurredAt(transaction));
  const description = signal(transaction.description);
  const payee = signal(transaction.payee);
  const eventId = signal(transaction.eventId);
  const formError = signal<string | null>(null);
  const confirming = signal(false);
  const categories = () => shown().categories.filter((category) => category.kind === transaction.primitive);
  const category = () => categories().find((item) => item.id === categoryId()) ?? categories()[0];
  const original = () =>
    shown().transactions.find(
      (item) => item.id === (transaction.recovers || transaction.reverses),
    );
  /** What it recovers or reverses, and what recovers or reverses it. */
  const related = () =>
    (isDeleted(transaction) ? shown().transactions : keptTransactions()).filter(
      (item) =>
        item.recovers === transaction.id ||
        item.reverses === transaction.id ||
        item.id === transaction.recovers ||
        item.id === transaction.reverses,
    );
  const hasRecoveries = () =>
    transaction.primitive === "expense" &&
    transaction.refundedMinor + transaction.reimbursedMinor > 0;
  const canDelete = () =>
    canWrite() && transaction.reversedBy === "" && transaction.reverses === "" && !hasRecoveries();

  const context = () => {
    if (transaction.reversedBy) {
      return t("activity.context.deleted");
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
    if (minor !== transaction.amountMinor && minor < transaction.refundedMinor + transaction.reimbursedMinor) {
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
    const moment = splitDateTime(when());
    if (!moment) {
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
          occurred_on: moment.date,
          occurred_time: moment.time,
          description: description(),
          payee: payee().trim(),
          event_id: eventId(),
        },
      }),
    );
    if (ok) {
      openDetail(null);
    } else {
      formError.set(t("activity.error.saveFailed"));
    }
  };

  const scaleOf = (code: string) => shown().currencies.find((item) => item.code === code)?.scale ?? transaction.scale;
  /** The receipt's price and discount, each in its own currency, and what
   * was paid when that differs. */
  const priceRows = () => (
    <View class="gap-3">
      <If when={transaction.priceMinor > 0}>
        <View class="flex-row items-center justify-between">
          <Text class="text-sm text-muted-foreground">{t(transaction.primitive === "income" ? "activity.detail.originalAmount" : "activity.detail.price")}</Text>
          <Text testID="tx-price" class="text-sm text-foreground">
            {money(transaction.priceMinor, scaleOf(transaction.priceCurrency), transaction.priceCurrency)}
          </Text>
        </View>
      </If>
      <If when={transaction.discountMinor > 0}>
        <View class="flex-row items-center justify-between">
          <Text class="text-sm text-muted-foreground">{t("activity.detail.discount")}</Text>
          <Text testID="tx-discount" class="text-sm text-up">
            {money(transaction.discountMinor, scaleOf(transaction.discountCurrency), transaction.discountCurrency)}
          </Text>
        </View>
      </If>
      <If when={transaction.priceMinor > 0}>
        <View class="flex-row items-center justify-between">
          <Text class="text-sm text-muted-foreground">{t(transaction.primitive === "income" ? "activity.detail.receivedLabel" : "activity.detail.paid")}</Text>
          <Text testID="tx-paid" class="text-sm font-medium text-foreground">
            {money(transaction.amountMinor, transaction.scale, transaction.currency)}
          </Text>
        </View>
      </If>
    </View>
  );

  /** Writes the reversal that cancels the entry; lists then hide both. */
  const remove = () => {
    confirming.set(false);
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
      openDetail(null);
    } else {
      formError.set(t("activity.error.deleteFailed"));
    }
  };

  // The row as it is now: toggles below change it while the detail is open.
  const live = () => shown().transactions.find((item) => item.id === transaction.id) ?? transaction;
  const exclude = (flag: { exclude_from_income_expense: boolean } | { exclude_from_budget: boolean }) => {
    if (!applyPayload({ type: "update_transaction", transaction_id: transaction.id, ...flag })) {
      formError.set(t("activity.error.saveFailed"));
    }
  };
  // Only an expense with money still open can be refunded or reimbursed.
  const canRecover = () => canWrite() && canReimburse(transaction);
  return (
    <View testID="tx-detail" class="gap-5">
        <View class="flex-row items-center gap-3">
          <CategoryBadge id={transaction.categoryId} name={transaction.categoryName} primitive={transaction.primitive} />
          <View class="flex-1 gap-0.5">
            <Text class="text-base font-semibold text-foreground">{transaction.description || labelOf(transaction)}</Text>
            <Text class="text-sm text-muted-foreground">
              {t("activity.detail.subtitle", {
                label: labelOf(transaction),
                account: accountLabel(transaction.accountId, transaction.accountName),
              })}
            </Text>
          </View>
          <Text class="text-lg font-semibold text-foreground">{signedAmount(transaction)}</Text>
        </View>

        <If when={transaction.tradeSide}>
          <View class="gap-2">
            <View class="flex-row justify-between gap-2">
              <Text class="text-sm text-muted-foreground">{t("overview.investment.trade.quantity")}</Text>
              <Text class="text-sm text-foreground">{positionQuantity(transaction.securityQuantity)} {shown().instruments.find(i => i.id === transaction.instrumentId)?.ticker}</Text>
            </View>
            <If when={transaction.settlementId}>
              <View class="flex-row justify-between gap-2">
                <Text class="text-sm text-muted-foreground">{t("portfolio.settle")}</Text>
                <Text class="text-sm text-foreground">{positionQuantity(transaction.settlementQuantity)} {shown().instruments.find(i => i.id === transaction.settlementId)?.ticker}</Text>
              </View>
            </If>
            <If when={transaction.tradeFeeMinor > 0}>
              <View class="flex-row justify-between gap-2">
                <Text class="text-sm text-muted-foreground">{t("portfolio.fees")}</Text>
                <Text class="text-sm text-foreground">{money(transaction.tradeFeeMinor, transaction.scale, transaction.currency)}</Text>
              </View>
            </If>
          </View>
        </If>
        <If when={canRecover()}>
          <View class="flex-row gap-2">
            <Action
              testID="start-refund"
              icon="fx"
              label={t("activity.action.refund")}
              onPress={() => {
                openDetail(null);
                startRefund(transaction);
              }}
            />
            <Action
              testID="start-reimbursement"
              icon="fee"
              label={t("activity.action.reimburse")}
              onPress={() => {
                openDetail(null);
                startReimbursement([transaction]);
              }}
            />
          </View>
        </If>

        <If when={transaction.attachments.length > 0}>
          <View testID="tx-attachments" class="flex-row flex-wrap gap-2">
            <Each of={transaction.attachments} key={(item) => item.file}>
              {(item) => <AttachmentTile attachment={item()} size={72} />}
            </Each>
          </View>
        </If>

        <If when={transaction.primitive !== "expense" && (transaction.priceMinor > 0 || transaction.discountMinor > 0)}>
          <Card class="gap-3">{priceRows()}</Card>
        </If>
        <If when={transaction.primitive === "expense"}>
          <Card class="gap-3">
            {priceRows()}
            {/* Nothing is left to await once all the money came back. */}
            <If when={openMinor(live()) > 0}>
              <View
                role="button"
                testID="tx-reimbursable"
                disabled={!canWrite() || transaction.reversedBy !== ""}
                onPress={() => {
                  if (!applyPayload({ type: "update_transaction", transaction_id: transaction.id, reimbursable: !live().reimbursable })) {
                    formError.set(t("activity.error.saveFailed"));
                  }
                }}
                class="flex-row items-center justify-between active:opacity-70"
              >
                <Text class="text-sm text-muted-foreground">{t("activity.detail.reimbursable")}</Text>
                <Text class="text-sm font-medium" classList={{ "text-primary": live().reimbursable, "text-muted-foreground": !live().reimbursable }}>
                  {t(live().reimbursable ? "activity.detail.reimbursableYes" : "activity.detail.reimbursableNo")}
                </Text>
              </View>
            </If>
            <View class="flex-row items-start justify-between gap-3">
              <Text class="text-sm text-muted-foreground">{t("activity.detail.reimbursementStatus")}</Text>
              <Text testID="reimbursement-status" class="min-w-0 flex-1 text-right text-sm font-medium text-foreground">
                {reimbursementLabel(live())}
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
                {money(openMinor(transaction), transaction.scale, transaction.currency)}
              </Text>
            </View>
          </Card>
        </If>

        <If when={editable && canWrite()}>
          <Card class="gap-3">
            <View class="flex-row items-center justify-between gap-3">
              <Text class="flex-1 text-sm text-foreground">{t("record.field.excludeFromIncomeExpense")}</Text>
              <AppSwitch
                testID="tx-exclude-income-expense"
                label={t("record.field.excludeFromIncomeExpense")}
                checked={live().excludeFromIncomeExpense}
                onChange={(next) => exclude({ exclude_from_income_expense: next })}
              />
            </View>
            <If when={transaction.primitive === "expense"}>
              <View class="flex-row items-center justify-between gap-3">
                <Text class="flex-1 text-sm text-foreground">{t("record.field.excludeFromBudget")}</Text>
                <AppSwitch
                  testID="tx-exclude-budget"
                  label={t("record.field.excludeFromBudget")}
                  checked={live().excludeFromBudget}
                  onChange={(next) => exclude({ exclude_from_budget: next })}
                />
              </View>
            </If>
          </Card>
        </If>

        <If when={related().length > 0}>
          <Card testID="tx-related" class="gap-1">
            <Text class="text-xs font-medium text-muted-foreground">{t("activity.related")}</Text>
            <Each of={related()} key={(item) => item.id}>
              {(item) => <Row transaction={item()} selecting={false} selected={false} onPress={() => followLink(item())} />}
            </Each>
          </Card>
        </If>

        <If when={paymentOf(transaction).length > 0}>
          <Card testID="tx-payment" class="gap-1">
            <View class="flex-row items-center justify-between gap-3 pb-1">
              <Text class="text-xs font-medium text-muted-foreground">
                {t("reimburse.payment.title", { count: paymentOf(transaction).length })}
              </Text>
              <Text testID="tx-payment-total" class="text-base font-semibold text-foreground">
                {paymentTotal(paymentOf(transaction))}
              </Text>
            </View>
            <Each of={paymentOf(transaction)} key={(item) => item.id}>
              {(item) => {
                const current = () => item().id === transaction.id;
                return (
                  <View
                    role="button"
                    testID={`payment-row-${item().id}`}
                    disabled={current()}
                    onPress={() => followLink(item())}
                    class="flex-row items-center gap-3 border-t border-border py-2.5 active:opacity-70"
                    classList={{ "opacity-50": item().reversedBy !== "" }}
                  >
                    <Text class="min-w-0 flex-1 text-sm text-foreground" classList={{ "font-semibold": current() }}>
                      {item().description}
                    </Text>
                    <If when={current()}>
                      <Text class="text-xs text-muted-foreground">{t("reimburse.payment.current")}</Text>
                    </If>
                    <If when={item().reversedBy !== ""}>
                      <Text class="text-xs text-muted-foreground">{t("activity.detail.deleted")}</Text>
                    </If>
                    <Text class="text-sm text-foreground" classList={{ "font-semibold": current() }}>
                      {signedAmount(item())}
                    </Text>
                  </View>
                );
              }}
            </Each>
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
                  {`${accountLabel(transaction.accountId, transaction.accountName)} → ${accountLabel(transaction.toAccountId, transaction.toAccountName)}`}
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
              <Text class="text-sm text-foreground">{occurredAt(transaction)}</Text>
              <Text class="text-sm text-muted-foreground">{transaction.description}</Text>
              <If when={transaction.reversedBy !== ""}>
                <Text testID="tx-deleted" class="text-sm text-down">
                  {t("activity.detail.deleted")}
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
                <DateTimeField
                  testID="edit-date"
                  value={when()}
                  accessibilityLabel={t("activity.field.date")}
                  onChange={(value) => when.set(value)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5"
                />
              </View>
            </View>

            <CategoryPicker
              testID="edit-category"
              categories={categories()}
              selected={category()?.id ?? ""}
              onPick={(id) => categoryId.set(id)}
            />

            <View class="gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("activity.field.description")}</Text>
              <Input
                testID="edit-description"
                value={description()}
                onChange={(event) => description.set(event.value)}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
              />
            </View>

            <View class="gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("activity.field.payee")}</Text>
              <Input
                testID="edit-payee"
                value={payee()}
                onChange={(event) => payee.set(event.value)}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
              />
              <PayeeSuggestions testID="edit-payee-pick" value={payee()} onPick={(name) => payee.set(name)} />
            </View>
            <If when={liveEvents(eventId()).length > 0}>
              <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">{t("activity.field.event")}</Text>
                <EventPicker testID="edit-event" value={eventId()} onPick={(id) => eventId.set(id)} />
              </View>
            </If>

            <If when={formError() !== null}>
              <Text class="text-xs text-down">{formError() ?? ""}</Text>
            </If>
            <Button label={t("activity.action.save")} testID="save-edit" onPress={save} />
          </Card>
        </If>

        <If when={canDelete()}>
          <Card class="gap-2">
            <If when={!editable && formError() !== null}>
              <Text class="text-xs text-down">{formError() ?? ""}</Text>
            </If>
            <Button
              label={t(transaction.settlementId ? "portfolio.delete" : "activity.action.delete")}
              testID="delete-tx"
              variant="ghost"
              onPress={() => confirming.set(true)}
            />
          </Card>
          <ConfirmDialog
            open={confirming()}
            title={t("activity.delete.title", { count: 1 })}
            message={t(transaction.settlementId ? "activity.delete.tradeMessage" : "activity.delete.message")}
            confirmLabel={t("activity.delete.confirm")}
            onConfirm={remove}
            onCancel={() => confirming.set(false)}
          />
        </If>
        <If when={hasRecoveries() && transaction.reversedBy === ""}>
          <Text class="text-xs text-muted-foreground">
            {t("activity.detail.recoveriesHint")}
          </Text>
        </If>
    </View>
  );
}

function HistoryList() {
  const visible = () => filtered().slice(0, limit());
  const filteredActive = () =>
    Boolean(query().trim() || awaitingFilter() || activeFilters().some((filter) => filter.id !== "deleted"));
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

  const toggleSelection = (id: string) => {
    if (selectedIds().includes(id)) {
      selectedIds.set(selectedIds().filter((value) => value !== id));
    } else {
      selectedIds.set([...selectedIds(), id]);
    }
  };

  const toggleSelecting = () => {
    selecting.set(!selecting());
    selectedIds.set([]);
    batchMessage.set(null);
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
      payee: batchPayee().trim() || undefined,
      eventId: batchEvent() || undefined,
    };
    if (Object.values(fields).every((value) => value === undefined)) {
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
    batchPayee.set("");
    batchEvent.set("");
  };

  const deleteBatch = () => {
    confirmingDelete.set(false);
    const ids = selectedIds();
    const failure = bulkReverseTransactions(ids);
    if (failure) {
      batchMessage.set(failure);
      return;
    }
    batchMessage.set(t("activity.batch.deleted", { count: ids.length }));
    selectedIds.set([]);
  };

  /** Opens the sheet for the selected expenses. */
  const reimburseBatch = () => {
    const rows = selectedRows();
    if (rows.length === 0 || !rows.every(canReimburse)) {
      batchMessage.set(t("reimburse.notEligible"));
      return;
    }
    batchMessage.set(null);
    openDetail(null);
    closeFilters();
    batchEditOpen.set(false);
    startReimbursement(rows);
  };

  const batchFields = () => (
    <View class="gap-4">
      <Text testID="batch-count" class="text-sm text-muted-foreground">
        {t("activity.batch.selected", { count: selectedIds().length })}
      </Text>
      <If when={selectedIds().length > 0 && selectedKind() !== "expense" && selectedKind() !== "income"}>
        <Text class="text-xs text-muted-foreground">{t("activity.batch.editScopeHint")}</Text>
      </If>
      <If when={selectedKind() === "expense" || selectedKind() === "income"}>
        <View class="gap-2">
          <Text class="text-xs font-medium text-muted-foreground">{t("activity.batch.category")}</Text>
          <CategoryPicker
            testID="batch-category"
            categories={batchCategories()}
            selected={batchCategory()}
            onPick={(id) => batchCategory.set(batchCategory() === id ? "" : id)}
          />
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
      <If when={selectedKind() === "expense" || selectedKind() === "income"}>
        <View class="gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">{t("activity.field.payee")}</Text>
          <Input
            testID="batch-payee"
            value={batchPayee()}
            onChange={(event) => batchPayee.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground"
          />
          <PayeeSuggestions testID="batch-payee-pick" value={batchPayee()} onPick={(name) => batchPayee.set(name)} />
        </View>
        <If when={liveEvents().length > 0}>
          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">{t("activity.field.event")}</Text>
            <EventPicker testID="batch-event" value={batchEvent()} onPick={(id) => batchEvent.set(id)} />
          </View>
        </If>
      </If>
      <Button label={t("activity.batch.apply")} testID="batch-apply" onPress={applyBatch} />
      <If when={batchMessage() !== null}>
        <Text class="text-xs text-foreground">{batchMessage() ?? ""}</Text>
      </If>
    </View>
  );

  const sheetTitle = () =>
    reimbursing()
      ? t("reimburse.title")
      : opened()
        ? t("activity.sheet.detail")
        : batchEditOpen() && selecting()
          ? t("activity.batch.title")
          : filtersOpen()
            ? filtersTitle()
            : null;

  return (
    <WithSheet
      title={sheetTitle()}
      // A row's detail is gone into; filters and batch edits are tasks.
      entrance={opened() ? "side" : "up"}
      canBack={opened() ? trail().length > 0 : filtersOpen() && pickingOption()}
      onBack={() => (opened() ? backToLinked() : leaveOptions())}
      onClose={() => {
        openDetail(null);
        closeFilters();
        batchEditOpen.set(false);
        reimbursing.set(null);
      }}
      sheet={() => (
        <If
          when={reimbursing() === null}
          else={
            <ReimburseForm
              onDone={() => {
                reimbursing.set(null);
                if (selecting()) toggleSelecting();
              }}
            />
          }
        >
          <If when={opened()} else={batchEditOpen() && selecting() ? batchFields() : <FilterSheet />}>
            {/* Keyed: a linked entry gets a detail of its own. */}
            {(transaction) => (
              <Each of={[transaction()]} key={(item) => item.id}>
                {(item) => <Detail transaction={item()} />}
              </Each>
            )}
          </If>
        </If>
      )}
    >
      <View class="flex-1">
        <Scroll testID="activity-scroll" class="flex-1">
          <View class={`gap-5 ${pad()}`}>
            <View class="flex-row items-end justify-between gap-3">
              <Text class="text-xl font-semibold text-foreground">{t("activity.title")}</Text>
              <Text testID="activity-count" class="text-xs text-muted-foreground">
                {filteredActive()
                  ? t("activity.count.filtered", { filtered: filtered().length, total: listed().length })
                  : t("activity.count.total", { count: listed().length })}
              </Text>
            </View>
            <View class="flex-row items-center gap-2">
              <Input
                testID="filter-query"
                value={query()}
                placeholder={t("activity.filter.queryPlaceholder")}
                onChange={(event) => {
                  query.set(event.value);
                  resetPage();
                }}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
              <Action
                testID="filter-toggle"
                icon="filter"
                active={filtersOpen()}
                label={
                  activeFilters().length > 0
                    ? t("activity.filter.showCount", { count: activeFilters().length })
                    : t("activity.filter.show")
                }
                onPress={() => {
                  openDetail(null);
                  batchEditOpen.set(false);
                  if (filtersOpen()) closeFilters();
                  else filtersOpen.set(true);
                }}
              />
              <Action
                testID="batch-toggle"
                icon="check"
                active={selecting()}
                label={selecting() ? t("activity.batch.exitSelect") : t("activity.action.batchSelect")}
                onPress={() => {
                  batchEditOpen.set(false);
                  toggleSelecting();
                }}
              />
            </View>
            <FilterPills />
            <If when={awaitingFilter() || awaited().length > 0}>
              <View class="flex-row flex-wrap items-center gap-2 rounded-(--radius) border border-border bg-card px-4 py-3">
                <View class="min-w-48 flex-1 flex-row items-center gap-2">
                  <Icon size="sm" name="reimburse" color={token("primary")} />
                  <Text testID="awaiting-summary" class="flex-1 text-sm text-foreground">
                    {awaited().length > 0
                      ? t("reimburse.pending", { count: awaited().length, amount: openTotal(awaited()) })
                      : t("reimburse.none")}
                  </Text>
                </View>
                <If when={awaited().length > 0 && canWrite()}>
                  <Action
                    testID="awaiting-reimburse"
                    label={t("reimburse.action")}
                    onPress={() => startReimbursement(awaited(), "")}
                  />
                </If>
                <Action
                  testID="awaiting-toggle"
                  label={t(awaitingFilter() ? "reimburse.showAll" : "reimburse.view")}
                  onPress={() => {
                    const next = !awaitingFilter();
                    clearFilters();
                    awaitingFilter.set(next);
                  }}
                />
              </View>
            </If>
            <If when={filtered().length === 0}>
              <Text class="py-8 text-center text-sm text-muted-foreground">
                {listed().length === 0 ? t("activity.empty.none") : t("activity.empty.filtered")}
              </Text>
            </If>
            <TransactionDays
              transactions={visible()}
              selecting={selecting()}
              isSelected={(id) => selectedIds().includes(id)}
              onPress={(transaction) => {
                if (selecting()) return toggleSelection(transaction.id);
                closeFilters();
                batchEditOpen.set(false);
                openDetail(transaction);
              }}
            />
            <If when={filtered().length > visible().length}>
              <Button
                label={t("activity.action.loadMore", { count: filtered().length - visible().length })}
                testID="activity-more"
                variant="ghost"
                onPress={showMore}
              />
            </If>
          </View>
        </Scroll>
        <If when={selecting()}>
          {/* On phones its buttons sit above the floating tab bar. */}
          <View class="gap-2 border-t border-border bg-card px-5 py-3" classList={{ "pb-28": layout() === "compact" }}>
            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="text-sm text-foreground" classList={{ "w-full": layout() === "compact", "flex-1": layout() !== "compact" }}>
                {t("activity.batch.selected", { count: selectedIds().length })}
              </Text>
              <Action
                testID="batch-select-all"
                label={t("activity.batch.selectAll")}
                onPress={() => selectedIds.set([...new Set([...selectedIds(), ...visible().map((row) => row.id)])])}
              />
              <Action testID="batch-reimburse" label={t("reimburse.action")} onPress={reimburseBatch} />
              <Action
                testID="batch-edit"
                label={t("activity.batch.edit")}
                active={batchEditOpen()}
                onPress={() => {
                  openDetail(null);
                  closeFilters();
                  batchEditOpen.set(!batchEditOpen());
                }}
              />
              <Action
                testID="batch-delete"
                label={t("activity.batch.deleteSelected")}
                onPress={() => {
                  if (selectedIds().length === 0) batchMessage.set(t("activity.batch.noSelectionDelete"));
                  else confirmingDelete.set(true);
                }}
              />
              <Action
                testID="batch-cancel"
                label={t("activity.batch.clearSelection")}
                onPress={() => selectedIds.set([])}
              />
            </View>
            <ConfirmDialog
              open={confirmingDelete()}
              title={t("activity.delete.title", { count: selectedIds().length })}
              message={t("activity.delete.message")}
              confirmLabel={t("activity.delete.confirm")}
              onConfirm={deleteBatch}
              onCancel={() => confirmingDelete.set(false)}
            />
            <If when={batchMessage() !== null}>
              <Text testID="batch-message" class="text-xs text-foreground">{batchMessage() ?? ""}</Text>
            </If>
          </View>
        </If>
      </View>
    </WithSheet>
  );
}

export function Activity() {
  return <HistoryList />;
}
