// Expenses waiting for reimbursement, and the sheet that records the money
// received for one, several or an event's. What arrives can differ from what
// was paid in amount, account and currency, so all three are confirmed: one
// total, which is then shared out over the expenses.

import { signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Account, Transaction } from "wealth-native";
import { convertCode } from "../accounts/accountCurrencies";
import { applyPayload, canWrite, decimalText, error, money, parseMinor, shown } from "../data/state";
import { Icon } from "../ui/icons";
import { accountLabel } from "../accounts/noAccount";
import { AccountPicker, AppSwitch, CurrencyPicker, DateTimeField, nowMinute, splitDateTime } from "../ui/pickers";
import { Button, Chip } from "../ui/ui";

/** What neither a refund nor a reimbursement has brought back yet. */
export function openMinor(expense: Transaction): number {
  return Math.max(0, expense.amountMinor - expense.refundedMinor - expense.reimbursedMinor);
}

export function canReimburse(transaction: Transaction): boolean {
  return transaction.primitive === "expense" && transaction.reversedBy === "" && openMinor(transaction) > 0;
}

/** Marked to be reimbursed, with money still to come. */
export function awaitsReimbursement(transaction: Transaction): boolean {
  return transaction.reimbursable && canReimburse(transaction);
}

export function awaited(): Transaction[] {
  return shown().transactions.filter(awaitsReimbursement);
}

/** The open amounts, one sum per currency: `¥120.00 + $30.00`. */
export function openTotal(rows: Transaction[]): string {
  const sums = new Map<string, { minor: number; scale: number }>();
  for (const row of rows) {
    const sum = sums.get(row.currency) ?? { minor: 0, scale: row.scale };
    sums.set(row.currency, { ...sum, minor: sum.minor + openMinor(row) });
  }
  return [...sums].map(([code, sum]) => money(sum.minor, sum.scale, code)).join(" + ");
}

export type ReimbursementState = "awaiting" | "partial" | "done" | "failed" | "";

/** How an expense's reimbursement went; empty for one that never had any. */
export function reimbursementState(expense: Transaction): ReimbursementState {
  if (expense.primitive !== "expense" || expense.reversedBy !== "") return "";
  if (awaitsReimbursement(expense)) return "awaiting";
  if (expense.reimbursedMinor > 0) return openMinor(expense) > 0 ? "partial" : "done";
  return expense.reimbursementClosed && openMinor(expense) > 0 ? "failed" : "";
}

/** The state in words; what is awaited of a partly paid expense says how much. */
export function reimbursementLabel(expense: Transaction): string {
  const state = reimbursementState(expense);
  if (state === "awaiting" && openMinor(expense) < expense.amountMinor) {
    return t("reimburse.state.awaitingRest", { amount: money(openMinor(expense), expense.scale, expense.currency) });
  }
  return t(`reimburse.state.${state || "none"}`);
}

/** The state beside an expense wherever it is listed; nothing without one. */
export function ReimbursementTag(props: { expense: Transaction }) {
  const state = () => reimbursementState(props.expense);
  return (
    <If when={state() !== ""}>
      <View
        testID={`tx-reimbursement-${props.expense.id}`}
        class="flex-row items-center rounded-full border px-1.5"
        classList={{
          "border-primary bg-primary": state() === "awaiting",
          "border-up": state() === "done" || state() === "partial",
          "border-down": state() === "failed",
        }}
      >
        <Text
          class="text-xs"
          classList={{
            "text-primary-foreground": state() === "awaiting",
            "text-up": state() === "done" || state() === "partial",
            "text-down": state() === "failed",
          }}
        >
          {`${state() === "done" ? "✓ " : ""}${reimbursementLabel(props.expense)}`}
        </Text>
      </View>
    </If>
  );
}

/** The reimbursements that arrived as one payment with this one, itself
 * included; empty when it came alone. */
export function paymentOf(reimbursement: Transaction): Transaction[] {
  if (reimbursement.reimbursementId === "") return [];
  const rows = shown().transactions.filter((row) => row.reimbursementId === reimbursement.reimbursementId);
  return rows.length > 1 ? rows : [];
}

/** What a payment brought in, without what was reversed since. */
export function paymentTotal(rows: Transaction[]): string {
  const minor = rows.reduce((sum, row) => sum + (row.reversedBy ? 0 : row.amountMinor), 0);
  return money(minor, rows[0].scale, rows[0].currency);
}

/** An event's expenses that can still be reimbursed, marked or not. */
export function eventExpenses(eventId: string): Transaction[] {
  return shown().transactions.filter((row) => row.eventId === eventId && canReimburse(row) && !row.reimbursementClosed);
}

/** The expenses the sheet offers, or null while it is closed. */
export const reimbursing = signal<string[] | null>(null);
/** What the sheet offers: everything awaited (`""`), one event's expenses, or
 * null for the expenses it was opened with. */
const scope = signal<string | null>(null);
const skipped = signal<string[]>([]);
const accountId = signal("");
const currency = signal("");
/** The total typed, or null while it follows the chosen expenses. */
const typed = signal<string | null>(null);
const moreToCome = signal(false);
const when = signal(nowMinute());
const formError = signal<string | null>(null);

const accounts = () => shown().accounts.filter((account) => !account.archived);
const scaleOf = (code: string) => shown().currencies.find((item) => item.code === code)?.scale ?? shown().baseScale;

function offer(rows: Transaction[]) {
  // Of an event's expenses, those marked to be reimbursed; all when none is.
  const marked = rows.some(awaitsReimbursement);
  skipped.set(rows.filter((row) => marked && !awaitsReimbursement(row)).map((row) => row.id));
  typed.set(null);
  moreToCome.set(false);
  formError.set(null);
  reimbursing.set(rows.map((row) => row.id));
}

function pickAccount(account: Account | undefined, paid: string) {
  const codes = account?.currencies ?? [paid];
  const next = codes.includes(paid) ? paid : codes[0];
  if (next !== currency()) typed.set(null);
  currency.set(next);
  accountId.set(account?.id ?? "");
}

/** Opens the sheet. The account starts as the one the last reimbursement went
 * to, else the paying one; a credit card is never assumed to receive it. */
export function startReimbursement(rows: Transaction[], from: string | null = null): void {
  const last = shown().transactions.find((row) => row.recoveryKind === "reimbursement" && row.reversedBy === "");
  const paying = rows.every((row) => row.accountId === rows[0].accountId) ? rows[0].accountId : "";
  const find = (id: string | undefined) => accounts().find((account) => account.id === id);
  const payer = find(paying);
  pickAccount(find(last?.accountId) ?? (payer?.kind === "credit" ? undefined : payer), rows[0].currency);
  when.set(nowMinute());
  scope.set(from);
  // Last: it shows the sheet, which reads all of the above.
  offer(rows);
}

/** A shortage below this share of the open amount is put down to the rate. */
const RATE_TOLERANCE = 0.05;

/** Splits `total` in proportion to `weights`; the last part takes the rounding. */
function share(total: number, weights: number[]): number[] {
  const sum = weights.reduce((all, weight) => all + weight, 0);
  const parts = weights.map((weight) => Math.floor((total * weight) / sum));
  parts[parts.length - 1] += total - parts.reduce((all, part) => all + part, 0);
  return parts;
}

export function ReimburseForm(props: { onDone: () => void }) {
  const offered = () => {
    const ids = new Set(reimbursing() ?? []);
    return shown().transactions.filter((transaction) => ids.has(transaction.id));
  };
  const chosen = () => offered().filter((row) => !skipped().includes(row.id));
  const events = () => shown().events.filter((event) => !event.archived && eventExpenses(event.id).length > 0);
  const account = () => accounts().find((item) => item.id === accountId());
  const cash = (minor: number) => money(minor, scaleOf(currency()), currency());
  /** Each chosen expense's open amount in the received currency; null without a rate. */
  const expected = (): number[] | null => {
    const parts = chosen().map((row) =>
      row.currency === currency() ? openMinor(row) : convertCode(openMinor(row), row.currency, currency())?.minor,
    );
    return parts.every((part) => part !== undefined) ? (parts as number[]) : null;
  };
  const expectedTotal = () => expected()?.reduce((sum, part) => sum + part, 0) ?? null;
  const amountText = () => {
    const total = expectedTotal();
    return typed() ?? (total ? decimalText(total, scaleOf(currency())) : "");
  };
  const received = () => parseMinor(amountText(), scaleOf(currency())) ?? 0;
  /** How much less arrived than is open. In another currency that is an
   * estimate, so a small difference is the exchange rate's, not a shortage. */
  const short = () => {
    const open = expectedTotal();
    if (open === null || received() <= 0) return 0;
    const missing = Math.max(0, open - received());
    const exact = chosen().every((row) => row.currency === currency());
    return exact || missing > open * RATE_TOLERANCE ? missing : 0;
  };

  /** The part of the money received that goes to each chosen expense. */
  const parts = (): number[] | null => {
    const rows = chosen();
    const oneCurrency = rows.every((row) => row.currency === rows[0].currency);
    const weights = expected() ?? (oneCurrency ? rows.map(openMinor) : null);
    if (!weights) return null;
    if (short() === 0 || !moreToCome()) return share(received(), weights);
    // With more to come, the oldest expenses are settled first.
    let left = received();
    return weights.reduceRight<number[]>((done, open) => {
      const part = Math.min(left, open);
      left -= part;
      return [part, ...done];
    }, []);
  };

  /** How much of an expense in another currency `part` covers: all of it
   * unless less arrived than expected. */
  const covers = (row: Transaction, index: number, part: number) => {
    if (row.currency === currency()) return 0;
    const open = openMinor(row);
    const full = expected()?.[index] ?? 0;
    if (short() === 0 || part === 0 || part >= full) return open;
    return Math.min(open, Math.max(1, Math.round((open * part) / full)));
  };

  const markFailed = () => {
    const ids = chosen().map((row) => row.id);
    if (ids.length === 0) return formError.set(t("reimburse.error.none"));
    const rest = offered().filter((row) => !ids.includes(row.id));
    if (!applyPayload({ type: "close_reimbursements", transaction_ids: ids })) {
      return formError.set(error() ?? t("reimburse.error.failed"));
    }
    if (rest.length > 0) offer(rest);
    else props.onDone();
  };

  const save = () => {
    const rows = chosen();
    if (rows.length === 0) return formError.set(t("reimburse.error.none"));
    const split = received() > 0 ? parts() : [];
    if (!split) return formError.set(t("reimburse.error.rate"));
    const waiting = short() > 0 && moreToCome();
    if (split.length === 0 || (!waiting && split.some((part) => part <= 0))) return formError.set(t("reimburse.error.amount"));
    const moment = splitDateTime(when());
    if (!moment) return;
    const ok = applyPayload({
      type: "reimburse_expenses",
      account_id: accountId(),
      currency: currency(),
      occurred_on: moment.date,
      occurred_time: moment.time,
      close_rest: !waiting,
      items: rows.map((row, index) => ({
        expense_id: row.id,
        amount_minor: split[index],
        covers_minor: covers(row, index, split[index]),
        description: t("reimburse.description", { description: row.description }),
      })),
    });
    if (ok) props.onDone();
    else formError.set(error() ?? t("reimburse.error.failed"));
  };

  const pickScope = (id: string) => {
    scope.set(id);
    offer(id ? eventExpenses(id) : awaited());
  };

  return (
    <View testID="reimburse-form" class="gap-5">
      <If when={scope() !== null && events().length > 0}>
        <View class="flex-row flex-wrap gap-2">
          <If when={awaited().length > 0}>
            <Chip testID="reimburse-scope-all" label={t("reimburse.scopeAll")} selected={scope() === ""} onPress={() => pickScope("")} />
          </If>
          <Each of={events()} key={(event) => event.id}>
            {(event) => (
              <Chip
                testID={`reimburse-scope-${event().name}`}
                label={event().name}
                selected={scope() === event().id}
                onPress={() => pickScope(event().id)}
              />
            )}
          </Each>
        </View>
      </If>

      <View>
        <Each of={offered()} key={(row) => row.id}>
          {(row) => {
            const on = () => !skipped().includes(row().id);
            return (
              <View
                role="button"
                testID={`reimburse-row-${row().description}`}
                accessibilityState={{ checked: on() }}
                disabled={offered().length === 1}
                onPress={() => skipped.set(on() ? [...skipped(), row().id] : skipped().filter((id) => id !== row().id))}
                class="flex-row items-center gap-3 border-b border-border py-2.5 active:opacity-70"
                classList={{ "opacity-50": !on() }}
              >
                <If when={offered().length > 1}>
                  <View
                    class="h-5 w-5 items-center justify-center rounded-full border"
                    classList={{ "border-primary bg-primary": on(), "border-input": !on() }}
                  >
                    <If when={on()}>
                      <Icon size="sm" name="check" color={token("primary-foreground")} />
                    </If>
                  </View>
                </If>
                <View class="min-w-0 flex-1 gap-0.5">
                  <Text class="text-sm text-foreground">{row().description}</Text>
                  <Text class="text-xs text-muted-foreground">{`${accountLabel(row().accountId, row().accountName)} · ${row().occurredOn}`}</Text>
                </View>
                <Text class="text-sm text-foreground">{money(openMinor(row()), row().scale, row().currency)}</Text>
              </View>
            );
          }}
        </Each>
      </View>

      <View class="gap-2">
        <Text class="text-xs font-medium text-muted-foreground">{t("reimburse.received")}</Text>
        <Input
          testID="reimburse-amount"
          accessibilityLabel={t("reimburse.received")}
          value={amountText()}
          keyboardType="decimal-pad"
          onChange={(event) => typed.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-xl font-semibold text-foreground"
        />
        <View class="flex-row flex-wrap items-center gap-2">
          <AccountPicker
            testID="reimburse-account"
            label={t("reimburse.pickAccount")}
            accounts={accounts()}
            value={account()}
            onPick={(id) => pickAccount(accounts().find((item) => item.id === id), offered()[0].currency)}
          />
          <CurrencyPicker
            testID="reimburse-currency"
            value={currency()}
            choices={account()?.currencies ?? [currency()]}
            onPick={(code) => {
              currency.set(code);
              typed.set(null);
            }}
          />
          <DateTimeField
            testID="reimburse-date"
            value={when()}
            accessibilityLabel={t("reimburse.date")}
            onChange={(value) => when.set(value)}
            class="rounded-full border border-input py-1.5 pl-2.5 pr-3"
          />
        </View>
        <If when={short() > 0}>
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1 gap-0.5">
              <Text class="text-sm text-foreground">{t("reimburse.moreToCome", { amount: cash(short()) })}</Text>
              <Text class="text-xs text-muted-foreground">{t(moreToCome() ? "reimburse.restWaits" : "reimburse.restDropped")}</Text>
            </View>
            <AppSwitch
              testID="reimburse-more"
              label={t("reimburse.moreToCome", { amount: cash(short()) })}
              checked={moreToCome()}
              onChange={(next) => moreToCome.set(next)}
            />
          </View>
        </If>
      </View>

      <If when={formError() !== null}>
        <Text testID="reimburse-error" class="text-xs text-down">{formError() ?? ""}</Text>
      </If>
      <Button
        testID="reimburse-save"
        label={account() ? t("reimburse.confirm", { amount: cash(received()), account: account()!.name }) : t("reimburse.pickAccount")}
        disabled={!canWrite() || !account()}
        onPress={save}
      />
      <Button
        testID="reimburse-failed"
        variant="quiet"
        label={t("reimburse.markFailed", { count: chosen().length })}
        disabled={!canWrite() || chosen().length === 0}
        onPress={markFailed}
      />
    </View>
  );
}
