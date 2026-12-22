// The currencies of an account. One by default; a multi-currency account
// keeps a balance per currency it holds, pays either always in one of them
// (`fixed`) or in the spend's own when it can (`spend`, with a fallback), and
// shows its total in one of them.

import { signal, Text, View } from "nsh";
import { Storage } from "./storage";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Account } from "wealth-native";
import { AppSwitch, CurrencyBadge, CurrencyPicker, addBookCurrency, currencyName } from "./pickers";
import { canHoldCurrencies } from "./accountTypes";
import { institutionSupportsMultiCurrency } from "./institutions";
import { convertAny } from "./rates";
import { applyPayload, money, parseMinor, shown } from "./state";
import { Button, Card, Chip } from "./ui";

// ---------- the default currency of a multi-currency account's total ----------

const DISPLAY_KEY = "wealth.accounts.display";

/** The currency multi-currency accounts show their total in, unless one says
 * otherwise; empty: the book's base currency. */
export const defaultDisplayCurrency = signal("");

export async function startAccountDisplay(): Promise<void> {
  defaultDisplayCurrency.set((await Storage.getItem(DISPLAY_KEY)) ?? "");
}

export function displayDefault(): string {
  return defaultDisplayCurrency() || shown().baseCurrency;
}

/** The choice of that default, for settings and the first-run guide. */
export function DefaultDisplayCurrency() {
  return (
    <View class="gap-1.5">
      <Text class="text-xs font-medium text-muted-foreground">{t("accounts.display.default")}</Text>
      <CurrencyPicker
        testID="default-display-currency"
        value={displayDefault()}
        onPick={(code) => {
          defaultDisplayCurrency.set(code);
          void Storage.setItem(DISPLAY_KEY, code);
        }}
      />
      <Text class="text-xs text-muted-foreground">{t("accounts.display.defaultHint")}</Text>
    </View>
  );
}

const scaleOf = (code: string) => shown().currencies.find((item) => item.code === code)?.scale ?? shown().baseScale;

/** `minor` of `from` in `to`, by the book's rates or the market's; null
 * without a rate. */
export function convertCode(minor: number, from: string, to: string) {
  return convertAny(
    minor,
    { code: from, scale: scaleOf(from) },
    { code: to, scale: scaleOf(to) },
    shown().fxRates,
    shown().baseCurrency,
  );
}

/** What an account holds, in the currency its total shows in. `partial`:
 * some balance had no rate and is left out. */
export function accountTotal(account: Account, target?: string): { minor: number; scale: number; currency: string; partial: boolean; converted: boolean } {
  const currency = target ?? (account.multiCurrency ? account.displayCurrency || displayDefault() : account.primaryCurrency);
  let minor = 0;
  let partial = false;
  let converted = false;
  for (const balance of account.balances) {
    if (balance.amountMinor === 0) continue;
    const value = convertCode(balance.amountMinor, balance.currency, currency);
    if (value === null) partial = true;
    else minor += value.minor;
    if (balance.currency !== currency) converted = true;
  }
  if (account.kind === "investment") {
    for (const holding of shown().holdings) {
      if (holding.accountId !== account.id) continue;
      const value = convertCode(holding.marketValueMinor, holding.currency, currency);
      if (holding.missingPrice || !value) partial = true;
      else minor += value.minor;
      if (holding.currency !== currency || holding.priceSource === "trade") converted = true;
    }
  }
  return { minor, scale: scaleOf(currency), currency, partial, converted };
}

export function accountTotalText(account: Account): string {
  const total = accountTotal(account);
  if (total.partial) return "—";
  return `${total.converted ? "≈ " : ""}${money(total.minor, total.scale, total.currency)}`;
}

/** What is left of a credit card's one limit, in its primary currency: the
 * limit less what is owed in every currency; null without a limit. */
export function creditLeft(account: Account): number | null {
  if (account.kind !== "credit" || account.creditLimitMinor <= 0) return null;
  let owed = 0;
  for (const balance of account.balances) {
    const value = convertCode(-balance.amountMinor, balance.currency, account.primaryCurrency);
    if (value) owed += value.minor;
  }
  return account.creditLimitMinor - owed;
}

// ---------- which currency an entry is paid in ----------

export interface Settlement {
  /** The currency the account pays in. */
  currency: string;
  /** A debit account would pay in the spend's currency but its balance there
   * is short: what it holds of it. */
  short: { currency: string; availableMinor: number } | null;
  /** A credit card would go over its limit: what is left of it, in its
   * primary currency. */
  overLimit: { availableMinor: number } | null;
}

/** The currency an account pays `amountMinor` of `spend` in, by its
 * settings (an expense, `outflow`), or takes it in (income: in `spend` when
 * the account holds it, whatever its settings). */
export function settlement(account: Account | undefined, spend: string, amountMinor: number | null, outflow: boolean): Settlement {
  const none = { short: null, overLimit: null };
  if (!account) return { currency: spend, ...none };
  const credit = account.kind === "credit";
  const overLimit = (currency: string) => {
    const available = creditLeft(account);
    if (!outflow || available === null || !amountMinor || amountMinor <= 0) return null;
    const spent = convertCode(amountMinor, currency, account.primaryCurrency);
    return spent && spent.minor > available ? { availableMinor: available } : null;
  };
  const primary = account.primaryCurrency;
  const held = account.currencies.includes(spend);
  if (!outflow) return { currency: held ? spend : primary, ...none };
  if (!account.multiCurrency || account.settleMode !== "spend" || !held) {
    return { currency: primary, short: null, overLimit: overLimit(primary) };
  }
  if (outflow && !credit && amountMinor !== null && amountMinor > 0) {
    // Short of the spend's currency: pay in the fallback (when that is the
    // spend's own, there is nothing to fall back to; the balance goes below 0).
    const held = account.balances.find((balance) => balance.currency === spend)?.amountMinor ?? 0;
    if (held < amountMinor) return { currency: primary, short: { currency: spend, availableMinor: held }, overLimit: null };
  }
  return { currency: spend, short: null, overLimit: overLimit(spend) };
}

// ---------- the settings ----------

export interface CurrencySetup {
  primary: string;
  multi: boolean;
  currencies: string[];
  mode: "fixed" | "spend";
  /** Empty: the app's default. */
  display: string;
  /** A credit card's limit as typed, in the primary currency. */
  limit: string;
}

function setupOf(account: Account): CurrencySetup {
  return {
    primary: account.primaryCurrency,
    multi: account.multiCurrency,
    currencies: [...account.currencies],
    mode: account.settleMode === "spend" ? "spend" : "fixed",
    display: account.displayCurrency,
    limit: account.creditLimitMinor > 0 ? String(account.creditLimitMinor / 10 ** account.primaryScale) : "",
  };
}

export function newSetup(primary: string): CurrencySetup {
  return { primary, multi: false, currencies: [primary], mode: "fixed", display: "", limit: "" };
}

/** The payload's `currency_settings`, or an error to show. */
export function setupPayload(setup: CurrencySetup, kind: string, subtype: string, institution = ""): { settings: object } | { error: string } {
  if (!canHoldCurrencies(kind, subtype) || (kind === "investment" && institution && !institutionSupportsMultiCurrency(institution))) {
    setup = { ...setup, multi: false };
  }
  if (setup.multi && setup.currencies.length < 2) return { error: t("accounts.error.twoCurrencies") };
  let limit = 0;
  if (kind === "credit" && setup.limit.trim()) {
    const parsed = parseMinor(setup.limit, scaleOf(setup.primary));
    if (parsed === null || parsed < 0) return { error: t("accounts.error.limit") };
    limit = parsed;
  }
  return {
    settings: {
      primary_currency: setup.primary,
      multi_currency: setup.multi,
      currencies: setup.multi ? setup.currencies : [setup.primary],
      settle_mode: setup.multi ? setup.mode : "fixed",
      display_currency: setup.multi ? setup.display : "",
      credit_limit_minor: limit,
    },
  };
}

function FieldLabel(props: { children: string }) {
  return <Text class="text-xs font-medium text-muted-foreground">{props.children}</Text>;
}

/** One of the two ways to pay, as a card with a radio. */
function ModeOption(props: { selected: boolean; title: string; detail: string; testID: string; onPress: () => void }) {
  return (
    <View
      role="radio"
      testID={props.testID}
      accessibilityState={{ checked: props.selected }}
      onPress={props.onPress}
      class="flex-row gap-3 rounded-(--radius) border p-3 active:opacity-70"
      classList={{ "border-primary bg-muted": props.selected, "border-input": !props.selected }}
    >
      <View
        class="mt-0.5 h-4 w-4 items-center justify-center rounded-full border"
        classList={{ "border-primary": props.selected, "border-input": !props.selected }}
      >
        <View class="h-2 w-2 rounded-full" classList={{ "bg-primary": props.selected }} />
      </View>
      <View class="flex-1 gap-0.5">
        <Text class="text-sm font-medium text-foreground">{props.title}</Text>
        <Text class="text-xs text-muted-foreground">{props.detail}</Text>
      </View>
    </View>
  );
}

/** The currency fields of an account form: one currency, or several with how
 * entries are paid and what the total shows in; a credit card's limit. */
export function CurrencySetupFields(props: { kind: string; subtype: string; institution?: string; value: CurrencySetup; onChange: (next: CurrencySetup) => void }) {
  const setup = () => props.value;
  const set = (patch: Partial<CurrencySetup>) => props.onChange({ ...setup(), ...patch });
  const credit = () => props.kind === "credit";
  const canUseMultiple = () => canHoldCurrencies(props.kind, props.subtype) &&
    (props.kind !== "investment" || !props.institution || institutionSupportsMultiCurrency(props.institution));
  const fallbackName = () => currencyName(setup().primary);
  const remove = (code: string) => {
    const currencies = setup().currencies.filter((item) => item !== code);
    set({
      currencies,
      primary: setup().primary === code ? currencies[0] ?? setup().primary : setup().primary,
      display: setup().display === code ? "" : setup().display,
    });
  };
  return (
    <View class="gap-4">
      <If when={canUseMultiple()}>
        <View class="flex-row items-center gap-3">
          <Text class="flex-1 text-sm font-medium text-foreground">{t("accounts.multi.title")}</Text>
          <AppSwitch
            testID="account-multi"
            label={t("accounts.multi.title")}
            checked={setup().multi}
            onChange={(multi) => set(multi ? { multi } : { ...newSetup(setup().primary), limit: setup().limit })}
          />
        </View>
      </If>

      <If when={!setup().multi}>
        <View class="gap-1.5">
          <FieldLabel>{t("accounts.currency")}</FieldLabel>
          <CurrencyPicker testID="account-currency" value={setup().primary} onPick={(code) => set({ primary: code, currencies: [code] })} />
        </View>
      </If>

      <If when={setup().multi}>
        <View class="gap-1.5">
          <FieldLabel>{t("accounts.held")}</FieldLabel>
          <View class="flex-row flex-wrap items-center gap-2">
            <Each of={setup().currencies} key={(code) => code}>
              {(code) => (
                <View testID={`account-held-${code()}`} class="flex-row items-center gap-1.5 rounded-full border border-input py-1 pl-1 pr-2">
                  <CurrencyBadge size="sm" code={code()} />
                  <Text class="text-sm font-semibold text-foreground">{code()}</Text>
                  <If when={setup().currencies.length > 1}>
                    <View
                      role="button"
                      testID={`account-held-${code()}-remove`}
                      accessibilityLabel={t("accounts.remove", { code: code() })}
                      hitSlop={8}
                      onPress={() => remove(code())}
                      class="pl-0.5 active:opacity-70"
                    >
                      <Text class="text-sm text-muted-foreground">×</Text>
                    </View>
                  </If>
                </View>
              )}
            </Each>
            <CurrencyPicker
              testID="account-held-add"
              addLabel={t("accounts.add")}
              value={setup().primary}
              onPick={(code) => {
                if (setup().currencies.includes(code) || !addBookCurrency(code)) return;
                set({ currencies: [...setup().currencies, code] });
              }}
            />
          </View>
        </View>

        <View class="gap-1.5">
          <FieldLabel>{t("accounts.settleCurrency")}</FieldLabel>
          <View class="flex-row flex-wrap gap-2">
            <Each of={setup().currencies} key={(code) => code}>
              {(code) => (
                <Chip testID={`account-primary-${code()}`} label={code()} selected={setup().primary === code()} onPress={() => set({ primary: code() })} />
              )}
            </Each>
          </View>
        </View>

        <View class="gap-2">
          <FieldLabel>{t("accounts.mode.title")}</FieldLabel>
          <ModeOption
            testID="account-mode-fixed"
            selected={setup().mode === "fixed"}
            title={t("accounts.mode.fixed", { name: fallbackName() })}
            detail={t("accounts.mode.fixedDetail", { name: fallbackName() })}
            onPress={() => set({ mode: "fixed" })}
          />
          <ModeOption
            testID="account-mode-spend"
            selected={setup().mode === "spend"}
            title={t("accounts.mode.spend")}
            detail={t("accounts.mode.spendDetail", { name: fallbackName() })}
            onPress={() => set({ mode: "spend" })}
          />
        </View>

        <View class="gap-1.5">
          <FieldLabel>{t("accounts.display.title")}</FieldLabel>
          <View class="flex-row flex-wrap gap-2">
            <Chip
              testID="account-display-default"
              label={t("accounts.display.followDefault", { code: displayDefault() })}
              selected={setup().display === ""}
              onPress={() => set({ display: "" })}
            />
            <Each of={setup().currencies} key={(code) => code}>
              {(code) => (
                <Chip testID={`account-display-${code()}`} label={code()} selected={setup().display === code()} onPress={() => set({ display: code() })} />
              )}
            </Each>
          </View>
        </View>
      </If>

      <If when={credit()}>
        <View class="gap-1.5">
          <FieldLabel>
            {setup().multi
              ? t("accounts.limit.shared", { code: setup().primary })
              : t("accounts.limit.title", { code: setup().primary })}
          </FieldLabel>
          <Input
            testID="account-limit"
            value={setup().limit}
            placeholder={t("accounts.limit.placeholder")}
            keyboardType="decimal-pad"
            onChange={(event) => set({ limit: event.value })}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
          />
        </View>
      </If>
    </View>
  );
}

/** The currency settings of an account that exists, in its Settings. */
export function AccountCurrencyCard(props: { account: Account }) {
  const account = () => shown().accounts.find((item) => item.id === props.account.id) ?? props.account;
  const draft = signal<CurrencySetup>(setupOf(account()));
  const notice = signal<{ text: string; ok: boolean } | null>(null);
  const save = () => {
    const payload = setupPayload(draft(), account().kind, account().subtype, account().institution);
    if ("error" in payload) {
      notice.set({ text: payload.error, ok: false });
      return;
    }
    const ok = applyPayload({ type: "update_account", account_id: account().id, currency_settings: payload.settings });
    notice.set(ok ? { text: t("accounts.saved"), ok: true } : { text: t("accounts.error.stillHeld"), ok: false });
    if (ok) draft.set(setupOf(account()));
  };
  return (
    <Card class="gap-4" testID="account-currencies">
      <CurrencySetupFields kind={account().kind} subtype={account().subtype} institution={account().institution} value={draft()} onChange={(next) => {
        draft.set(next);
        notice.set(null);
      }} />
      <If when={notice()}>
        {(shown) => <Text testID="account-currencies-notice" class={`text-xs ${shown().ok ? "text-up" : "text-down"}`}>{shown().text}</Text>}
      </If>
      <Button testID="account-currencies-save" label={t("accounts.save")} onPress={save} />
    </Card>
  );
}
