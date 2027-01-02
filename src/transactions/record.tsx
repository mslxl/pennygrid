// The capture screen: an expense, income, transfer or refund.
// It builds the same signed command envelope every write uses; the ledger turns
// an expense or income into two balanced postings, a transfer into an
// account-only pair, and a refund into an account credit plus
// a debit of the original expense's category (never income).
//
// The amount comes first. With the app's keypad on, the details (account,
// date, note, discount, reimbursement, attachments) sit right above it.

import { Keyboard, Picker, safeArea, Scroll, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { dataDir, writeDataFile } from "../data/storage";
import { Wealth, type Account, type Attachment, type Transaction } from "wealth-native";
import {
  applyPayload,
  canWrite,
  decimalText,
  error as ledgerError,
  money,
  nextCommandId,
  parseMinor,
  shown,
} from "../data/state";
import { Icon } from "../ui/icons";
import { TransferUnitPicker } from "../investments/assetPicker";
import { defaultPairPrice, refreshCryptoQuotes } from "../quotes/cryptoQuotes";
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
} from "../ui/pickers";
import { recordOpen } from "../shell/links";
import { convertCode, settlement } from "../accounts/accountCurrencies";
import { loadPrices, tradeWorth } from "../brokers/movements";
import { canHoldCurrencies } from "../accounts/accountTypes";
import { noAccount } from "../accounts/noAccount";
import { institutionSupportsMultiCurrency } from "../accounts/institutions";
import { categoryWindow } from "./categories";
import { EventPicker, liveEvents } from "./events";
import { PayeeSuggestions } from "./payees";
import { eventName } from "./search";
import { Button, Card, Chip, layout } from "../ui/ui";

type EntryKind = "expense" | "income" | "transfer" | "refund";
type AmountKey = "amount" | "toAmount" | "discount" | "paid" | "fee";

const kind = signal<EntryKind>("expense");
const accountId = signal("");
const toAccountId = signal("");
const currency = signal("");
const toCurrency = signal("");
const toAmount = signal("");
const transferRateInput = signal("");
const fromInstrumentId = signal("");
const toInstrumentId = signal("");
const investUnitPrice = signal("");
const investCostBasis = signal("");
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
const excludeFromIncomeExpense = signal(false);
const excludeFromBudget = signal(false);
/** What an expense can be kept out of is on offer under the details. */
const excludeOpen = signal(false);
const attachments = signal<Attachment[]>([]);
/** When it happened, `YYYY-MM-DD HH:MM`. */
const when = signal(nowMinute());
const description = signal("");
const payee = signal("");
const eventId = signal("");
/** The events are on offer under the details. */
const eventsOpen = signal(false);
const formError = signal<string | null>(null);
const saved = signal(false);
const closeAfterSave = signal(false);
/** What to check in a form filled in from a read page. */
const prefillWarnings = signal<string[]>([]);
/** Told once the read page the form was filled in from is recorded. */
let onRecorded: (() => void) | null = null;
/** Its id, while the form is filled in from it. */
export const readPageId = signal<string | null>(null);
/** The command id the prefilled entry is recorded under, or empty for a new
 * one: the ledger takes each once, so it cannot be recorded elsewhere too. */
let prefilledCommandId = "";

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
  transferRateInput.set("");
  fromInstrumentId.set("");
  toInstrumentId.set("");
  investUnitPrice.set("");
  investCostBasis.set("");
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
  excludeFromIncomeExpense.set(false);
  excludeFromBudget.set(false);
  excludeOpen.set(false);
  activeField.set("amount");
  saved.set(false);
}

/** Empties what belongs to one entry; its account, category and day stay. */
function clearEntry() {
  amount.set("");
  toAmount.set("");
  transferRateInput.set("");
  investUnitPrice.set("");
  investCostBasis.set("");
  discount.set("");
  discountOn.set(false);
  discountCurrency.set("");
  paid.set("");
  paidRate.set("");
  fee.set("");
  feeOn.set(false);
  reimbursable.set(false);
  excludeFromIncomeExpense.set(false);
  excludeFromBudget.set(false);
  excludeOpen.set(false);
  attachments.set([]);
  description.set("");
  payee.set("");
  eventId.set("");
  eventsOpen.set(false);
  recoversId.set("");
  formError.set(null);
}

/** Drops what a read page filled in, so the next entry is not taken for it. */
function leaveReadPage() {
  if (!onRecorded) return;
  onRecorded = null;
  readPageId.set(null);
  prefilledCommandId = "";
  prefillWarnings.set([]);
  clearEntry();
  currency.set("");
  when.set(nowMinute());
}

/** Starts a refund of one expense: the account, currency and the amount still
 * open come from the expense. Only an expense's detail calls this, so a
 * refund is always linked to what it recovers. */
export function startRefund(expense: Transaction): void {
  leaveReadPage();
  pickKind("refund");
  recoversId.set(expense.id);
  accountId.set(expense.accountId);
  currency.set(expense.currency);
  amount.set(
    decimalText(expense.amountMinor - expense.refundedMinor - expense.reimbursedMinor, expense.scale),
  );
  description.set("");
  formError.set(null);
  closeAfterSave.set(false);
  recordOpen.set(true);
}

/** Opens the form from a shortcut or deep link, optionally with fields filled
 * in. The user still presses save: a link never writes the ledger. */
export function prefillRecord(patch: {
  kind?: EntryKind;
  accountId?: string;
  toAccountId?: string;
  fromInstrumentId?: string;
  toInstrumentId?: string;
  amount?: string;
  description?: string;
  closeAfterSave?: boolean;
  /** A read page: the whole form is its, until it is recorded or replaced. */
  readPage?: {
    id: string;
    currency: string;
    categoryId: string;
    /** `YYYY-MM-DD`, or with a time `YYYY-MM-DD HH:MM`. */
    day: string;
    payee: string;
    warnings: string[];
    onRecorded: () => void;
    eventId?: string;
    commandId?: string;
    /** A transfer's other side; its amount only when the currency differs. */
    toCurrency?: string;
    toAmount?: string;
    fee?: string;
  };
}): void {
  leaveReadPage();
  if (patch.readPage) clearEntry();
  if (patch.kind) pickKind(patch.kind);
  if (patch.accountId) accountId.set(patch.accountId);
  if (patch.toAccountId) toAccountId.set(patch.toAccountId);
  if (patch.fromInstrumentId !== undefined) fromInstrumentId.set(patch.fromInstrumentId);
  if (patch.toInstrumentId !== undefined) toInstrumentId.set(patch.toInstrumentId);
  if (patch.amount !== undefined) amount.set(patch.amount);
  if (patch.description !== undefined) description.set(patch.description);
  if (patch.readPage) {
    currency.set(patch.readPage.currency);
    categoryId.set(patch.readPage.categoryId);
    when.set(patch.readPage.day);
    payee.set(patch.readPage.payee);
    prefillWarnings.set(patch.readPage.warnings);
    onRecorded = patch.readPage.onRecorded;
    readPageId.set(patch.readPage.id);
    prefilledCommandId = patch.readPage.commandId ?? "";
    eventId.set(patch.readPage.eventId ?? "");
    toCurrency.set(patch.readPage.toCurrency ?? "");
    toAmount.set(patch.readPage.toAmount ?? "");
    fee.set(patch.readPage.fee ?? "");
    feeOn.set(fee() !== "");
  }
  closeAfterSave.set(patch.closeAfterSave === true);
  formError.set(null);
  saved.set(false);
}

/** Copies the files the user picks (any type: photos, PDFs, XML…) into the
 * data directory's `attachments/`, keeping their extensions. */
async function addAttachments(): Promise<void> {
  try {
    const picked = await Picker.pickFiles({ multiple: true });
    if (picked.length === 0) return;
    if (dataDir === null) {
      formError.set(t("record.error.noAttachments"));
      return;
    }
    const added: Attachment[] = [];
    for (const item of picked) {
      if (!item.file) {
        formError.set(t("record.error.attachmentTooLarge", { name: item.name }));
        continue;
      }
      const extension = /\.([A-Za-z0-9]{1,10})$/.exec(item.name)?.[1]?.toLowerCase();
      const bytes = new Uint8Array(await item.file.arrayBuffer());
      const file = Wealth.attachmentName(bytes, extension ?? "");
      if ([...attachments(), ...added].some((other) => other.file === file)) continue;
      await writeDataFile(file, bytes);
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
      class="min-w-20 flex-1 flex-row items-center justify-center gap-1.5 rounded-full border px-2 py-2 active:opacity-70"
      classList={{
        "border-primary bg-muted": kind() === props.value,
        "border-input": kind() !== props.value,
      }}
    >
      <Icon size="sm" name={props.icon} color={kind() === props.value ? token("primary") : token("muted-foreground")} />
      <Text class="min-w-0 text-center text-sm font-medium text-foreground">{props.label}</Text>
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
      class="min-w-20 flex-row items-center justify-center gap-1.5 rounded-full border px-2.5 py-1.5 active:opacity-70"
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
  const isRecovery = () => kind() === "refund";
  const accounts = () => [...shown().accounts, noAccount()].filter(
    (item) => !item.archived && (!isRecovery() || item.currencies.includes(currency())),
  );
  const account = () => accounts().find((item) => item.id === accountId()) ?? accounts()[0];
  const isInvestAccount = (item?: Account) =>
    item !== undefined && item.kind === "investment" && item.subtype !== "insurance";
  // A multi-currency or investment account can also take a transfer from itself
  // (FX exchange, buy/sell with cash, or crypto-to-crypto swap).
  const canReceive = (item: Account) =>
    item.id !== account()?.id || item.currencies.length > 1 || isInvestAccount(item);
  const targetAccount = () =>
    accounts().find((item) => item.id === toAccountId() && canReceive(item)) ?? accounts().find((item) => item.id !== account()?.id);
  const categories = () => shown().categories.filter((category) => category.kind === kind());
  const category = () =>
    categories().find((item) => item.id === categoryId()) ?? categories().find((item) => !item.archived);
  const isTransfer = () => kind() === "transfer";
  const isExpense = () => kind() === "expense";
  const fromInstrument = () => {
    const acct = account();
    if (!isTransfer() || !isInvestAccount(acct) || !fromInstrumentId()) return undefined;
    return shown().instruments.find((i) => i.id === fromInstrumentId());
  };
  const toInstrument = () => {
    const acct = targetAccount();
    if (!isTransfer() || !isInvestAccount(acct) || !toInstrumentId()) return undefined;
    return shown().instruments.find((i) => i.id === toInstrumentId());
  };
  const transferMode = (): "cash" | "buy" | "sell" | "swap" | "holding_transfer" | "invalid" => {
    if (!isTransfer()) return "cash";
    const f = fromInstrument();
    const dst = toInstrument();
    if (!f && !dst) return "cash";
    if (!f && dst) return "buy";
    if (f && !dst) return "sell";
    if (f && dst && f.id === dst.id && account()?.id !== targetAccount()?.id) return "holding_transfer";
    if (
      f &&
      dst &&
      f.id !== dst.id &&
      account()?.id === targetAccount()?.id &&
      f.instrumentType === "crypto" &&
      dst.instrumentType === "crypto"
    ) {
      return "swap";
    }
    return "invalid";
  };
  const swapTransferSides = () => {
    if (!isTransfer()) return;
    const sourceAccount = account();
    const destinationAccount = targetAccount();
    const fromAccount = sourceAccount?.id ?? accountId();
    const toAccount = destinationAccount?.id ?? toAccountId();
    const fromCurrency = currency();
    const fromInstrument = fromInstrumentId();
    const fromUnit = entryCurrency();
    const toUnit = transferCurrency();
    const fromAmount = amount();
    const incomingAmount = toAmount();
    const destinationWasCash = !toInstrumentId();
    const sourceWasCash = !fromInstrumentId();
    if (transferMode() === "swap") investUnitPrice.set("");
    accountId.set(toAccount);
    currency.set(destinationWasCash ? toUnit : destinationAccount?.primaryCurrency ?? "");
    fromInstrumentId.set(toInstrumentId());
    toAccountId.set(fromAccount);
    toCurrency.set(sourceWasCash ? fromUnit : sourceAccount?.primaryCurrency ?? fromCurrency);
    toInstrumentId.set(fromInstrument);
    toAmount.set(fromAmount);
    amount.set(incomingAmount);
    transferRateInput.set("");
    investCostBasis.set("");
    formError.set(null);
  };
  const transferOperationLabel = () => {
    const mode = transferMode();
    if (mode === "buy") return t("record.invest.modeBuy");
    if (mode === "sell") return t("record.invest.modeSell");
    if (mode === "swap") return t("record.invest.modeSwap");
    if (mode === "holding_transfer") return t("record.invest.modeHoldingTransfer");
    if (isInvestAccount(targetAccount()) && !isInvestAccount(account())) return t("record.invest.cashIn");
    if (isInvestAccount(account()) && !isInvestAccount(targetAccount())) return t("record.invest.cashOut");
    if (mode === "invalid") return t("record.invest.invalidOperation");
    return t("record.invest.modeCash");
  };
  const transferUnitLabel = (acct: Account | undefined, instrumentId: string, code: string) => {
    const instrument = instrumentId ? shown().instruments.find((item) => item.id === instrumentId) : undefined;
    if (instrument) return instrument.ticker;
    return code || acct?.primaryCurrency || shown().baseCurrency;
  };
  const transferSummary = () => {
    const from = account();
    const to = targetAccount();
    if (!from || !to) return "";
    const fromUnit = transferUnitLabel(from, fromInstrumentId(), entryCurrency());
    const toUnit = transferUnitLabel(to, toInstrumentId(), transferCurrency());
    return `${from.name} ${fromUnit} → ${to.name} ${toUnit}`;
  };
  const involvesInvestment = () =>
    isTransfer() && (isInvestAccount(account()) || isInvestAccount(targetAccount()));
  const holdingQtyOf = (acctId: string | undefined, instId: string | undefined) => {
    if (!acctId || !instId) return 0;
    return (
      shown().holdings.find((h) => h.accountId === acctId && h.instrumentId === instId)
        ?.quantityScaled ?? 0
    );
  };
  const trimScaled = (scaled: number) => decimalText(scaled, 8).replace(/\.?0+$/, "");
  // A transfer moves only what the account holds.
  const entryCurrency = () =>
    (isTransfer() && !account()?.currencies.includes(currency()) ? "" : currency()) ||
    account()?.primaryCurrency ||
    shown().baseCurrency;
  const exchange = () =>
    isTransfer() &&
    transferMode() === "cash" &&
    targetAccount() !== undefined &&
    targetAccount()?.id === account()?.id;
  /** What the target can take in: for an exchange, its other currencies. */
  const incomingCodes = () => (targetAccount()?.currencies ?? []).filter((code) => !exchange() || code !== entryCurrency());
  const canAddIncomingCurrency = () => {
    const target = targetAccount();
    return (
      transferMode() === "cash" && target && !target.multiCurrency && canHoldCurrencies(target.kind, target.subtype) &&
      (target.kind !== "investment" || institutionSupportsMultiCurrency(target.institution))
    );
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
    const rate = Number(transferRateInput().trim());
    if (transferRateInput().trim() && Number.isFinite(rate) && rate > 0) {
      const rescale = 10 ** (transferScale() - entryScale());
      return Math.round(minor * rate * rescale);
    }
    return convertCode(minor, entryCurrency(), transferCurrency())?.minor ?? null;
  };
  const impliedTransferRate = () => {
    const sent = evaluateAmount(amount(), entryScale());
    const recv = toAmount().trim()
      ? evaluateAmount(toAmount(), transferScale())
      : receivedEstimate();
    if (sent === null || sent <= 0 || recv === null || recv <= 0) return "";
    const rate = (recv / 10 ** transferScale()) / (sent / 10 ** entryScale());
    return Number.isFinite(rate) && rate > 0 ? rate.toFixed(6).replace(/\.?0+$/, "") : "";
  };
  const onTransferRateChange = (raw: string) => {
    transferRateInput.set(raw);
    const rate = Number(raw.trim());
    const sent = evaluateAmount(amount(), entryScale());
    if (raw.trim() && Number.isFinite(rate) && rate > 0 && sent !== null && sent > 0) {
      const rescale = 10 ** (transferScale() - entryScale());
      toAmount.set(decimalText(Math.round(sent * rate * rescale), transferScale()));
    }
  };
  const feeAccount = () => transferMode() === "sell" ? targetAccount() : account();
  const feeCode = () => {
    const fallback = transferMode() === "sell" ? transferCurrency() : entryCurrency();
    return feeAccount()?.currencies.includes(feeCurrency()) ? feeCurrency() : fallback;
  };
  const transferScale = () =>
    shown().currencies.find((item) => item.code === transferCurrency())?.scale ?? shown().baseScale;
  const scaleOfCode = (code: string) =>
    shown().currencies.find((item) => item.code === code)?.scale ?? shown().baseScale;
  /** Money paid out can have a discount: an expense, a cash transfer, a purchase. */
  const discountable = () => isExpense() || (isTransfer() && (transferMode() === "cash" || transferMode() === "buy"));
  const discountCode = () => (isExpense() && discountCurrency()) || entryCurrency();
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
  const scaleOf = (field: AmountKey) => {
    if (field === "amount" && fromInstrument()) return 8;
    if (field === "toAmount" && toInstrument()) return 8;
    if (field === "fee" && (transferMode() === "holding_transfer" || transferMode() === "swap")) return 8;
    return field === "toAmount"
      ? transferScale()
      : field === "discount"
        ? scaleOfCode(discountCode())
        : field === "paid"
          ? scaleOfCode(settleCurrency())
          : field === "fee"
            ? scaleOfCode(feeCode())
            : entryScale();
  };
  const recovers = () => shown().transactions.find((transaction) => transaction.id === recoversId());
  const canSave = () => {
    if (!account()) return false;
    if (isTransfer()) {
      const to = targetAccount();
      if (!to) return false;
      const mode = transferMode();
      if (mode === "invalid") return false;
      if (mode === "cash") return to.id !== account()?.id || transferCurrency() !== entryCurrency();
      return true;
    }
    if (isRecovery()) return recovers() !== undefined;
    return category() !== undefined;
  };
  const investCashShort = () => {
    if (transferMode() !== "buy") return null;
    const acct = account();
    const cash = (priceMinor() ?? 0) - discountMinor();
    if (!acct || cash <= 0) return null;
    const avail = acct.balances.find((b) => b.currency === entryCurrency())?.amountMinor ?? 0;
    if (cash <= avail) return null;
    return {
      need: money(cash, entryScale(), entryCurrency()),
      available: money(avail, entryScale(), entryCurrency()),
      currency: entryCurrency(),
    };
  };
  const investHoldingShort = () => {
    const mode = transferMode();
    const inst = fromInstrument();
    if (!inst || (mode !== "sell" && mode !== "swap" && mode !== "holding_transfer")) return null;
    const qty = parseMinor(fromText(), 8);
    const avail = holdingQtyOf(account()?.id, inst.id);
    if (qty === null || qty <= 0 || qty <= avail) return null;
    return {
      need: trimScaled(qty),
      available: trimScaled(avail),
      ticker: inst.ticker,
      selling: trimScaled(qty),
    };
  };
  const impliedInvestPrice = () => {
    const mode = transferMode();
    if (mode === "buy") {
      const cash = evaluateAmount(amount(), entryScale());
      const qty = parseMinor(toAmount(), 8);
      const inst = toInstrument();
      if (cash !== null && cash > 0 && qty !== null && qty > 0 && inst) {
        const feeVal = feeOn() && fee().trim() ? (evaluateAmount(fee(), scaleOfCode(feeCode())) ?? 0) : 0;
        const gross = Math.max(0, cash - feeVal);
        const p = (gross / 10 ** entryScale()) / ((qty / 1e8) * Math.max(1, inst.multiplier));
        if (Number.isFinite(p) && p > 0) return p.toFixed(6).replace(/\.?0+$/, "");
      }
      if (inst && !inst.missingPrice && inst.priceScaled > 0 && inst.priceCurrency === entryCurrency()) {
        return decimalText(inst.priceScaled, inst.priceScale).replace(/\.?0+$/, "");
      }
    } else if (mode === "sell") {
      const qty = parseMinor(amount(), 8);
      const cash = evaluateAmount(toAmount(), transferScale());
      const inst = fromInstrument();
      if (cash !== null && cash > 0 && qty !== null && qty > 0 && inst) {
        const feeVal = feeOn() && fee().trim() ? (evaluateAmount(fee(), scaleOfCode(feeCode())) ?? 0) : 0;
        const gross = cash + feeVal;
        const p = (gross / 10 ** transferScale()) / ((qty / 1e8) * Math.max(1, inst.multiplier));
        if (Number.isFinite(p) && p > 0) return p.toFixed(6).replace(/\.?0+$/, "");
      }
      if (inst && !inst.missingPrice && inst.priceScaled > 0 && inst.priceCurrency === transferCurrency()) {
        return decimalText(inst.priceScaled, inst.priceScale).replace(/\.?0+$/, "");
      }
    } else if (mode === "swap") {
      const fQty = parseMinor(amount(), 8);
      const tQty = parseMinor(toAmount(), 8);
      if (fQty !== null && fQty > 0 && tQty !== null && tQty > 0) {
        const p = fQty / tQty;
        if (Number.isFinite(p) && p > 0) return p.toFixed(8).replace(/\.?0+$/, "");
      }
      const f = fromInstrument();
      const dst = toInstrument();
      if (f && dst) {
        const live = defaultPairPrice(dst.ticker, f.ticker, account()?.institution);
        if (live !== null && live > 0) return live.toFixed(8).replace(/\.?0+$/, "");
      }
    }
    return "";
  };
  /** The fee in the trade's money; a swap's fee is in coins and stays apart. */
  const tradeFeeMinor = () => (feeOn() && fee().trim() ? (evaluateAmount(fee(), scaleOfCode(feeCode())) ?? 0) : 0);
  /** The price a trade is worked out at: the typed one, else a swap's quote. */
  const tradeUnitPrice = (): number | null => {
    const typed = Number(investUnitPrice().trim());
    if (investUnitPrice().trim()) return Number.isFinite(typed) && typed > 0 ? typed : null;
    const from = fromInstrument();
    const to = toInstrument();
    return transferMode() === "swap" && from && to ? defaultPairPrice(to.ticker, from.ticker, account()?.institution) : null;
  };
  /** The money `quantity` trades for: with the fee when buying, less it when selling. */
  const tradeTotal = (quantity: string): string => {
    const buying = transferMode() === "buy";
    const inst = buying ? toInstrument() : fromInstrument();
    const price = tradeUnitPrice();
    const qty = parseMinor(quantity, 8);
    if (!inst || price === null || qty === null || qty <= 0) return "";
    const scale = buying ? entryScale() : transferScale();
    const gross = Math.round((qty / 1e8) * Math.max(1, inst.multiplier) * price * 10 ** scale);
    return decimalText(buying ? gross + tradeFeeMinor() : Math.max(0, gross - tradeFeeMinor()), scale);
  };
  const quantityText = (scaled: number) => (Number.isFinite(scaled) && Math.round(scaled) > 0 ? trimScaled(Math.round(scaled)) : "");
  // Of a trade's two amounts, one left empty follows the other and the price
  // for as long as it is empty; one typed by hand is never changed.
  const fromText = (): string => {
    if (amount().trim() || !toAmount().trim()) return amount();
    if (transferMode() === "buy") return tradeTotal(toAmount());
    const price = tradeUnitPrice();
    const qty = parseMinor(toAmount(), 8);
    return transferMode() === "swap" && price !== null && qty !== null ? quantityText(qty * price) : "";
  };
  const toText = (): string => {
    if (toAmount().trim() || !amount().trim()) return toAmount();
    const mode = transferMode();
    if (mode === "sell") return tradeTotal(amount());
    const price = tradeUnitPrice();
    if (price === null) return "";
    if (mode === "swap") {
      const qty = parseMinor(amount(), 8);
      return qty === null ? "" : quantityText(qty / price);
    }
    const cash = mode === "buy" ? evaluateAmount(amount(), entryScale()) : null;
    if (cash === null) return "";
    return quantityText(((cash - tradeFeeMinor()) / 10 ** entryScale() / (price * Math.max(1, toInstrument()?.multiplier ?? 1))) * 1e8);
  };
  /** Two typed quantities are a swap's price; no other one can hold. */
  const swapPriceFixed = () => transferMode() === "swap" && amount().trim() !== "" && toAmount().trim() !== "";
  const onInvestPriceChange = (raw: string) => {
    if (swapPriceFixed()) toAmount.set("");
    investUnitPrice.set(raw);
  };
  /** The total by quantity and price, when the typed one differs from it. */
  const calculatedTotal = () => {
    const mode = transferMode();
    if ((mode !== "buy" && mode !== "sell") || !amount().trim() || !toAmount().trim()) return null;
    const [total, typed, scale, code] =
      mode === "buy"
        ? [tradeTotal(toAmount()), amount(), entryScale(), entryCurrency()]
        : [tradeTotal(amount()), toAmount(), transferScale(), transferCurrency()];
    const minor = parseMinor(total, scale);
    return minor === null || minor === evaluateAmount(typed, scale) ? null : money(minor, scale, code);
  };
  const crossCurrencyNeedCost = () => {
    const mode = transferMode();
    if (mode !== "buy" && mode !== "sell") return null;
    const inst = mode === "buy" ? toInstrument() : fromInstrument();
    const cashCurr = mode === "buy" ? entryCurrency() : transferCurrency();
    const valuationCurrency = inst?.instrumentType === "crypto" ? shown().baseCurrency : inst?.currency;
    if (!inst || cashCurr === valuationCurrency) return null;
    const cashVal = mode === "buy" ? evaluateAmount(fromText(), entryScale()) : evaluateAmount(toText(), transferScale());
    if (cashVal !== null && cashVal > 0 && convertCode(cashVal, cashCurr, valuationCurrency!) !== null) return null;
    return inst;
  };
  const priceMinor = () => evaluateAmount(fromText(), entryScale());
  const discountMinor = () =>
    discountable() && discountOn() ? (evaluateAmount(discount(), scaleOfCode(discountCode())) ?? 0) : 0;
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
    const returnToParent = closeAfterSave();
    const recorded = onRecorded;
    clearEntry();
    leaveReadPage();
    saved.set(!returnToParent);
    closeAfterSave.set(false);
    if (returnToParent) recordOpen.set(false);
    activeField.set("amount");
    recorded?.();
  };

  const send = (payload: object) => applyPayload(payload, prefilledCommandId || nextCommandId());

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
    // Transfer quantities may use eight decimal places and can be smaller
    // than one unit of the account's fiat scale. Validate them in the
    // operation branch below instead of treating every transfer as money.
    const transferModeValue = isTransfer() ? transferMode() : null;
    const quantityTransfer = transferModeValue === "sell" || transferModeValue === "swap" || transferModeValue === "holding_transfer";
    const price = quantityTransfer ? 1 : priceMinor();
    if (price === null) {
      formError.set(t("record.error.amountFormat"));
      return;
    }
    if (price <= 0) {
      formError.set(t("record.error.amountPositive"));
      return;
    }
    if (!quantityTransfer && discountCode() === entryCurrency() && discountMinor() >= price) {
      formError.set(t("record.error.discountTooLarge"));
      return;
    }
    const minor = quantityTransfer ? 1 : paidMinor();
    if (minor === null) {
      formError.set(t(kind() === "income" ? "record.error.receivedMissing" : "record.error.paidMissing"));
      return;
    }
    if (minor <= 0) {
      formError.set(t(!foreign() ? "record.error.discountTooLarge" : kind() === "income" ? "record.error.receivedPositive" : "record.error.paidPositive"));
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
      const mode = transferMode();
      if (mode === "invalid") {
        formError.set(t("record.error.transferAccounts"));
        return;
      }
      if (mode === "holding_transfer") {
        const inst = fromInstrument()!;
        const qtyOut = parseMinor(amount(), 8);
        if (qtyOut === null || qtyOut <= 0) {
          formError.set(t("overview.investment.error.invalidQuantity"));
          return;
        }
        let feeQty = feeOn() && fee().trim() ? parseMinor(fee(), 8) : null;
        if (feeQty === null && toAmount().trim()) {
          const recv = parseMinor(toAmount(), 8);
          if (recv === null || recv <= 0 || recv > qtyOut) {
            formError.set(t("overview.investment.error.invalidQuantity"));
            return;
          }
          feeQty = qtyOut - recv;
        }
        feeQty = feeQty ?? 0;
        if (feeQty < 0 || feeQty >= qtyOut) {
          formError.set(t("record.error.feeInvalid"));
          return;
        }
        const ok = send({
          type: "transfer_holding",
          from_account_id: from.id,
          to_account_id: to.id,
          instrument_id: inst.id,
          quantity_scaled: qtyOut,
          fee_quantity_scaled: feeQty,
          occurred_on: moment.date,
          description: description(),
          attachments: attachments(),
        });
        if (ok) finish();
        else formError.set(ledgerError() ?? t("record.error.saveTransferFailed"));
        return;
      }
      if (mode === "swap") {
        const fromInst = fromInstrument()!;
        const toInst = toInstrument()!;
        const fromQty = parseMinor(fromText(), 8);
        const toQty = parseMinor(toText(), 8);
        if (fromQty === null || fromQty <= 0) {
          formError.set(t("overview.investment.error.invalidQuantity"));
          return;
        }
        if (toQty === null || toQty <= 0) {
          formError.set(t("overview.investment.error.invalidQuantity"));
          return;
        }
        const feeQty = feeOn() && fee().trim() ? parseMinor(fee(), 8) : 0;
        if (feeQty === null || feeQty < 0) {
          formError.set(t("record.error.feeInvalid"));
          return;
        }
        const pairPrice = Math.round(((swapPriceFixed() ? null : tradeUnitPrice()) ?? fromQty / toQty) * 1e8);
        // At the market price of that day, as a sync books one, unless the
        // book has a price of its own for the coin.
        const ownPrice = shown().cryptoFiatRates.some((rate) => rate.ticker === fromInst.ticker.toUpperCase());
        const legs = [{ code: fromInst.ticker.toUpperCase(), amount: -fromQty }, { code: toInst.ticker.toUpperCase(), amount: toQty }];
        const at = Date.parse(`${moment.date}T${moment.time || "12:00"}:00`);
        const ok = send({
          type: "record_trade",
          account_id: from.id,
          instrument_id: toInst.id,
          side: "buy",
          quantity_scaled: toQty,
          price_scaled: 0,
          fee_minor: 0,
          paid_minor: ownPrice ? null : tradeWorth({ at, legs }, shown().baseCurrency),
          settlement: { instrument_id: fromInst.id, quantity_scaled: fromQty },
          settlement_fee_quantity_scaled: feeQty,
          pair_price_scaled: pairPrice > 0 ? pairPrice : null,
          occurred_on: moment.date,
          description: description(),
          attachments: attachments(),
        });
        if (ok) finish();
        else formError.set(ledgerError() ?? t("overview.investment.error.tradeSaveFailed"));
        return;
      }
      if (mode === "buy" || mode === "sell") {
        const isBuy = mode === "buy";
        const inst = isBuy ? toInstrument()! : fromInstrument()!;
        const investAcct = isBuy ? to : from;
        const cashAcct = isBuy ? from : to;
        const cashCurr = isBuy ? entryCurrency() : transferCurrency();
        const cashScale = scaleOfCode(cashCurr);
        const feeMinorRaw = feeOn() && fee().trim() ? evaluateAmount(fee(), cashScale) : 0;
        if (feeMinorRaw === null || feeMinorRaw < 0) {
          formError.set(t("record.error.feeInvalid"));
          return;
        }
        const unitP = investUnitPrice().trim() ? Number(investUnitPrice().trim()) : null;
        const qty = parseMinor(isBuy ? toText() : amount(), 8);
        if (qty === null || qty <= 0) {
          formError.set(t("overview.investment.error.invalidQuantity"));
          return;
        }
        const cashMinorVal = isBuy ? minor : evaluateAmount(toText(), cashScale);
        if (cashMinorVal === null || cashMinorVal < 0) {
          formError.set(t("record.error.transferTargetAmount"));
          return;
        }
        const valuationCurrency = inst.instrumentType === "crypto" ? shown().baseCurrency : inst.currency;
        const sameCurr = cashCurr === valuationCurrency;
        let paidInInst: number | null = sameCurr ? cashMinorVal : null;
        let feeInInst = sameCurr ? feeMinorRaw : 0;
        if (!sameCurr) {
          const override = investCostBasis().trim() ? parseMinor(investCostBasis(), inst.scale) : null;
          paidInInst = override ?? convertCode(cashMinorVal, cashCurr, valuationCurrency)?.minor ?? null;
          if (paidInInst === null && inst.instrumentType === "crypto") {
            const bench = shown().cryptoFiatRates.find((r) => r.ticker === inst.ticker.toUpperCase());
            if (bench && bench.rateScaled > 0) {
              const unitBase = bench.currency === valuationCurrency
                ? bench.rateScaled / 1e8
                : (convertCode(bench.rateScaled, bench.currency, valuationCurrency)?.minor ?? 0) / 10 ** inst.scale;
              if (unitBase > 0) paidInInst = Math.round((qty / 1e8) * unitBase * 10 ** inst.scale);
            }
          }
          if (paidInInst === null) {
            formError.set(t("record.error.transferTargetAmount"));
            return;
          }
          if (!isBuy && feeMinorRaw > 0) {
            const convertedFee = convertCode(feeMinorRaw, cashCurr, valuationCurrency)?.minor ??
              (cashMinorVal > 0 ? Math.round((feeMinorRaw * paidInInst) / cashMinorVal) : null);
            if (convertedFee === null || convertedFee < 0) {
              formError.set(t("record.error.transferTargetAmount"));
              return;
            }
            feeInInst = convertedFee;
          }
        }
        // A discount lowers the cost, not the price the asset traded at.
        const tradePrice = unitP && unitP > 0
          ? unitP
          : discountMinor() > 0
            ? (price - feeMinorRaw) / 10 ** cashScale / ((qty / 1e8) * Math.max(1, inst.multiplier))
            : 0;
        const ok = send({
          type: "record_trade",
          account_id: investAcct.id,
          cash_account_id: cashAcct.id !== investAcct.id ? cashAcct.id : undefined,
          cash_currency: !sameCurr ? cashCurr : undefined,
          cash_amount_minor: !sameCurr ? cashMinorVal : undefined,
          instrument_id: inst.id,
          side: isBuy ? "buy" : "sell",
          quantity_scaled: qty,
          price_scaled: sameCurr && tradePrice > 0 ? Math.round(tradePrice * 10 ** inst.priceScale) : 0,
          fee_minor: feeInInst,
          paid_minor: paidInInst,
          discount_minor: discountMinor(),
          occurred_on: moment.date,
          description: description(),
          attachments: attachments(),
        });
        if (ok) finish();
        else formError.set(ledgerError() ?? t("overview.investment.error.tradeSaveFailed"));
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
      let targetMinor = price;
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
        amount_minor: price,
        discount_minor: discountMinor(),
        currency: entryCurrency(),
        to_currency: targetCurrency,
        to_amount_minor: targetMinor,
        fee_minor: feeMinor,
        fee_currency: feeCode(),
        occurred_on: moment.date,
        occurred_time: moment.time,
        description: description(),
        attachments: attachments(),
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
        type: "post_refund",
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
      applyPayload({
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
      payee: payee().trim(),
      event_id: eventId(),
      exclude_from_income_expense: excludeFromIncomeExpense(),
      ...(foreign() ? { price_minor: price, price_currency: entryCurrency() } : {}),
      ...(isExpense()
        ? {
            discount_minor: discountMinor(),
            discount_currency: discountMinor() > 0 && discountCode() !== settleCurrency() ? discountCode() : "",
            reimbursable: reimbursable(),
            exclude_from_budget: excludeFromBudget(),
          }
        : {}),
      attachments: attachments(),
    });
    if (ok) finish();
    else formError.set(t("record.error.saveEntryFailed"));
  };

  const saveLabel = () => {
    if (isTransfer()) {
      const mode = transferMode();
      if (mode === "buy" && toInstrument()) {
        const summary = [toText().trim() ? `${toText().trim()} ${toInstrument()!.ticker}` : toInstrument()!.ticker]
          .filter(Boolean)
          .join(" ");
        return t("portfolio.buyAction", { summary });
      }
      if (mode === "sell" && fromInstrument()) {
        const summary = [amount().trim() ? `${amount().trim()} ${fromInstrument()!.ticker}` : fromInstrument()!.ticker]
          .filter(Boolean)
          .join(" ");
        return t("portfolio.sellAction", { summary });
      }
      if (mode === "swap" && fromInstrument() && toInstrument()) {
        return `${t("record.invest.modeSwap")} · ${fromInstrument()!.ticker} → ${toInstrument()!.ticker}`;
      }
      if (mode === "holding_transfer" && fromInstrument()) {
        return `${t("record.invest.modeHoldingTransfer")} · ${fromInstrument()!.ticker}`;
      }
      return t("record.button.saveTransfer");
    }
    if (kind() === "expense") return t("record.button.saveExpense");
    if (kind() === "income") return t("record.button.saveIncome");
    return t("record.button.saveRefund");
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
    <Card class="gap-3" style={{ paddingHorizontal: 16, paddingVertical: 16 }}>
      <If when={involvesInvestment()}>
        <View testID="transfer-operation-summary" class="rounded-(--radius) border border-primary/30 bg-muted px-3 py-2">
          <View class="flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
            <Text class="text-xs text-muted-foreground">{t("record.invest.operationSummary")}</Text>
            <Text class="text-sm font-semibold text-primary">{transferOperationLabel()}</Text>
          </View>
          <Text class="pt-0.5 text-sm text-foreground">{transferSummary()}</Text>
        </View>
      </If>
      <If when={isTransfer()}>
        {/* What goes out, beside the account it leaves. */}
        <View class="flex-row flex-wrap items-center gap-2">
          <AccountPicker
            testID="transfer-from"
            label={t("record.field.from")}
            optionLabel={(item) => t("record.field.fromAccount", { name: item.name })}
            accounts={accounts()}
            value={account()}
            onPick={(id) => {
              accountId.set(id);
              const next = accounts().find((a) => a.id === id);
              if (!isInvestAccount(next)) fromInstrumentId.set("");
                if (isInvestAccount(next) && isInvestAccount(targetAccount()) && next?.id !== targetAccount()?.id && fromInstrumentId()) {
                  toInstrumentId.set(fromInstrumentId());
                }
            }}
          />
          <If
            when={isInvestAccount(account())}
            else={<CurrencyPicker testID="transfer-currency" value={entryCurrency()} choices={account()?.currencies ?? []} onPick={(code) => currency.set(code)} />}
          >
            <TransferUnitPicker
              testID="transfer-currency"
              title={t("record.invest.fromAsset")}
              account={account()!}
              cashCurrency={entryCurrency()}
              instrumentId={fromInstrumentId()}
              cashChoices={account()?.currencies ?? []}
              onPickCash={(code) => {
                fromInstrumentId.set("");
                currency.set(code);
              }}
              onPickInstrument={(instId) => {
                fromInstrumentId.set(instId);
                if (targetAccount()?.id !== account()?.id && isInvestAccount(targetAccount())) {
                  toInstrumentId.set(instId);
                }
              }}
            />
          </If>
        </View>
      </If>
      {/* The amount keeps a line of its own: the panel is narrow on every screen. */}
      <View class="min-w-0 flex-row items-center gap-3">
        <If when={!isTransfer()}>
          <View class="flex-row">
            <CurrencyPicker testID="record-currency" value={entryCurrency()} choices={isRecovery() ? [entryCurrency()] : undefined} onPick={(code) => currency.set(code)} />
          </View>
        </If>
        <AmountField
          testID="record-amount"
          field="amount"
          placeholder={fromText() || (fromInstrument() ? "0" : undefined)}
          label={
            fromInstrument()
              ? t("record.invest.unitsOut", { ticker: fromInstrument()!.ticker })
              : isTransfer()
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
      <If when={transferMode() === "buy" && account() !== undefined}>
        <Text testID="record-available-cash" class="text-xs text-muted-foreground">
          {t("portfolio.availableCash", {
            amount: money(
              account()!.balances.find((b) => b.currency === entryCurrency())?.amountMinor ?? 0,
              entryScale(),
              entryCurrency(),
            ),
          })}
        </Text>
      </If>
      <If when={fromInstrument() !== undefined && holdingQtyOf(account()?.id, fromInstrument()?.id) > 0}>
        <View class="flex-row items-center justify-between gap-2">
          <Text testID="record-available-holding" class="text-xs text-muted-foreground">
            {t("portfolio.availableToken", {
              ticker: fromInstrument()!.ticker,
              qty: trimScaled(holdingQtyOf(account()?.id, fromInstrument()?.id)),
            })}
          </Text>
          <View
            role="button"
            testID="record-sell-all"
            onPress={() => {
              const qty = trimScaled(holdingQtyOf(account()?.id, fromInstrument()?.id));
              amount.set(qty);
            }}
            class="rounded-full border border-primary/50 bg-muted px-2.5 py-0.5 active:opacity-70"
          >
            <Text class="text-xs font-medium text-primary">{t("portfolio.sellAll")}</Text>
          </View>
        </View>
      </If>
      <If when={sum("amount")}>
        <Text testID="record-sum" class="text-sm text-muted-foreground">{sum("amount") ?? ""}</Text>
      </If>
      <If when={discountable() && discountOn()}>
        <View class="flex-col gap-2 border-t border-border pt-2 sm:flex-row sm:items-center">
          <Icon size="sm" name="discount" color={token("up")} />
          <Text class="text-sm text-muted-foreground">{t("record.field.discount")}</Text>
          <If when={isExpense()}>
            <CurrencyPicker
              testID="record-discount-currency"
              value={discountCode()}
              onPick={(code) => discountCurrency.set(code)}
            />
          </If>
          <AmountField testID="record-discount" field="discount" small label={t("record.field.discount")} />
          <If when={!foreign()}>
            <Text testID="record-paid" class="text-sm text-muted-foreground">
              {t(isTransfer() && transferMode() === "cash" ? "record.field.sent" : "record.field.paid", {
                amount: money(Math.max(0, (priceMinor() ?? 0) - discountMinor()), entryScale(), entryCurrency()),
              })}
            </Text>
          </If>
        </View>
      </If>
      <If when={foreign()}>
        <View testID="record-settle" class="gap-1 border-t border-border pt-2">
          <View class="min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
            <Icon size="sm" name="assets" color={token("muted-foreground")} />
            <Text class="text-sm text-muted-foreground">{t(isExpense() ? "record.field.paidIn" : "record.field.receivedIn")}</Text>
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
              label={t(isExpense() ? "record.field.paidIn" : "record.field.receivedIn")}
              placeholder={estimateText()}
            />
          </View>
          <If when={rateMissing() && !paid().trim()}>
            <View class="flex-col gap-2 sm:flex-row sm:items-center">
              <Text class="text-xs text-muted-foreground">{t("record.field.rateOne", { from: entryCurrency() })}</Text>
              <Input
                testID="record-paid-rate"
                value={paidRate()}
                placeholder={t("record.field.ratePlaceholder")}
                keyboardType="decimal-pad"
                onFocus={() => activeField.set(null)}
                onChange={(event) => paidRate.set(event.value)}
                class="w-full rounded-(--radius) border border-input bg-background px-2 py-1 text-sm text-foreground sm:w-28"
              />
              <Text class="text-xs text-muted-foreground">{settleCurrency()}</Text>
            </View>
          </If>
          <Text testID="record-paid-hint" class="text-xs text-muted-foreground">
            {t(
              `record.field.${isExpense() ? "paid" : "received"}${
                paid().trim()
                  ? "Typed"
                  : paidEstimate() === null
                    ? "NoRate"
                    : rateMissing()
                      ? "ByRate"
                      : paidEstimate()?.live
                        ? "Market"
                        : "Estimated"
              }`,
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
        <View class="items-center">
          <View
            role="button"
            testID="record-swap-sides"
            accessibilityLabel={t("record.field.swapSides")}
            onPress={swapTransferSides}
            class="flex-row items-center gap-1.5 rounded-full border border-input bg-background px-3 py-1.5 active:opacity-70"
          >
            <Text class="text-base font-semibold text-primary">⇄</Text>
            <Text class="text-xs font-medium text-primary">{t("record.field.swapSides")}</Text>
          </View>
        </View>
      </If>
      <If when={isTransfer()}>
        {/* What comes in, beside the account it reaches. */}
        <View class="gap-3 border-t border-border pt-4">
          <View class="flex-row flex-wrap items-center gap-2">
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
              onPick={(id) => {
                toAccountId.set(id);
                const next = accounts().find((a) => a.id === id);
                if (!isInvestAccount(next)) toInstrumentId.set("");
                if (isInvestAccount(next) && isInvestAccount(account()) && next?.id !== account()?.id && fromInstrumentId()) {
                  toInstrumentId.set(fromInstrumentId());
                }
              }}
            />
            <If
              when={isInvestAccount(targetAccount())}
              else={
                <CurrencyPicker
                  testID="transfer-to-currency"
                  value={transferCurrency()}
                  choices={incomingCodes()}
                  onPick={(code) => toCurrency.set(code)}
                />
              }
            >
              <TransferUnitPicker
                testID="transfer-to-currency"
                title={t("record.invest.toAsset")}
                account={targetAccount()!}
                cashCurrency={transferCurrency()}
                instrumentId={toInstrumentId()}
                cashChoices={incomingCodes()}
                excludeInstrumentId={account()?.id === targetAccount()?.id ? fromInstrumentId() : undefined}
                onPickCash={(code) => {
                  toInstrumentId.set("");
                  toCurrency.set(code);
                }}
                onPickInstrument={(instId) => {
                  toInstrumentId.set(instId);
                  const f = fromInstrument();
                  const dst = shown().instruments.find((i) => i.id === instId);
                  if (f && dst && f.id !== dst.id && f.instrumentType === "crypto" && dst.instrumentType === "crypto") {
                    investUnitPrice.set("");
                    void loadPrices([{ legs: [f, dst].map((item) => ({ code: item.ticker.toUpperCase(), amount: 0 })) }], account()?.institution ?? "");
                    if (defaultPairPrice(dst.ticker, f.ticker, account()?.institution) === null) void refreshCryptoQuotes();
                  }
                }}
              />
            </If>
          </View>
          <View class="min-w-0 flex-row items-center">
            <If
              when={transferMode() !== "cash" || transferCurrency() !== entryCurrency()}
              else={<Text class="text-sm text-muted-foreground">{t("record.field.sameAmount")}</Text>}
            >
              <AmountField
                testID="record-to-amount"
                field="toAmount"
                small
                label={
                  toInstrument()
                    ? t("record.invest.unitsIn", { ticker: toInstrument()!.ticker })
                    : t("record.field.receivedAmount", { currency: transferCurrency() })
                }
                placeholder={
                  transferMode() === "holding_transfer"
                    ? amount().trim() || "0"
                    : transferMode() !== "cash" && toText()
                    ? toText()
                    : toInstrument()
                      ? "0"
                      : receivedEstimate() === null
                        ? undefined
                        : decimalText(receivedEstimate() ?? 0, transferScale())
                }
              />
            </If>
          </View>
          <If when={transferMode() === "cash" && transferCurrency() !== entryCurrency()}>
          <View class="min-w-0 flex-col gap-2 pt-1 sm:flex-row sm:items-center">
              <Text class="text-xs text-muted-foreground">
                {t("record.field.transferRate", { from: entryCurrency() })}
              </Text>
              <Input
                testID="record-transfer-rate"
                value={transferRateInput()}
                placeholder={impliedTransferRate() || t("record.field.ratePlaceholder")}
                keyboardType="decimal-pad"
                onFocus={() => activeField.set(null)}
                onChange={(event) => onTransferRateChange(event.value)}
                class="w-full rounded-(--radius) border border-input bg-background px-2 py-1 text-sm text-foreground sm:w-28"
              />
              <Text class="text-xs text-muted-foreground">{transferCurrency()}</Text>
            </View>
          </If>
          <If when={transferMode() === "buy" || transferMode() === "sell" || transferMode() === "swap"}>
            <View class="min-w-0 flex-col gap-2 pt-1 sm:flex-row sm:items-center">
              <Text class="text-xs text-muted-foreground">
                {t("portfolio.pairPrice", {
                  pair: transferMode() === "swap"
                    ? `${toInstrument()?.ticker ?? ""}/${fromInstrument()?.ticker ?? ""}`
                    : transferMode() === "buy"
                      ? `${toInstrument()?.ticker ?? ""}/${entryCurrency()}`
                      : `${fromInstrument()?.ticker ?? ""}/${transferCurrency()}`,
                })}
              </Text>
              <Input
                testID="record-invest-price"
                value={swapPriceFixed() ? impliedInvestPrice() : investUnitPrice()}
                placeholder={impliedInvestPrice() || "0"}
                keyboardType="decimal-pad"
                onFocus={() => activeField.set(null)}
                onChange={(event) => onInvestPriceChange(event.value)}
                class="w-full rounded-(--radius) border border-input bg-background px-2 py-1 text-sm text-foreground sm:w-32"
              />
            </View>
          </If>
          <If when={calculatedTotal() !== null}>
            <View
              role="button"
              testID="record-use-calculated"
              onPress={() => (transferMode() === "buy" ? amount : toAmount).set("")}
              class="self-start active:opacity-70"
            >
              <Text class="text-xs text-primary">{t("portfolio.useCalculated", { amount: calculatedTotal() ?? "" })}</Text>
            </View>
          </If>
          <If when={crossCurrencyNeedCost() !== null}>
            <View class="flex-col gap-2 pt-1 sm:flex-row sm:items-center">
              <Text class="text-xs text-muted-foreground">
                {t("record.invest.costInCurrency", { currency: crossCurrencyNeedCost()!.currency })}
              </Text>
              <Input
                testID="record-invest-cost"
                value={investCostBasis()}
                placeholder="0.00"
                keyboardType="decimal-pad"
                onFocus={() => activeField.set(null)}
                onChange={(event) => investCostBasis.set(event.value)}
                class="w-full rounded-(--radius) border border-input bg-background px-2 py-1 text-sm text-foreground sm:w-32"
              />
            </View>
          </If>
          <If when={investCashShort() !== null}>
            <Text testID="record-cash-short-warn" class="rounded-(--radius) bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
              {t("portfolio.cashShortWarn", investCashShort()!)}
            </Text>
          </If>
          <If when={investHoldingShort() !== null}>
            <Text testID="record-holding-short-warn" class="rounded-(--radius) bg-muted px-2.5 py-1.5 text-xs text-down">
              {transferMode() === "sell"
                ? t("portfolio.oversellWarn", investHoldingShort()!)
                : t("portfolio.tokenShortWarn", investHoldingShort()!)}
            </Text>
          </If>
          <If when={canAddIncomingCurrency()}>
            <Text testID="transfer-to-holds" class="text-xs text-muted-foreground">
              {t("record.field.targetHolds", { name: targetAccount()?.name ?? "", code: transferCurrency() })}
            </Text>
          </If>
        </View>
        <If when={feeOn()}>
            <View class="min-w-0 flex-col gap-2 border-t border-border pt-2 sm:flex-row sm:items-center">
            <Icon size="sm" name="fx" color={token("muted-foreground")} />
            <Text class="text-sm text-muted-foreground">
              {transferMode() === "holding_transfer" || transferMode() === "swap"
                ? t("record.invest.feeUnits", { ticker: fromInstrument()?.ticker ?? "" })
                : t("record.field.fee")}
            </Text>
            <If when={transferMode() !== "holding_transfer" && transferMode() !== "swap"}>
              <CurrencyPicker testID="record-fee-currency" value={feeCode()} choices={account()?.currencies ?? []} onPick={(code) => feeCurrency.set(code)} />
            </If>
            <AmountField testID="record-fee" field="fee" small label={t("record.field.fee")} placeholder={transferMode() === "holding_transfer" || transferMode() === "swap" ? "0" : undefined} />
          </View>
        </If>
        <If when={transferMode() === "buy" && toInstrument() !== undefined}>
          <Text testID="record-invest-hint" class="text-xs text-muted-foreground">
            {t("record.hint.investBuy", { from: `${account()?.name ?? ""} ${entryCurrency()}`, ticker: toInstrument()!.ticker })}
          </Text>
        </If>
        <If when={transferMode() === "sell" && fromInstrument() !== undefined}>
          <Text testID="record-invest-hint" class="text-xs text-muted-foreground">
            {t("record.hint.investSell", { ticker: fromInstrument()!.ticker, to: `${targetAccount()?.name ?? ""} ${transferCurrency()}` })}
          </Text>
        </If>
        <If when={transferMode() === "swap" && fromInstrument() !== undefined && toInstrument() !== undefined}>
          <Text testID="record-invest-hint" class="text-xs text-muted-foreground">
            {t("record.hint.investSwap", { from: fromInstrument()!.ticker, to: toInstrument()!.ticker })}
          </Text>
        </If>
        <If when={transferMode() === "holding_transfer"}>
          <Text testID="record-invest-hint" class="text-xs text-muted-foreground">
            {t("record.hint.investTransfer")}
          </Text>
        </If>
      </If>
    </Card>
  );

  const hasPayee = () => !isTransfer() && !isRecovery();
  /** What the entry is kept out of, in words; empty: nothing. */
  const excludedFrom = () => {
    if (excludeFromIncomeExpense() && excludeFromBudget()) return t("record.field.excludeFromBoth");
    if (excludeFromIncomeExpense()) return t("record.field.excludeFromIncomeExpense");
    return excludeFromBudget() ? t("record.field.excludeFromBudget") : "";
  };

  /** Account, date, extras and note: above the keypad when it is on. */
  const details = () => (
    <View class="gap-2">
      {/* Detail controls wrap on phones. A horizontal form scroll makes labels
       * and icons appear clipped and conflicts with the sheet's back gesture. */}
      <View class="flex-row flex-wrap items-center gap-2">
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
        <If when={discountable()}>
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
        </If>
        <If when={isExpense()}>
          <DetailChip
            icon="reimburse"
            testID="record-reimbursable"
            label={t("record.field.reimbursable")}
            active={reimbursable()}
            onPress={() => reimbursable.set(!reimbursable())}
          />
        </If>
        <If when={hasPayee()}>
          <DetailChip
            icon="exclude"
            testID="record-exclude"
            label={excludedFrom() || t(isExpense() ? "record.field.exclude" : "record.field.excludeFromIncomeExpense")}
            active={excludedFrom() !== ""}
            onPress={() =>
              // Income has only one to choose, so the chip is the choice.
              isExpense() ? excludeOpen.set(!excludeOpen()) : excludeFromIncomeExpense.set(!excludeFromIncomeExpense())
            }
          />
        </If>
        <If when={!isRecovery()}>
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
        <If when={hasPayee() && liveEvents().length > 0}>
          <DetailChip
            icon="goal"
            testID="record-event"
            label={eventName(eventId()) || t("record.field.event")}
            active={eventId() !== ""}
            onPress={() => eventsOpen.set(!eventsOpen())}
          />
        </If>
      </View>
      <If when={isExpense() && excludeOpen()}>
        <View class="flex-row flex-wrap gap-1.5">
          <Chip
            testID="record-exclude-income-expense"
            label={t("record.field.excludeFromIncomeExpense")}
            selected={excludeFromIncomeExpense()}
            onPress={() => excludeFromIncomeExpense.set(!excludeFromIncomeExpense())}
          />
          <Chip
            testID="record-exclude-budget"
            label={t("record.field.excludeFromBudget")}
            selected={excludeFromBudget()}
            onPress={() => excludeFromBudget.set(!excludeFromBudget())}
          />
        </View>
      </If>
      <If when={hasPayee() && eventsOpen()}>
        <EventPicker testID="record-event" value={eventId()} onPick={(id) => { eventId.set(id); eventsOpen.set(false); }} />
      </If>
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
      <If when={hasPayee()}>
        <PayeeSuggestions testID="record-payee-pick" value={payee()} onPick={(name) => payee.set(name)} />
      </If>
      {/* One line for both, so the categories keep their room on phones. */}
      <View class="flex-row gap-2">
        <If when={hasPayee()}>
          <View class="min-w-0 flex-1 flex-row items-center gap-2 rounded-(--radius) border border-input bg-background px-3">
            <Icon size="sm" name="shopping" color={token("muted-foreground")} />
            <Input
              testID="record-payee"
              value={payee()}
              placeholder={t(isExpense() ? "record.placeholder.payee" : "record.placeholder.payer")}
              onFocus={() => activeField.set(null)}
              onChange={(event) => payee.set(event.value)}
              class="min-w-0 flex-1 bg-transparent py-2 text-sm text-foreground"
            />
          </View>
        </If>
        <View class="min-w-0 flex-1 flex-row items-center gap-2 rounded-(--radius) border border-input bg-background px-3">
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
    </View>
  );

  const status = () => (
    <View class="gap-1">
      <Each of={prefillWarnings()} key={(line) => line}>
        {(line) => <Text testID="record-read-warning" class="text-xs text-muted-foreground">{line()}</Text>}
      </Each>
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
                {t("record.recovery.refundOf", {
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
      <View class="flex-row flex-wrap gap-2" classList={{ hidden: isRecovery() }}>
        <KindButton value="expense" icon="expense" label={t("record.kind.expense")} />
        <KindButton value="income" icon="income" label={t("record.kind.income")} />
        <KindButton value="transfer" icon="fx" label={t("record.kind.transfer")} />
      </View>
      <If when={!isTransfer()}>{amountCard()}</If>
    </View>
  );

  // Every part stays mounted whatever the width: on macOS a Text mounted
  // while the window is being resized can be drawn blank, and crossing the
  // phone width turns the keypad on or off. The keypad and the save button
  // trade places by visibility, the one not in use out of the flow.
  return (
    <View class="min-w-0 flex-1">
      <View class="min-w-0 px-4 pb-1 pt-4">{header()}</View>
      <Scroll testID="record-scroll" class="min-w-0 flex-1">
        <View class="min-w-0 gap-4 px-4 pb-4 pt-2">
          {/* A transfer has two sides and no categories: its card is what scrolls. */}
          <If when={isTransfer()}>{amountCard()}</If>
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
      <View testID="record-dock" class="min-w-0 gap-3 border-t border-border px-4 pt-3" style={{ paddingBottom: Math.max(12, safeArea().bottom) }}>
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
