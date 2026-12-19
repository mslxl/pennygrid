// The capture screen: an expense, income, transfer, refund or reimbursement.
// It builds the same signed command envelope every write uses; the ledger turns
// an expense or income into two balanced postings, a transfer into an
// account-only pair, and a refund or reimbursement into an account credit plus
// a debit of the original expense's category (never income).
//
// The amount comes first. With the app's keypad on, the details (account,
// date, note, discount, reimbursement, attachments) sit right above it.

import { Keyboard, Picker, safeArea, Scroll, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { mkdir, writeFile } from "fs/promises";
import process from "process";
import type { Account, Attachment, Transaction } from "wealth-native";
import {
  apply,
  canWrite,
  decimalText,
  money,
  nextCommandId,
  shown,
} from "./state";
import { Icon } from "./icons";
import {
  AccountPicker,
  AttachmentTile,
  CategoryPicker,
  CurrencyPicker,
  currencyName,
  DateTimeField,
  evaluateAmount,
  hasOperator,
  Keypad,
  keypadOn,
  nowMinute,
  setKeypad,
  splitDateTime,
  typeKey,
} from "./pickers";
import { recordOpen } from "./links";
import { convertCode, settlement } from "./accountCurrencies";
import { canHoldCurrencies } from "./accountTypes";
import { categoryWindow } from "./categories";
import { Button, Card, layout } from "./ui";

type EntryKind = "expense" | "income" | "transfer" | "refund" | "reimbursement";
type AmountKey = "amount" | "toAmount" | "discount" | "paid" | "fee";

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
/** The discount's currency; empty: the price's. */
const discountCurrency = signal("");
/** What left the account when it is not in the price's currency; empty: the
 * estimate from the book's rates. */
const paid = signal("");
/** The currency paid in, chosen by hand; empty: worked out from the account. */
const paidCurrency = signal("");
/** A rate typed when none is known: units paid per unit of the price. */
const paidRate = signal("");
/** A transfer's fee, paid by the source account on top. */
const fee = signal("");
const feeOn = signal(false);
/** The fee's currency; empty: the amount's. */
const feeCurrency = signal("");
const reimbursable = signal(false);
const attachments = signal<Attachment[]>([]);
/** When it happened, `YYYY-MM-DD HH:MM`. */
const when = signal(nowMinute());
const description = signal("");
const formError = signal<string | null>(null);
const saved = signal(false);

/** Which amount the keypad types into; null: none (the keypad is hidden). */
const activeField = signal<AmountKey | null>("amount");
/** The keypad is up: the app's keypad is on and an amount takes its keys. */
export const keypadShowing = () => keypadOn() && activeField() !== null;
const AMOUNTS: Record<AmountKey, { (): string; set(value: string): void }> = { amount, toAmount, discount, paid, fee };

function pickKind(next: EntryKind) {
  kind.set(next);
  categoryId.set("");
  recoversId.set("");
  toCurrency.set("");
  toAmount.set("");
  discount.set("");
  discountOn.set(false);
  discountCurrency.set("");
  paid.set("");
  paidCurrency.set("");
  paidRate.set("");
  fee.set("");
  feeOn.set(false);
  feeCurrency.set("");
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
function AmountField(props: { testID: string; field: AmountKey; label: string; small?: boolean; placeholder?: string }) {
  const value = () => AMOUNTS[props.field]();
  const size = props.small ? "text-lg" : "text-3xl";
  return (
    <If
      when={keypadOn()}
      else={
        <Input
          testID={props.testID}
          value={value()}
          placeholder={props.placeholder ?? "0.00"}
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
          {value() || props.placeholder || "0.00"}
        </Text>
        <If when={activeField() === props.field}>
          <View class="ml-0.5 w-0.5 rounded-full bg-primary" style={{ height: props.small ? 18 : 28 }} />
        </If>
      </View>
    </If>
  );
}

export function Record() {
  const isRecovery = () => kind() === "refund" || kind() === "reimbursement";
  const accounts = () => shown().accounts.filter(
    (item) => !item.archived && (!isRecovery() || item.currencies.includes(currency())),
  );
  const account = () => accounts().find((item) => item.id === accountId()) ?? accounts()[0];
  // A multi-currency account can also take a transfer from itself: an
  // exchange between two of its currencies.
  const canReceive = (item: Account) => item.id !== account()?.id || item.currencies.length > 1;
  const targetAccount = () =>
    accounts().find((item) => item.id === toAccountId() && canReceive(item)) ?? accounts().find((item) => item.id !== account()?.id);
  const categories = () => shown().categories.filter((category) => category.kind === kind());
  const category = () =>
    categories().find((item) => item.id === categoryId()) ?? categories().find((item) => !item.archived);
  const isTransfer = () => kind() === "transfer";
  const isExpense = () => kind() === "expense";
  // A transfer moves only what the account holds.
  const entryCurrency = () =>
    (isTransfer() && !account()?.currencies.includes(currency()) ? "" : currency()) ||
    account()?.primaryCurrency ||
    shown().baseCurrency;
  const exchange = () => isTransfer() && targetAccount() !== undefined && targetAccount()?.id === account()?.id;
  /** What the target can take in: for an exchange, its other currencies. */
  const incomingCodes = () => (targetAccount()?.currencies ?? []).filter((code) => !exchange() || code !== entryCurrency());
  const canAddIncomingCurrency = () => {
    const target = targetAccount();
    return target && !target.multiCurrency && canHoldCurrencies(target.kind, target.subtype);
  };
  const entryScale = () =>
    shown().currencies.find((item) => item.code === entryCurrency())?.scale ?? shown().baseScale;
  const transferCurrency = () => {
    const codes = incomingCodes();
    if (codes.includes(toCurrency())) return toCurrency();
    if (codes.includes(entryCurrency())) return entryCurrency();
    return codes[0] ?? entryCurrency();
  };
  /** What the target takes in by the rates, for its placeholder. */
  const receivedEstimate = () => {
    const minor = evaluateAmount(amount(), entryScale());
    if (minor === null || minor <= 0) return null;
    return convertCode(minor, entryCurrency(), transferCurrency())?.minor ?? null;
  };
  const feeCode = () => (account()?.currencies.includes(feeCurrency()) ? feeCurrency() : entryCurrency());
  const transferScale = () =>
    shown().currencies.find((item) => item.code === transferCurrency())?.scale ?? shown().baseScale;
  const scaleOfCode = (code: string) =>
    shown().currencies.find((item) => item.code === code)?.scale ?? shown().baseScale;
  const discountCode = () => discountCurrency() || entryCurrency();
  // The account's settings decide the currency it pays in (1141 EGP from an
  // SGD account: SGD); the user may pick another.
  const settleInfo = () =>
    settlement(
      account(),
      entryCurrency(),
      (priceMinor() ?? 0) - (discountCode() === entryCurrency() ? discountMinor() : 0),
      isExpense(),
    );
  // Only a currency the account holds can be paid in.
  const settleCurrency = () => (account()?.currencies.includes(paidCurrency()) ? paidCurrency() : settleInfo().currency);
  /** The price, the discount and the amount paid are not all one currency. */
  const foreign = () =>
    !isTransfer() &&
    !isRecovery() &&
    (settleCurrency() !== entryCurrency() || (isExpense() && discountOn() && discountCode() !== settleCurrency()));
  const scaleOf = (field: AmountKey) =>
    field === "toAmount"
      ? transferScale()
      : field === "discount"
        ? scaleOfCode(discountCode())
        : field === "paid"
          ? scaleOfCode(settleCurrency())
          : field === "fee"
            ? scaleOfCode(feeCode())
            : entryScale();
  const recovers = () => shown().transactions.find((transaction) => transaction.id === recoversId());
  const canSave = () => {
    if (!account()) return false;
    if (isTransfer()) {
      const to = targetAccount();
      return to !== undefined && (to.id !== account()?.id || transferCurrency() !== entryCurrency());
    }
    if (isRecovery()) return recovers() !== undefined;
    return category() !== undefined;
  };
  const priceMinor = () => evaluateAmount(amount(), entryScale());
  const discountMinor = () =>
    isExpense() && discountOn() ? (evaluateAmount(discount(), scaleOfCode(discountCode())) ?? 0) : 0;
  /** What was paid by the rates (the book's, else the market's), for the
   * placeholder; null without them. `live`: by the market's. */
  /** The rate typed for want of one: units paid per unit of the price. */
  const typedRate = () => {
    const value = Number(paidRate().trim());
    return paidRate().trim() && Number.isFinite(value) && value > 0 ? value : null;
  };
  /** `minor` of `code` in the currency paid: by a known rate, else the
   * typed one (for the price's currency). */
  const inPaid = (minor: number, code: string) => {
    const known = convertCode(minor, code, settleCurrency());
    if (known || code !== entryCurrency() || typedRate() === null) return known;
    const rescale = 10 ** (scaleOfCode(settleCurrency()) - scaleOfCode(code));
    return { minor: Math.round(minor * (typedRate() ?? 0) * rescale), source: "typed" as const };
  };
  /** No rate is known between the price and the currency paid. */
  const rateMissing = () => convertCode(1, entryCurrency(), settleCurrency()) === null;
  const paidEstimate = () => {
    const price = priceMinor();
    if (price === null || price <= 0) return null;
    const priceValue = inPaid(price, entryCurrency());
    const discountValue =
      discountMinor() > 0 ? inPaid(discountMinor(), discountCode()) : { minor: 0, source: "book" as const };
    if (priceValue === null || discountValue === null) return null;
    return { minor: priceValue.minor - discountValue.minor, live: priceValue.source === "live" || discountValue.source === "live" };
  };
  /** What left the account, in `settleCurrency()`. */
  const paidMinor = () => {
    if (!foreign()) return (priceMinor() ?? 0) - discountMinor();
    return paid().trim() ? evaluateAmount(paid(), scaleOfCode(settleCurrency())) : (paidEstimate()?.minor ?? null);
  };
  /** The balance short of the spend's currency, or the credit limit gone past. */
  const shortNotice = () => {
    if (!isExpense()) return null;
    const info = settleInfo();
    const from = account();
    if (info.overLimit && from) {
      return {
        text: t("record.short.overLimit", {
          available: money(info.overLimit.availableMinor, from.primaryScale, from.primaryCurrency),
        }),
        action: null,
      };
    }
    const short = info.short;
    if (!short || !from) return null;
    const need = (priceMinor() ?? 0) - (discountCode() === entryCurrency() ? discountMinor() : 0);
    const held = money(short.availableMinor, scaleOfCode(short.currency), short.currency);
    if (settleCurrency() !== short.currency) {
      // Paid in the fallback; one press keeps it in the spend's currency.
      return {
        text: t("record.short.fallback", { name: currencyName(short.currency), held, fallback: settleCurrency() }),
        action: { testID: "record-short-keep", label: t("record.short.keep", { code: short.currency }), run: () => paidCurrency.set(short.currency) },
      };
    }
    const after = money(short.availableMinor - need, scaleOfCode(short.currency), short.currency);
    return {
      text: t("record.short.negative", { name: currencyName(short.currency), held, after }),
      action:
        short.currency !== from.primaryCurrency
          ? { testID: "record-short-fallback", label: t("record.short.useFallback", { code: from.primaryCurrency }), run: () => paidCurrency.set(from.primaryCurrency) }
          : null,
    };
  };

  const finish = () => {
    amount.set("");
    toAmount.set("");
    discount.set("");
    discountOn.set(false);
    discountCurrency.set("");
    paid.set("");
    paidRate.set("");
    fee.set("");
    feeOn.set(false);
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
    if (price <= 0) {
      formError.set(t("record.error.amountPositive"));
      return;
    }
    if (discountCode() === entryCurrency() && discountMinor() >= price) {
      formError.set(t("record.error.discountTooLarge"));
      return;
    }
    const minor = paidMinor();
    if (minor === null) {
      formError.set(t("record.error.paidMissing"));
      return;
    }
    if (minor <= 0) {
      formError.set(t(foreign() ? "record.error.paidPositive" : "record.error.discountTooLarge"));
      return;
    }
    const moment = splitDateTime(when());
    if (!moment) {
      formError.set(t("record.error.dateFormat"));
      return;
    }
    if (isTransfer()) {
      const to = targetAccount();
      if (!to) {
        formError.set(t("record.error.transferAccounts"));
        return;
      }
      if (to.id === from.id && transferCurrency() === entryCurrency()) {
        formError.set(t("record.error.transferDistinctAccounts"));
        return;
      }
      const feeMinor = feeOn() && fee().trim() ? evaluateAmount(fee(), scaleOfCode(feeCode())) : 0;
      if (feeMinor === null || feeMinor < 0) {
        formError.set(t("record.error.feeInvalid"));
        return;
      }
      const targetCurrency = transferCurrency();
      let targetMinor = minor;
      if (targetCurrency !== entryCurrency()) {
        const parsed = toAmount().trim() ? evaluateAmount(toAmount(), transferScale()) : (receivedEstimate() ?? null);
        if (parsed === null || parsed <= 0) {
          formError.set(t("record.error.transferTargetAmount"));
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
        fee_minor: feeMinor,
        fee_currency: feeCode(),
        occurred_on: moment.date,
        occurred_time: moment.time,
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
        occurred_on: moment.date,
        occurred_time: moment.time,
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
    // A rate typed for want of one stays in the book for the next time.
    if (foreign() && !paid().trim() && rateMissing() && typedRate() !== null) {
      send({
        type: "set_fx_rate",
        from_currency: entryCurrency(),
        to_currency: settleCurrency(),
        rate_scaled: Math.round((typedRate() ?? 0) * 1e8),
        occurred_on: moment.date,
      });
    }
    const ok = send({
      type: isExpense() ? "post_expense" : "post_income",
      account_id: from.id,
      category_id: targetCategory.id,
      amount_minor: minor,
      currency: settleCurrency(),
      occurred_on: moment.date,
      occurred_time: moment.time,
      description: description(),
      ...(foreign() ? { price_minor: price, price_currency: entryCurrency() } : {}),
      ...(isExpense()
        ? {
            discount_minor: discountMinor(),
            discount_currency: discountMinor() > 0 && discountCode() !== settleCurrency() ? discountCode() : "",
            reimbursable: reimbursable(),
          }
        : {}),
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

  const estimateText = () => {
    const estimate = paidEstimate();
    return estimate === null ? undefined : decimalText(estimate.minor, scaleOfCode(settleCurrency()));
  };

  const amountCard = () => (
    <Card class="gap-2" style={{ paddingHorizontal: 16, paddingVertical: 12 }}>
      <View class="flex-row items-center gap-2">
        <If
          when={isTransfer()}
          else={<CurrencyPicker testID="record-currency" value={entryCurrency()} choices={isRecovery() ? [entryCurrency()] : undefined} onPick={(code) => currency.set(code)} />}
        >
          {/* What goes out, beside the account it leaves. */}
          <AccountPicker
            testID="transfer-from"
            label={t("record.field.from")}
            optionLabel={(item) => t("record.field.fromAccount", { name: item.name })}
            accounts={accounts()}
            value={account()}
            onPick={(id) => accountId.set(id)}
          />
          <CurrencyPicker testID="transfer-currency" value={entryCurrency()} choices={account()?.currencies ?? []} onPick={(code) => currency.set(code)} />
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
          <CurrencyPicker
            testID="record-discount-currency"
            value={discountCode()}
            onPick={(code) => discountCurrency.set(code)}
          />
          <AmountField testID="record-discount" field="discount" small label={t("record.field.discount")} />
          <If when={!foreign()}>
            <Text testID="record-paid" class="text-sm text-muted-foreground">
              {t("record.field.paid", {
                amount: money(Math.max(0, (priceMinor() ?? 0) - discountMinor()), entryScale(), entryCurrency()),
              })}
            </Text>
          </If>
        </View>
      </If>
      <If when={foreign()}>
        <View testID="record-settle" class="gap-1 border-t border-border pt-2">
          <View class="flex-row items-center gap-2">
            <Icon size="sm" name="assets" color={token("muted-foreground")} />
            <Text class="text-sm text-muted-foreground">{t("record.field.paidIn")}</Text>
            <CurrencyPicker
              testID="record-paid-currency"
              value={settleCurrency()}
              choices={account()?.currencies ?? []}
              onPick={(code) => paidCurrency.set(code)}
            />
            <AmountField
              testID="record-paid-amount"
              field="paid"
              small
              label={t("record.field.paidIn")}
              placeholder={estimateText()}
            />
          </View>
          <If when={rateMissing() && !paid().trim()}>
            <View class="flex-row items-center gap-2">
              <Text class="text-xs text-muted-foreground">{t("record.field.rateOne", { from: entryCurrency() })}</Text>
              <Input
                testID="record-paid-rate"
                value={paidRate()}
                placeholder={t("record.field.ratePlaceholder")}
                keyboardType="decimal-pad"
                onFocus={() => activeField.set(null)}
                onChange={(event) => paidRate.set(event.value)}
                class="w-28 rounded-(--radius) border border-input bg-background px-2 py-1 text-sm text-foreground"
              />
              <Text class="text-xs text-muted-foreground">{settleCurrency()}</Text>
            </View>
          </If>
          <Text testID="record-paid-hint" class="text-xs text-muted-foreground">
            {t(
              paid().trim()
                ? "record.field.paidTyped"
                : paidEstimate() === null
                  ? "record.field.paidNoRate"
                  : rateMissing()
                    ? "record.field.paidByRate"
                    : paidEstimate()?.live
                      ? "record.field.paidMarket"
                      : "record.field.paidEstimated",
              { account: account()?.name ?? "" },
            )}
          </Text>
        </View>
      </If>
      <If when={shortNotice()}>
        {(notice) => (
          <View testID="record-short" class="gap-1.5 rounded-(--radius) bg-muted px-3 py-2">
            <Text class="text-xs text-foreground">{notice().text}</Text>
            <If when={notice().action}>
              {(action) => (
                <View role="button" testID={action().testID} onPress={action().run} class="self-start active:opacity-70">
                  <Text class="text-xs font-medium text-primary">{action().label}</Text>
                </View>
              )}
            </If>
          </View>
        )}
      </If>
      <If when={isTransfer()}>
        {/* What comes in, beside the account it reaches. */}
        <View class="gap-1 border-t border-border pt-2">
          <View class="flex-row items-center gap-2">
            <AccountPicker
              testID="transfer-to"
              label={t("record.field.to")}
              optionLabel={(item) =>
                item.id === account()?.id
                  ? t("record.field.exchangeIn", { name: item.name })
                  : t("record.field.toAccount", { name: item.name })
              }
              accounts={accounts().filter(canReceive)}
              value={targetAccount()}
              onPick={(id) => toAccountId.set(id)}
            />
            <CurrencyPicker
              testID="transfer-to-currency"
              value={transferCurrency()}
              choices={incomingCodes()}
              onPick={(code) => toCurrency.set(code)}
            />
            <If
              when={transferCurrency() !== entryCurrency()}
              else={<Text class="flex-1 text-right text-sm text-muted-foreground">{t("record.field.sameAmount")}</Text>}
            >
              <AmountField
                testID="record-to-amount"
                field="toAmount"
                small
                label={t("record.field.receivedAmount", { currency: transferCurrency() })}
                placeholder={receivedEstimate() === null ? undefined : decimalText(receivedEstimate() ?? 0, transferScale())}
              />
            </If>
          </View>
          <If when={canAddIncomingCurrency()}>
            <Text testID="transfer-to-holds" class="text-xs text-muted-foreground">
              {t("record.field.targetHolds", { name: targetAccount()?.name ?? "", code: transferCurrency() })}
            </Text>
          </If>
        </View>
        <If when={feeOn()}>
          <View class="flex-row items-center gap-2 border-t border-border pt-2">
            <Icon size="sm" name="fx" color={token("muted-foreground")} />
            <Text class="text-sm text-muted-foreground">{t("record.field.fee")}</Text>
            <CurrencyPicker testID="record-fee-currency" value={feeCode()} choices={account()?.currencies ?? []} onPick={(code) => feeCurrency.set(code)} />
            <AmountField testID="record-fee" field="fee" small label={t("record.field.fee")} />
          </View>
        </If>
      </If>
    </Card>
  );

  /** Account, date, extras and note: above the keypad when it is on. */
  const details = () => (
    <View class="gap-2">
      {/* One scrolling row over the keypad, so the categories keep their room. */}
      <Scroll horizontal={keypadOn()} scrollbar={false}>
      <View class="flex-row items-center gap-2" classList={{ "flex-wrap": !keypadOn() }}>
        <If when={!isTransfer()}>
          <AccountPicker
            testID="record-account"
            label={t(isRecovery() ? "record.field.receivingAccount" : "record.field.account")}
            accounts={accounts()}
            value={account()}
            onPick={(id) => accountId.set(id)}
          />
        </If>
        <DateTimeField
          testID="record-date"
          value={when()}
          accessibilityLabel={t("record.field.date")}
          onOpen={() => activeField.set(null)}
          onChange={(value) => when.set(value)}
          class="rounded-full border border-input py-1.5 pl-2.5 pr-3"
        />
        <If when={isTransfer()}>
          <DetailChip
            icon="fx"
            testID="record-fee-toggle"
            label={t("record.field.fee")}
            active={feeOn()}
            onPress={() => {
              feeOn.set(!feeOn());
              if (!feeOn()) fee.set("");
              activeField.set(feeOn() && keypadOn() ? "fee" : keypadOn() ? "amount" : null);
            }}
          />
        </If>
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

  // The kind and the amount, pinned above the categories so the amount being
  // typed stays in sight.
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

  // Every part stays mounted whatever the width: on macOS a Text mounted
  // while the window is being resized can be drawn blank, and crossing the
  // phone width turns the keypad on or off. The keypad and the save button
  // trade places by visibility, the one not in use out of the flow.
  return (
    <View class="flex-1">
      <View class="px-4 pb-1 pt-4">{header()}</View>
      <Scroll testID="record-scroll" class="flex-1">
        <View class="gap-4 px-4 pb-4 pt-2">
          <If when={!isTransfer() && !isRecovery()}>
            <CategoryPicker
              onManage={() => categoryWindow.set(kind() === "income" ? "income" : "expense")}
              testID="record-category"
              categories={categories()}
              selected={category()?.id ?? ""}
              onPick={(id) => categoryId.set(id)}
            />
          </If>
        </View>
      </Scroll>
      {/* Down to the screen's edge, its content clear of the home indicator. */}
      <View testID="record-dock" class="gap-3 border-t border-border px-4 pt-3" style={{ paddingBottom: Math.max(12, safeArea().bottom) }}>
        {details()}
        {status()}
        <View classList={{ "absolute invisible left-0 right-0": !keypadShowing() }}>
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
        </View>
        <View classList={{ "absolute invisible left-0 right-0": keypadShowing() }}>{saveButton()}</View>
      </View>
    </View>
  );
}
