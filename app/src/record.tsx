// The capture screen: an expense, income, transfer, refund or reimbursement.
// It builds the same signed command envelope every write uses; the ledger turns
// an expense or income into two balanced postings, a transfer into an
// account-only pair, and a refund or reimbursement into an account credit plus
// a debit of the original expense's category (never income).
//
// The amount comes first. With the app's keypad on, the details (account,
// date, note, discount, reimbursement, attachments) sit right above it.

import { Keyboard, Picker, Scroll, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { mkdir, writeFile } from "fs/promises";
import process from "process";
import type { Attachment, Transaction } from "wealth-native";
import {
  apply,
  canWrite,
  decimalText,
  money,
  nextCommandId,
  shown,
  today,
  validDate,
} from "./state";
import { Icon } from "./icons";
import {
  AccountPicker,
  AttachmentTile,
  CategoryPicker,
  CurrencyPicker,
  evaluateAmount,
  hasOperator,
  Keypad,
  keypadOn,
  setKeypad,
  typeKey,
} from "./pickers";
import { recordOpen } from "./links";
import { categoryWindow } from "./categories";
import { Button, Card, layout } from "./ui";

type EntryKind = "expense" | "income" | "transfer" | "refund" | "reimbursement";
type AmountKey = "amount" | "toAmount" | "discount";

const kind = signal<EntryKind>("expense");
const accountId = signal("");
const toAccountId = signal("");
const currency = signal("");
const toCurrency = signal("");
const toAmount = signal("");
const categoryId = signal("");
const recoversId = signal("");
const amount = signal("");
const discount = signal("");
const discountOn = signal(false);
const reimbursable = signal(false);
const attachments = signal<Attachment[]>([]);
const date = signal(today());
const description = signal("");
const formError = signal<string | null>(null);
const saved = signal(false);

/** Which amount the keypad types into; null: none (the keypad is hidden). */
const activeField = signal<AmountKey | null>("amount");
const AMOUNTS: Record<AmountKey, { (): string; set(value: string): void }> = { amount, toAmount, discount };

function pickKind(next: EntryKind) {
  kind.set(next);
  categoryId.set("");
  recoversId.set("");
  toCurrency.set("");
  toAmount.set("");
  discount.set("");
  discountOn.set(false);
  reimbursable.set(false);
  activeField.set("amount");
  saved.set(false);
}

/** Starts a refund or reimbursement of one expense: the account, currency
 * and the amount still open come from the expense. Only an expense's detail
 * calls this, so a recovery is always linked to what it recovers. */
export function startRecovery(next: "refund" | "reimbursement", expense: Transaction): void {
  pickKind(next);
  recoversId.set(expense.id);
  accountId.set(expense.accountId);
  currency.set(expense.currency);
  amount.set(
    decimalText(expense.amountMinor - expense.refundedMinor - expense.reimbursedMinor, expense.scale),
  );
  description.set("");
  formError.set(null);
  recordOpen.set(true);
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

/** Copies the files the user picks (any type: photos, PDFs, XML…) into the
 * data directory's `attachments/`, keeping their extensions. */
async function addAttachments(): Promise<void> {
  try {
    const picked = await Picker.pickFiles({ multiple: true });
    if (picked.length === 0) return;
    const dir = process.dataDir;
    if (dir === null) {
      formError.set(t("record.error.noAttachments"));
      return;
    }
    await mkdir(`${dir}/attachments`, { recursive: true });
    const added: Attachment[] = [];
    for (const [index, item] of picked.entries()) {
      if (!item.file) {
        formError.set(t("record.error.attachmentTooLarge", { name: item.name }));
        continue;
      }
      const extension = /\.([A-Za-z0-9]{1,10})$/.exec(item.name)?.[1]?.toLowerCase();
      const file = `attachments/${Date.now().toString(36)}-${index}${extension ? `.${extension}` : ""}`;
      await writeFile(`${dir}/${file}`, new Uint8Array(await item.file.arrayBuffer()));
      added.push({ name: (item.name || file).slice(0, 120), file });
    }
    attachments.set([...attachments(), ...added]);
  } catch (reason) {
    formError.set(String(reason));
  }
}

function KindButton(props: { value: EntryKind; label: string; icon: string }) {
  return (
    <View
      role="button"
      testID={`record-kind-${props.value}`}
      onPress={() => pickKind(props.value)}
      class="flex-1 flex-row items-center justify-center gap-1.5 rounded-full border px-2 py-2 active:opacity-70"
      classList={{
        "border-primary bg-muted": kind() === props.value,
        "border-input": kind() !== props.value,
      }}
    >
      <Icon size="sm" name={props.icon} color={kind() === props.value ? token("primary") : token("muted-foreground")} />
      <Text class="text-sm font-medium text-foreground">{props.label}</Text>
    </View>
  );
}

/** A small toggle or action in the details strip. */
function DetailChip(props: { icon: string; label: string; testID: string; active?: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      testID={props.testID}
      onPress={props.onPress}
      class="flex-row items-center gap-1.5 rounded-full border px-2.5 py-1.5 active:opacity-70"
      classList={{ "border-primary bg-muted": props.active === true, "border-input": !props.active }}
    >
      <Icon size="sm" name={props.icon} color={props.active ? token("primary") : token("muted-foreground")} />
      <Text class="text-sm text-foreground">{props.label}</Text>
    </View>
  );
}

/** An amount: typed on the app's keypad when it is on, else in a text field
 * (which also takes a sum such as `12+3`). */
function AmountField(props: { testID: string; field: AmountKey; label: string; small?: boolean }) {
  const value = () => AMOUNTS[props.field]();
  const size = props.small ? "text-lg" : "text-3xl";
  return (
    <If
      when={keypadOn()}
      else={
        <Input
          testID={props.testID}
          value={value()}
          placeholder="0.00"
          accessibilityLabel={props.label}
          keyboardType="decimal-pad"
          onChange={(event) => AMOUNTS[props.field].set(event.value)}
          class={`min-w-0 flex-1 bg-transparent py-1 font-semibold text-foreground ${size}`}
        />
      }
    >
      <View
        role="button"
        testID={props.testID}
        accessibilityLabel={props.label}
        onPress={() => {
          Keyboard.dismiss();
          activeField.set(props.field);
        }}
        class="min-w-0 flex-1 flex-row items-center py-1"
      >
        <Text
          class={`font-semibold ${size}`}
          classList={{ "text-foreground": value() !== "", "text-muted-foreground": value() === "" }}
        >
          {value() || "0.00"}
        </Text>
        <If when={activeField() === props.field}>
          <View class="ml-0.5 w-0.5 rounded-full bg-primary" style={{ height: props.small ? 18 : 28 }} />
        </If>
      </View>
    </If>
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
  const category = () =>
    categories().find((item) => item.id === categoryId()) ?? categories().find((item) => !item.archived);
  const isTransfer = () => kind() === "transfer";
  const isRecovery = () => kind() === "refund" || kind() === "reimbursement";
  const isExpense = () => kind() === "expense";
  const showKeypad = () => keypadOn() && activeField() !== null;
  const entryCurrency = () => currency() || account()?.primaryCurrency || shown().baseCurrency;
  const entryScale = () =>
    shown().currencies.find((item) => item.code === entryCurrency())?.scale ?? shown().baseScale;
  const transferCurrency = () => toCurrency() || entryCurrency();
  const transferScale = () =>
    shown().currencies.find((item) => item.code === transferCurrency())?.scale ?? shown().baseScale;
  const scaleOf = (field: AmountKey) => (field === "toAmount" ? transferScale() : entryScale());
  const hasBaseRate = (code: string) =>
    code === shown().baseCurrency ||
    shown().fxRates.some(
      (rate) =>
        (rate.fromCurrency === code && rate.toCurrency === shown().baseCurrency) ||
        (rate.fromCurrency === shown().baseCurrency && rate.toCurrency === code),
    );
  const recovers = () => shown().transactions.find((transaction) => transaction.id === recoversId());
  const canSave = () => {
    if (!account()) return false;
    if (isTransfer()) {
      const to = targetAccount();
      return to !== undefined && to.id !== account()?.id;
    }
    if (isRecovery()) return recovers() !== undefined;
    return category() !== undefined;
  };
  const priceMinor = () => evaluateAmount(amount(), entryScale());
  const discountMinor = () => (isExpense() && discountOn() ? evaluateAmount(discount(), entryScale()) ?? 0 : 0);

  const finish = () => {
    amount.set("");
    toAmount.set("");
    discount.set("");
    discountOn.set(false);
    reimbursable.set(false);
    attachments.set([]);
    description.set("");
    recoversId.set("");
    formError.set(null);
    saved.set(true);
    activeField.set("amount");
  };

  const send = (payload: object) =>
    apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload,
      }),
    );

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
    const price = priceMinor();
    if (price === null) {
      formError.set(t("record.error.amountFormat"));
      return;
    }
    const minor = price - discountMinor();
    if (price <= 0) {
      formError.set(t("record.error.amountPositive"));
      return;
    }
    if (minor <= 0) {
      formError.set(t("record.error.discountTooLarge"));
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
        const parsed = evaluateAmount(toAmount(), transferScale());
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
      const ok = send({
        type: "post_transfer",
        from_account_id: from.id,
        to_account_id: to.id,
        amount_minor: minor,
        currency: entryCurrency(),
        to_currency: targetCurrency,
        to_amount_minor: targetMinor,
        occurred_on: date(),
        description: description(),
      });
      if (ok) finish();
      else formError.set(t("record.error.saveTransferFailed"));
      return;
    }
    if (isRecovery()) {
      const original = recovers();
      if (original) {
        if (original.currency !== entryCurrency()) {
          formError.set(t("record.error.recoveryCurrency"));
          return;
        }
        const remaining = original.amountMinor - original.refundedMinor - original.reimbursedMinor;
        if (minor > remaining) {
          formError.set(t("record.error.recoveryOverRemaining"));
          return;
        }
      }
      const ok = send({
        type: kind() === "refund" ? "post_refund" : "post_reimbursement",
        account_id: from.id,
        expense_id: original?.id ?? "",
        amount_minor: minor,
        currency: entryCurrency(),
        occurred_on: date(),
        description: description(),
      });
      if (ok) {
        finish();
        kind.set("expense");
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
    const ok = send({
      type: isExpense() ? "post_expense" : "post_income",
      account_id: from.id,
      category_id: targetCategory.id,
      amount_minor: minor,
      currency: entryCurrency(),
      occurred_on: date(),
      description: description(),
      ...(isExpense() ? { discount_minor: discountMinor(), reimbursable: reimbursable() } : {}),
      attachments: attachments(),
    });
    if (ok) finish();
    else formError.set(t("record.error.saveEntryFailed"));
  };

  const saveLabel = () => {
    if (isTransfer()) return t("record.button.saveTransfer");
    if (kind() === "expense") return t("record.button.saveExpense");
    if (kind() === "income") return t("record.button.saveIncome");
    return t(kind() === "refund" ? "record.button.saveRefund" : "record.button.saveReimbursement");
  };

  /** The keypad's main key: works out a sum, else saves. */
  const keypadDone = () => {
    const field = activeField() ?? "amount";
    const text = AMOUNTS[field]();
    if (hasOperator(text)) {
      const minor = evaluateAmount(text, scaleOf(field));
      AMOUNTS[field].set(minor === null ? text : decimalText(minor, scaleOf(field)));
      return;
    }
    save();
  };

  const sum = (field: AmountKey) => {
    const text = AMOUNTS[field]();
    if (!hasOperator(text)) return null;
    const minor = evaluateAmount(text, scaleOf(field));
    return minor === null ? null : `= ${decimalText(minor, scaleOf(field))}`;
  };

  const amountCard = () => (
    <Card class="gap-2" style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
      <View class="flex-row items-center gap-3">
        <If
          when={isTransfer()}
          else={<CurrencyPicker testID="record-currency" value={entryCurrency()} onPick={(code) => currency.set(code)} />}
        >
          <CurrencyPicker testID="transfer-currency" value={entryCurrency()} onPick={(code) => currency.set(code)} />
        </If>
        <AmountField
          testID="record-amount"
          field="amount"
          label={
            isTransfer()
              ? t("record.field.transferAmount", { currency: entryCurrency() })
              : t("record.field.amount", { currency: entryCurrency() })
          }
        />
        <View
          role="button"
          testID="record-keypad-toggle"
          accessibilityLabel={t("categories.keypad.toggle")}
          onPress={() => {
            setKeypad(!keypadOn());
            activeField.set(keypadOn() ? "amount" : null);
            if (keypadOn()) Keyboard.dismiss();
          }}
          class="h-9 w-9 items-center justify-center rounded-full active:opacity-70"
          classList={{ "bg-muted": keypadOn() }}
        >
          <Icon name="keyboard" color={keypadOn() ? token("primary") : token("muted-foreground")} />
        </View>
      </View>
      <If when={sum("amount")}>
        <Text testID="record-sum" class="text-sm text-muted-foreground">{sum("amount") ?? ""}</Text>
      </If>
      <If when={isExpense() && discountOn()}>
        <View class="flex-row items-center gap-2 border-t border-border pt-2">
          <Icon size="sm" name="discount" color={token("up")} />
          <Text class="text-sm text-muted-foreground">{t("record.field.discount")}</Text>
          <AmountField testID="record-discount" field="discount" small label={t("record.field.discount")} />
          <Text testID="record-paid" class="text-sm text-muted-foreground">
            {t("record.field.paid", {
              amount: money(Math.max(0, (priceMinor() ?? 0) - discountMinor()), entryScale(), entryCurrency()),
            })}
          </Text>
        </View>
      </If>
      <If when={isTransfer()}>
        <View class="flex-row items-center gap-3 border-t border-border pt-2">
          <Text class="text-xs font-medium text-muted-foreground">{t("record.field.incomingCurrency")}</Text>
          <CurrencyPicker testID="transfer-to-currency" value={transferCurrency()} onPick={(code) => toCurrency.set(code)} />
          <If when={transferCurrency() !== entryCurrency()} else={<View class="flex-1" />}>
            <AmountField
              testID="record-to-amount"
              field="toAmount"
              small
              label={t("record.field.receivedAmount", { currency: transferCurrency() })}
            />
          </If>
        </View>
      </If>
    </Card>
  );

  /** Account, date, extras and note: above the keypad when it is on. */
  const details = () => (
    <View class="gap-2">
      {/* One scrolling row over the keypad, so the categories keep their room. */}
      <Scroll horizontal={keypadOn()} scrollbar={false}>
      <View class="flex-row items-center gap-2" classList={{ "flex-wrap": !keypadOn() }}>
        <If
          when={isTransfer()}
          else={
            <AccountPicker
              testID="record-account"
              label={t(isRecovery() ? "record.field.receivingAccount" : "record.field.account")}
              accounts={accounts()}
              value={account()}
              onPick={(id) => accountId.set(id)}
            />
          }
        >
          <AccountPicker
            testID="transfer-from"
            label={t("record.field.from")}
            optionLabel={(item) => t("record.field.fromAccount", { name: item.name })}
            accounts={accounts()}
            value={account()}
            onPick={(id) => accountId.set(id)}
          />
          <Text class="text-sm text-muted-foreground">→</Text>
          <AccountPicker
            testID="transfer-to"
            label={t("record.field.to")}
            optionLabel={(item) => t("record.field.toAccount", { name: item.name })}
            accounts={accounts().filter((item) => item.id !== account()?.id)}
            value={targetAccount()}
            onPick={(id) => toAccountId.set(id)}
          />
        </If>
        <View class="flex-row items-center gap-1 rounded-full border border-input pl-2.5 pr-1">
          <Icon size="sm" name="calendar" color={token("muted-foreground")} />
          <Input
            testID="record-date"
            value={date()}
            placeholder="2026-12-07"
            accessibilityLabel={t("record.field.date")}
            onFocus={() => activeField.set(null)}
            onChange={(event) => date.set(event.value)}
            class="w-28 bg-transparent py-1.5 text-sm text-foreground"
          />
        </View>
        <If when={isExpense()}>
          <DetailChip
            icon="discount"
            testID="record-discount-toggle"
            label={t("record.field.discount")}
            active={discountOn()}
            onPress={() => {
              discountOn.set(!discountOn());
              if (!discountOn()) discount.set("");
              activeField.set(discountOn() && keypadOn() ? "discount" : keypadOn() ? "amount" : null);
            }}
          />
          <DetailChip
            icon="reimburse"
            testID="record-reimbursable"
            label={t("record.field.reimbursable")}
            active={reimbursable()}
            onPress={() => reimbursable.set(!reimbursable())}
          />
        </If>
        <If when={!isTransfer() && !isRecovery()}>
          <DetailChip
            icon="attach"
            testID="record-attach"
            label={
              attachments().length > 0
                ? t("record.field.attachmentsCount", { count: attachments().length })
                : t("record.field.attachments")
            }
            active={attachments().length > 0}
            onPress={() => void addAttachments()}
          />
        </If>
      </View>
      </Scroll>
      <If when={attachments().length > 0}>
        <View class="flex-row flex-wrap gap-2">
          <Each of={attachments()} key={(item) => item.file}>
            {(item) => (
              // Pressing one before saving takes it off the entry.
              <AttachmentTile
                attachment={item()}
                size={44}
                onPress={() => attachments.set(attachments().filter((other) => other.file !== item().file))}
              />
            )}
          </Each>
        </View>
      </If>
      <If when={isTransfer() && (targetAccount()?.kind === "credit" || targetAccount()?.kind === "loan")}>
        <Text class="text-xs text-muted-foreground">{t("record.hint.repayment")}</Text>
      </If>
      <View class="flex-row items-center gap-2 rounded-(--radius) border border-input bg-background px-3">
        <Icon size="sm" name="note" color={token("muted-foreground")} />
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
          onFocus={() => activeField.set(null)}
          onChange={(event) => description.set(event.value)}
          class="min-w-0 flex-1 bg-transparent py-2 text-sm text-foreground"
        />
      </View>
    </View>
  );

  const status = () => (
    <View class="gap-1">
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
    </View>
  );

  const saveButton = () => (
    <Button label={saveLabel()} testID="save-record" disabled={!canSave() || !canWrite()} onPress={save} />
  );

  // The kind and the amount: pinned above the categories when the keypad
  // is on, so the amount being typed stays in sight.
  const header = () => (
    <View class="gap-4">
      <If when={isRecovery() ? recovers() : undefined}>
        {(original) => (
          <View testID="recovery-target" class="flex-row items-center gap-3 rounded-(--radius) border border-border bg-card p-3">
            <View class="flex-1 gap-0.5">
              <Text class="text-sm font-medium text-foreground">
                {t(kind() === "refund" ? "record.recovery.refundOf" : "record.recovery.reimbursementOf", {
                  description: original().description,
                })}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {t("record.recovery.remaining", {
                  amount: money(
                    original().amountMinor - original().refundedMinor - original().reimbursedMinor,
                    original().scale,
                    original().currency,
                  ),
                  date: original().occurredOn,
                })}
              </Text>
            </View>
            <Button label={t("record.recovery.cancel")} variant="quiet" testID="recovery-cancel" onPress={() => pickKind("expense")} />
          </View>
        )}
      </If>
      <View class="flex-row gap-2" classList={{ hidden: isRecovery() }}>
        <KindButton value="expense" icon="expense" label={t("record.kind.expense")} />
        <KindButton value="income" icon="income" label={t("record.kind.income")} />
        <KindButton value="transfer" icon="fx" label={t("record.kind.transfer")} />
      </View>
      {amountCard()}
    </View>
  );

  return (
    <View class="flex-1">
      <If when={keypadOn()}>
        <View class="px-4 pb-1 pt-4">{header()}</View>
      </If>
      <Scroll testID="record-scroll" class="flex-1">
        <View class="gap-4 px-4 py-3" classList={{ "pb-28": layout() === "compact" && !keypadOn() }}>
          <If when={!keypadOn()}>{header()}</If>
          <If when={!isTransfer() && !isRecovery()}>
            <CategoryPicker
              onManage={() => categoryWindow.set(kind() === "income" ? "income" : "expense")}
              testID="record-category"
              categories={categories()}
              selected={category()?.id ?? ""}
              onPick={(id) => categoryId.set(id)}
            />
          </If>
          <If when={!keypadOn()}>
            <Card class="gap-3" style={{ padding: 16 }}>
              {details()}
              {status()}
              {saveButton()}
            </Card>
          </If>
        </View>
      </Scroll>
      <If when={keypadOn()}>
        <View testID="record-dock" class="gap-3 border-t border-border px-4 pb-3 pt-3" classList={{ "pb-24": layout() === "compact" }}>
          {details()}
          {status()}
          <If when={showKeypad()} else={saveButton()}>
            <Keypad
              pending={hasOperator(AMOUNTS[activeField() ?? "amount"]())}
              doneLabel={saveLabel()}
              onKey={(key) => {
                const field = activeField() ?? "amount";
                AMOUNTS[field].set(typeKey(AMOUNTS[field](), key, scaleOf(field)));
                saved.set(false);
              }}
              onDone={keypadDone}
              onHide={() => activeField.set(null)}
            />
          </If>
        </View>
      </If>
    </View>
  );
}
