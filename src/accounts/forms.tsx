// Opening an account: its first balance, and the steps of the new-account form.

import { createMotion, signal, Text, token, View } from "nsh";
import type { JSX } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Balance } from "wealth-native";
import {
  defaultAccountCurrency,
  institutionSupportsMultiCurrency,
  InvestmentInstitutions,
  TaxTreatment,
} from "./institutions";
import { hasInstitutionIcon } from "./institutionIcons";
import {
  apply,
  applyPayload,
  error as ledgerError,
  money,
  nextCommandId,
  parseMinor,
  shown,
  today,
  validDate,
} from "../data/state";
import { accountColor, Icon, IconBadge } from "../ui/icons";
import { AccountBadge, AccountTypeBadge, addBookCurrency, CurrencyBadge, CurrencyPicker, FaviconBadge, findBank, searchBanks, websiteHost } from "../ui/pickers";
import { Button, Card, Chip } from "../ui/ui";
import { accountTotalText, CurrencySetupFields, newSetup, setupOf, setupPayload } from "./accountCurrencies";
import { ACCOUNT_TYPE_SECTIONS, accountType, canHoldCurrencies, typeName } from "./accountTypes";
import type { AccountType } from "./accountTypes";
import type { CurrencySetup } from "./accountCurrencies";

const LIABILITY_KINDS = ["credit", "loan", "payable"];

const ACCOUNT_KINDS = [
  { value: "cash" },
  { value: "bank" },
  { value: "credit" },
  { value: "loan" },
  { value: "saving" },
  { value: "investment" },
  { value: "property" },
  { value: "vehicle" },
  { value: "collectible" },
  { value: "other" },
];

function BalanceLine(props: { balance: Balance }) {
  return (
    <Text class="text-sm font-medium text-foreground">
      {money(props.balance.amountMinor, props.balance.scale, props.balance.currency)}
    </Text>
  );
}

/** The opening balances of a new book, in the first-run guide: of an account
 * there is, or of a new one (`onAddAccount`). */
export function OpeningForm(props: { onAddAccount: () => void }) {
  const accountId = signal("");
  const currency = signal("");
  const amount = signal("");
  const date = signal(today());
  const formError = signal<string | null>(null);
  const selectable = () => shown().accounts.filter((item) => !item.archived);
  const chosen = () => accountId() || selectable()[0]?.id || "";
  const account = () => selectable().find((item) => item.id === chosen());
  // An account of one currency can change it while it holds nothing; the
  // others keep to the currencies they have.
  const canChangeCurrency = () => {
    const target = account();
    return target !== undefined && !target.multiCurrency && target.balances.every((balance) => balance.amountMinor === 0);
  };
  const chosenCurrency = () =>
    (canChangeCurrency() || account()?.currencies.includes(currency()) ? currency() : "") ||
    account()?.primaryCurrency ||
    shown().baseCurrency;
  const chosenScale = () =>
    shown().currencies.find((item) => item.code === chosenCurrency())?.scale ??
    shown().baseScale;

  return (
    <Card class="gap-3">
      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">{t("overview.common.account")}</Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={selectable()} key={(item) => item.id}>
            {(item) => (
              <View
                role="button"
                testID={`opening-account-${item().id}`}
                onPress={() => {
                  accountId.set(item().id);
                  currency.set("");
                  formError.set(null);
                }}
                class="flex-row items-center gap-1.5 rounded-full border py-1 pl-1.5 pr-3 active:opacity-70"
                classList={{
                  "border-primary bg-muted": chosen() === item().id,
                  "border-input": chosen() !== item().id,
                }}
              >
                <AccountBadge size="sm" account={item()} />
                <Text class="text-sm text-foreground">{item().name}</Text>
                <If when={item().balances.some((balance) => balance.amountMinor !== 0)}>
                  <Text class="text-sm text-muted-foreground">{accountTotalText(item())}</Text>
                </If>
              </View>
            )}
          </Each>
          <View
            role="button"
            testID="opening-add-account"
            onPress={props.onAddAccount}
            class="justify-center rounded-full border border-dashed border-input px-3 py-1 active:opacity-70"
          >
            <Text class="py-0.5 text-sm text-foreground">{`+ ${t("overview.accountForm.title")}`}</Text>
          </View>
        </View>
      </View>
      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">{t("overview.common.currency")}</Text>
        <If
          when={account()?.multiCurrency}
          else={
            <CurrencyPicker
              testID="opening-currency"
              value={chosenCurrency()}
              choices={canChangeCurrency() ? undefined : [chosenCurrency()]}
              onPick={(code) => currency.set(code)}
            />
          }
        >
          <View class="flex-row flex-wrap gap-2">
            <Each of={account()?.currencies ?? []} key={(code) => code}>
              {(code) => (
                <Chip testID={`opening-currency-${code()}`} label={code()} selected={chosenCurrency() === code()} onPress={() => currency.set(code())} />
              )}
            </Each>
          </View>
        </If>
      </View>
      <View class="flex-col gap-3 sm:flex-row">
        <View class="flex-1 gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">
            {t("overview.opening.amountLabel", { currency: chosenCurrency() })}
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
          <Text class="text-xs font-medium text-muted-foreground">{t("overview.common.date")}</Text>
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
        label={t("overview.opening.save")}
        testID="post-opening"
        disabled={!account()}
        onPress={() => {
          const target = account();
          if (!target) {
            formError.set(t("overview.opening.error.noAccount"));
            return;
          }
          const minor = parseMinor(amount(), chosenScale());
          if (minor === null) {
            formError.set(t("overview.opening.error.invalidAmount"));
            return;
          }
          if (minor === 0) {
            formError.set(t("overview.opening.error.zero"));
            return;
          }
          if (!validDate(date())) {
            formError.set(t("overview.common.error.invalidDate"));
            return;
          }
          const code = chosenCurrency();
          if (!target.currencies.includes(code)) {
            const changed = setupPayload(
              { ...setupOf(target), primary: code, currencies: [code] },
              target.kind,
              target.subtype,
              target.institution,
            );
            if ("error" in changed) {
              formError.set(changed.error);
              return;
            }
            if (!applyPayload({ type: "update_account", account_id: target.id, currency_settings: changed.settings })) {
              formError.set(ledgerError());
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
                type: "post_opening",
                account_id: target.id,
                amount_minor: minor,
                currency: code,
                occurred_on: date(),
                description: t("overview.defaults.opening"),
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

type FormStep = "kind" | "institution" | "details";
const formStep = signal<FormStep>("kind");
/** Which way the last step went: the next page slides in from that side. */
const stepDirection = signal<"forward" | "back">("forward");
/** The type picked on the first page (`ACCOUNT_TYPE_SECTIONS`). */
const formType = signal("bank");
const formKind = () => accountType(formType())?.kind ?? "other";
const investmentForm = () => formKind() === "investment" || formType() === "saving";
const withInstitution = () => accountType(formType())?.institution === true;

function goStep(step: FormStep, direction: "forward" | "back") {
  stepDirection.set(direction);
  formStep.set(step);
}

/** The title of the page the account form is on. */
export function accountFormTitle(): string {
  const step = formStep();
  if (step === "kind") return t("overview.accountForm.stepKind");
  if (step === "institution" && investmentForm()) return t("portfolio.institution");
  if (step === "institution") return t(formKind() === "credit" ? "overview.accountForm.stepIssuer" : "overview.accountForm.stepBank");
  return t("overview.accountForm.stepDetails");
}

/** The form is past its first page: back goes up one. */
export const accountFormCanBack = () => formStep() !== "kind";

export function accountFormBack(): void {
  goStep(formStep() === "details" && withInstitution() ? "institution" : "kind", "back");
}

/** A step's page: it slides in from the right going on, from the left going
 * back. */
function StepPage(props: { testID: string; children: JSX.Element }) {
  const from = stepDirection() === "forward" ? 56 : -56;
  const motion = createMotion({ enter: { keyframes: { translateX: [from, 0], opacity: [0, 1] }, duration: 240, easing: "easeOut" } });
  return (
    <View testID={props.testID} class="gap-4" style={motion.style}>
      {props.children}
    </View>
  );
}

/** Adding an account, one page per step: what kind it is, then (for a bank
 * account or a card) the bank, then its name, currencies and balances. The
 * sheet's back arrow goes up a step (`accountFormBack`). */
export function AccountForm(props: { onCreated?: () => void } = {}) {
  goStep("kind", "forward");
  const name = signal("");
  const kind = formKind;
  const setup = signal<CurrencySetup>(newSetup(shown().baseCurrency));
  const currencyEdited = signal(false);
  const openings = signal<Record<string, string>>({});
  const institution = signal("");
  const tax = signal("deferred");
  const insurance = signal(false);
  const subtype = () => insurance() ? "insurance" : formType();
  const bankQuery = signal("");
  const website = signal("");
  const nameEdited = signal(false);
  const hasInstitution = withInstitution;
  // A known bank or investment institution has its built-in icon; a custom one asks for an optional site.
  const customInstitution = () => institution() !== "" && !findBank(institution()) && !hasInstitutionIcon(institution());
  const host = () => (customInstitution() ? websiteHost(website()) : null);
  const debt = () => LIABILITY_KINDS.includes(kind());
  const formError = signal<string | null>(null);
  const created = signal<string | null>(null);
  const applyDefaultCurrencies = (sub: string, inst: string, nextKind: string) => {
    if (currencyEdited()) return;
    const def = defaultAccountCurrency(sub, inst, shown().baseCurrency);
    const codes = def.currencies && def.currencies.length > 1 && canHoldCurrencies(nextKind, sub) &&
      (nextKind !== "investment" || institutionSupportsMultiCurrency(inst))
      ? def.currencies
      : [def.primary];
    for (const code of codes) addBookCurrency(code);
    const nextSetup: CurrencySetup = codes.length > 1
      ? { primary: def.primary, multi: true, currencies: codes, mode: "spend", display: "", limit: "" }
      : newSetup(def.primary);
    setup.set(nextSetup);
    const kept: Record<string, string> = {};
    for (const code of codes) {
      if (openings()[code]) kept[code] = openings()[code];
    }
    openings.set(kept);
  };
  const pickType = (next: AccountType) => {
    if (formType() !== next.id) {
      insurance.set(false);
      tax.set("deferred");
      institution.set("");
      website.set("");
      bankQuery.set("");
      if (!canHoldCurrencies(next.kind, next.id)) {
        setup.set(newSetup(setup().primary));
        openings.set({ [setup().primary]: openings()[setup().primary] ?? "" });
      }
      applyDefaultCurrencies(next.id, "", next.kind);
    }
    formType.set(next.id);
    created.set(null);
    formError.set(null);
    // Named after its type (WeChat, phone credit) until the user names it.
    if (!nameEdited()) name.set(next.institution ? "" : typeName(next.id));
    goStep(next.institution ? "institution" : "details", "forward");
  };
  const pickInstitution = (next: string, group = "") => {
    const isInsurance = group === "insurance";
    insurance.set(isInsurance);
    if (formType() === "retirement") tax.set(["Roth IRA", "ISA"].includes(next) ? "exempt" : "deferred");
    institution.set(next);
    bankQuery.set("");
    applyDefaultCurrencies(isInsurance ? "insurance" : formType(), next, formKind());
    if (!nameEdited() || !name().trim()) {
      name.set(next || typeName(formType()));
      nameEdited.set(false);
    }
    goStep("details", "forward");
  };
  const reset = () => {
    name.set("");
    nameEdited.set(false);
    currencyEdited.set(false);
    institution.set("");
    website.set("");
    bankQuery.set("");
    openings.set({});
    insurance.set(false);
    tax.set("deferred");
    setup.set(newSetup(shown().baseCurrency));
    formError.set(null);
    goStep("kind", "back");
  };
  const held = () => (setup().multi && !insurance() ? setup().currencies : [setup().primary]);
  const scaleOf = (code: string) => shown().currencies.find((item) => item.code === code)?.scale ?? shown().baseScale;
  const submit = () => {
    created.set(null);
    const trimmed = name().trim();
    if (!trimmed) {
      formError.set(t("overview.accountForm.error.nameRequired"));
      return;
    }
    if (customInstitution() && website().trim() !== "" && !host()) {
      formError.set(t("overview.accountForm.error.website"));
      return;
    }
    const currencies = setupPayload(setup(), kind(), subtype(), institution());
    if ("error" in currencies) {
      formError.set(currencies.error);
      return;
    }
    // Each currency's starting balance (a debt's is what is owed).
    const starts: { code: string; minor: number }[] = [];
    for (const code of held()) {
      const text = (openings()[code] ?? "").trim();
      if (!text) continue;
      const minor = parseMinor(text, scaleOf(code));
      if (minor === null) {
        formError.set(t("overview.accountForm.error.opening", { code }));
        return;
      }
      // What is owed is typed as it reads, above zero, and kept below it.
      if (debt() && minor < 0) {
        formError.set(t("overview.accountForm.error.owedPositive"));
        return;
      }
      if (minor !== 0) starts.push({ code, minor: debt() ? -minor : minor });
    }
    const commandId = nextCommandId();
    const command = (id: string, payload: object) =>
      apply(
        JSON.stringify({
          command_id: id,
          book_id: shown().bookId,
          device_id: shown().deviceId,
          acl_rev: shown().acl.rev,
          issued_at: new Date().toISOString(),
          payload,
        }),
      );
    const ok = command(commandId, {
      type: "create_account",
      name: trimmed,
      kind: kind(),
      subtype: subtype(),
      tax_treatment: formType() === "retirement" ? tax() : "",
      currency: setup().primary,
      institution: hasInstitution() ? institution() : "",
      website: host() ?? "",
      currency_settings: currencies.settings,
    });
    if (!ok) {
      formError.set(t("overview.accountForm.error.createFailed"));
      return;
    }
    for (const start of starts) {
      command(nextCommandId(), {
        type: "post_opening",
        account_id: `acc-${commandId}`,
        amount_minor: start.minor,
        currency: start.code,
        occurred_on: today(),
        description: t("overview.defaults.opening"),
      });
    }
    reset();
    created.set(trimmed);
    props.onCreated?.();
  };

  const stepNumber = () => (formStep() === "kind" ? 1 : formStep() === "institution" || !hasInstitution() ? 2 : 3);
  const steps = () => (hasInstitution() ? 3 : 2);

  return (
    <View class="gap-4">
      <View class="flex-row items-center gap-1.5" accessibilityLabel={t("overview.accountForm.stepOf", { step: stepNumber(), total: steps() })}>
        <Each of={Array.from({ length: steps() }, (_, index) => index + 1)} key={(index) => String(index)}>
          {(index) => <View class="h-1 flex-1 rounded-full" classList={{ "bg-primary": index() <= stepNumber(), "bg-muted": index() > stepNumber() }} />}
        </Each>
      </View>

      <If when={created() !== null}>
        <Text testID="account-created" class="text-sm text-up">
          {t("overview.accountForm.created", { name: created() ?? "" })}
        </Text>
      </If>

      <If when={formStep() === "kind"}>
        <StepPage testID="account-step-kind">
          {/* One grid, the sections only titled: many types in view at once. */}
          <View class="-mx-1 gap-3">
            <Each of={ACCOUNT_TYPE_SECTIONS} key={(section) => section.id}>
              {(section) => (
                <View>
                  <Text class="px-1 pb-0.5 text-xs font-medium text-muted-foreground">{t(`accounts.section.${section().id}`)}</Text>
                  <View class="flex-row flex-wrap">
                    <Each of={section().types} key={(item) => item.id}>
                      {(item) => (
                        <View
                          role="button"
                          testID={`account-kind-${item().id}`}
                          accessibilityLabel={typeName(item().id)}
                          onPress={() => pickType(item())}
                          class="items-center gap-1 rounded-(--radius) px-0.5 py-1.5 active:bg-muted"
                          // A hair under a fifth: five always fit on a row.
                          style={{ width: "19.9%" }}
                        >
                          <AccountTypeBadge icon={item().icon} />
                          <Text class="line-clamp-1 text-center text-foreground" style={{ fontSize: 11 }}>
                            {typeName(item().id)}
                          </Text>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              )}
            </Each>
          </View>
        </StepPage>
      </If>

      <If when={formStep() === "institution"}>
        <StepPage testID="account-step-institution">
          <Input
            testID="account-bank-search"
            value={bankQuery()}
            placeholder={t(investmentForm() ? "portfolio.search" : "overview.accountForm.bankSearch")}
            onChange={(event) => bankQuery.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
          />
          <If when={investmentForm()} else={
          <>
          <Text class="text-xs font-medium text-muted-foreground">
            {bankQuery().trim() ? t("overview.accountForm.results") : t("overview.accountForm.popular")}
          </Text>
          <View class="overflow-hidden rounded-(--radius) border border-border bg-card">
            <Each of={searchBanks(bankQuery(), bankQuery().trim() ? 24 : 12)} key={(bank) => bank.name}>
              {(bank) => (
                <View
                  role="button"
                  testID={`account-bank-${bank().name}`}
                  onPress={() => pickInstitution(bank().name)}
                  class="flex-row items-center gap-3 border-b border-border px-3 py-2.5 active:bg-muted"
                  classList={{ "bg-muted": institution() === bank().name }}
                >
                  <AccountTypeBadge icon={bank().icon} />
                  <Text class="flex-1 text-sm text-foreground">{bank().name}</Text>
                  <Icon size="sm" name="forward" color={token("muted-foreground")} />
                </View>
              )}
            </Each>
            <If when={bankQuery().trim() && !findBank(bankQuery())}>
              <View
                role="button"
                testID="account-bank-custom"
                onPress={() => pickInstitution(bankQuery().trim())}
                class="flex-row items-center gap-3 px-3 py-2.5 active:bg-muted"
              >
                <IconBadge name="record" color={accountColor(kind())} />
                <Text class="flex-1 text-sm text-foreground">{t("overview.accountForm.bankCustom", { name: bankQuery().trim() })}</Text>
              </View>
            </If>
          </View>
          </>
          }>
            <InvestmentInstitutions subtype={formType()} query={bankQuery()} onPick={pickInstitution} />
          </If>
          <View
            role="button"
            testID="account-bank-skip"
            onPress={() => {
              pickInstitution("");
            }}
            class="self-center py-1 active:opacity-70"
          >
            <Text class="text-sm text-primary">{t(investmentForm() ? "portfolio.skip" : "overview.accountForm.skipBank")}</Text>
          </View>
        </StepPage>
      </If>

      <If when={formStep() === "details"}>
        <StepPage testID="account-step-details">
          <View testID="account-bank-chosen" class="flex-row items-center gap-3 rounded-(--radius) bg-muted px-3 py-2.5">
            <AccountBadge account={{ kind: kind(), subtype: subtype(), institution: institution(), website: host() ?? "" }} />
            <View class="flex-1">
              <Text class="text-sm font-medium text-foreground">{institution() || typeName(subtype())}</Text>
              <If when={institution()}>
                <Text class="text-xs text-muted-foreground">{typeName(subtype())}</Text>
              </If>
            </View>
          </View>
          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">{t("overview.common.name")}</Text>
            <Input
              testID="account-name"
              value={name()}
              placeholder={hasInstitution() ? t(`overview.accountForm.namePlaceholders.${kind()}`) : typeName(formType())}
              onChange={(event) => {
                name.set(event.value);
                nameEdited.set(true);
                created.set(null);
              }}
              class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
            />
          </View>
          <If when={customInstitution()}>
            <View class="gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">{t("overview.accountForm.website")}</Text>
              <View class="flex-row items-center gap-2">
                <Input
                  testID="account-website"
                  value={website()}
                  placeholder={t("overview.accountForm.websitePlaceholder")}
                  keyboardType="url"
                  autoCapitalize="none"
                  onChange={(event) => website.set(event.value)}
                  class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
                <If when={host()}>
                  <FaviconBadge testID="account-favicon" host={host() ?? ""} fallback={() => <IconBadge name="bank" color={accountColor(kind())} />} />
                </If>
              </View>
              <If when={website().trim() !== "" && !host()}>
                <Text class="text-xs text-down">{t("overview.accountForm.error.website")}</Text>
              </If>
            </View>
          </If>
          <View class="h-px bg-border" />
          <If when={formType() === "retirement"}>
            <TaxTreatment value={tax()} onChange={value => tax.set(value)} />
          </If>
          <If when={formType() === "invest-other"}>
              <View class="flex-col gap-2 sm:flex-row">
              <Chip testID="invest-other" label={typeName("invest-other")} selected={!insurance()} onPress={() => insurance.set(false)} />
              <Chip testID="insurance" label={typeName("insurance")} selected={insurance()} onPress={() => {
                insurance.set(true);
                setup.set(newSetup(setup().primary));
              }} />
            </View>
          </If>
          <CurrencySetupFields kind={kind()} subtype={subtype()} institution={institution()} value={setup()} onChange={(next) => { setup.set(next); currencyEdited.set(true); }} />
          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">
              {t(insurance() ? "portfolio.cashValue" : debt() ? "overview.accountForm.owedNow" : "overview.accountForm.balanceNow")}
            </Text>
            <View class="overflow-hidden rounded-(--radius) border border-border bg-card">
              <Each of={held()} key={(code) => code}>
                {(code) => (
                  <View class="flex-row items-center gap-3 border-b border-border px-3 py-1.5">
                    <CurrencyBadge size="sm" code={code()} />
                    <Text class="w-12 text-sm font-semibold text-foreground">{code()}</Text>
                    <Input
                      testID={`account-opening-${code()}`}
                      value={openings()[code()] ?? ""}
                      placeholder="0.00"
                      keyboardType="decimal-pad"
                      onChange={(event) => openings.set({ ...openings(), [code()]: event.value })}
                      class="flex-1 py-1.5 text-right text-base text-foreground"
                      style={{ fontVariant: ["tabular-nums"] }}
                    />
                  </View>
                )}
              </Each>
            </View>
            <Text class="text-xs text-muted-foreground">
              {t(debt() ? "overview.accountForm.owedHint" : "overview.accountForm.balanceHint")}
            </Text>
          </View>
          <If when={formError() !== null}>
            <Text class="text-xs text-down">{formError() ?? ""}</Text>
          </If>
          <Button label={t("overview.accountForm.submit")} testID="create-account" onPress={submit} />
        </StepPage>
      </If>
    </View>
  );
}
