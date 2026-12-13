// The home screen: net worth, the accounts it is derived from, and the writes
// a user needs first — an opening balance and new accounts. Every figure comes
// from the Book document's postings; no balance is stored.

import { Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import type { Account, AccountPerformance, AclMember, Balance, Currency } from "wealth-native";
import {
  addLocalMember,
  apply,
  canWrite,
  configureRelay,
  confirmRecovery,
  createBook,
  decimalText,
  inviteMemberSync,
  invitePreview,
  joinSync,
  kindLabel,
  money,
  nextCommandId,
  parseMinor,
  postCrossBookTransfer,
  previewSync,
  recoverIdentity,
  repairCrossBookTransfer,
  revokeDevice,
  revokeMember,
  revokeSync,
  rotateEpoch,
  shown,
  startMemberDeviceSync,
  startSync,
  switchBook,
  switchDevice,
  syncRelay,
  syncStatus,
  today,
  transferOwner,
  validDate,
} from "./state";
import { BackupCard } from "./backup";
import { HealthCard } from "./health";
import { SecurityCard } from "./security-view";
import { Button, Card, Pill } from "./ui";
import { WidgetsCard } from "./widgets-view";

const openedAccountId = signal<string | null>(null);

/** Opens one account's detail from a widget, notification or deep link. */
export function openAccountDetail(accountId: string): void {
  openedAccountId.set(accountId);
}
const recoveryCodeInput = signal("");
const recoveryMessage = signal<string | null>(null);
const memberName = signal("");
const memberRole = signal("editor");
const aclMessage = signal<string | null>(null);
const transferRole = signal("editor");
const transferMessage = signal<string | null>(null);
const inviteInput = signal("");
const inviteRole = signal("editor");
const syncMessage = signal<string | null>(null);
const bookName = signal("");
const bookMessage = signal<string | null>(null);
const crossFrom = signal("");
const crossToBook = signal("");
const crossToAccount = signal("");
const crossAmount = signal("");
const crossDescription = signal("");
const crossMessage = signal<string | null>(null);
const relayProviderDraft = signal<string | null>(null);
const relayUrlDraft = signal<string | null>(null);
const relayMessage = signal<string | null>(null);

const LIABILITY_KINDS = ["credit", "loan", "payable"];

const ACCOUNT_KINDS = [
  { value: "cash", label: "现金" },
  { value: "bank", label: "银行" },
  { value: "credit", label: "信用卡" },
  { value: "loan", label: "贷款" },
  { value: "saving", label: "储蓄" },
  { value: "investment", label: "投资" },
  { value: "property", label: "房产" },
  { value: "vehicle", label: "车辆" },
  { value: "collectible", label: "收藏品" },
  { value: "other", label: "其他" },
];

const VALUED_KINDS = ["property", "vehicle", "collectible"];

const INSTRUMENT_TYPES = [
  { value: "stock", label: "股票" },
  { value: "etf", label: "ETF" },
  { value: "fund", label: "基金" },
  { value: "crypto", label: "加密货币" },
  { value: "option", label: "期权" },
  { value: "bond", label: "债券" },
];

const COST_BASIS_METHODS = [
  { value: "wac", label: "WAC 移动平均" },
  { value: "fifo", label: "FIFO 先进先出" },
  { value: "lifo", label: "LIFO 后进先出" },
  { value: "hifo", label: "HIFO 最高成本" },
];

const CORPORATE_ACTION_KINDS = [
  { value: "split", label: "拆股" },
  { value: "bonus", label: "送股" },
  { value: "rights", label: "配股" },
  { value: "conversion", label: "转换" },
];

const QUANTITY_SCALE = 8;

/** Formats a scaled quantity without trailing decimal zeros. */
function quantityText(minor: number): string {
  const text = decimalText(minor, QUANTITY_SCALE);
  return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
}

/** Formats a return ratio as a percentage without inventing precision. */
function percent(value: number): string {
  if (!Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 10) return `${(value * 100).toFixed(0)}%`;
  return `${(value * 100).toFixed(2)}%`;
}

function Label(props: { children: string }) {
  return <Text class="text-xs font-medium tracking-wider text-muted-foreground">{props.children}</Text>;
}

function Stat(props: { label: string; value: string; accent?: string; testID?: string }) {
  return (
    <View class="flex-1 gap-1.5">
      <Label>{props.label}</Label>
      <Text
        testID={props.testID}
        class="text-2xl font-semibold text-foreground"
        style={{ color: props.accent }}
      >
        {props.value}
      </Text>
    </View>
  );
}

function BalanceLine(props: { balance: Balance }) {
  return (
    <Text class="text-sm font-medium text-foreground">
      {money(props.balance.amountMinor, props.balance.scale, props.balance.currency)}
    </Text>
  );
}

function AccountRow(props: { account: Account }) {
  return (
    <View
      role="button"
      testID={`account-${props.account.id}`}
      accessibilityLabel={`账户 ${props.account.name}`}
      onPress={() => openedAccountId.set(props.account.id)}
      class="flex-row items-center gap-4 rounded-(--radius) border border-border bg-card px-4 py-3.5 active:opacity-70"
    >
      <View class="h-10 w-10 items-center justify-center rounded-full bg-muted">
        <Text class="text-sm font-semibold text-foreground">{props.account.name.slice(0, 1)}</Text>
      </View>
      <View class="flex-1 gap-1">
        <Text class="text-base font-medium text-foreground">{props.account.name}</Text>
        <View class="flex-row items-center gap-2">
          <Pill kind={props.account.kind} label={kindLabel(props.account.kind)} />
          <If when={props.account.hidden}>
            <Text class="text-xs text-muted-foreground">已隐藏</Text>
          </If>
          <If when={props.account.archived}>
            <Text class="text-xs text-muted-foreground">已归档</Text>
          </If>
        </View>
      </View>
      <View class="items-end gap-1">
        <Each of={props.account.balances} key={(balance) => balance.currency}>
          {(balance) => <BalanceLine balance={balance()} />}
        </Each>
      </View>
    </View>
  );
}

function OpeningForm() {
  const accountId = signal("");
  const currency = signal("");
  const amount = signal("");
  const date = signal(today());
  const formError = signal<string | null>(null);
  const selectable = () => shown().accounts.filter((item) => !item.archived);
  const chosen = () => accountId() || selectable()[0]?.id || "";
  const account = () => selectable().find((item) => item.id === chosen());
  const chosenCurrency = () =>
    currency() || account()?.primaryCurrency || shown().baseCurrency;
  const chosenScale = () =>
    shown().currencies.find((item) => item.code === chosenCurrency())?.scale ??
    shown().baseScale;

  return (
    <Card class="gap-3">
      <View class="gap-1">
        <Text class="text-base font-semibold text-foreground">记录期初余额</Text>
        <Text class="text-xs text-muted-foreground">从正确的起点开始，之后的余额都由流水推导。</Text>
      </View>
      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">账户</Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={selectable()} key={(item) => item.id}>
            {(item) => (
              <View
                role="button"
                testID={`opening-account-${item().id}`}
                onPress={() => accountId.set(item().id)}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": chosen() === item().id,
                  "border-input": chosen() !== item().id,
                }}
              >
                <Text class="text-sm text-foreground">{item().name}</Text>
              </View>
            )}
          </Each>
        </View>
      </View>
      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">币种</Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={shown().currencies} key={(item) => item.code}>
            {(item) => (
              <View
                role="button"
                testID={`opening-currency-${item().code}`}
                onPress={() => currency.set(item().code)}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": chosenCurrency() === item().code,
                  "border-input": chosenCurrency() !== item().code,
                }}
              >
                <Text class="text-sm text-foreground">{item().code}</Text>
              </View>
            )}
          </Each>
        </View>
      </View>
      <View class="flex-col gap-3 sm:flex-row">
        <View class="flex-1 gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">
            {`金额（${chosenCurrency()}）`}
          </Text>
          <Input
            testID="opening-amount"
            value={amount()}
            placeholder="0.00"
            keyboardType="decimal-pad"
            onChange={(event) => amount.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
          />
        </View>
        <View class="flex-1 gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">日期</Text>
          <Input
            testID="opening-date"
            value={date()}
            placeholder="2026-12-07"
            onChange={(event) => date.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
          />
        </View>
      </View>
      <If when={formError() !== null}>
        <Text class="text-xs text-down">{formError() ?? ""}</Text>
      </If>
      <Button
        label="保存期初余额"
        testID="post-opening"
        disabled={!account()}
        onPress={() => {
          const target = account();
          if (!target) {
            formError.set("先创建一个账户");
            return;
          }
          const minor = parseMinor(amount(), chosenScale());
          if (minor === null) {
            formError.set("金额格式不正确，最多两位小数");
            return;
          }
          if (minor === 0) {
            formError.set("期初余额不能为零");
            return;
          }
          if (!validDate(date())) {
            formError.set("日期格式应为 2026-12-07");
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
                type: "post_opening",
                account_id: target.id,
                amount_minor: minor,
                currency: chosenCurrency(),
                occurred_on: date(),
                description: "期初余额",
              },
            }),
          );
          if (ok) {
            amount.set("");
            formError.set(null);
          }
        }}
      />
    </Card>
  );
}

function AccountForm() {
  const name = signal("");
  const kind = signal("bank");
  const formError = signal<string | null>(null);
  const created = signal<string | null>(null);

  return (
    <Card class="gap-3">
      <View class="gap-1">
        <Text class="text-base font-semibold text-foreground">添加账户</Text>
        <Text class="text-xs text-muted-foreground">信用卡和贷款是负余额账户，还款用转账。</Text>
      </View>
      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">名称</Text>
        <Input
          testID="account-name"
          value={name()}
          placeholder="例如：招行信用卡"
          onChange={(event) => {
            name.set(event.value);
            created.set(null);
          }}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
      </View>
      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">类型</Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={ACCOUNT_KINDS} key={(item) => item.value}>
            {(item) => (
              <View
                role="button"
                testID={`account-kind-${item().value}`}
                onPress={() => kind.set(item().value)}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": kind() === item().value,
                  "border-input": kind() !== item().value,
                }}
              >
                <Text class="text-sm text-foreground">{item().label}</Text>
              </View>
            )}
          </Each>
        </View>
      </View>
      <If when={formError() !== null}>
        <Text class="text-xs text-down">{formError() ?? ""}</Text>
      </If>
      <If when={created() !== null}>
        <Text testID="account-created" class="text-xs text-up">
          {`已添加账户「${created() ?? ""}」。`}
        </Text>
      </If>
      <Button
        label="添加账户"
        testID="create-account"
        onPress={() => {
          created.set(null);
          const trimmed = name().trim();
          if (!trimmed) {
            formError.set("账户需要一个名字");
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
                type: "create_account",
                name: trimmed,
                kind: kind(),
                currency: shown().baseCurrency,
              },
            }),
          );
          if (ok) {
            name.set("");
            formError.set(null);
            created.set(trimmed);
          } else {
            formError.set("创建失败，请检查账户名");
          }
        }}
      />
    </Card>
  );
}

function FxRateRow(props: { currency: Currency }) {
  const input = signal("");
  const rowError = signal<string | null>(null);
  const quote = () => {
    const base = shown().baseCurrency;
    const direct = shown().fxRates.find(
      (rate) => rate.fromCurrency === props.currency.code && rate.toCurrency === base,
    );
    if (direct) return decimalText(direct.rateScaled, direct.scale);
    const inverse = shown().fxRates.find(
      (rate) => rate.fromCurrency === base && rate.toCurrency === props.currency.code,
    );
    if (inverse && inverse.rateScaled > 0) {
      return decimalText(Math.round(10 ** 16 / inverse.rateScaled), 8);
    }
    return null;
  };

  const save = () => {
    const minor = parseMinor(input(), 8);
    if (minor === null || minor <= 0) {
      rowError.set("汇率格式不正确");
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
          type: "set_fx_rate",
          from_currency: props.currency.code,
          to_currency: shown().baseCurrency,
          rate_scaled: minor,
          occurred_on: today(),
        },
      }),
    );
    if (ok) {
      input.set("");
      rowError.set(null);
    } else {
      rowError.set("汇率保存失败");
    }
  };

  return (
    <View class="gap-2">
      <View class="flex-row items-center justify-between">
        <Text class="text-sm text-foreground">{`1 ${props.currency.code}`}</Text>
        <Text
          testID={`fx-current-${props.currency.code}`}
          class="text-sm font-medium text-foreground"
        >
          {quote() === null ? "缺汇率" : `= ${quote()} ${shown().baseCurrency}`}
        </Text>
      </View>
      <View class="flex-row items-center gap-2">
        <Input
          testID={`fx-rate-${props.currency.code}`}
          value={input()}
          placeholder={quote() ?? "例如 7.2"}
          keyboardType="decimal-pad"
          onChange={(event) => input.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          label="保存"
          testID={`save-fx-${props.currency.code}`}
          variant="ghost"
          onPress={save}
        />
      </View>
      <If when={rowError() !== null}>
        <Text class="text-xs text-down">{rowError() ?? ""}</Text>
      </If>
    </View>
  );
}

function FxRates() {
  const foreign = () => shown().currencies.filter((item) => item.code !== shown().baseCurrency);
  return (
    <Card class="gap-3">
      <View class="gap-1">
        <Text class="text-base font-semibold text-foreground">汇率</Text>
        <Text class="text-xs text-muted-foreground">
          净资产与分类合计按这里的汇率折算；缺汇率时明确警告，不按 1:1。
        </Text>
      </View>
      <If when={foreign().length === 0}>
        <Text class="text-sm text-muted-foreground">账本只有基础币种。</Text>
      </If>
      <Each of={foreign()} key={(item) => item.code}>
        {(item) => <FxRateRow currency={item()} />}
      </Each>
    </Card>
  );
}

function BillLines(props: { accountId: string }) {
  const bill = () => shown().creditCards.find((item) => item.accountId === props.accountId) ?? null;
  const dates = () => {
    const current = bill();
    return current === null
      ? ""
      : `账单日 ${current.statementOn} · 还款日 ${current.dueOn} · 宽限至 ${current.graceUntil}`;
  };
  const status = () => bill()?.status ?? "";
  const amount = (minor: number) => {
    const current = bill();
    return current === null ? "" : money(minor, current.scale, current.currency);
  };
  return (
    <View class="gap-2">
      <Text testID="cc-dates" class="text-xs text-muted-foreground">{dates()}</Text>
      <Text testID="cc-status" class="text-sm font-medium text-foreground">{status()}</Text>
      <View class="flex-row items-center justify-between">
        <Text class="text-xs text-muted-foreground">已出账</Text>
        <Text testID="cc-billed" class="text-sm text-foreground">
          {amount(bill()?.billedMinor ?? 0)}
        </Text>
      </View>
      <View class="flex-row items-center justify-between">
        <Text class="text-xs text-muted-foreground">未出账</Text>
        <Text testID="cc-unbilled" class="text-sm text-foreground">
          {amount(bill()?.unbilledMinor ?? 0)}
        </Text>
      </View>
      <View class="flex-row items-center justify-between">
        <Text class="text-xs text-muted-foreground">已还</Text>
        <Text testID="cc-paid" class="text-sm text-foreground">
          {amount(bill()?.paidMinor ?? 0)}
        </Text>
      </View>
      <View class="flex-row items-center justify-between">
        <Text class="text-xs text-muted-foreground">本期剩余</Text>
        <Text testID="cc-remaining" class="text-sm font-medium text-foreground">
          {amount(bill()?.remainingMinor ?? 0)}
        </Text>
      </View>
    </View>
  );
}

function CreditCardCard(props: { account: Account }) {
  const account = () =>
    shown().accounts.find((item) => item.id === props.account.id) ?? props.account;
  const bill = () => shown().creditCards.find((item) => item.accountId === props.account.id);
  const statementDay = signal(String(account().statementDay || 5));
  const dueDay = signal(String(account().dueDay || 25));
  const graceDays = signal(String(account().graceDays));
  const notice = signal<string | null>(null);

  const save = () => {
    const statement = Number.parseInt(statementDay(), 10);
    const due = Number.parseInt(dueDay(), 10);
    const grace = graceDays().trim() === "" ? 0 : Number.parseInt(graceDays(), 10);
    if (!Number.isInteger(statement) || statement < 1 || statement > 31) {
      notice.set("账单日应在 1 到 31 之间");
      return;
    }
    if (!Number.isInteger(due) || due < 1 || due > 31) {
      notice.set("还款日应在 1 到 31 之间");
      return;
    }
    if (!Number.isInteger(grace) || grace < 0 || grace > 30) {
      notice.set("宽限期应在 0 到 30 天之间");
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
          type: "configure_credit_card",
          account_id: account().id,
          statement_day: statement,
          due_day: due,
          grace_days: grace,
        },
      }),
    );
    notice.set(ok ? "账单设置已保存" : "账单设置保存失败");
  };

  return (
    <Card testID="cc-card" class="gap-3">
      <View class="gap-1">
        <Text class="text-base font-semibold text-foreground">信用卡账单</Text>
        <Text class="text-xs text-muted-foreground">
          账单是派生视图：按账单日汇总消费，还款日与宽限期只影响状态，不生成额外事务。
        </Text>
      </View>
      <If when={bill() !== null}>
        <BillLines accountId={props.account.id} />
      </If>
      <If when={bill() === null}>
        <Text class="text-sm text-muted-foreground">设置账单日和还款日后显示账单。</Text>
      </If>
      <View class="flex-row flex-wrap gap-2">
        <View class="flex-1 gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">账单日</Text>
          <Input
            testID="cc-statement-day"
            value={statementDay()}
            keyboardType="number-pad"
            onChange={(event) => statementDay.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
        <View class="flex-1 gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">还款日</Text>
          <Input
            testID="cc-due-day"
            value={dueDay()}
            keyboardType="number-pad"
            onChange={(event) => dueDay.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
        <View class="flex-1 gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">宽限天数</Text>
          <Input
            testID="cc-grace"
            value={graceDays()}
            keyboardType="number-pad"
            onChange={(event) => graceDays.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
      </View>
      <Button label="保存账单设置" testID="cc-save" disabled={!canWrite()} onPress={save} />
      <If when={notice() !== null}>
        <Text testID="cc-message" class="text-xs text-muted-foreground">{notice() ?? ""}</Text>
      </If>
    </Card>
  );
}

function InvestmentCard(props: { account: Account }) {
  const ticker = signal("");
  const mic = signal("");
  const instrumentName = signal("");
  const instrumentType = signal("stock");
  const instrumentMessage = signal<string | null>(null);
  const tradeInstrument = signal("");
  const tradeSide = signal("buy");
  const tradeQuantity = signal("");
  const tradePrice = signal("");
  const tradeFee = signal("");
  const tradeDate = signal(today());
  const tradeMessage = signal<string | null>(null);
  const incomeKind = signal("dividend");
  const incomeInstrument = signal("");
  const incomeGross = signal("");
  const incomeTax = signal("");
  const incomePrice = signal("");
  const incomeDate = signal(today());
  const incomeMessage = signal<string | null>(null);
  const priceInstrument = signal("");
  const priceAmount = signal("");
  const priceDate = signal(today());
  const priceMessage = signal<string | null>(null);
  const costBasisPending = signal<string | null>(null);
  const costBasisMessage = signal<string | null>(null);
  const actionKind = signal("split");
  const actionInstrument = signal("");
  const actionTarget = signal("");
  const actionRatioNum = signal("2");
  const actionRatioDen = signal("1");
  const actionQuantity = signal("");
  const actionPrice = signal("");
  const actionDate = signal(today());
  const actionMessage = signal<string | null>(null);
  const instrumentMultiplier = signal("1");
  const instrumentUnderlying = signal("");
  const instrumentOptionKind = signal("call");
  const instrumentStrike = signal("");
  const instrumentExpiry = signal("");
  const instrumentFaceValue = signal("");
  const instrumentCouponRate = signal("");
  const instrumentCouponFrequency = signal("2");
  const instrumentMaturity = signal("");
  const instrumentConversion = signal("");
  const instrumentConversionNum = signal("1");
  const instrumentConversionDen = signal("1");
  const optionActionKind = signal("expire");
  const optionActionInstrument = signal("");
  const optionActionDate = signal(today());
  const optionActionMessage = signal<string | null>(null);
  const bondActionKind = signal("coupon");
  const bondActionInstrument = signal("");
  const bondActionDate = signal(today());
  const bondActionMessage = signal<string | null>(null);

  const holdings = () =>
    shown().holdings.filter((holding) => holding.accountId === props.account.id);
  const selectedTrade = () =>
    shown().instruments.find((instrument) => instrument.id === tradeInstrument()) ?? null;
  const selectedPrice = () => {
    const explicit = shown().instruments.find(
      (instrument) => instrument.id === priceInstrument(),
    );
    if (explicit) return explicit;
    // Imported holdings arrive without the create flow that selects an
    // instrument, so default the price form to the account's first holding.
    const first = holdings()[0];
    return (
      shown().instruments.find((instrument) => instrument.id === first?.instrumentId) ?? null
    );
  };
  const selectedIncomeInstrument = () =>
    shown().instruments.find((instrument) => instrument.id === incomeInstrument()) ?? null;
  const selectedActionInstrument = () =>
    shown().instruments.find((instrument) => instrument.id === actionInstrument()) ?? null;
  const selectedOptionActionInstrument = () =>
    shown().instruments.find((instrument) => instrument.id === optionActionInstrument()) ?? null;
  const selectedBondActionInstrument = () =>
    shown().instruments.find((instrument) => instrument.id === bondActionInstrument()) ?? null;
  const lotsOf = (instrumentId: string) =>
    shown().lots.filter(
      (lot) => lot.accountId === props.account.id && lot.instrumentId === instrumentId,
    );
  const holdingsValue = () =>
    holdings().reduce(
      (sum, holding) =>
        holding.missingPrice || holding.missingFx ? sum : sum + holding.marketValueBaseMinor,
      0,
    );

  const createInstrument = () => {
    const code = ticker().trim().toUpperCase();
    const market = mic().trim().toUpperCase();
    const kind = instrumentType();
    if (!code) {
      instrumentMessage.set("证券需要一个代码");
      return;
    }
    const underlying =
      kind === "option"
        ? instrumentUnderlying() ||
          shown().instruments.find((instrument) => instrument.instrumentType !== "option")?.id ||
          ""
        : "";
    let multiplier = 1;
    let strike = 0;
    if (kind === "option") {
      const parsedMultiplier = Number(instrumentMultiplier());
      strike = parseMinor(instrumentStrike(), props.account.primaryScale) ?? 0;
      if (!underlying) {
        instrumentMessage.set("先添加标的证券");
        return;
      }
      if (!Number.isInteger(parsedMultiplier) || parsedMultiplier <= 0) {
        instrumentMessage.set("乘数必须是正整数");
        return;
      }
      if (strike <= 0) {
        instrumentMessage.set("行权价格式不正确");
        return;
      }
      if (!validDate(instrumentExpiry())) {
        instrumentMessage.set("到期日格式应为 2026-12-07");
        return;
      }
      multiplier = parsedMultiplier;
    }
    let faceValue = 0;
    let couponRate = 0;
    let couponFrequency = 0;
    let conversionNum = 0;
    let conversionDen = 0;
    const conversionTarget = kind === "bond" ? instrumentConversion() : "";
    if (kind === "bond") {
      faceValue = parseMinor(instrumentFaceValue(), props.account.primaryScale) ?? 0;
      couponRate = parseMinor(instrumentCouponRate(), 2) ?? 0;
      couponFrequency = Number(instrumentCouponFrequency());
      conversionNum = Number(instrumentConversionNum());
      conversionDen = Number(instrumentConversionDen());
      if (faceValue <= 0) {
        instrumentMessage.set("债券面值格式不正确");
        return;
      }
      if (!Number.isInteger(couponFrequency) || couponFrequency < 0) {
        instrumentMessage.set("付息频率格式不正确");
        return;
      }
      if (couponRate > 0 && couponFrequency <= 0) {
        instrumentMessage.set("有票息时付息频率必须大于零");
        return;
      }
      if (!validDate(instrumentMaturity())) {
        instrumentMessage.set("到期日格式应为 2026-12-07");
        return;
      }
      if (
        conversionTarget &&
        (!Number.isInteger(conversionNum) ||
          conversionNum <= 0 ||
          !Number.isInteger(conversionDen) ||
          conversionDen <= 0)
      ) {
        instrumentMessage.set("转股比例必须是正整数");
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
          type: "create_instrument",
          ticker: code,
          mic: market,
          name: instrumentName().trim(),
          instrument_type: kind,
          currency: props.account.primaryCurrency,
          multiplier,
          underlying_instrument_id: underlying,
          option_kind: kind === "option" ? instrumentOptionKind() : "",
          strike_minor: strike,
          expiry_on: kind === "option" ? instrumentExpiry() : "",
          face_value_minor: faceValue,
          coupon_rate_bps: couponRate,
          coupon_frequency: couponFrequency,
          maturity_on: kind === "bond" ? instrumentMaturity() : "",
          conversion_instrument_id: conversionTarget,
          conversion_ratio_num: conversionTarget ? conversionNum : 0,
          conversion_ratio_den: conversionTarget ? conversionDen : 0,
        },
      }),
    );
    if (!ok) {
      instrumentMessage.set("证券创建失败");
      return;
    }
    const created = shown().instruments.find(
      (instrument) =>
        instrument.ticker === code &&
        instrument.mic === market &&
        instrument.instrumentType === kind,
    );
    if (created) {
      tradeInstrument.set(created.id);
      incomeInstrument.set(created.id);
      priceInstrument.set(created.id);
      actionInstrument.set(created.id);
      if (kind === "option") optionActionInstrument.set(created.id);
      if (kind === "bond") bondActionInstrument.set(created.id);
    }
    ticker.set("");
    mic.set("");
    instrumentName.set("");
    instrumentMessage.set("证券已添加。");
  };

  const saveTrade = () => {
    const instrument = selectedTrade();
    if (!instrument) {
      tradeMessage.set("先选择一只证券");
      return;
    }
    const quantity = parseMinor(tradeQuantity(), QUANTITY_SCALE);
    const price = parseMinor(tradePrice(), instrument.scale);
    const fee = tradeFee().trim() === "" ? 0 : parseMinor(tradeFee(), instrument.scale);
    if (quantity === null || quantity <= 0) {
      tradeMessage.set("数量格式不正确");
      return;
    }
    if (price === null || price < 0) {
      tradeMessage.set("价格格式不正确");
      return;
    }
    if (fee === null || fee < 0) {
      tradeMessage.set("费用格式不正确");
      return;
    }
    if (!validDate(tradeDate())) {
      tradeMessage.set("日期格式应为 2026-12-07");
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
          type: "record_trade",
          account_id: props.account.id,
          instrument_id: instrument.id,
          side: tradeSide(),
          quantity_scaled: quantity,
          price_minor: price,
          fee_minor: fee,
          occurred_on: tradeDate(),
        },
      }),
    );
    if (ok) {
      tradeQuantity.set("");
      tradePrice.set("");
      tradeFee.set("");
      tradeMessage.set(tradeSide() === "buy" ? "买入已记录。" : "卖出已记录。");
    } else {
      tradeMessage.set("交易保存失败");
    }
  };

  const saveIncome = () => {
    const kind = incomeKind();
    const date = incomeDate();
    if (!validDate(date)) {
      incomeMessage.set("日期格式应为 2026-12-07");
      return;
    }
    if (kind === "fee") {
      const amount = parseMinor(incomeGross(), props.account.primaryScale);
      if (amount === null || amount <= 0) {
        incomeMessage.set("费用格式不正确");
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
            type: "record_investment_fee",
            account_id: props.account.id,
            amount_minor: amount,
            currency: props.account.primaryCurrency,
            occurred_on: date,
          },
        }),
      );
      if (ok) {
        incomeGross.set("");
        incomeMessage.set("费用已记录。");
      } else {
        incomeMessage.set("费用保存失败");
      }
      return;
    }
    const instrument = selectedIncomeInstrument();
    if (kind !== "interest" && !instrument) {
      incomeMessage.set("先选择一只证券");
      return;
    }
    const scale = instrument?.scale ?? props.account.primaryScale;
    const currency = instrument?.currency ?? props.account.primaryCurrency;
    const gross = parseMinor(incomeGross(), scale);
    const tax = incomeTax().trim() === "" ? 0 : parseMinor(incomeTax(), scale);
    if (gross === null || gross <= 0) {
      incomeMessage.set("收入格式不正确");
      return;
    }
    if (tax === null || tax < 0 || tax > gross) {
      incomeMessage.set("预扣税必须在零和收入之间");
      return;
    }
    const price =
      kind === "reinvest"
        ? parseMinor(incomePrice(), scale)
        : 0;
    if (kind === "reinvest" && (price === null || price <= 0)) {
      incomeMessage.set("再投资价格格式不正确");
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
          type: "record_investment_income",
          account_id: props.account.id,
          instrument_id: kind === "interest" ? "" : instrument?.id ?? "",
          kind,
          gross_minor: gross,
          tax_minor: tax,
          price_minor: price ?? 0,
          currency,
          occurred_on: date,
        },
      }),
    );
    if (ok) {
      incomeGross.set("");
      incomeTax.set("");
      incomePrice.set("");
      incomeMessage.set("收入已记录。");
    } else {
      incomeMessage.set("收入保存失败");
    }
  };

  const chooseCostBasis = (method: string) => {
    if (method === props.account.costBasis) {
      costBasisPending.set(null);
      return;
    }
    costBasisPending.set(method);
    costBasisMessage.set(null);
  };

  const confirmCostBasis = () => {
    const method = costBasisPending();
    if (method === null) return;
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: {
          type: "set_cost_basis",
          account_id: props.account.id,
          method,
          confirm: true,
        },
      }),
    );
    if (ok) {
      costBasisPending.set(null);
      costBasisMessage.set("成本基础已切换，历史已实现盈亏已重算。");
    } else {
      costBasisMessage.set("成本基础切换失败");
    }
  };

  const saveCorporateAction = () => {
    const kind = actionKind();
    const instrument = selectedActionInstrument();
    if (!instrument) {
      actionMessage.set("先选择一只证券");
      return;
    }
    if (!validDate(actionDate())) {
      actionMessage.set("日期格式应为 2026-12-07");
      return;
    }
    const ratioNum = Number(actionRatioNum());
    const ratioDen = Number(actionRatioDen());
    const needsRatio = kind === "split" || kind === "conversion";
    if (
      needsRatio &&
      (!Number.isInteger(ratioNum) || ratioNum <= 0 || !Number.isInteger(ratioDen) || ratioDen <= 0)
    ) {
      actionMessage.set("比例必须是正整数");
      return;
    }
    if (kind === "split" && ratioNum === ratioDen) {
      actionMessage.set("拆股比例不能是 1:1");
      return;
    }
    if (kind === "conversion") {
      if (!actionTarget()) {
        actionMessage.set("转换需要目标证券");
        return;
      }
      if (actionTarget() === instrument.id) {
        actionMessage.set("目标证券不能是原证券");
        return;
      }
    }
    let quantity = 0;
    if (kind === "bonus" || kind === "rights") {
      const parsed = parseMinor(actionQuantity(), QUANTITY_SCALE);
      if (parsed === null || parsed <= 0) {
        actionMessage.set("数量格式不正确");
        return;
      }
      quantity = parsed;
    }
    let price = 0;
    if (kind === "rights") {
      const parsed = parseMinor(actionPrice(), instrument.scale);
      if (parsed === null || parsed <= 0) {
        actionMessage.set("配股价格格式不正确");
        return;
      }
      price = parsed;
    }
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: {
          type: "record_corporate_action",
          account_id: props.account.id,
          instrument_id: instrument.id,
          kind,
          to_instrument_id: kind === "conversion" ? actionTarget() : "",
          ratio_num: needsRatio ? ratioNum : 0,
          ratio_den: needsRatio ? ratioDen : 0,
          quantity_scaled: quantity,
          price_minor: price,
          occurred_on: actionDate(),
        },
      }),
    );
    if (ok) {
      actionQuantity.set("");
      actionPrice.set("");
      actionMessage.set("公司行动已记录。");
    } else {
      actionMessage.set("公司行动保存失败");
    }
  };

  const saveOptionAction = () => {
    const instrument = selectedOptionActionInstrument();
    if (!instrument) {
      optionActionMessage.set("先选择一只期权");
      return;
    }
    if (!validDate(optionActionDate())) {
      optionActionMessage.set("日期格式应为 2026-12-07");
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
          type: "record_option_action",
          account_id: props.account.id,
          instrument_id: instrument.id,
          kind: optionActionKind(),
          occurred_on: optionActionDate(),
        },
      }),
    );
    if (ok) {
      optionActionMessage.set("期权动作已记录。");
    } else {
      optionActionMessage.set("期权动作保存失败");
    }
  };

  const saveBondAction = () => {
    const instrument = selectedBondActionInstrument();
    if (!instrument) {
      bondActionMessage.set("先选择一只债券");
      return;
    }
    if (!validDate(bondActionDate())) {
      bondActionMessage.set("日期格式应为 2026-12-07");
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
          type: "record_bond_action",
          account_id: props.account.id,
          instrument_id: instrument.id,
          kind: bondActionKind(),
          occurred_on: bondActionDate(),
        },
      }),
    );
    if (ok) {
      bondActionMessage.set("债券动作已记录。");
    } else {
      bondActionMessage.set("债券动作保存失败");
    }
  };

  const savePrice = () => {
    const instrument = selectedPrice();
    if (!instrument) {
      priceMessage.set("先选择一只证券");
      return;
    }
    const amount = parseMinor(priceAmount(), instrument.scale);
    if (amount === null || amount < 0) {
      priceMessage.set("价格格式不正确");
      return;
    }
    if (!validDate(priceDate())) {
      priceMessage.set("日期格式应为 2026-12-07");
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
          type: "set_manual_price",
          instrument_id: instrument.id,
          price_minor: amount,
          currency: instrument.currency,
          occurred_on: priceDate(),
        },
      }),
    );
    if (ok) {
      priceAmount.set("");
      priceMessage.set("手工价格已保存。");
    } else {
      priceMessage.set("价格保存失败");
    }
  };

  return (
    <Card class="gap-4">
      <View class="gap-1">
        <Text class="text-base font-semibold text-foreground">投资持仓</Text>
        <Text testID="investment-holdings" class="text-xs text-muted-foreground">
          {`现金桶与持仓分开：现金记在账户余额里。持仓估值 ${money(
            holdingsValue(),
            shown().baseScale,
            shown().baseCurrency,
          )}。`}
        </Text>
      </View>

      <View class="gap-2 rounded-(--radius) border border-border px-3 py-2.5">
        <Text class="text-sm font-semibold text-foreground">成本基础</Text>
        <Text testID="cost-basis-current" class="text-xs text-muted-foreground">
          {`当前方法：${
            COST_BASIS_METHODS.find((item) => item.value === props.account.costBasis)?.label ??
            props.account.costBasis
          }。切换会按所选方法重算全部历史卖出的已实现盈亏。`}
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={COST_BASIS_METHODS} key={(item) => item.value}>
            {(item) => (
              <View
                role="button"
                testID={`cost-basis-${item().value}`}
                onPress={() => chooseCostBasis(item().value)}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": props.account.costBasis === item().value,
                  "border-input": props.account.costBasis !== item().value,
                }}
              >
                <Text class="text-sm text-foreground">{item().label}</Text>
              </View>
            )}
          </Each>
        </View>
        <If when={costBasisPending() !== null}>
          <Text testID="cost-basis-warning" class="text-xs text-down">
            {`切换为 ${
              COST_BASIS_METHODS.find((item) => item.value === costBasisPending())?.label ??
              costBasisPending()
            } 会重算历史已实现盈亏，请确认。`}
          </Text>
          <View class="flex-row gap-2">
            <Button label="确认切换" testID="cost-basis-confirm" onPress={confirmCostBasis} />
            <Button
              label="取消"
              testID="cost-basis-cancel"
              onPress={() => costBasisPending.set(null)}
            />
          </View>
        </If>
        <If when={costBasisMessage() !== null}>
          <Text testID="cost-basis-message" class="text-xs text-muted-foreground">
            {costBasisMessage() ?? ""}
          </Text>
        </If>
      </View>

      <If when={holdings().length === 0}>
        <Text class="text-xs text-muted-foreground">还没有持仓；先添加证券，再记录买入。</Text>
      </If>

      <Each of={holdings()} key={(holding) => `${holding.accountId}-${holding.instrumentId}`}>
        {(holding) => (
          <View class="gap-1.5 rounded-(--radius) border border-border px-3 py-2.5">
            <View class="flex-row items-center justify-between gap-3">
              <Text class="text-sm font-medium text-foreground">
                {`${holding().ticker} · ${holding().name}`}
              </Text>
              <Text
                testID={`holding-value-${holding().instrumentId}`}
                class="text-sm font-semibold text-foreground"
              >
                {holding().missingPrice
                  ? "缺价格"
                  : money(holding().marketValueMinor, holding().scale, holding().currency)}
              </Text>
            </View>
            <Text
              testID={`holding-quantity-${holding().instrumentId}`}
              class="text-xs text-muted-foreground"
            >
              {holding().short
                ? `空头 ${quantityText(Math.abs(holding().quantityScaled))} 股 · 平均卖空价 ${money(
                    holding().wacMinor,
                    holding().scale,
                    holding().currency,
                  )} · 卖空收入 ${money(
                    Math.abs(holding().costMinor),
                    holding().scale,
                    holding().currency,
                  )}${holding().multiplier > 1 ? ` · 乘数 ${holding().multiplier}` : ""}`
                : `${quantityText(holding().quantityScaled)} 股 · 平均成本 ${money(
                    holding().wacMinor,
                    holding().scale,
                    holding().currency,
                  )} · 成本合计 ${money(
                    holding().costMinor,
                    holding().scale,
                    holding().currency,
                  )}${holding().multiplier > 1 ? ` · 乘数 ${holding().multiplier}` : ""}`}
            </Text>
            <Each
              of={lotsOf(holding().instrumentId)}
              key={(lot) => `${lot.instrumentId}-${lot.transactionId}-${lot.acquiredOn}`}
            >
              {(lot) => (
                <Text
                  testID={`lot-${lot().instrumentId}-${lot().transactionId}`}
                  class="text-xs text-muted-foreground"
                >
                  {`${lot().remainingScaled < 0 ? "空头批次" : "批次"} ${
                    lot().acquiredOn
                  } · 剩余 ${quantityText(Math.abs(lot().remainingScaled))} 股 · ${
                    lot().remainingScaled < 0 ? "卖空收入" : "成本"
                  } ${money(
                    Math.abs(lot().remainingCostMinor),
                    holding().scale,
                    holding().currency,
                  )} · 来源 ${lot().transactionId}`}
                </Text>
              )}
            </Each>
            <If when={!holding().missingPrice}>
              <Text class="text-xs text-muted-foreground">
                {`${holding().priceSource === "manual" ? "手工价" : "本机行情"} ${
                  holding().priceOn
                } · 浮动盈亏 ${money(
                  holding().unrealizedMinor,
                  holding().scale,
                  holding().currency,
                )}`}
              </Text>
            </If>
            <If when={holding().missingPrice}>
              <Text
                testID={`holding-missing-price-${holding().instrumentId}`}
                class="text-xs text-down"
              >
                缺少价格，未计入净资产。
              </Text>
            </If>
            <If when={holding().missingFx}>
              <Text
                testID={`holding-missing-fx-${holding().instrumentId}`}
                class="text-xs text-down"
              >
                缺少汇率，未计入净资产。
              </Text>
            </If>
          </View>
        )}
      </Each>

      <View class="h-px w-full bg-border" />

      <View class="gap-2">
        <Text class="text-sm font-semibold text-foreground">添加证券</Text>
        <View class="flex-col gap-2 sm:flex-row">
          <Input
            testID="instrument-ticker"
            value={ticker()}
            placeholder="代码，例如 AAPL"
            onChange={(event) => {
              ticker.set(event.value);
              instrumentMessage.set(null);
            }}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
          <Input
            testID="instrument-mic"
            value={mic()}
            placeholder="MIC，例如 XNAS"
            onChange={(event) => mic.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
          <Input
            testID="instrument-name"
            value={instrumentName()}
            placeholder="名称（可选）"
            onChange={(event) => instrumentName.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
        <View class="flex-row flex-wrap gap-2">
          <Each of={INSTRUMENT_TYPES} key={(item) => item.value}>
            {(item) => (
              <View
                role="button"
                testID={`instrument-type-${item().value}`}
                onPress={() => {
                  instrumentType.set(item().value);
                  instrumentMultiplier.set(item().value === "option" ? "100" : "1");
                  instrumentMessage.set(null);
                }}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": instrumentType() === item().value,
                  "border-input": instrumentType() !== item().value,
                }}
              >
                <Text class="text-sm text-foreground">{item().label}</Text>
              </View>
            )}
          </Each>
        </View>
        <If when={instrumentType() === "option"}>
          <View class="gap-2 rounded-(--radius) border border-border px-3 py-2.5">
            <Text class="text-xs text-muted-foreground">
              期权需要标的、行权价、到期日和乘数；现金按「数量 × 权利金 × 乘数」结算。
            </Text>
            <Text class="text-xs text-muted-foreground">标的证券</Text>
            <View class="flex-row flex-wrap gap-2">
              <Each
                of={shown().instruments.filter((instrument) => instrument.instrumentType !== "option")}
                key={(instrument) => instrument.id}
              >
                {(instrument) => (
                  <View
                    role="button"
                    testID={`instrument-underlying-${instrument().id}`}
                    onPress={() => instrumentUnderlying.set(instrument().id)}
                    class="rounded-full border px-3 py-1.5 active:opacity-70"
                    classList={{
                      "border-primary bg-muted": instrumentUnderlying() === instrument().id,
                      "border-input": instrumentUnderlying() !== instrument().id,
                    }}
                  >
                    <Text class="text-sm text-foreground">{instrument().ticker}</Text>
                  </View>
                )}
              </Each>
            </View>
            <View class="flex-row flex-wrap gap-2">
              <Each
                of={[
                  { value: "call", label: "Call" },
                  { value: "put", label: "Put" },
                ]}
                key={(item) => item.value}
              >
                {(item) => (
                  <View
                    role="button"
                    testID={`instrument-option-kind-${item().value}`}
                    onPress={() => instrumentOptionKind.set(item().value)}
                    class="rounded-full border px-3 py-1.5 active:opacity-70"
                    classList={{
                      "border-primary bg-muted": instrumentOptionKind() === item().value,
                      "border-input": instrumentOptionKind() !== item().value,
                    }}
                  >
                    <Text class="text-sm text-foreground">{item().label}</Text>
                  </View>
                )}
              </Each>
            </View>
            <View class="flex-col gap-2 sm:flex-row">
              <Input
                testID="instrument-strike"
                value={instrumentStrike()}
                placeholder="行权价"
                keyboardType="decimal-pad"
                onChange={(event) => instrumentStrike.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
              <Input
                testID="instrument-multiplier"
                value={instrumentMultiplier()}
                placeholder="乘数"
                keyboardType="number-pad"
                onChange={(event) => instrumentMultiplier.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
              <Input
                testID="instrument-expiry"
                value={instrumentExpiry()}
                placeholder="到期日"
                onChange={(event) => instrumentExpiry.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </View>
          </View>
        </If>
        <If when={instrumentType() === "bond"}>
          <View class="gap-2 rounded-(--radius) border border-border px-3 py-2.5">
            <Text class="text-xs text-muted-foreground">
              债券按面值付息和到期兑付；可转债可设置转股目标与比例。
            </Text>
            <View class="flex-col gap-2 sm:flex-row">
              <Input
                testID="instrument-face-value"
                value={instrumentFaceValue()}
                placeholder="面值"
                keyboardType="decimal-pad"
                onChange={(event) => instrumentFaceValue.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
              <Input
                testID="instrument-coupon-rate"
                value={instrumentCouponRate()}
                placeholder="年票息 %"
                keyboardType="decimal-pad"
                onChange={(event) => instrumentCouponRate.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
              <Input
                testID="instrument-coupon-frequency"
                value={instrumentCouponFrequency()}
                placeholder="每年付息次数"
                keyboardType="number-pad"
                onChange={(event) => instrumentCouponFrequency.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
              <Input
                testID="instrument-maturity"
                value={instrumentMaturity()}
                placeholder="到期日"
                onChange={(event) => instrumentMaturity.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </View>
            <Text class="text-xs text-muted-foreground">转股目标（可选）</Text>
            <View class="flex-row flex-wrap gap-2">
              <Each
                of={shown().instruments.filter((instrument) => instrument.instrumentType !== "bond")}
                key={(instrument) => instrument.id}
              >
                {(instrument) => (
                  <View
                    role="button"
                    testID={`instrument-conversion-${instrument().id}`}
                    onPress={() =>
                      instrumentConversion.set(
                        instrumentConversion() === instrument().id ? "" : instrument().id,
                      )
                    }
                    class="rounded-full border px-3 py-1.5 active:opacity-70"
                    classList={{
                      "border-primary bg-muted": instrumentConversion() === instrument().id,
                      "border-input": instrumentConversion() !== instrument().id,
                    }}
                  >
                    <Text class="text-sm text-foreground">{instrument().ticker}</Text>
                  </View>
                )}
              </Each>
            </View>
            <If when={instrumentConversion() !== ""}>
              <View class="flex-row gap-2">
                <Input
                  testID="instrument-conversion-num"
                  value={instrumentConversionNum()}
                  placeholder="转股比例分子"
                  keyboardType="number-pad"
                  onChange={(event) => instrumentConversionNum.set(event.value)}
                  class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
                <Input
                  testID="instrument-conversion-den"
                  value={instrumentConversionDen()}
                  placeholder="分母"
                  keyboardType="number-pad"
                  onChange={(event) => instrumentConversionDen.set(event.value)}
                  class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </View>
            </If>
          </View>
        </If>
        <Text class="text-xs text-muted-foreground">
          {`计价币种 ${props.account.primaryCurrency}；代码 + MIC + 类型唯一。`}
        </Text>
        <Button label="添加证券" testID="instrument-create" onPress={createInstrument} />
        <If when={instrumentMessage() !== null}>
          <Text testID="instrument-message" class="text-xs text-muted-foreground">
            {instrumentMessage() ?? ""}
          </Text>
        </If>
      </View>

      <View class="h-px w-full bg-border" />

      <View class="gap-2">
        <Text class="text-sm font-semibold text-foreground">买入 / 卖出</Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={shown().instruments} key={(instrument) => instrument.id}>
            {(instrument) => (
              <View
                role="button"
                testID={`trade-instrument-${instrument().id}`}
                onPress={() => {
                  tradeInstrument.set(instrument().id);
                  tradeMessage.set(null);
                }}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": tradeInstrument() === instrument().id,
                  "border-input": tradeInstrument() !== instrument().id,
                }}
              >
                <Text class="text-sm text-foreground">{instrument().ticker}</Text>
              </View>
            )}
          </Each>
        </View>
        <View class="flex-row gap-2">
          <View
            role="button"
            testID="trade-side-buy"
            onPress={() => tradeSide.set("buy")}
            class="rounded-full border px-3 py-1.5 active:opacity-70"
            classList={{
              "border-primary bg-muted": tradeSide() === "buy",
              "border-input": tradeSide() !== "buy",
            }}
          >
            <Text class="text-sm text-foreground">买入</Text>
          </View>
          <View
            role="button"
            testID="trade-side-sell"
            onPress={() => tradeSide.set("sell")}
            class="rounded-full border px-3 py-1.5 active:opacity-70"
            classList={{
              "border-primary bg-muted": tradeSide() === "sell",
              "border-input": tradeSide() !== "sell",
            }}
          >
            <Text class="text-sm text-foreground">卖出</Text>
          </View>
        </View>
        <View class="flex-col gap-2 sm:flex-row">
          <Input
            testID="trade-quantity"
            value={tradeQuantity()}
            placeholder="数量"
            keyboardType="decimal-pad"
            onChange={(event) => tradeQuantity.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
          <Input
            testID="trade-price"
            value={tradePrice()}
            placeholder={selectedTrade() === null ? "单价" : `单价（${selectedTrade()?.currency ?? ""}）`}
            keyboardType="decimal-pad"
            onChange={(event) => tradePrice.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
          <Input
            testID="trade-fee"
            value={tradeFee()}
            placeholder="费用（可选）"
            keyboardType="decimal-pad"
            onChange={(event) => tradeFee.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
          <Input
            testID="trade-date"
            value={tradeDate()}
            onChange={(event) => tradeDate.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
        <Button label="记录交易" testID="trade-save" onPress={saveTrade} />
        <If when={tradeMessage() !== null}>
          <Text testID="trade-message" class="text-xs text-muted-foreground">
            {tradeMessage() ?? ""}
          </Text>
        </If>
      </View>

      <View class="h-px w-full bg-border" />

      <View class="gap-2">
        <Text class="text-sm font-semibold text-foreground">公司行动</Text>
        <Text class="text-xs text-muted-foreground">
          拆股、送股、配股和转换只调整数量与成本；配股会从现金桶扣款。
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={CORPORATE_ACTION_KINDS} key={(item) => item.value}>
            {(item) => (
              <View
                role="button"
                testID={`action-kind-${item().value}`}
                onPress={() => {
                  actionKind.set(item().value);
                  actionMessage.set(null);
                }}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": actionKind() === item().value,
                  "border-input": actionKind() !== item().value,
                }}
              >
                <Text class="text-sm text-foreground">{item().label}</Text>
              </View>
            )}
          </Each>
        </View>
        <View class="flex-row flex-wrap gap-2">
          <Each of={shown().instruments} key={(instrument) => instrument.id}>
            {(instrument) => (
              <View
                role="button"
                testID={`action-instrument-${instrument().id}`}
                onPress={() => {
                  actionInstrument.set(instrument().id);
                  if (actionTarget() === instrument().id) actionTarget.set("");
                  actionMessage.set(null);
                }}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": actionInstrument() === instrument().id,
                  "border-input": actionInstrument() !== instrument().id,
                }}
              >
                <Text class="text-sm text-foreground">{instrument().ticker}</Text>
              </View>
            )}
          </Each>
        </View>
        <If when={actionKind() === "conversion"}>
          <Text class="text-xs text-muted-foreground">转换目标</Text>
          <View class="flex-row flex-wrap gap-2">
            <Each of={shown().instruments} key={(instrument) => instrument.id}>
              {(instrument) => (
                <View
                  role="button"
                  testID={`action-target-${instrument().id}`}
                  onPress={() => {
                    actionTarget.set(instrument().id);
                    actionMessage.set(null);
                  }}
                  class="rounded-full border px-3 py-1.5 active:opacity-70"
                  classList={{
                    "border-primary bg-muted": actionTarget() === instrument().id,
                    "border-input": actionTarget() !== instrument().id,
                  }}
                >
                  <Text class="text-sm text-foreground">{instrument().ticker}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>
        <View class="flex-col gap-2 sm:flex-row">
          <If when={actionKind() === "split" || actionKind() === "conversion"}>
            <Input
              testID="action-ratio-num"
              value={actionRatioNum()}
              placeholder="比例分子"
              keyboardType="number-pad"
              onChange={(event) => actionRatioNum.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="action-ratio-den"
              value={actionRatioDen()}
              placeholder="比例分母"
              keyboardType="number-pad"
              onChange={(event) => actionRatioDen.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </If>
          <If when={actionKind() === "bonus" || actionKind() === "rights"}>
            <Input
              testID="action-quantity"
              value={actionQuantity()}
              placeholder="新增数量"
              keyboardType="decimal-pad"
              onChange={(event) => actionQuantity.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </If>
          <If when={actionKind() === "rights"}>
            <Input
              testID="action-price"
              value={actionPrice()}
              placeholder="配股价格"
              keyboardType="decimal-pad"
              onChange={(event) => actionPrice.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </If>
          <Input
            testID="action-date"
            value={actionDate()}
            onChange={(event) => actionDate.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
        <Button label="记录公司行动" testID="action-save" onPress={saveCorporateAction} />
        <If when={actionMessage() !== null}>
          <Text testID="action-message" class="text-xs text-muted-foreground">
            {actionMessage() ?? ""}
          </Text>
        </If>
      </View>

      <View class="h-px w-full bg-border" />

      <View class="gap-2">
        <Text class="text-sm font-semibold text-foreground">期权到期 / 行权 / 指派</Text>
        <Text class="text-xs text-muted-foreground">
          到期按权利金确认损益；行权用多头期权换标的，指派平掉空头期权。
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <Each
            of={[
              { value: "expire", label: "到期" },
              { value: "exercise", label: "行权" },
              { value: "assign", label: "指派" },
            ]}
            key={(item) => item.value}
          >
            {(item) => (
              <View
                role="button"
                testID={`option-action-${item().value}`}
                onPress={() => optionActionKind.set(item().value)}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": optionActionKind() === item().value,
                  "border-input": optionActionKind() !== item().value,
                }}
              >
                <Text class="text-sm text-foreground">{item().label}</Text>
              </View>
            )}
          </Each>
        </View>
        <View class="flex-row flex-wrap gap-2">
          <Each
            of={shown().instruments.filter((instrument) => instrument.instrumentType === "option")}
            key={(instrument) => instrument.id}
          >
            {(instrument) => (
              <View
                role="button"
                testID={`option-action-instrument-${instrument().id}`}
                onPress={() => optionActionInstrument.set(instrument().id)}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": optionActionInstrument() === instrument().id,
                  "border-input": optionActionInstrument() !== instrument().id,
                }}
              >
                <Text class="text-sm text-foreground">{instrument().ticker}</Text>
              </View>
            )}
          </Each>
        </View>
        <Input
          testID="option-action-date"
          value={optionActionDate()}
          onChange={(event) => optionActionDate.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Button label="记录期权动作" testID="option-action-save" onPress={saveOptionAction} />
        <If when={optionActionMessage() !== null}>
          <Text testID="option-action-message" class="text-xs text-muted-foreground">
            {optionActionMessage() ?? ""}
          </Text>
        </If>
      </View>

      <View class="h-px w-full bg-border" />

      <View class="gap-2">
        <Text class="text-sm font-semibold text-foreground">债券付息 / 到期 / 转股</Text>
        <Text class="text-xs text-muted-foreground">
          票息按持仓面值和年票息推导；到期兑付面值并确认损益；转股按设定比例换股。
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <Each
            of={[
              { value: "coupon", label: "付息" },
              { value: "maturity", label: "到期" },
              { value: "conversion", label: "转股" },
            ]}
            key={(item) => item.value}
          >
            {(item) => (
              <View
                role="button"
                testID={`bond-action-${item().value}`}
                onPress={() => bondActionKind.set(item().value)}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": bondActionKind() === item().value,
                  "border-input": bondActionKind() !== item().value,
                }}
              >
                <Text class="text-sm text-foreground">{item().label}</Text>
              </View>
            )}
          </Each>
        </View>
        <View class="flex-row flex-wrap gap-2">
          <Each
            of={shown().instruments.filter((instrument) => instrument.instrumentType === "bond")}
            key={(instrument) => instrument.id}
          >
            {(instrument) => (
              <View
                role="button"
                testID={`bond-action-instrument-${instrument().id}`}
                onPress={() => bondActionInstrument.set(instrument().id)}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": bondActionInstrument() === instrument().id,
                  "border-input": bondActionInstrument() !== instrument().id,
                }}
              >
                <Text class="text-sm text-foreground">{instrument().ticker}</Text>
              </View>
            )}
          </Each>
        </View>
        <Input
          testID="bond-action-date"
          value={bondActionDate()}
          onChange={(event) => bondActionDate.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Button label="记录债券动作" testID="bond-action-save" onPress={saveBondAction} />
        <If when={bondActionMessage() !== null}>
          <Text testID="bond-action-message" class="text-xs text-muted-foreground">
            {bondActionMessage() ?? ""}
          </Text>
        </If>
      </View>

      <View class="h-px w-full bg-border" />

      <View class="gap-2">
        <Text class="text-sm font-semibold text-foreground">分红 / 利息 / 费用</Text>
        <View class="flex-row flex-wrap gap-2">
          <Each
            of={[
              { value: "dividend", label: "现金分红" },
              { value: "reinvest", label: "红利再投资" },
              { value: "interest", label: "利息" },
              { value: "fee", label: "费用" },
            ]}
            key={(item) => item.value}
          >
            {(item) => (
              <View
                role="button"
                testID={`income-kind-${item().value}`}
                onPress={() => {
                  incomeKind.set(item().value);
                  incomeMessage.set(null);
                }}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": incomeKind() === item().value,
                  "border-input": incomeKind() !== item().value,
                }}
              >
                <Text class="text-sm text-foreground">{item().label}</Text>
              </View>
            )}
          </Each>
        </View>
        <If when={incomeKind() === "dividend" || incomeKind() === "reinvest"}>
          <View class="flex-row flex-wrap gap-2">
            <Each of={shown().instruments} key={(instrument) => instrument.id}>
              {(instrument) => (
                <View
                  role="button"
                  testID={`income-instrument-${instrument().id}`}
                  onPress={() => {
                    incomeInstrument.set(instrument().id);
                    incomeMessage.set(null);
                  }}
                  class="rounded-full border px-3 py-1.5 active:opacity-70"
                  classList={{
                    "border-primary bg-muted": incomeInstrument() === instrument().id,
                    "border-input": incomeInstrument() !== instrument().id,
                  }}
                >
                  <Text class="text-sm text-foreground">{instrument().ticker}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>
        <View class="flex-col gap-2 sm:flex-row">
          <Input
            testID="income-gross"
            value={incomeGross()}
            placeholder={incomeKind() === "fee" ? "费用金额" : "税前收入"}
            keyboardType="decimal-pad"
            onChange={(event) => incomeGross.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
          <If when={incomeKind() !== "fee"}>
            <Input
              testID="income-tax"
              value={incomeTax()}
              placeholder="预扣税（可选）"
              keyboardType="decimal-pad"
              onChange={(event) => incomeTax.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </If>
          <If when={incomeKind() === "reinvest"}>
            <Input
              testID="income-price"
              value={incomePrice()}
              placeholder="再投资价格"
              keyboardType="decimal-pad"
              onChange={(event) => incomePrice.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </If>
          <Input
            testID="income-date"
            value={incomeDate()}
            onChange={(event) => incomeDate.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
        <Text class="text-xs text-muted-foreground">
          预扣税记支出、不进入持仓成本；再投资按扣税后的净额买入，成本和数量同时增加。
        </Text>
        <Button label="记录收入 / 费用" testID="income-save" onPress={saveIncome} />
        <If when={incomeMessage() !== null}>
          <Text testID="income-message" class="text-xs text-muted-foreground">
            {incomeMessage() ?? ""}
          </Text>
        </If>
      </View>

      <View class="h-px w-full bg-border" />

      <View class="gap-2">
        <Text class="text-sm font-semibold text-foreground">手工价格</Text>
        <Text class="text-xs text-muted-foreground">
          手工价格写入共享账本；自动行情只缓存在本机，手工价优先。
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={shown().instruments} key={(instrument) => instrument.id}>
            {(instrument) => (
              <View
                role="button"
                testID={`price-instrument-${instrument().id}`}
                onPress={() => {
                  priceInstrument.set(instrument().id);
                  priceMessage.set(null);
                }}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": selectedPrice()?.id === instrument().id,
                  "border-input": selectedPrice()?.id !== instrument().id,
                }}
              >
                <Text class="text-sm text-foreground">{instrument().ticker}</Text>
              </View>
            )}
          </Each>
        </View>
        <View class="flex-col gap-2 sm:flex-row">
          <Input
            testID="price-amount"
            value={priceAmount()}
            placeholder={selectedPrice() === null ? "价格" : `价格（${selectedPrice()?.currency ?? ""}）`}
            keyboardType="decimal-pad"
            onChange={(event) => priceAmount.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
          <Input
            testID="price-date"
            value={priceDate()}
            onChange={(event) => priceDate.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
        <Button label="保存手工价格" testID="price-save" onPress={savePrice} />
        <If when={priceMessage() !== null}>
          <Text testID="price-message" class="text-xs text-muted-foreground">
            {priceMessage() ?? ""}
          </Text>
        </If>
      </View>
    </Card>
  );
}

function PerformanceCard(props: { account: Account }) {
  const perf = () =>
    shown().performance.find((row) => row.accountId === props.account.id) ?? null;
  const benchmarkMessage = signal<string | null>(null);
  const metric = (pick: (row: AccountPerformance) => number) => {
    const row = perf();
    return row === null ? "—" : percent(pick(row));
  };
  const amount = (pick: (row: AccountPerformance) => number) => {
    const row = perf();
    return row === null ? "—" : money(pick(row), row.scale, row.currency);
  };
  const setBenchmark = (instrumentId: string) => {
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: { type: "set_benchmark", instrument_id: instrumentId },
      }),
    );
    benchmarkMessage.set(ok ? null : "基准保存失败");
  };

  return (
    <Card class="gap-3">
      <Text class="text-base font-semibold text-foreground">投资绩效</Text>
      <If when={perf() === null}>
        <Text class="text-xs text-muted-foreground">
          还没有足够的投资流水和估值日，先记录买入并写入手工价格。
        </Text>
      </If>
      <If when={perf() !== null}>
        <Text class="text-xs text-muted-foreground">
          {`${perf()?.startOn ?? ""} → ${perf()?.endOn ?? ""} · ${
            perf()?.observations ?? 0
          } 个收益日 · 现金流按日初处理`}
        </Text>
        <View class="flex-row gap-4">
          <Stat label="TWR" value={metric((row) => row.twr)} testID="performance-twr" />
          <Stat
            label="年化"
            value={metric((row) => row.annualizedReturn)}
            testID="performance-annualized"
          />
          <Stat
            label="IRR"
            value={perf()?.hasIrr ? metric((row) => row.irr) : "—"}
            testID="performance-irr"
          />
        </View>
        <View class="flex-row gap-4">
          <Stat
            label="最大回撤"
            value={metric((row) => row.maxDrawdown)}
            testID="performance-max-drawdown"
          />
          <Stat
            label="波动率"
            value={metric((row) => row.volatility)}
            testID="performance-volatility"
          />
          <Stat
            label="期末价值"
            value={amount((row) => row.endValueMinor)}
            testID="performance-end-value"
          />
        </View>
        <View class="flex-row gap-4">
          <Stat
            label="资产收益"
            value={metric((row) => row.assetReturn)}
            testID="performance-asset-return"
          />
          <Stat
            label="FX 贡献"
            value={metric((row) => row.fxReturn)}
            testID="performance-fx-return"
          />
          <Stat
            label="净流入"
            value={amount((row) => row.netFlowMinor)}
            testID="performance-net-flow"
          />
        </View>
        <View class="flex-row gap-4">
          <Stat
            label="基准收益"
            value={perf()?.hasBenchmark ? metric((row) => row.benchmarkReturn) : "—"}
            testID="performance-benchmark"
          />
          <Stat
            label="超额收益"
            value={perf()?.hasBenchmark ? metric((row) => row.excessReturn) : "—"}
            testID="performance-excess"
          />
        </View>
        <If when={(perf()?.benchmarkName ?? "") !== ""}>
          <Text class="text-xs text-muted-foreground">{perf()?.benchmarkName ?? ""}</Text>
        </If>
        <If when={perf()?.partial ?? false}>
          <Text testID="performance-warning" class="text-xs text-down">
            部分估值缺少价格或汇率，绩效仅基于可用数据；未按 1:1 折算。
          </Text>
        </If>
        <If when={perf()?.missingPrices ?? false}>
          <Text class="text-xs text-down">部分持仓缺少价格，对应日期未计入估值。</Text>
        </If>
        <If when={perf()?.missingFx ?? false}>
          <Text class="text-xs text-down">部分币种缺少汇率，对应金额未计入估值。</Text>
        </If>
        <If when={perf()?.estimatedFx ?? false}>
          <Text class="text-xs text-muted-foreground">
            历史汇率不足，较早日期按最近一次汇率估算。
          </Text>
        </If>
        <If when={(perf()?.benchmarkInstrumentId ?? "") !== "" && !(perf()?.hasBenchmark ?? false)}>
          <Text class="text-xs text-down">基准缺少价格或汇率，暂时无法比较。</Text>
        </If>
      </If>
      <View class="h-px w-full bg-border" />
      <View class="gap-2">
        <Text class="text-xs font-medium text-muted-foreground">基准（用于所有投资账户）</Text>
        <View class="flex-row flex-wrap gap-2">
          <View
            role="button"
            testID="benchmark-none"
            onPress={() => setBenchmark("")}
            class="rounded-full border px-3 py-1.5 active:opacity-70"
            classList={{
              "border-primary bg-muted": shown().benchmarkInstrumentId === "",
              "border-input": shown().benchmarkInstrumentId !== "",
            }}
          >
            <Text class="text-sm text-foreground">无基准</Text>
          </View>
          <Each of={shown().instruments} key={(instrument) => instrument.id}>
            {(instrument) => (
              <View
                role="button"
                testID={`benchmark-${instrument().id}`}
                onPress={() => setBenchmark(instrument().id)}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": shown().benchmarkInstrumentId === instrument().id,
                  "border-input": shown().benchmarkInstrumentId !== instrument().id,
                }}
              >
                <Text class="text-sm text-foreground">{instrument().ticker}</Text>
              </View>
            )}
          </Each>
        </View>
        <If when={benchmarkMessage() !== null}>
          <Text testID="benchmark-message" class="text-xs text-down">
            {benchmarkMessage() ?? ""}
          </Text>
        </If>
      </View>
    </Card>
  );
}

function AccountDetail(props: { account: Account }) {
  // The detail stays open while commands change the account, so read it from
  // the latest snapshot instead of the object captured when it opened.
  const account = () =>
    shown().accounts.find((item) => item.id === props.account.id) ?? props.account;
  const groupName = signal("");
  const valuation = signal("");
  const valuationDate = signal(today());
  const notice = signal<string | null>(null);
  const liability = () =>
    LIABILITY_KINDS.includes(account().kind) ||
    account().balances.some((balance) => balance.amountMinor < 0);
  const primaryBalance = () =>
    account().balances.find((balance) => balance.currency === account().primaryCurrency);
  const hasBalance = () => account().balances.some((balance) => balance.amountMinor !== 0);
  const related = () =>
    shown().transactions.filter(
      (transaction) =>
        transaction.accountId === account().id || transaction.toAccountId === account().id,
    );

  const updateAccount = (body: { group_id?: string; hidden?: boolean; archived?: boolean }) => {
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: { type: "update_account", account_id: account().id, ...body },
      }),
    );
    notice.set(ok ? "账户设置已更新。" : "账户设置保存失败");
  };

  const createGroup = () => {
    const name = groupName().trim();
    if (!name) {
      notice.set("分组需要一个名字");
      return;
    }
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: { type: "create_account_group", name },
      }),
    );
    if (ok) {
      groupName.set("");
      notice.set(null);
    } else {
      notice.set("分组创建失败");
    }
  };

  const saveValuation = () => {
    const minor = parseMinor(valuation(), primaryBalance()?.scale ?? account().primaryScale);
    if (minor === null || minor < 0) {
      notice.set("估值格式不正确");
      return;
    }
    if (!validDate(valuationDate())) {
      notice.set("日期格式应为 2026-12-07");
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
          type: "post_valuation",
          account_id: account().id,
          amount_minor: minor,
          currency: account().primaryCurrency,
          occurred_on: valuationDate(),
          description: "手工估值",
        },
      }),
    );
    if (ok) {
      valuation.set("");
      notice.set(null);
    } else {
      notice.set("估值保存失败");
    }
  };

  return (
    <Scroll testID="account-detail" class="flex-1">
      <View class="gap-5 p-5 pt-6">
        <View class="gap-3">
          <View
            role="button"
            testID="back-to-home"
            onPress={() => openedAccountId.set(null)}
            class="self-start rounded-(--radius) border border-border bg-card px-3 py-1.5 active:opacity-70"
          >
            <Text class="text-sm text-foreground">← 返回首页</Text>
          </View>
          <View class="gap-1">
            <Text class="text-2xl font-semibold text-foreground">{account().name}</Text>
            <View class="flex-row items-center gap-2">
              <Pill kind={account().kind} label={kindLabel(account().kind)} />
              <Text class="text-sm text-muted-foreground">{liability() ? "负债" : "资产"}</Text>
            </View>
          </View>
        </View>

        <Card class="gap-3">
          <Text testID="account-direction" class="text-base font-semibold text-foreground">
            {liability() ? "负债账户" : "资产账户"}
          </Text>
          <Each of={account().balances} key={(balance) => balance.currency}>
            {(balance) => (
              <View class="flex-row items-center justify-between">
                <Text class="text-sm text-muted-foreground">{balance().currency}</Text>
                <Text
                  testID={`account-balance-${balance().currency}`}
                  class="text-xl font-semibold text-foreground"
                >
                  {money(balance().amountMinor, balance().scale, balance().currency)}
                </Text>
              </View>
            )}
          </Each>
          <Text class="text-xs text-muted-foreground">
            {liability()
              ? "负余额表示欠款；还款会同时减少资产与负债，不计入支出。"
              : "余额由账户的所有分录推导，不单独保存。"}
          </Text>
        </Card>

        <If when={account().kind === "credit"}>
          <CreditCardCard account={account()} />
        </If>

        <If when={account().kind === "investment"}>
          <InvestmentCard account={account()} />
          <PerformanceCard account={account()} />
        </If>

        <Card class="gap-3">
          <Text class="text-base font-semibold text-foreground">分组</Text>
          <View class="flex-row flex-wrap gap-2">
            <View
              role="button"
              testID="account-group-none"
              onPress={() => updateAccount({ group_id: "" })}
              class="rounded-full border px-3 py-1.5 active:opacity-70"
              classList={{
                "border-primary bg-muted": account().groupId === "",
                "border-input": account().groupId !== "",
              }}
            >
              <Text class="text-sm text-foreground">无分组</Text>
            </View>
            <Each of={shown().groups} key={(group) => group.id}>
              {(group) => (
                <View
                  role="button"
                  testID={`account-group-${group().id}`}
                  onPress={() => updateAccount({ group_id: group().id })}
                  class="rounded-full border px-3 py-1.5 active:opacity-70"
                  classList={{
                    "border-primary bg-muted": account().groupId === group().id,
                    "border-input": account().groupId !== group().id,
                  }}
                >
                  <Text class="text-sm text-foreground">{group().name}</Text>
                </View>
              )}
            </Each>
          </View>
          <View class="flex-row items-center gap-2">
            <Input
              testID="group-name"
              value={groupName()}
              placeholder="新分组名"
              onChange={(event) => groupName.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
            />
            <Button label="新建分组" testID="create-group" variant="ghost" onPress={createGroup} />
          </View>
        </Card>

        <Card class="gap-3">
          <Text class="text-base font-semibold text-foreground">可见性与归档</Text>
          <View class="flex-row flex-wrap gap-2">
            <Button
              label={account().hidden ? "取消隐藏" : "隐藏账户"}
              testID="toggle-hidden"
              variant="ghost"
              onPress={() => updateAccount({ hidden: !account().hidden })}
            />
            <Button
              label={account().archived ? "取消归档" : "归档账户"}
              testID="archive-account"
              variant="ghost"
              disabled={!account().archived && hasBalance()}
              onPress={() => updateAccount({ archived: !account().archived })}
            />
          </View>
          <Text testID="account-management-hint" class="text-xs text-muted-foreground">
            归档要求所有币种余额为零；隐藏账户仍计入净资产，也会继续显示在列表中。
          </Text>
        </Card>

        <If when={VALUED_KINDS.includes(account().kind) && !account().archived}>
          <Card class="gap-3">
            <Text class="text-base font-semibold text-foreground">手工估值</Text>
            <Text class="text-xs text-muted-foreground">
              {`当前价值 ${money(
                primaryBalance()?.amountMinor ?? 0,
                primaryBalance()?.scale ?? account().primaryScale,
                account().primaryCurrency,
              )}。保存后余额调整到新价值，差额进入「估值变动」。`}
            </Text>
            <View class="flex-col gap-3 sm:flex-row">
              <View class="flex-1 gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">
                  {`价值（${account().primaryCurrency}）`}
                </Text>
                <Input
                  testID="valuation-amount"
                  value={valuation()}
                  placeholder="例如 500000"
                  keyboardType="decimal-pad"
                  onChange={(event) => valuation.set(event.value)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
                />
              </View>
              <View class="flex-1 gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">日期</Text>
                <Input
                  testID="valuation-date"
                  value={valuationDate()}
                  onChange={(event) => valuationDate.set(event.value)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
                />
              </View>
            </View>
            <Button label="保存估值" testID="save-valuation" onPress={saveValuation} />
          </Card>
        </If>

        <If when={notice() !== null}>
          <Text testID="account-notice" class="text-xs text-muted-foreground">
            {notice() ?? ""}
          </Text>
        </If>

        <View class="gap-3">
          <Text class="text-base font-semibold text-foreground">账户流水</Text>
          <View class="rounded-(--radius) border border-border bg-card">
            <If when={related().length === 0}>
              <View class="px-4 py-6">
                <Text class="text-sm text-muted-foreground">还没有这个账户的流水。</Text>
              </View>
            </If>
            <Each of={related()} key={(transaction) => transaction.id}>
              {(transaction) => (
                <View
                  testID={`account-tx-${transaction().id}`}
                  class="flex-row items-center gap-3 border-border px-4 py-3"
                >
                  <View class="flex-1 gap-1">
                    <Text class="text-sm font-medium text-foreground">
                      {transaction().description}
                    </Text>
                    <Text class="text-xs text-muted-foreground">
                      {`${transaction().occurredOn} · ${transaction().accountName}${
                        transaction().toAccountName ? ` → ${transaction().toAccountName}` : ""
                      }`}
                    </Text>
                  </View>
                  <Text class="text-sm font-semibold text-foreground">
                    {money(
                      transaction().amountMinor,
                      transaction().scale,
                      transaction().currency,
                    )}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </View>
    </Scroll>
  );
}

function IdentityCard() {
  const identity = () => shown().identity;
  const needsBackup = () => identity().recoveryPhrase !== "";
  const deviceLabel = (device: { id: string; status: string }) =>
    device.status === "active" ? (device.id === identity().deviceId ? "当前设备" : "在线设备") : "已替换";

  return (
    <View testID="identity-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">本地身份</Text>
          <Text testID="identity-user" class="text-xs text-muted-foreground">
            {`用户 ${identity().userId}`}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {`当前设备 ${identity().deviceId}（${identity().deviceName}）· 无需注册`}
          </Text>
        </View>

        <If when={needsBackup()}>
          <View class="gap-2 rounded-(--radius) border border-border bg-muted p-3">
            <Text class="text-sm font-medium text-foreground">24 词恢复码</Text>
            <Text testID="recovery-phrase" class="text-sm leading-6 text-foreground">
              {identity().recoveryPhrase}
            </Text>
            <Text class="text-xs text-muted-foreground">
              请抄写并离线保存。它能在新设备恢复身份；丢失所有设备和恢复码将无法恢复数据。
            </Text>
            <Button
              testID="confirm-recovery"
              label="我已备份"
              onPress={() => {
                recoveryMessage.set(confirmRecovery());
              }}
            />
          </View>
        </If>
        <If when={!needsBackup()}>
          <Text testID="recovery-confirmed" class="text-xs text-muted-foreground">
            恢复码已备份。它不会再次显示。
          </Text>
        </If>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">设备</Text>
        <Each of={identity().devices} key={(device) => device.id}>
          {(device) => (
            <View testID={`device-${device().id}`} class="gap-0.5 rounded-(--radius) border border-border px-3 py-2">
              <View class="flex-row items-center justify-between">
                <Text class="text-sm text-foreground">{device().name || device().id}</Text>
                <Text class="text-xs text-muted-foreground">{deviceLabel(device())}</Text>
              </View>
              <Text class="text-xs text-muted-foreground">{device().id}</Text>
              <If when={device().lastCommandAt !== ""}>
                <Text class="text-xs text-muted-foreground">{`最近签名 ${device().lastCommandAt}`}</Text>
              </If>
              <If when={device().replacedAt !== ""}>
                <Text class="text-xs text-down">{`停用于 ${device().replacedAt}`}</Text>
              </If>
            </View>
          )}
        </Each>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">最近签名命令</Text>
        <If when={shown().commands.length === 0}>
          <Text class="text-xs text-muted-foreground">还没有签名命令。</Text>
        </If>
        <Each of={shown().commands.slice(0, 5)} key={(command) => command.id}>
          {(command) => (
            <View testID={`command-${command().id}`} class="gap-0.5">
              <Text class="text-xs text-foreground">{command().id}</Text>
              <Text class="text-xs text-muted-foreground">
                {`${command().kind} · ${command().deviceId} · ${command().issuedAt}`}
              </Text>
            </View>
          )}
        </Each>

        <View class="h-px w-full bg-border" />
        <View class="gap-2">
          <Text class="text-sm font-medium text-foreground">用恢复码恢复身份</Text>
          <Text class="text-xs text-muted-foreground">
            输入 24 个单词。恢复后当前设备会换成新密钥，旧设备标记为已替换。
          </Text>
          <Input
            testID="recovery-input"
            value={recoveryCodeInput()}
            placeholder="24 个单词，以空格分隔"
            onChange={(event) => recoveryCodeInput.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
          />
          <Button
            testID="recover-identity"
            label="恢复身份"
            onPress={() => {
              const message = recoverIdentity(recoveryCodeInput());
              recoveryMessage.set(message);
              if (message === null) recoveryCodeInput.set("");
            }}
          />
          <If when={recoveryMessage() !== null}>
            <Text testID="recovery-error" class="text-xs text-down">
              {recoveryMessage() ?? ""}
            </Text>
          </If>
        </View>
      </Card>
    </View>
  );
}

const ROLE_LABELS: Record<string, string> = {
  owner: "所有者",
  editor: "编辑者",
  viewer: "只读",
  none: "无权限",
};

function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}

function MemberRow(props: { member: AclMember }) {
  const member = () => props.member;
  return (
    <View testID={`member-${member().userId}`} class="gap-2 rounded-(--radius) border border-border px-3 py-2">
      <View class="flex-row items-center justify-between">
        <Text class="text-sm font-medium text-foreground">
          {`${member().name || member().userId} · ${roleLabel(member().role)}`}
        </Text>
        <Text class="text-xs text-muted-foreground">{member().status}</Text>
      </View>
      <Each of={member().devices} key={(device) => device.id}>
        {(device) => (
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1">
              <Text class="text-xs text-foreground">{device().name || device().id}</Text>
              <Text class="text-xs text-muted-foreground">{device().id}</Text>
            </View>
            <If
              when={
                device().local &&
                device().status === "active" &&
                device().id !== shown().identity.deviceId
              }
            >
              <Button
                testID={`act-as-${member().role}`}
                label={`切换为${roleLabel(member().role)}`}
                variant="ghost"
                onPress={() => {
                  aclMessage.set(switchDevice(device().id));
                }}
              />
            </If>
            <If
              when={
                shown().acl.role === "owner" &&
                member().role !== "owner" &&
                device().status === "active" &&
                device().id !== shown().identity.deviceId
              }
            >
              <Button
                testID={`device-revoke-${device().id}`}
                label="撤销设备"
                variant="quiet"
                onPress={() => {
                  aclMessage.set(revokeDevice(device().id) ?? "设备已撤销");
                }}
              />
            </If>
          </View>
        )}
      </Each>
      <If when={shown().acl.role === "owner" && member().role !== "owner" && member().status === "active"}>
        <Button
          testID={`member-revoke-${member().userId}`}
          label="撤销成员"
          variant="ghost"
          onPress={() => {
            aclMessage.set(revokeMember(member().userId) ?? "成员已撤销");
          }}
        />
      </If>
    </View>
  );
}

function PermissionsCard() {
  const acl = () => shown().acl;
  const owner = () => acl().role === "owner";
  const editors = () =>
    acl().members.filter((member) => member.role === "editor" && member.status === "active");

  return (
    <View testID="permissions-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">协作与权限</Text>
          <Text testID="acl-role" class="text-sm text-foreground">
            {`当前角色 ${roleLabel(acl().role)}`}
          </Text>
          <Text testID="cipher-header" class="text-xs text-muted-foreground">
            {`AES-256-GCM · epoch ${acl().epoch} · key ${acl().keyId.slice(0, 12)}`}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {`ACL rev ${acl().rev} · 账本密文只暴露这个头`}
          </Text>
        </View>

        <View class="h-px w-full bg-border" />
        <Each of={acl().members} key={(member) => member.userId}>
          {(member) => <MemberRow member={member()} />}
        </Each>

        <If when={owner()}>
          <View class="h-px w-full bg-border" />
          <View class="gap-2">
            <Text class="text-sm font-medium text-foreground">转让所有权</Text>
            <Text class="text-xs text-muted-foreground">
              转让是一条签名的 ACL 修订并轮换 epoch；旧 Owner 按下面选择的角色处理。只能转让给活跃编辑者。
            </Text>
            <View class="flex-row gap-2">
              <Button
                testID="transfer-old-editor"
                label="旧 Owner 降为编辑者"
                variant={transferRole() === "editor" ? "primary" : "ghost"}
                onPress={() => transferRole.set("editor")}
              />
              <Button
                testID="transfer-old-viewer"
                label="降为只读"
                variant={transferRole() === "viewer" ? "primary" : "ghost"}
                onPress={() => transferRole.set("viewer")}
              />
              <Button
                testID="transfer-old-leave"
                label="退出"
                variant={transferRole() === "leave" ? "primary" : "ghost"}
                onPress={() => transferRole.set("leave")}
              />
            </View>
            <If when={editors().length === 0}>
              <Text class="text-xs text-muted-foreground">还没有可接收所有权的编辑者。</Text>
            </If>
            <Each of={editors()} key={(member) => member.userId}>
              {(member) => (
                <Button
                  testID={`transfer-owner-${member().userId}`}
                  label={`转让给 ${member().name || member().userId}`}
                  variant="quiet"
                  onPress={() => {
                    const failure = transferOwner(member().userId, transferRole());
                    transferMessage.set(failure ?? "所有权已转让，ACL 已修订并轮换 epoch");
                  }}
                />
              )}
            </Each>
          </View>

          <View class="h-px w-full bg-border" />
          <View class="gap-2">
            <Text class="text-sm font-medium text-foreground">添加本地成员</Text>
            <Text class="text-xs text-muted-foreground">
              这里添加的是本机预览角色；真实成员请在下方「设备直连」里邀请。
            </Text>
            <Input
              testID="member-name"
              value={memberName()}
              placeholder="成员名称"
              onChange={(event) => memberName.set(event.value)}
              class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
            />
            <View class="flex-row gap-2">
              <Button
                testID="member-role-editor"
                label="编辑者"
                variant={memberRole() === "editor" ? "primary" : "ghost"}
                onPress={() => memberRole.set("editor")}
              />
              <Button
                testID="member-role-viewer"
                label="只读"
                variant={memberRole() === "viewer" ? "primary" : "ghost"}
                onPress={() => memberRole.set("viewer")}
              />
            </View>
            <Button
              testID="add-member"
              label="添加成员"
              disabled={memberName().trim() === ""}
              onPress={() => {
                const message = addLocalMember(memberName(), memberRole());
                aclMessage.set(message ?? "成员已添加");
                if (message === null) memberName.set("");
              }}
            />
            <Button
              testID="rotate-epoch"
              label="轮换账本密钥"
              variant="ghost"
              onPress={() => {
                aclMessage.set(rotateEpoch() ?? "已轮换账本密钥");
              }}
            />
          </View>
        </If>

        <If when={transferMessage() !== null}>
          <Text testID="transfer-message" class="text-xs text-muted-foreground">
            {transferMessage() ?? ""}
          </Text>
        </If>
        <If when={aclMessage() !== null}>
          <Text testID="acl-message" class="text-xs text-muted-foreground">
            {aclMessage() ?? ""}
          </Text>
        </If>
      </Card>
    </View>
  );
}

function BookCard() {
  const books = () => shown().books;
  return (
    <View testID="book-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">我的账本</Text>
          <Text class="text-xs text-muted-foreground">
            每个账本有自己的账目、成员和密钥；切换不会合并数据。
          </Text>
        </View>
        <Each of={books()} key={(book) => book.id}>
          {(book) => (
            <View class="flex-row items-center justify-between gap-3">
              <View class="flex-1 gap-0.5">
                <Text testID={`book-title-${book().id}`} class="text-sm font-medium text-foreground">
                  {book().name}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {`${roleLabel(book().role)}${book().active ? " · 当前" : ""}`}
                </Text>
              </View>
              <If when={!book().active}>
                <Button
                  testID={`book-switch-${book().name}`}
                  label="打开"
                  variant="ghost"
                  onPress={() => {
                    bookMessage.set(switchBook(book().id));
                  }}
                />
              </If>
            </View>
          )}
        </Each>
        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">新建账本</Text>
        <Input
          testID="book-name"
          value={bookName()}
          placeholder="账本名称"
          onChange={(event) => bookName.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          testID="book-create"
          label="新建并打开"
          disabled={bookName().trim() === ""}
          onPress={() => {
            const message = createBook(bookName());
            bookMessage.set(message ?? "账本已创建");
            if (message === null) bookName.set("");
          }}
        />
        <If when={bookMessage() !== null}>
          <Text testID="book-message" class="text-xs text-muted-foreground">
            {bookMessage() ?? ""}
          </Text>
        </If>
      </Card>
    </View>
  );
}

function CrossBookCard() {
  const sourceAccounts = () => shown().accounts.filter((account) => !account.archived);
  const source = () => sourceAccounts().find((account) => account.id === crossFrom());
  const otherBooks = () => shown().books.filter((book) => !book.active);
  const targetAccounts = () => {
    const book = shown().otherAccounts.find((entry) => entry.bookId === crossToBook());
    const currency = source()?.primaryCurrency ?? "";
    return (book?.accounts ?? []).filter(
      (account) => currency === "" || account.currency === currency,
    );
  };
  return (
    <View testID="cross-book-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">跨账本转账</Text>
          <Text class="text-xs text-muted-foreground">
            在当前账本和目标账本各记一腿，两腿共享同一个组号；清算账户不计入净资产。
          </Text>
        </View>

        <Text class="text-xs font-medium text-muted-foreground">转出账户</Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={sourceAccounts()} key={(account) => account.id}>
            {(account) => (
              <Button
                testID={`cross-from-${account().id}`}
                label={`${account().name} ${money(
                  account().balances[0]?.amountMinor ?? 0,
                  account().primaryScale,
                  account().primaryCurrency,
                )}`}
                variant={crossFrom() === account().id ? "primary" : "ghost"}
                onPress={() => crossFrom.set(account().id)}
              />
            )}
          </Each>
        </View>

        <Text class="text-xs font-medium text-muted-foreground">目标账本</Text>
        <If when={otherBooks().length === 0}>
          <Text class="text-xs text-muted-foreground">先新建另一个账本。</Text>
        </If>
        <View class="flex-row flex-wrap gap-2">
          <Each of={otherBooks()} key={(book) => book.id}>
            {(book) => (
              <Button
                testID={`cross-book-${book().name}`}
                label={book().name}
                variant={crossToBook() === book().id ? "primary" : "ghost"}
                onPress={() => {
                  crossToBook.set(book().id);
                  crossToAccount.set("");
                }}
              />
            )}
          </Each>
        </View>

        <Text class="text-xs font-medium text-muted-foreground">转入账户</Text>
        <If when={crossToBook() !== "" && targetAccounts().length === 0}>
          <Text class="text-xs text-muted-foreground">
            目标账本没有与转出币种相同的账户。
          </Text>
        </If>
        <View class="flex-row flex-wrap gap-2">
          <Each of={targetAccounts()} key={(account) => account.id}>
            {(account) => (
              <Button
                testID={`cross-to-${account().id}`}
                label={account().name}
                variant={crossToAccount() === account().id ? "primary" : "ghost"}
                onPress={() => crossToAccount.set(account().id)}
              />
            )}
          </Each>
        </View>

        <Input
          testID="cross-amount"
          value={crossAmount()}
          placeholder="金额"
          onChange={(event) => crossAmount.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Input
          testID="cross-description"
          value={crossDescription()}
          placeholder="备注（可选）"
          onChange={(event) => crossDescription.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          testID="cross-submit"
          label="转账"
          disabled={source() === undefined || crossToBook() === "" || crossToAccount() === ""}
          onPress={() => {
            const account = source();
            const amount = account ? parseMinor(crossAmount(), account.primaryScale) : null;
            if (!account || amount === null || amount <= 0) {
              crossMessage.set("请输入有效金额");
              return;
            }
            const message = postCrossBookTransfer({
              fromAccountId: account.id,
              toBookId: crossToBook(),
              toAccountId: crossToAccount(),
              amountMinor: amount,
              currency: account.primaryCurrency,
              toCurrency: account.primaryCurrency,
              toAmountMinor: amount,
              occurredOn: today(),
              description: crossDescription().trim() || "跨账本转账",
            });
            crossMessage.set(message ?? "已记账");
            if (message === null) crossAmount.set("");
          }}
        />
        <If when={crossMessage() !== null}>
          <Text testID="cross-message" class="text-xs text-muted-foreground">
            {crossMessage() ?? ""}
          </Text>
        </If>

        <If when={shown().orphans.length > 0}>
          <View class="h-px w-full bg-border" />
          <Text class="text-sm font-medium text-down">跨账本孤立腿</Text>
          <Text class="text-xs text-muted-foreground">
            另一账本或另一腿不存在，撤销本腿即可恢复余额。
          </Text>
          <Each of={shown().orphans} key={(orphan) => orphan.transactionId}>
            {(orphan) => (
              <View class="flex-row items-center justify-between gap-3">
                <Text class="flex-1 text-xs text-foreground">
                  {`${orphan().description} · ${money(
                    orphan().amountMinor,
                    orphan().scale,
                    orphan().currency,
                  )}`}
                </Text>
                <Button
                  testID={`cross-repair-${orphan().transactionId}`}
                  label="撤销孤立腿"
                  variant="ghost"
                  onPress={() => {
                    crossMessage.set(
                      repairCrossBookTransfer(orphan().transactionId) ?? "孤立腿已撤销",
                    );
                  }}
                />
              </View>
            )}
          </Each>
        </If>
      </Card>
    </View>
  );
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  member_added: "成员加入",
  member_role_changed: "角色变更",
  member_revoked: "撤销成员",
  device_added: "设备加入",
  device_revoked: "撤销设备",
  invite_created: "生成邀请",
  invite_revoked: "撤销邀请",
  epoch_rotated: "密钥轮换",
};

function AuditCard() {
  return (
    <View testID="audit-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">审计记录</Text>
          <Text class="text-xs text-muted-foreground">
            成员、设备、邀请、角色和密钥变更都写进签名 ACL，不能被静默改写。
          </Text>
        </View>
        <If when={shown().audit.length === 0}>
          <Text class="text-xs text-muted-foreground">还没有审计记录。</Text>
        </If>
        <Each
          of={shown().audit.slice(0, 20)}
          key={(entry) => `${entry.rev}-${entry.action}-${entry.target}-${entry.actorDeviceId}`}
        >
          {(entry) => (
            <View class="gap-0.5">
              <Text testID={`audit-${entry().rev}-${entry().action}`} class="text-xs text-foreground">
                {`rev ${entry().rev} · ${AUDIT_ACTION_LABELS[entry().action] ?? entry().action}`}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {`${entry().actorName || entry().actorUserId || "系统"}${
                  entry().target ? ` → ${entry().target}` : ""
                }${entry().detail ? ` · ${entry().detail}` : ""} · ${entry().at}`}
              </Text>
            </View>
          )}
        </Each>
      </Card>
    </View>
  );
}

function inviteKindLabel(kind: string): string {
  switch (kind) {
    case "member":
      return "成员邀请";
    case "member-device":
      return "成员设备邀请";
    case "device":
      return "同一用户的设备邀请";
    default:
      return "邀请";
  }
}

function SyncCard() {
  const status = () => syncStatus();
  const preview = () => invitePreview();
  const role = () => shown().acl.role;
  const owner = () => role() === "owner";
  const member = () => role() === "editor" || role() === "viewer";
  return (
    <View testID="sync-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">设备直连</Text>
          <Text testID="sync-transport" class="text-xs text-muted-foreground">
            {status()?.transport ?? "LAN TCP"} · 不经过中继
          </Text>
          <Text testID="sync-message" class="text-sm text-foreground">
            {syncMessage() ?? status()?.message ?? "尚未开启"}
          </Text>
        </View>

        <If when={status()?.running ?? false}>
          <View class="h-px w-full bg-border" />
          <Text testID="sync-invite-kind" class="text-sm font-medium text-foreground">
            {inviteKindLabel(status()?.inviteKind ?? "")}
          </Text>
          <Text class="text-xs text-muted-foreground">
            把下面这段邀请码带到另一台设备。邀请码十分钟内有效，且只能配对一台设备。
          </Text>
          <View selectable>
            <Text testID="sync-invite-code" class="text-xs leading-5 text-foreground">
              {status()?.invite ?? ""}
            </Text>
          </View>
          <If when={(status()?.sas ?? "") !== ""}>
            <Text testID="sync-sas" class="text-sm font-medium text-foreground">
              {`确认码 ${status()?.sas}`}
            </Text>
            <Text class="text-xs text-muted-foreground">
              另一台设备应显示同一确认码；不一致就不要加入。
            </Text>
          </If>
          <Button
            testID="sync-revoke"
            label="撤销邀请"
            variant="ghost"
            onPress={() => {
              const message = revokeSync();
              syncMessage.set(message);
            }}
          />
        </If>

        <If when={owner()}>
          <View class="h-px w-full bg-border" />
          <Text class="text-sm font-medium text-foreground">邀请成员</Text>
          <Text class="text-xs text-muted-foreground">
            成员保留自己的用户身份和设备密钥，按角色写入共享账本。
          </Text>
          <View class="flex-row gap-2">
            <Button
              testID="sync-invite-role-editor"
              label="编辑者"
              variant={inviteRole() === "editor" ? "primary" : "ghost"}
              onPress={() => inviteRole.set("editor")}
            />
            <Button
              testID="sync-invite-role-viewer"
              label="只读"
              variant={inviteRole() === "viewer" ? "primary" : "ghost"}
              onPress={() => inviteRole.set("viewer")}
            />
          </View>
          <Button
            testID="sync-invite-member"
            label={status()?.inviteKind === "member" ? "重新生成成员邀请" : "生成成员邀请"}
            onPress={() => {
              const message = inviteMemberSync(inviteRole());
              syncMessage.set(message);
            }}
          />
          <Button
            testID="sync-start"
            label={status()?.inviteKind === "device" ? "重新生成设备邀请" : "邀请我的另一台设备"}
            variant="ghost"
            onPress={() => {
              const message = startSync();
              syncMessage.set(message);
            }}
          />
        </If>

        <If when={member()}>
          <View class="h-px w-full bg-border" />
          <Text class="text-sm font-medium text-foreground">添加我的另一台设备</Text>
          <Text class="text-xs text-muted-foreground">
            新设备沿用当前成员的 UserID 和角色，自己的设备证书写入 ACL。
          </Text>
          <Button
            testID="sync-start-member-device"
            label={status()?.inviteKind === "member-device" ? "重新生成设备邀请" : "生成设备邀请"}
            onPress={() => {
              const message = startMemberDeviceSync();
              syncMessage.set(message);
            }}
          />
        </If>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">加入共享账本</Text>
        <Text class="text-xs text-muted-foreground">
          只适用于空账本。先查看邀请里的账本、角色和确认码，与对方核对后再加入。
        </Text>
        <Input
          testID="sync-invite-input"
          value={inviteInput()}
          placeholder="粘贴邀请码"
          onChange={(event) => {
            inviteInput.set(event.value);
            invitePreview.set(null);
            syncMessage.set(null);
          }}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          testID="sync-preview"
          label="查看邀请"
          disabled={inviteInput().trim() === ""}
          onPress={() => {
            const message = previewSync(inviteInput());
            syncMessage.set(message);
          }}
        />
        <If when={preview() !== null}>
          <View testID="sync-preview-info" class="gap-2 rounded-(--radius) border border-border px-3 py-2">
            <Text class="text-sm font-medium text-foreground">
              {`${inviteKindLabel(preview()?.kind ?? "")} · ${roleLabel(preview()?.role ?? "")}`}
            </Text>
            <Text class="text-sm text-foreground">{`账本 ${preview()?.bookName ?? ""}`}</Text>
            <Text testID="sync-preview-sas" class="text-base font-semibold text-foreground">
              {`确认码 ${preview()?.sas ?? ""}`}
            </Text>
            <Text class="text-xs text-muted-foreground">
              请与邀请方屏幕上的确认码核对；一致才继续。
            </Text>
            <If when={!(preview()?.canJoin ?? false)}>
              <Text testID="sync-preview-message" class="text-xs text-down">
                {preview()?.message ?? ""}
              </Text>
            </If>
            <Button
              testID="sync-join"
              label="确认一致，加入账本"
              disabled={!(preview()?.canJoin ?? false)}
              onPress={() => {
                syncMessage.set("正在加入…");
                const message = joinSync(inviteInput());
                syncMessage.set(message ?? "已加入账本");
                if (message === null) inviteInput.set("");
              }}
            />
          </View>
        </If>

        <If when={(status()?.peers.length ?? 0) > 0}>
          <View class="h-px w-full bg-border" />
          <Text class="text-sm font-medium text-foreground">已发现的设备</Text>
          <Each of={status()?.peers ?? []} key={(peer) => peer.deviceId}>
            {(peer) => (
              <View testID={`sync-peer-${peer().deviceId}`} class="gap-0.5">
                <Text class="text-sm text-foreground">
                  {`${peer().name || peer().deviceId} · ${peer().connected ? "已连接" : "未连接"}`}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {`${peer().direction} · ${peer().address}`}
                </Text>
              </View>
            )}
          </Each>
        </If>
      </Card>
    </View>
  );
}

function relayBytesText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function RelayCard() {
  const relay = () => shown().relay;
  const provider = () => relayProviderDraft() ?? relay().provider;
  const url = () => relayUrlDraft() ?? relay().url;
  const shared = () => relay().bookMode === "shared";
  const message = () =>
    relayMessage() ?? relay().message ?? "尚未配置 relay";
  const quotaPercent = () =>
    relay().quotaBytes > 0
      ? Math.min(100, Math.round((relay().usageBytes / relay().quotaBytes) * 100))
      : 0;
  const save = (enabled: boolean) => {
    const failure = configureRelay(provider(), url(), enabled);
    relayMessage.set(failure);
    if (failure === null) {
      relayProviderDraft.set(null);
      relayUrlDraft.set(null);
    }
  };
  return (
    <View testID="relay-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">中继与离线补课</Text>
          <Text testID="relay-mode" class="text-xs text-muted-foreground">
            {shared()
              ? "共享账本 · relay 校验 Owner capability"
              : "个人账本 · relay 只存随机邮箱里的密文"}
          </Text>
          <Text testID="relay-message" class="text-sm text-foreground">
            {message()}
          </Text>
        </View>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">提供方</Text>
        <View class="flex-row gap-2">
          <Button
            testID="relay-provider-official"
            label="官方托管"
            variant={provider() === "official" ? "primary" : "ghost"}
            onPress={() => {
              relayProviderDraft.set("official");
              relayUrlDraft.set("");
            }}
          />
          <Button
            testID="relay-provider-self-hosted"
            label="自托管"
            variant={provider() === "self-hosted" ? "primary" : "ghost"}
            onPress={() => {
              relayProviderDraft.set("self-hosted");
              relayUrlDraft.set("");
            }}
          />
          <Button
            testID="relay-provider-custom"
            label="自定义"
            variant={provider() === "custom" ? "primary" : "ghost"}
            onPress={() => relayProviderDraft.set("custom")}
          />
        </View>
        <Input
          testID="relay-url"
          value={url()}
          placeholder="host:port，例如 127.0.0.1:8787"
          onChange={(event) => relayUrlDraft.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Text class="text-xs text-muted-foreground">
          官方托管使用内置地址；自托管运行 wealth-relay 单文件，并把 TLS 反代放在前面。
        </Text>

        <View class="flex-row gap-2">
          <Button
            testID="relay-save"
            label="保存设置"
            variant="ghost"
            disabled={url().trim() === "" && provider() !== "official"}
            onPress={() => save(relay().enabled)}
          />
          <If when={!relay().enabled}>
            <Button
              testID="relay-enable"
              label="启用 relay"
              onPress={() => save(true)}
            />
          </If>
          <If when={relay().enabled}>
            <Button
              testID="relay-sync"
              label="立即补课"
              onPress={() => {
                const failure = syncRelay();
                relayMessage.set(failure);
              }}
            />
            <Button
              testID="relay-disable"
              label="关闭 relay"
              variant="ghost"
              onPress={() => save(false)}
            />
          </If>
        </View>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">隐私与额度</Text>
        <Text testID="relay-token" class="text-xs text-muted-foreground">
          {`匿名令牌 ${relay().tokenMasked} · 只保存在本机`}
        </Text>
        <Text testID="relay-quota" class="text-xs text-muted-foreground">
          {`密文额度 ${relayBytesText(relay().usageBytes)} / ${relayBytesText(
            relay().quotaBytes,
          )}（${quotaPercent()}%）· 离线队列 ${relay().retentionDays} 天 · 最多 ${
            relay().maxDevices
          } 台设备`}
        </Text>
        <If when={!shared() && relay().mailbox !== ""}>
          <Text testID="relay-mailbox" class="text-xs text-muted-foreground">
            {`随机邮箱 ${relay().mailbox.slice(0, 12)}…${relay().mailbox.slice(-6)}`}
          </Text>
        </If>
        <Text testID="relay-eye" class="text-xs text-muted-foreground">
          {shared()
            ? "relay 能看到账本 ID、成员与角色、epoch、密文大小和时间；看不到金额。"
            : "relay 只能看到随机邮箱、密文大小和时间；看不到账本 ID、成员关系或金额。"}
        </Text>
        <Text class="text-xs text-muted-foreground">
          关闭 relay 后设备直连仍然可用；移动端后台补课会变慢。官方与自托管 relay 的元数据相同，自托管管理员也不持有密钥。
        </Text>
      </Card>
    </View>
  );
}

function Home() {
  const categoryTotals = () =>
    shown().categories.filter(
      (category) => category.kind !== "adjustment" && category.totalMinor !== 0,
    );
  const groupSections = () => {
    const groups = shown().groups;
    const sections = groups
      .map((group) => ({
        id: group.id,
        name: group.name,
        accounts: shown().accounts.filter((account) => account.groupId === group.id),
      }))
      .filter((section) => section.accounts.length > 0);
    const known = groups.map((group) => group.id);
    const ungrouped = shown().accounts.filter(
      (account) => !account.groupId || !known.includes(account.groupId),
    );
    if (ungrouped.length > 0) {
      sections.push({ id: "", name: groups.length > 0 ? "未分组" : "", accounts: ungrouped });
    }
    return sections;
  };

  return (
    <Scroll testID="home-scroll" class="flex-1">
      <View class="gap-5 p-5 pt-6">
        <View class="gap-2">
          <Label>净资产</Label>
          <Text class="text-4xl font-semibold tracking-tight text-foreground">
            {money(
              shown().totals.netWorthMinor,
              shown().totals.scale,
              shown().totals.currency,
            )}
          </Text>
          <Text class="text-sm text-muted-foreground">{shown().bookName}</Text>
        </View>

        <Card class="gap-4">
          <View class="flex-row gap-4">
            <Stat
              label="总资产"
              value={money(
                shown().totals.assetsMinor,
                shown().totals.scale,
                shown().totals.currency,
              )}
            />
            <Stat
              label="总负债"
              value={money(
                shown().totals.liabilitiesMinor,
                shown().totals.scale,
                shown().totals.currency,
              )}
            />
            <Stat label="账户" value={String(shown().accounts.length)} />
          </View>
          <If when={shown().totals.missingFx}>
            <View class="h-px w-full bg-border" />
            <Text class="text-xs text-down">有外币余额缺少汇率，未计入净资产。</Text>
          </If>
          <If when={shown().totals.missingPrices}>
            <Text testID="missing-prices-note" class="text-xs text-down">
              有持仓缺少价格，未计入净资产。
            </Text>
          </If>
          <If when={shown().accounts.some((account) => account.hidden)}>
            <Text testID="hidden-note" class="text-xs text-muted-foreground">
              有隐藏账户：它们仍计入净资产，也会继续显示在账户列表中。
            </Text>
          </If>
        </Card>

        <BookCard />

        <OpeningForm />

        <FxRates />

        <View class="gap-3">
          <View class="flex-row items-center justify-between">
            <Text class="text-base font-semibold text-foreground">账户</Text>
            <Text class="text-xs text-muted-foreground">{`${shown().accounts.length} 个`}</Text>
          </View>
          <Each of={groupSections()} key={(section) => section.id || "ungrouped"}>
            {(section) => (
              <View class="gap-2">
                <If when={section().name !== ""}>
                  <Text
                    testID={`group-heading-${section().id || "ungrouped"}`}
                    class="text-xs font-medium text-muted-foreground"
                  >
                    {section().name}
                  </Text>
                </If>
                <Each of={section().accounts} key={(account) => account.id}>
                  {(account) => <AccountRow account={account()} />}
                </Each>
              </View>
            )}
          </Each>
        </View>

        <AccountForm />

        <SecurityCard />

        <BackupCard />

        <IdentityCard />

        <PermissionsCard />

        <SyncCard />
        <RelayCard />
        <HealthCard />

        <CrossBookCard />

        <AuditCard />

        <WidgetsCard />

        <View class="gap-3">
          <View class="flex-row items-center justify-between">
            <Text class="text-base font-semibold text-foreground">分类合计</Text>
            <Text class="text-xs text-muted-foreground">全部流水</Text>
          </View>
          <View class="rounded-(--radius) border border-border bg-card">
            <If when={categoryTotals().length === 0}>
              <View class="px-4 py-6">
                <Text class="text-sm text-muted-foreground">还没有分类合计，记一笔支出或收入。</Text>
              </View>
            </If>
            <Each of={categoryTotals()} key={(category) => category.id}>
              {(category) => (
                <View
                  testID={`category-total-${category().id}`}
                  class="flex-row items-center gap-3 border-border px-4 py-3"
                >
                  <View class="flex-1 gap-1">
                    <Text class="text-sm font-medium text-foreground">{category().name}</Text>
                    <Text class="text-xs text-muted-foreground">
                      {`${category().kind === "income" ? "收入" : "支出"}${
                        category().missingFx ? " · 缺汇率" : ""
                      }`}
                    </Text>
                  </View>
                  <Text class="text-sm font-semibold text-foreground">
                    {category().missingFx
                      ? "缺汇率"
                      : money(category().totalMinor, category().scale, category().currency)}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </View>

        <View class="gap-3">
          <Text class="text-base font-semibold text-foreground">最近流水</Text>
          <View class="rounded-(--radius) border border-border bg-card">
            <If when={shown().transactions.length === 0}>
              <View class="px-4 py-6">
                <Text class="text-sm text-muted-foreground">还没有流水，先记录期初余额。</Text>
              </View>
            </If>
            <Each of={shown().transactions.slice(0, 5)} key={(transaction) => transaction.id}>
              {(transaction) => (
                <View class="flex-row items-center gap-3 border-border px-4 py-3">
                  <View class="flex-1 gap-1">
                    <Text class="text-sm font-medium text-foreground">
                      {transaction().description}
                    </Text>
                    <Text class="text-xs text-muted-foreground">
                      {`${transaction().accountName}${
                        transaction().toAccountName ? ` → ${transaction().toAccountName}` : ""
                      } · ${transaction().occurredOn}`}
                    </Text>
                  </View>
                  <Text class="text-sm font-semibold text-foreground">
                    {money(
                      transaction().amountMinor,
                      transaction().scale,
                      transaction().currency,
                    )}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </View>
    </Scroll>
  );
}

export function Overview() {
  const opened = () => shown().accounts.find((account) => account.id === openedAccountId());
  return (
    <View class="flex-1">
      <If when={opened()} else={<Home />}>
        {(account) => <AccountDetail account={account()} />}
      </If>
    </View>
  );
}
