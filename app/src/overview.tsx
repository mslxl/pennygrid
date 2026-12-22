// The home screen: net worth, the accounts it is derived from, and the writes
// a user needs first — an opening balance and new accounts. Every figure comes
// from the Book document's postings; no balance is stored.

import { createMotion, Scroll, signal, Text, token, View } from "nsh";
import type { JSX } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Account, AccountPerformance, AclMember, Balance, Currency } from "wealth-native";
import { allowedAssetTypes, bookCryptoCurrency } from "./assetCatalog";
import { accountAssetNoun, openAssetWindow } from "./assetPicker";
import { defaultAccountCurrency, inferInstrumentCurrency, institutionSupportsMultiCurrency, InvestmentInstitutions, TaxTreatment } from "./institutions";
import { hasInstitutionIcon } from "./institutionIcons";
import { Positions } from "./positions";
import { defaultPairPrice, refreshCryptoQuotes } from "./cryptoQuotes";
import { ReturnChart } from "./charts";
import { lt } from "./i18n-runtime";
import { instrumentName as instrumentTypeLabel } from "./reports";
import {
  addLocalMember,
  apply,
  applyPayload,
  canWrite,
  configureRelay,
  confirmRecovery,
  createBook,
  decimalText,
  error as ledgerError,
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
import { LanguageCard } from "./language";
import { SecurityCard } from "./security-view";
import { accountColor, Icon, IconBadge } from "./icons";
import { AccountBadge, AccountTypeBadge, addBookCurrency, CurrencyBadge, CurrencyPicker, FaviconBadge, findBank, searchBanks, websiteHost } from "./pickers";
import { openedAccount } from "./links";
import { AppWindow, Button, Card, Chip, ConfirmDialog, layout, Pill } from "./ui";
import { WidgetsCard } from "./widgets-view";
import { accountTotalText, CurrencySetupFields, newSetup, setupOf, setupPayload } from "./accountCurrencies";
import { ACCOUNT_TYPE_SECTIONS, accountType, canHoldCurrencies, typeName } from "./accountTypes";
import type { AccountType } from "./accountTypes";
import type { CurrencySetup } from "./accountCurrencies";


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

const VALUED_KINDS = ["property", "vehicle", "collectible"];

const INSTRUMENT_TYPES = [
  { value: "stock" },
  { value: "etf" },
  { value: "fund" },
  { value: "crypto" },
  { value: "metal_g" },
  { value: "metal_oz" },
  { value: "option" },
  { value: "bond" },
];

const COST_BASIS_METHODS = [
  { value: "wac", label: "overview.costBasis.wac" },
  { value: "fifo", label: "overview.costBasis.fifo" },
  { value: "lifo", label: "overview.costBasis.lifo" },
  { value: "hifo", label: "overview.costBasis.hifo" },
];

/** Translates a cost-basis method at render time; falls back to the raw value. */
function costBasisLabel(method: string): string {
  const item = COST_BASIS_METHODS.find((entry) => entry.value === method);
  return item ? t(item.label) : method;
}

const CORPORATE_ACTION_KINDS = [
  { value: "split", label: "overview.actionKind.split" },
  { value: "bonus", label: "overview.actionKind.bonus" },
  { value: "rights", label: "overview.actionKind.rights" },
  { value: "conversion", label: "overview.actionKind.conversion" },
];

const QUANTITY_SCALE = 8;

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

function BillLines(props: { accountId: string }) {
  const bill = () => shown().creditCards.find((item) => item.accountId === props.accountId) ?? null;
  const dates = () => {
    const current = bill();
    return current === null
      ? ""
      : t("overview.bill.dates", {
          statement: current.statementOn,
          due: current.dueOn,
          grace: current.graceUntil,
        });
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
        <Text class="text-xs text-muted-foreground">{t("overview.bill.billed")}</Text>
        <Text testID="cc-billed" class="text-sm text-foreground">
          {amount(bill()?.billedMinor ?? 0)}
        </Text>
      </View>
      <View class="flex-row items-center justify-between">
        <Text class="text-xs text-muted-foreground">{t("overview.bill.unbilled")}</Text>
        <Text testID="cc-unbilled" class="text-sm text-foreground">
          {amount(bill()?.unbilledMinor ?? 0)}
        </Text>
      </View>
      <View class="flex-row items-center justify-between">
        <Text class="text-xs text-muted-foreground">{t("overview.bill.paid")}</Text>
        <Text testID="cc-paid" class="text-sm text-foreground">
          {amount(bill()?.paidMinor ?? 0)}
        </Text>
      </View>
      <View class="flex-row items-center justify-between">
        <Text class="text-xs text-muted-foreground">{t("overview.bill.remaining")}</Text>
        <Text testID="cc-remaining" class="text-sm font-medium text-foreground">
          {amount(bill()?.remainingMinor ?? 0)}
        </Text>
      </View>
    </View>
  );
}

export function CreditCardCard(props: { account: Account }) {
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
      notice.set(t("overview.creditCard.error.statementDay"));
      return;
    }
    if (!Number.isInteger(due) || due < 1 || due > 31) {
      notice.set(t("overview.creditCard.error.dueDay"));
      return;
    }
    if (!Number.isInteger(grace) || grace < 0 || grace > 30) {
      notice.set(t("overview.creditCard.error.graceDays"));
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
    notice.set(ok ? t("overview.creditCard.saved") : t("overview.creditCard.saveFailed"));
  };

  return (
    <Card testID="cc-card" class="gap-3">
      <If when={bill()} else={<Text class="text-sm text-muted-foreground">{t("overview.creditCard.empty")}</Text>}>
        <BillLines accountId={props.account.id} />
      </If>
      <View class="flex-row flex-wrap gap-2">
        <View class="flex-1 gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">{t("overview.creditCard.statementDay")}</Text>
          <Input
            testID="cc-statement-day"
            value={statementDay()}
            keyboardType="number-pad"
            onChange={(event) => statementDay.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
        <View class="flex-1 gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">{t("overview.creditCard.dueDay")}</Text>
          <Input
            testID="cc-due-day"
            value={dueDay()}
            keyboardType="number-pad"
            onChange={(event) => dueDay.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
        <View class="flex-1 gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">{t("overview.creditCard.graceDays")}</Text>
          <Input
            testID="cc-grace"
            value={graceDays()}
            keyboardType="number-pad"
            onChange={(event) => graceDays.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
      </View>
      <Button label={t("overview.creditCard.save")} testID="cc-save" disabled={!canWrite()} onPress={save} />
      <If when={notice() !== null}>
        <Text testID="cc-message" class="text-xs text-muted-foreground">{notice() ?? ""}</Text>
      </If>
    </Card>
  );
}

/** One part of an investment account: its holdings, its cost-basis method, a
 * new security, or one of the six records (trade, corporate action, option,
 * bond, income, price). Each part is shown on its own where it belongs. */
export type InvestmentSection =
  | "holdings"
  | "costBasis"
  | "instrument"
  | "trade"
  | "action"
  | "option"
  | "bond"
  | "income"
  | "price";

export function InvestmentCard(props: { account: Account; section: InvestmentSection; onSaved?: () => void }) {
  const ticker = signal("");
  const mic = signal("");
  const instrumentName = signal("");
  const allowedTypes = () => allowedAssetTypes(props.account.subtype, props.account.institution);
  const instrumentTypePick = signal<{ accountId: string; kind: string } | null>(null);
  const instrumentType = () => {
    const allowed = allowedTypes();
    const picked = instrumentTypePick()?.accountId === props.account.id ? instrumentTypePick()!.kind : "";
    return picked && allowed.includes(picked) ? picked : (allowed[0] ?? "stock");
  };
  const setInstrumentType = (kind: string) => instrumentTypePick.set({ accountId: props.account.id, kind });
  const instrumentCurrencyPick = signal<{ accountId: string; code: string } | null>(null);
  const instrumentCurrency = () => {
    if (instrumentType() === "crypto") return "";
    return (
      (instrumentCurrencyPick()?.accountId === props.account.id ? instrumentCurrencyPick()!.code : "") ||
      inferInstrumentCurrency(mic(), instrumentType(), props.account.primaryCurrency)
    );
  };
  const quickInstrumentCurrencies = () =>
    [...new Set([...props.account.currencies, shown().baseCurrency, "USD"])];
  const instrumentScale = () => shown().currencies.find(c => c.code === instrumentCurrency())?.scale ?? props.account.primaryScale;
  const tradePaid = signal("");
  const tradePaidCustom = signal(false);
  const tradeNote = signal("");
  const tradeMoreOpen = signal(false);
  const showAllTradeInstruments = signal(false);
  const sellAllFilled = signal<{ key: string; qty: string } | null>(null);
  const settlementId = signal("");
  const settlementAmount = signal("");
  const tradePairPrice = signal("");
  const priceQuoteTicker = signal("");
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
  const incomeCurrencyPick = signal<{ accountId: string; code: string } | null>(null);
  const incomeGross = signal("");
  const incomeTax = signal("");
  const incomeNet = signal("");
  const incomeLastTyped = signal<"gross" | "net">("gross");
  const incomePrice = signal("");
  const incomeUnits = signal("");
  const incomeNote = signal("");
  const incomeMoreOpen = signal(false);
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
  const actionConvertMode = signal<"amount" | "ratio">("ratio");
  const actionOutQty = signal("");
  const actionInQty = signal("");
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
  const manualEntryOpen = signal(false);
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
  const heldSet = () => new Set(holdings().map((holding) => holding.instrumentId));
  const sortedInstruments = (filter?: (item: typeof shown extends () => infer S ? S extends { instruments: (infer I)[] } ? I : never : never) => boolean) => {
    const held = heldSet();
    const items = filter ? shown().instruments.filter(filter) : [...shown().instruments];
    return items.sort((a, b) => {
      const ah = held.has(a.id) ? 0 : 1;
      const bh = held.has(b.id) ? 0 : 1;
      if (ah !== bh) return ah - bh;
      return a.ticker.localeCompare(b.ticker);
    });
  };
  const instrumentChipLabel = (item: { ticker: string; currency: string }) =>
    item.currency && item.currency !== props.account.primaryCurrency
      ? `${item.ticker} · ${item.currency}`
      : item.ticker;
  const valueCurrencyOf = (item: { instrumentType: string; currency: string }) =>
    item.instrumentType === "crypto" ? shown().baseCurrency : item.currency;
  const selectedTrade = () =>
    shown().instruments.find((instrument) => instrument.id === tradeInstrument()) ?? null;
  const tradeHoldingQuantity = () => {
    const id = selectedTrade()?.id;
    if (!id) return 0;
    return holdings().find((h) => h.instrumentId === id)?.quantityScaled ?? 0;
  };
  const clearStaleSellAll = (nextKey: string) => {
    const filled = sellAllFilled();
    if (!filled) return;
    if (filled.key !== nextKey) {
      if (tradeQuantity() === filled.qty) tradeQuantity.set("");
      sellAllFilled.set(null);
    }
  };
  const chooseTrade = (id: string) => {
    tradeMessage.set(null);
    clearStaleSellAll(`${props.account.id}:${id}:${tradeSide()}`);
    tradeInstrument.set(id);
    tradePaid.set("");
    tradePaidCustom.set(false);
    settlementId.set("");
    settlementAmount.set("");
    tradePairPrice.set("");
  };
  const fundPurchase = () => selectedTrade()?.instrumentType === "fund" && tradeSide() === "buy";
  const tokens = () =>
    selectedTrade()?.instrumentType === "crypto"
      ? shown().instruments.filter(
          item => item.instrumentType === "crypto" && item.id !== tradeInstrument(),
        )
      : [];
  const settlement = () => tokens().find(item => item.id === settlementId());
  const calculatedTradeTotalMinor = (): number | null => {
    const inst = selectedTrade();
    if (!inst || settlement()) return null;
    const qty = parseMinor(tradeQuantity(), QUANTITY_SCALE);
    const priceText = tradePrice().trim();
    if (qty === null || qty <= 0 || !priceText) return null;
    const price = parseMinor(priceText, inst.priceScale);
    if (price === null || price < 0) return null;
    const fee = tradeFee().trim() === "" ? 0 : parseMinor(tradeFee(), inst.scale);
    if (fee === null || fee < 0) return null;
    const gross = Math.round((qty / 1e8) * Math.max(1, inst.multiplier) * (price / 10 ** (inst.priceScale - inst.scale)));
    if (!Number.isFinite(gross) || gross < 0) return null;
    return tradeSide() === "buy" ? gross + fee : Math.max(0, gross - fee);
  };
  const calculatedTokenUnits = (): number | null => {
    if (!settlement()) return null;
    const qty = parseMinor(tradeQuantity(), QUANTITY_SCALE);
    const pair = tradePairPrice().trim() ? parseMinor(tradePairPrice(), QUANTITY_SCALE) : null;
    if (qty === null || qty <= 0 || pair === null || pair <= 0) return null;
    return Math.round((qty * pair) / 1e8);
  };
  const tradeTotalDisplay = () => {
    if (tradePaidCustom()) return tradePaid();
    const calc = calculatedTradeTotalMinor();
    const inst = selectedTrade();
    return calc !== null && inst ? decimalText(calc, inst.scale) : tradePaid();
  };
  const tradeSubmitLabel = () => {
    const inst = selectedTrade();
    if (!inst) return t("overview.investment.trade.submit");
    const qty = tradeQuantity().trim();
    const parts: string[] = [];
    if (qty) parts.push(`${qty} ${inst.ticker}`);
    else parts.push(inst.ticker);
    if (!settlement()) {
      const total = tradePaidCustom()
        ? parseMinor(tradePaid(), inst.scale)
        : calculatedTradeTotalMinor();
      if (total !== null && total > 0) parts.push(money(total, inst.scale, valueCurrencyOf(inst)));
    } else {
      const units = settlementAmount().trim() || (calculatedTokenUnits() !== null ? formatScaledTrim(calculatedTokenUnits()! / 1e8) : "");
      if (units) parts.push(`${units} ${settlement()!.ticker}`);
    }
    const summary = parts.join(" · ");
    return t(tradeSide() === "buy" ? "portfolio.buyAction" : "portfolio.sellAction", { summary });
  };
  const overselling = () => {
    if (tradeSide() !== "sell" || !selectedTrade()) return null;
    const qty = parseMinor(tradeQuantity(), QUANTITY_SCALE);
    const avail = tradeHoldingQuantity();
    if (qty === null || qty <= 0 || qty <= avail) return null;
    return {
      selling: formatScaledTrim(qty / 1e8),
      available: formatScaledTrim(avail / 1e8),
    };
  };
  const allTradeInstruments = () => sortedInstruments();
  const isAccountMatchedInstrument = (item: { id: string; instrumentType: string }) => {
    if (heldSet().has(item.id) || item.id === tradeInstrument()) return true;
    if (props.account.subtype === "crypto") return item.instrumentType === "crypto";
    return item.instrumentType !== "crypto";
  };
  const matchedTradeInstruments = () => allTradeInstruments().filter(isAccountMatchedInstrument);
  const canFilterTradeInstruments = () => {
    const all = allTradeInstruments();
    const matched = matchedTradeInstruments();
    return matched.length > 0 && matched.length < all.length;
  };
  const visibleTradeInstruments = () =>
    !canFilterTradeInstruments() || showAllTradeInstruments()
      ? allTradeInstruments()
      : matchedTradeInstruments();
  const availableCashMinor = () => {
    const inst = selectedTrade();
    if (!inst) return 0;
    const latestAccount = shown().accounts.find((a) => a.id === props.account.id) ?? props.account;
    const cashCurrency = inst.instrumentType === "crypto" ? shown().baseCurrency : inst.currency;
    return latestAccount.balances.find((b) => b.currency === cashCurrency)?.amountMinor ?? 0;
  };
  const cashShortInfo = () => {
    const inst = selectedTrade();
    if (tradeSide() !== "buy" || !inst || settlement()) return null;
    const need = tradePaidCustom()
      ? parseMinor(tradePaid(), inst.scale)
      : calculatedTradeTotalMinor();
    if (need === null || need <= 0) return null;
    const avail = availableCashMinor();
    if (need <= avail) return null;
    return {
      need: money(need, inst.scale, inst.instrumentType === "crypto" ? shown().baseCurrency : inst.currency),
      available: money(avail, inst.scale, inst.instrumentType === "crypto" ? shown().baseCurrency : inst.currency),
      currency: inst.instrumentType === "crypto" ? shown().baseCurrency : inst.currency,
    };
  };
  const settlementHoldingQuantity = () => {
    const token = settlement();
    if (!token) return 0;
    return holdings().find((h) => h.instrumentId === token.id)?.quantityScaled ?? 0;
  };
  const tokenShortInfo = () => {
    const token = settlement();
    if (tradeSide() !== "buy" || !token) return null;
    const typed = settlementAmount().trim() ? parseMinor(settlementAmount(), QUANTITY_SCALE) : null;
    const need = typed !== null ? typed : calculatedTokenUnits();
    if (need === null || need <= 0) return null;
    const avail = settlementHoldingQuantity();
    if (need <= avail) return null;
    return {
      need: formatScaledTrim(need / 1e8),
      available: formatScaledTrim(avail / 1e8),
      ticker: token.ticker,
    };
  };
  const tradePricePlaceholder = () => {
    const inst = selectedTrade();
    if (!inst || inst.missingPrice || inst.priceScaled <= 0) return "0";
    const text = decimalText(inst.priceScaled, inst.priceScale).replace(/\.?0+$/, "");
    return t("portfolio.refPrice", { price: text });
  };
  const cashIncomeCurrency = () => {
    const picked = incomeCurrencyPick()?.accountId === props.account.id ? incomeCurrencyPick()!.code : "";
    return picked && props.account.currencies.includes(picked) ? picked : props.account.primaryCurrency;
  };
  const incomeCurrencyCode = () => {
    const kind = incomeKind();
    if (kind === "fee" || kind === "interest") return cashIncomeCurrency();
    return selectedIncomeInstrument()?.currency ?? props.account.primaryCurrency;
  };
  const incomeScale = () =>
    shown().currencies.find((c) => c.code === incomeCurrencyCode())?.scale ?? props.account.primaryScale;
  const formatAmountTrim = (minor: number, scale: number) => decimalText(minor, scale);
  const onIncomeGrossChange = (raw: string) => {
    incomeGross.set(raw);
    incomeLastTyped.set("gross");
    incomeMessage.set(null);
    const s = incomeScale();
    const g = raw.trim() ? parseMinor(raw, s) : null;
    const tx = incomeTax().trim() ? (parseMinor(incomeTax(), s) ?? 0) : 0;
    if (g !== null && g >= 0) {
      incomeNet.set(formatAmountTrim(Math.max(0, g - tx), s));
    } else if (!raw.trim()) {
      incomeNet.set("");
    }
  };
  const onIncomeNetChange = (raw: string) => {
    incomeNet.set(raw);
    incomeLastTyped.set("net");
    incomeMessage.set(null);
    const s = incomeScale();
    const n = raw.trim() ? parseMinor(raw, s) : null;
    const tx = incomeTax().trim() ? (parseMinor(incomeTax(), s) ?? 0) : 0;
    if (n !== null && n >= 0) {
      incomeGross.set(formatAmountTrim(n + tx, s));
    } else if (!raw.trim()) {
      incomeGross.set("");
    }
  };
  const onIncomeTaxChange = (raw: string) => {
    incomeTax.set(raw);
    incomeMessage.set(null);
    const s = incomeScale();
    const tx = raw.trim() ? parseMinor(raw, s) : 0;
    if (tx === null || tx < 0) return;
    if (incomeLastTyped() === "net") {
      const n = incomeNet().trim() ? parseMinor(incomeNet(), s) : null;
      if (n !== null && n >= 0) incomeGross.set(formatAmountTrim(n + tx, s));
    } else {
      const g = incomeGross().trim() ? parseMinor(incomeGross(), s) : null;
      if (g !== null && g >= 0) incomeNet.set(formatAmountTrim(Math.max(0, g - tx), s));
    }
  };
  const reinvestNetMinor = () => {
    const s = incomeScale();
    const g = incomeGross().trim() ? parseMinor(incomeGross(), s) : null;
    const tx = incomeTax().trim() ? (parseMinor(incomeTax(), s) ?? 0) : 0;
    if (g === null || g <= 0 || tx < 0 || tx > g) return null;
    return g - tx;
  };
  const reinvestPreviewUnits = () => {
    if (incomeKind() !== "reinvest") return null;
    const inst = selectedIncomeInstrument();
    const net = reinvestNetMinor();
    if (!inst || net === null || net <= 0) return null;
    const p = incomePrice().trim() ? parseMinor(incomePrice(), inst.priceScale) : null;
    if (p !== null && p > 0) {
      const units = (net / 10 ** inst.scale) / (p / 10 ** inst.priceScale);
      return Number.isFinite(units) && units > 0 ? formatScaledTrim(units) : null;
    }
    return null;
  };
  const onReinvestUnitsChange = (raw: string) => {
    incomeUnits.set(raw);
    incomeMessage.set(null);
    const inst = selectedIncomeInstrument();
    const net = reinvestNetMinor();
    const units = raw.trim() ? parseMinor(raw, QUANTITY_SCALE) : null;
    if (inst && net !== null && net > 0 && units !== null && units > 0) {
      const derivedPrice = (net / 10 ** inst.scale) / (units / 1e8);
      if (Number.isFinite(derivedPrice) && derivedPrice > 0) {
        incomePrice.set(formatScaledTrim(derivedPrice));
      }
    }
  };
  const pairQuoteOptions = () =>
    selectedPrice()?.instrumentType === "crypto"
      ? shown().instruments.filter(item => item.instrumentType === "crypto" && item.ticker !== selectedPrice()?.ticker)
      : [];
  const formatScaledTrim = (value: number) => decimalText(Math.round(value * 1e8), QUANTITY_SCALE).replace(/\.?0+$/, "");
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
  // Each record form opens on its own, so without a pick it defaults to the
  // account's first holding of a type the form takes.
  const pickOrHolding = (picked: string, type?: string) =>
    shown().instruments.find((instrument) => instrument.id === picked) ??
    shown().instruments.find((instrument) =>
      holdings().some(
        (holding) =>
          holding.instrumentId === instrument.id && (type === undefined || instrument.instrumentType === type),
      ),
    ) ??
    null;
  const selectedIncomeInstrument = () => pickOrHolding(incomeInstrument());
  const selectedActionInstrument = () => pickOrHolding(actionInstrument());
  const selectedOptionActionInstrument = () => pickOrHolding(optionActionInstrument(), "option");
  const selectedBondActionInstrument = () => pickOrHolding(bondActionInstrument(), "bond");
  const createInstrument = () => {
    const code = ticker().trim().toUpperCase();
    const market = mic().trim().toUpperCase();
    const kind = instrumentType();
    if (!code) {
      instrumentMessage.set(t("overview.investment.error.tickerRequired"));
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
      strike = parseMinor(instrumentStrike(), instrumentScale()) ?? 0;
      if (!underlying) {
        instrumentMessage.set(t("overview.investment.error.underlyingRequired"));
        return;
      }
      if (!Number.isInteger(parsedMultiplier) || parsedMultiplier <= 0) {
        instrumentMessage.set(t("overview.investment.error.multiplierPositive"));
        return;
      }
      if (strike <= 0) {
        instrumentMessage.set(t("overview.investment.error.invalidStrike"));
        return;
      }
      if (!validDate(instrumentExpiry())) {
        instrumentMessage.set(t("overview.investment.error.invalidExpiry"));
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
      faceValue = parseMinor(instrumentFaceValue(), instrumentScale()) ?? 0;
      couponRate = parseMinor(instrumentCouponRate(), 2) ?? 0;
      couponFrequency = Number(instrumentCouponFrequency());
      conversionNum = Number(instrumentConversionNum());
      conversionDen = Number(instrumentConversionDen());
      if (faceValue <= 0) {
        instrumentMessage.set(t("overview.investment.error.invalidFaceValue"));
        return;
      }
      if (!Number.isInteger(couponFrequency) || couponFrequency < 0) {
        instrumentMessage.set(t("overview.investment.error.invalidCouponFrequency"));
        return;
      }
      if (couponRate > 0 && couponFrequency <= 0) {
        instrumentMessage.set(t("overview.investment.error.couponFrequencyPositive"));
        return;
      }
      if (!validDate(instrumentMaturity())) {
        instrumentMessage.set(t("overview.investment.error.invalidExpiry"));
        return;
      }
      if (
        conversionTarget &&
        (!Number.isInteger(conversionNum) ||
          conversionNum <= 0 ||
          !Number.isInteger(conversionDen) ||
          conversionDen <= 0)
      ) {
        instrumentMessage.set(t("overview.investment.error.invalidConversionRatio"));
        return;
      }
    }
    const ok = (kind === "crypto" || addBookCurrency(instrumentCurrency())) && apply(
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
          currency: instrumentCurrency(),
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
      instrumentMessage.set(t("overview.investment.error.createFailed"));
      return;
    }
    const created = shown().instruments.find(
      (instrument) =>
        instrument.ticker === code &&
        instrument.mic === market &&
        instrument.instrumentType === kind,
    );
    if (created) {
      chooseTrade(created.id);
      incomeInstrument.set(created.id);
      priceInstrument.set(created.id);
      actionInstrument.set(created.id);
      if (kind === "option") optionActionInstrument.set(created.id);
      if (kind === "bond") bondActionInstrument.set(created.id);
    }
    ticker.set("");
    mic.set("");
    instrumentName.set("");
    instrumentMessage.set(t("overview.investment.instrumentAdded"));
    props.onSaved?.();
  };

  const tradeInput = (field: string, value: typeof tradeQuantity, label: () => string, placeholder?: () => string) => (
    <View class="flex-row items-center gap-2 border-b border-border py-1.5 last:border-b-0">
      <Text class="text-sm text-muted-foreground">{label()}</Text>
      <Input testID={`trade-${field}`} value={value()} placeholder={placeholder ? placeholder() : (field === "date" ? "YYYY-MM-DD" : "0")}
        keyboardType={field === "date" ? "default" : "decimal-pad"}
        onChange={event => { value.set(event.value); tradeMessage.set(null); }}
        class="min-w-24 flex-1 py-2 text-right text-base text-foreground" />
    </View>
  );

  const saveTrade = () => {
    const instrument = selectedTrade();
    if (!instrument) {
      tradeMessage.set(t("overview.investment.error.selectInstrument"));
      return;
    }
    const quantity = parseMinor(tradeQuantity(), QUANTITY_SCALE);
    const activeSettlement = settlement();
    const customTotal = !activeSettlement && tradePaidCustom() && tradePaid().trim() !== "";
    const paid = customTotal ? parseMinor(tradePaid(), instrument.scale) : null;
    const pairPrice =
      activeSettlement && tradePairPrice().trim() !== ""
        ? parseMinor(tradePairPrice(), QUANTITY_SCALE)
        : null;
    const priceText = tradePrice().trim();
    const price =
      priceText === "" && (customTotal || (activeSettlement && pairPrice !== null && pairPrice > 0))
        ? 0
        : parseMinor(priceText, instrument.priceScale);
    const fee = tradeFee().trim() === "" ? 0 : parseMinor(tradeFee(), instrument.scale);
    if (quantity === null || quantity <= 0) {
      tradeMessage.set(t("overview.investment.error.invalidQuantity"));
      return;
    }
    if (activeSettlement && tradePairPrice().trim() !== "" && (pairPrice === null || pairPrice <= 0)) {
      tradeMessage.set(t("overview.investment.error.invalidPrice"));
      return;
    }
    if (price === null || price < 0) {
      tradeMessage.set(t("overview.investment.error.invalidPrice"));
      return;
    }
    if (fee === null || fee < 0) {
      tradeMessage.set(t("overview.investment.error.invalidFee"));
      return;
    }
    if (customTotal) {
      if (paid === null || paid < 0 || (tradeSide() === "buy" && paid < fee)) {
        tradeMessage.set(t("portfolio.paidError"));
        return;
      }
      if (fundPurchase() && paid <= fee) {
        tradeMessage.set(t("portfolio.paidError"));
        return;
      }
    }
    const typedUnits = settlementAmount().trim() ? parseMinor(settlementAmount(), QUANTITY_SCALE) : null;
    const units =
      typedUnits !== null
        ? typedUnits
        : activeSettlement && pairPrice !== null && pairPrice > 0
          ? Math.round((quantity * pairPrice) / 1e8)
          : null;
    if (activeSettlement && (units === null || units <= 0)) {
      tradeMessage.set(t("overview.investment.error.invalidQuantity"));
      return;
    }
    if (!validDate(tradeDate())) {
      tradeMessage.set(t("overview.common.error.invalidDate"));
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
          price_scaled: price,
          fee_minor: fee,
          paid_minor: paid,
          settlement: activeSettlement ? { instrument_id: settlementId(), quantity_scaled: units } : null,
          pair_price_scaled: pairPrice,
          occurred_on: tradeDate(),
          description: tradeNote().trim(),
        },
      }),
    );
    if (ok) {
      tradeQuantity.set("");
      tradePrice.set("");
      tradeFee.set("");
      tradePaid.set("");
      tradePaidCustom.set(false);
      tradeNote.set("");
      sellAllFilled.set(null);
      settlementAmount.set("");
      tradePairPrice.set("");
      tradeMessage.set(tradeSide() === "buy" ? t("overview.investment.tradeBuyRecorded") : t("overview.investment.tradeSellRecorded"));
      props.onSaved?.();
    } else {
      tradeMessage.set(ledgerError() ?? t("overview.investment.error.tradeSaveFailed"));
    }
  };

  const saveIncome = () => {
    const kind = incomeKind();
    const date = incomeDate();
    if (!validDate(date)) {
      incomeMessage.set(t("overview.common.error.invalidDate"));
      return;
    }
    if (kind === "fee") {
      const currency = cashIncomeCurrency();
      const scale = incomeScale();
      const amount = parseMinor(incomeGross(), scale);
      if (amount === null || amount <= 0) {
        incomeMessage.set(t("overview.investment.error.invalidFee"));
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
            currency,
            occurred_on: date,
            description: incomeNote().trim(),
          },
        }),
      );
      if (ok) {
        incomeGross.set("");
        incomeNet.set("");
        incomeNote.set("");
        incomeMessage.set(t("overview.investment.feeRecorded"));
        props.onSaved?.();
      } else {
        incomeMessage.set(t("overview.investment.error.feeSaveFailed"));
      }
      return;
    }
    const instrument = selectedIncomeInstrument();
    if (kind !== "interest" && !instrument) {
      incomeMessage.set(t("overview.investment.error.selectInstrument"));
      return;
    }
    const currency = incomeCurrencyCode();
    const scale = incomeScale();
    const gross = parseMinor(incomeGross(), scale);
    const tax = incomeTax().trim() === "" ? 0 : parseMinor(incomeTax(), scale);
    if (gross === null || gross <= 0) {
      incomeMessage.set(t("overview.investment.error.invalidIncome"));
      return;
    }
    if (tax === null || tax < 0 || tax > gross) {
      incomeMessage.set(t("overview.investment.error.taxRange"));
      return;
    }
    const price =
      kind === "reinvest" && instrument
        ? parseMinor(incomePrice(), instrument.priceScale)
        : 0;
    if (kind === "reinvest" && (price === null || price <= 0)) {
      incomeMessage.set(t("overview.investment.error.invalidReinvestPrice"));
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
          price_scaled: price ?? 0,
          currency,
          occurred_on: date,
          description: incomeNote().trim(),
        },
      }),
    );
    if (ok) {
      incomeGross.set("");
      incomeTax.set("");
      incomeNet.set("");
      incomePrice.set("");
      incomeUnits.set("");
      incomeNote.set("");
      incomeLastTyped.set("gross");
      incomeMessage.set(t("overview.investment.incomeRecorded"));
      props.onSaved?.();
    } else {
      incomeMessage.set(t("overview.investment.error.incomeSaveFailed"));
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
      costBasisMessage.set(t("overview.investment.costBasisChanged"));
      props.onSaved?.();
    } else {
      costBasisMessage.set(t("overview.investment.error.costBasisFailed"));
    }
  };

  const gcd = (a: number, b: number): number => {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y !== 0) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x || 1;
  };

  const actionHoldingQuantity = () => {
    const id = selectedActionInstrument()?.id;
    if (!id) return 0;
    return holdings().find((h) => h.instrumentId === id)?.quantityScaled ?? 0;
  };
  const overConverting = () => {
    if (actionKind() !== "conversion" || actionConvertMode() !== "amount") return null;
    const out = parseMinor(actionOutQty(), QUANTITY_SCALE);
    const avail = actionHoldingQuantity();
    if (out === null || out <= 0 || out <= avail) return null;
    return {
      converting: formatScaledTrim(out / 1e8),
      available: formatScaledTrim(avail / 1e8),
    };
  };

  const saveCorporateAction = () => {
    const kind = actionKind();
    const instrument = selectedActionInstrument();
    if (!instrument) {
      actionMessage.set(t("overview.investment.error.selectInstrument"));
      return;
    }
    if (!validDate(actionDate())) {
      actionMessage.set(t("overview.common.error.invalidDate"));
      return;
    }
    let ratioNum = Number(actionRatioNum());
    let ratioDen = Number(actionRatioDen());
    const needsRatio = kind === "split" || kind === "conversion";
    if (kind === "conversion" && actionConvertMode() === "amount") {
      const out = parseMinor(actionOutQty(), QUANTITY_SCALE);
      const incoming = parseMinor(actionInQty(), QUANTITY_SCALE);
      if (out === null || out <= 0 || incoming === null || incoming <= 0) {
        actionMessage.set(t("overview.investment.error.invalidQuantity"));
        return;
      }
      const g = gcd(incoming, out);
      ratioNum = Math.round(incoming / g);
      ratioDen = Math.round(out / g);
    }
    if (
      needsRatio &&
      (!Number.isInteger(ratioNum) || ratioNum <= 0 || !Number.isInteger(ratioDen) || ratioDen <= 0)
    ) {
      actionMessage.set(t("overview.investment.error.ratioPositive"));
      return;
    }
    if (kind === "split" && ratioNum === ratioDen) {
      actionMessage.set(t("overview.investment.error.splitRatioOne"));
      return;
    }
    if (kind === "conversion") {
      if (!actionTarget()) {
        actionMessage.set(t("overview.investment.error.conversionTarget"));
        return;
      }
      if (actionTarget() === instrument.id) {
        actionMessage.set(t("overview.investment.error.conversionSame"));
        return;
      }
    }
    let quantity = 0;
    if (kind === "bonus" || kind === "rights") {
      const parsed = parseMinor(actionQuantity(), QUANTITY_SCALE);
      if (parsed === null || parsed <= 0) {
        actionMessage.set(t("overview.investment.error.invalidQuantity"));
        return;
      }
      quantity = parsed;
    }
    let price = 0;
    if (kind === "rights") {
      const parsed = parseMinor(actionPrice(), instrument.priceScale);
      if (parsed === null || parsed <= 0) {
        actionMessage.set(t("overview.investment.error.invalidRightsPrice"));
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
          price_scaled: price,
          occurred_on: actionDate(),
        },
      }),
    );
    if (ok) {
      actionQuantity.set("");
      actionPrice.set("");
      actionMessage.set(t("overview.investment.actionRecorded"));
      props.onSaved?.();
    } else {
      actionMessage.set(t("overview.investment.error.actionSaveFailed"));
    }
  };

  const saveOptionAction = () => {
    const instrument = selectedOptionActionInstrument();
    if (!instrument) {
      optionActionMessage.set(t("overview.investment.error.selectOption"));
      return;
    }
    if (!validDate(optionActionDate())) {
      optionActionMessage.set(t("overview.common.error.invalidDate"));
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
      optionActionMessage.set(t("overview.investment.optionActionRecorded"));
      props.onSaved?.();
    } else {
      optionActionMessage.set(t("overview.investment.error.optionActionSaveFailed"));
    }
  };

  const saveBondAction = () => {
    const instrument = selectedBondActionInstrument();
    if (!instrument) {
      bondActionMessage.set(t("overview.investment.error.selectBond"));
      return;
    }
    if (!validDate(bondActionDate())) {
      bondActionMessage.set(t("overview.common.error.invalidDate"));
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
      bondActionMessage.set(t("overview.investment.bondActionRecorded"));
      props.onSaved?.();
    } else {
      bondActionMessage.set(t("overview.investment.error.bondActionSaveFailed"));
    }
  };

  const savePrice = () => {
    const instrument = selectedPrice();
    if (!instrument) {
      priceMessage.set(t("overview.investment.error.selectInstrument"));
      return;
    }
    const quoteTicker = instrument.instrumentType === "crypto" ? priceQuoteTicker() : "";
    const amount = parseMinor(priceAmount(), quoteTicker ? QUANTITY_SCALE : instrument.priceScale);
    if (amount === null || (quoteTicker ? amount <= 0 : amount < 0)) {
      priceMessage.set(t("overview.investment.error.invalidPrice"));
      return;
    }
    if (!validDate(priceDate())) {
      priceMessage.set(t("overview.common.error.invalidDate"));
      return;
    }
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: quoteTicker
          ? {
              type: "set_pair_price",
              base_ticker: instrument.ticker,
              quote_ticker: quoteTicker,
              price_scaled: amount,
              occurred_on: priceDate(),
            }
          : {
              type: "set_manual_price",
              instrument_id: instrument.id,
              price_scaled: amount,
              currency: valueCurrencyOf(instrument),
              occurred_on: priceDate(),
            },
      }),
    );
    if (ok) {
      priceAmount.set("");
      priceMessage.set(t("overview.investment.priceSaved"));
      props.onSaved?.();
    } else {
      priceMessage.set(ledgerError() ?? t("overview.investment.error.priceSaveFailed"));
    }
  };

  return (
    <View class="gap-4">
      <If when={props.section === "holdings"}>
        <Positions account={props.account} />
      </If>
      <If when={props.section === "costBasis"}>
        <View class="gap-2 rounded-(--radius) border border-border px-3 py-2.5">
          <Text class="text-sm font-semibold text-foreground">{t("overview.investment.costBasis.title")}</Text>
          <Text testID="cost-basis-current" class="text-xs text-muted-foreground">
            {t("overview.investment.costBasis.currentSummary", {
              method: costBasisLabel(props.account.costBasis),
            })}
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
                  <Text class="text-sm text-foreground">{t(item().label)}</Text>
                </View>
              )}
            </Each>
          </View>
          <If when={costBasisPending() !== null}>
            <Text testID="cost-basis-warning" class="text-xs text-down">
              {t("overview.investment.costBasis.confirm", {
                method: costBasisLabel(costBasisPending() ?? ""),
              })}
            </Text>
            <View class="flex-row gap-2">
              <Button label={t("overview.investment.costBasis.confirmAction")} testID="cost-basis-confirm" onPress={confirmCostBasis} />
              <Button
                label={t("overview.common.cancel")}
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
      </If>
      <If when={props.section === "instrument"}>
        <View class="gap-3">
          <Text class="text-sm font-semibold text-foreground">
            {t("portfolio.addNoun", { noun: accountAssetNoun(props.account.subtype) })}
          </Text>
          <View
            role="button"
            testID="instrument-pick"
            onPress={() =>
              openAssetWindow({
                title: t("portfolio.addNoun", { noun: accountAssetNoun(props.account.subtype) }),
                account: props.account,
                onPickInstrument: (picked) => {
                  chooseTrade(picked.id);
                  incomeInstrument.set(picked.id);
                  priceInstrument.set(picked.id);
                  actionInstrument.set(picked.id);
                  if (picked.instrumentType === "option") optionActionInstrument.set(picked.id);
                  if (picked.instrumentType === "bond") bondActionInstrument.set(picked.id);
                  instrumentMessage.set(t("overview.investment.instrumentAdded"));
                  props.onSaved?.();
                },
              })
            }
            class="flex-row items-center gap-2 rounded-(--radius) border border-input bg-background px-3 py-2.5 active:opacity-70"
          >
            <Icon size="sm" name="search" color={token("muted-foreground")} />
            <Text class="flex-1 text-sm text-muted-foreground">{t("portfolio.catalogSearch")}</Text>
          </View>
          <View
            role="button"
            testID="instrument-manual-toggle"
            onPress={() => manualEntryOpen.set(!manualEntryOpen())}
            class="flex-row items-center justify-between rounded-(--radius) border border-dashed border-input px-3 py-2.5 active:opacity-70"
          >
            <View class="min-w-0 flex-1">
              <Text class="text-sm font-medium text-foreground">{t("portfolio.manualEntry")}</Text>
              <Text class="text-xs text-muted-foreground">{t("portfolio.manualEntryHint")}</Text>
            </View>
            <Text class="pl-3 text-sm text-primary">{manualEntryOpen() ? "⌃" : "⌄"}</Text>
          </View>
          <If when={manualEntryOpen()}>
          <View class="gap-3 rounded-(--radius) border border-border bg-muted/30 p-3">
          <View class="gap-2">
            <Input
              testID="instrument-ticker"
              value={ticker()}
              placeholder={t("overview.investment.instrument.tickerPlaceholder")}
              onChange={(event) => {
                ticker.set(event.value);
                instrumentMessage.set(null);
              }}
              class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <If when={!(["crypto", "metal_oz", "metal_g"].includes(instrumentType()))}>
            <Input
              testID="instrument-mic"
              value={mic()}
              placeholder={t("overview.investment.instrument.micPlaceholder")}
              onChange={(event) => mic.set(event.value)}
              class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            </If>
            <Input
              testID="instrument-name"
              value={instrumentName()}
              placeholder={t("overview.investment.instrument.namePlaceholder")}
              onChange={(event) => instrumentName.set(event.value)}
              class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <If when={allowedTypes().length > 1}>
            <View class="flex-row flex-wrap gap-2">
              <Each of={INSTRUMENT_TYPES.filter((item) => allowedTypes().includes(item.value))} key={(item) => item.value}>
                {(item) => (
                  <View
                    role="button"
                    testID={`instrument-type-${item().value}`}
                    onPress={() => {
                      setInstrumentType(item().value);
                      if (["crypto", "metal_oz", "metal_g"].includes(item().value)) mic.set("");
                      instrumentMultiplier.set(item().value === "option" ? "100" : "1");
                      instrumentMessage.set(null);
                    }}
                    class="rounded-full border px-3 py-1.5 active:opacity-70"
                    classList={{
                      "border-primary bg-muted": instrumentType() === item().value,
                      "border-input": instrumentType() !== item().value,
                    }}
                  >
                    <Text class="text-sm text-foreground">{instrumentTypeLabel(item().value)}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
          <If when={instrumentType() === "option"}>
            <View class="gap-2 rounded-(--radius) border border-border px-3 py-2.5">
              <Text class="text-xs text-muted-foreground">{t("overview.investment.instrument.underlying")}</Text>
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
                    { value: "call", label: "overview.instrumentOption.call" },
                    { value: "put", label: "overview.instrumentOption.put" },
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
                      <Text class="text-sm text-foreground">{t(item().label)}</Text>
                    </View>
                  )}
                </Each>
              </View>
              <View class="flex-col gap-2 sm:flex-row">
                <Input
                  testID="instrument-strike"
                  value={instrumentStrike()}
                  placeholder={t("overview.investment.instrument.strike")}
                  keyboardType="decimal-pad"
                  onChange={(event) => instrumentStrike.set(event.value)}
                  class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
                <Input
                  testID="instrument-multiplier"
                  value={instrumentMultiplier()}
                  placeholder={t("overview.investment.instrument.multiplier")}
                  keyboardType="number-pad"
                  onChange={(event) => instrumentMultiplier.set(event.value)}
                  class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
                <Input
                  testID="instrument-expiry"
                  value={instrumentExpiry()}
                  placeholder={t("overview.investment.instrument.expiry")}
                  onChange={(event) => instrumentExpiry.set(event.value)}
                  class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </View>
            </View>
          </If>
          <If when={instrumentType() === "bond"}>
            <View class="gap-2 rounded-(--radius) border border-border px-3 py-2.5">
              <View class="flex-col gap-2 sm:flex-row">
                <Input
                  testID="instrument-face-value"
                  value={instrumentFaceValue()}
                  placeholder={t("overview.investment.instrument.faceValue")}
                  keyboardType="decimal-pad"
                  onChange={(event) => instrumentFaceValue.set(event.value)}
                  class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
                <Input
                  testID="instrument-coupon-rate"
                  value={instrumentCouponRate()}
                  placeholder={t("overview.investment.instrument.couponRate")}
                  keyboardType="decimal-pad"
                  onChange={(event) => instrumentCouponRate.set(event.value)}
                  class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
                <Input
                  testID="instrument-coupon-frequency"
                  value={instrumentCouponFrequency()}
                  placeholder={t("overview.investment.instrument.couponFrequency")}
                  keyboardType="number-pad"
                  onChange={(event) => instrumentCouponFrequency.set(event.value)}
                  class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
                <Input
                  testID="instrument-maturity"
                  value={instrumentMaturity()}
                  placeholder={t("overview.investment.instrument.expiry")}
                  onChange={(event) => instrumentMaturity.set(event.value)}
                  class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                />
              </View>
              <Text class="text-xs text-muted-foreground">{t("overview.investment.instrument.conversionTarget")}</Text>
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
                <View class="flex-col gap-2 sm:flex-row">
                  <Input
                    testID="instrument-conversion-num"
                    value={instrumentConversionNum()}
                    placeholder={t("overview.investment.instrument.conversionNum")}
                    keyboardType="number-pad"
                    onChange={(event) => instrumentConversionNum.set(event.value)}
                    class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                  />
                  <Input
                    testID="instrument-conversion-den"
                    value={instrumentConversionDen()}
                    placeholder={t("overview.investment.instrument.conversionDen")}
                    keyboardType="number-pad"
                    onChange={(event) => instrumentConversionDen.set(event.value)}
                    class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                  />
                </View>
              </If>
            </View>
          </If>
          <If when={instrumentType() !== "crypto"}>
            <View class="gap-2">
              <View class="flex-row items-center justify-between">
                <Text class="text-sm text-foreground">{t("portfolio.quote")}</Text>
                <CurrencyPicker
                  testID="instrument-currency"
                  value={instrumentCurrency()}
                  onPick={(code) => instrumentCurrencyPick.set({ accountId: props.account.id, code })}
                />
              </View>
              <If when={quickInstrumentCurrencies().length > 1}>
                <View class="flex-row flex-wrap gap-1.5">
                  <Each of={quickInstrumentCurrencies()} key={(code) => code}>
                    {(code) => (
                      <Chip
                        testID={`instrument-currency-quick-${code()}`}
                        label={code()}
                        selected={instrumentCurrency() === code()}
                        onPress={() => {
                          if (addBookCurrency(code())) {
                            instrumentCurrencyPick.set({ accountId: props.account.id, code: code() });
                          }
                        }}
                      />
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </If>
          <Button label={t("portfolio.addNoun", { noun: accountAssetNoun(props.account.subtype) })} testID="instrument-create" onPress={createInstrument} />
          </View>
          </If>
          <If when={instrumentMessage() !== null}>
            <Text testID="instrument-message" class="text-xs text-muted-foreground">
              {instrumentMessage() ?? ""}
            </Text>
          </If>
        </View>
      </If>
      <If when={props.section === "trade"}>

        <View class="gap-2.5">
          <Text class="text-sm font-semibold text-foreground">{t("overview.investment.trade.title")}</Text>
          <View class="flex-row flex-wrap items-center gap-2">
            <Each of={visibleTradeInstruments()} key={(instrument) => instrument.id}>
              {(instrument) => (
                <View
                  role="button"
                  testID={`trade-instrument-${instrument().id}`}
                  onPress={() => {
                    chooseTrade(instrument().id);
                  }}
                  class="rounded-full border px-3 py-1.5 active:opacity-70"
                  classList={{
                    "border-primary bg-muted": tradeInstrument() === instrument().id,
                    "border-input": tradeInstrument() !== instrument().id,
                  }}
                >
                  <Text class="text-sm text-foreground">{instrumentChipLabel(instrument())}</Text>
                </View>
              )}
            </Each>
            <If when={canFilterTradeInstruments()}>
              <View
                role="button"
                testID="trade-show-all-instruments"
                onPress={() => showAllTradeInstruments.set(!showAllTradeInstruments())}
                class="rounded-full border border-dashed border-input px-2.5 py-1.5 active:opacity-70"
              >
                <Text class="text-xs text-primary">
                  {showAllTradeInstruments()
                    ? t("portfolio.showAccountInstruments")
                    : t("portfolio.showAllInstruments", { count: allTradeInstruments().length })}
                </Text>
              </View>
            </If>
          </View>
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="flex-row gap-2">
              <View
                role="button"
                testID="trade-side-buy"
                onPress={() => {
                  clearStaleSellAll(`${props.account.id}:${tradeInstrument()}:buy`);
                  tradeSide.set("buy");
                  settlementAmount.set("");
                  tradeMessage.set(null);
                }}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": tradeSide() === "buy",
                  "border-input": tradeSide() !== "buy",
                }}
              >
                <Text class="text-sm text-foreground">{t("overview.investment.trade.buy")}</Text>
              </View>
              <View
                role="button"
                testID="trade-side-sell"
                onPress={() => {
                  clearStaleSellAll(`${props.account.id}:${tradeInstrument()}:sell`);
                  tradeSide.set("sell");
                  settlementAmount.set("");
                  tradeMessage.set(null);
                }}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": tradeSide() === "sell",
                  "border-input": tradeSide() !== "sell",
                }}
              >
                <Text class="text-sm text-foreground">{t("overview.investment.trade.sell")}</Text>
              </View>
            </View>
            <If when={tradeSide() === "buy" && selectedTrade() !== null && !settlement()}>
              <Text testID="trade-available-cash" class="text-xs text-muted-foreground">
                {t("portfolio.availableCash", {
                  amount: money(availableCashMinor(), selectedTrade()!.scale, selectedTrade()!.currency),
                })}
              </Text>
            </If>
            <If when={tradeSide() === "buy" && settlement() !== undefined}>
              <Text testID="trade-available-token" class="text-xs text-muted-foreground">
                {t("portfolio.availableToken", {
                  ticker: settlement()!.ticker,
                  qty: formatScaledTrim(settlementHoldingQuantity() / 1e8),
                })}
              </Text>
            </If>
            <If when={tradeSide() === "sell" && selectedTrade() !== null && tradeHoldingQuantity() > 0}>
              <View class="flex-row items-center gap-2">
                <Text testID="trade-available" class="text-xs text-muted-foreground">
                  {t("portfolio.availableQty", { qty: formatScaledTrim(tradeHoldingQuantity() / 1e8) })}
                </Text>
                <View
                  role="button"
                  testID="trade-sell-all"
                  onPress={() => {
                    const qty = formatScaledTrim(tradeHoldingQuantity() / 1e8);
                    tradeQuantity.set(qty);
                    sellAllFilled.set({ key: `${props.account.id}:${tradeInstrument()}:sell`, qty });
                    tradeMessage.set(null);
                  }}
                  class="rounded-full border border-primary/50 bg-muted px-2.5 py-1 active:opacity-70"
                >
                  <Text class="text-xs font-medium text-primary">{t("portfolio.sellAll")}</Text>
                </View>
              </View>
            </If>
          </View>
          <If when={selectedTrade()?.instrumentType === "crypto"}>
            <If
              when={tokens().length > 0}
              else={
                <Text class="text-xs text-muted-foreground">{t("portfolio.noOtherCryptoHint")}</Text>
              }
            >
              <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">{t("portfolio.settle")}</Text>
                <View class="flex-row flex-wrap gap-1.5">
                  <Chip testID="settle-cash" label={valueCurrencyOf(selectedTrade()!) } selected={!settlement()} onPress={() => { settlementId.set(""); tradePairPrice.set(""); }} />
                  <Each of={tokens()} key={item => item.id}>
                    {item => <Chip testID={`settle-${item().ticker}`} label={item().ticker} selected={settlementId() === item().id}
                      onPress={() => {
                        settlementId.set(item().id);
                        settlementAmount.set("");
                        const base = selectedTrade()?.ticker ?? "";
                        const live = defaultPairPrice(base, item().ticker);
                        tradePairPrice.set(live !== null ? formatScaledTrim(live) : "");
                        if (live === null) void refreshCryptoQuotes();
                      }} />}
                  </Each>
                </View>
              </View>
            </If>
          </If>
          <View class="rounded-(--radius) border border-border bg-card px-3">
            {tradeInput("quantity", tradeQuantity,
              () => t(fundPurchase() ? "portfolio.units" : "overview.investment.trade.quantity"))}
            <If when={settlement()}>
              {tradeInput("pair-price", tradePairPrice,
                () => t("portfolio.pairPrice", { pair: `${selectedTrade()?.ticker ?? ""}/${settlement()?.ticker ?? ""}` }))}
              <View class="flex-row items-center gap-2 border-b border-border py-1.5">
                <Text class="text-sm text-muted-foreground">
                  {t(tradeSide() === "buy" ? "portfolio.tokenPaid" : "portfolio.tokenReceived", { ticker: settlement()?.ticker ?? "" })}
                </Text>
                <Input
                  testID="trade-token-amount"
                  value={settlementAmount()}
                  placeholder={calculatedTokenUnits() !== null ? formatScaledTrim(calculatedTokenUnits()! / 1e8) : "0"}
                  keyboardType="decimal-pad"
                  onChange={(event) => {
                    settlementAmount.set(event.value);
                    tradeMessage.set(null);
                  }}
                  class="min-w-24 flex-1 py-2 text-right text-base text-foreground"
                />
              </View>
            </If>
            <If when={!(settlement() && (shown().cryptoFiatRates.some(r => r.ticker === settlement()!.ticker) || (!settlement()!.missingPrice && settlement()!.priceScaled > 0)))}>
              {tradeInput(
                "price",
                tradePrice,
                () => selectedTrade()
                  ? t("overview.investment.trade.priceWithCurrency", { currency: valueCurrencyOf(selectedTrade()!) })
                  : t("overview.investment.trade.price"),
                tradePricePlaceholder,
              )}
            </If>
            {tradeInput("fee", tradeFee, () => t("portfolio.fees"))}
            <If when={!settlement()}>
              <View class="gap-1 border-b border-border py-1.5">
                <View class="flex-row items-center gap-2">
                  <Text class="text-sm text-muted-foreground">
                    {fundPurchase()
                      ? t("portfolio.paid")
                      : t(tradeSide() === "buy" ? "portfolio.totalDebit" : "portfolio.totalCredit", {
                          currency: selectedTrade() ? valueCurrencyOf(selectedTrade()!) : props.account.primaryCurrency,
                        })}
                  </Text>
                  <Input
                    testID="trade-paid"
                    value={tradeTotalDisplay()}
                    placeholder="0"
                    keyboardType="decimal-pad"
                    onChange={(event) => {
                      tradePaid.set(event.value);
                      tradePaidCustom.set(event.value.trim() !== "");
                      tradeMessage.set(null);
                    }}
                    class="min-w-24 flex-1 py-2 text-right text-base text-foreground"
                  />
                </View>
                <If when={tradePaidCustom() && calculatedTradeTotalMinor() !== null && selectedTrade() !== null}>
                  <View
                    role="button"
                    testID="trade-use-calculated"
                    onPress={() => {
                      tradePaidCustom.set(false);
                      tradePaid.set("");
                    }}
                    class="self-end pb-1 active:opacity-70"
                  >
                    <Text class="text-xs text-primary">
                      {t("portfolio.useCalculated", {
                        amount: money(
                          calculatedTradeTotalMinor() ?? 0,
                          selectedTrade()?.scale ?? props.account.primaryScale,
                          selectedTrade() ? valueCurrencyOf(selectedTrade()!) : props.account.primaryCurrency,
                        ),
                      })}
                    </Text>
                  </View>
                </If>
              </View>
            </If>
            {tradeInput("date", tradeDate, () => t("portfolio.date"))}
          </View>
          <If when={cashShortInfo() !== null}>
            <Text testID="trade-cash-short-warn" class="rounded-(--radius) border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
              {t("portfolio.cashShortWarn", cashShortInfo()!)}
            </Text>
          </If>
          <If when={tokenShortInfo() !== null}>
            <Text testID="trade-token-short-warn" class="rounded-(--radius) border border-down/30 bg-muted px-3 py-2 text-xs text-down">
              {t("portfolio.tokenShortWarn", tokenShortInfo()!)}
            </Text>
          </If>
          <If when={overselling() !== null}>
            <Text testID="trade-oversell-warn" class="rounded-(--radius) border border-down/30 bg-muted px-3 py-2 text-xs text-down">
              {t("portfolio.oversellWarn", overselling()!)}
            </Text>
          </If>
          <View
            role="button"
            testID="trade-more-toggle"
            onPress={() => tradeMoreOpen.set(!tradeMoreOpen())}
            class="self-start py-1 active:opacity-70"
          >
            <Text class="text-xs text-primary">
              {`${tradeMoreOpen() ? "− " : "+ "}${t("portfolio.moreOptions")}`}
            </Text>
          </View>
          <If when={tradeMoreOpen()}>
            <Input
              testID="trade-note"
              value={tradeNote()}
              placeholder={t("portfolio.noteOptional")}
              onChange={(event) => tradeNote.set(event.value)}
              class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </If>
          <Button label={tradeSubmitLabel()} testID="trade-save" onPress={saveTrade} />
          <If when={tradeMessage() !== null}>
            <Text testID="trade-message" class="text-xs text-muted-foreground">
              {tradeMessage() ?? ""}
            </Text>
          </If>
        </View>
      </If>
      <If when={props.section === "action"}>

        <View class="gap-2">
          <Text class="text-sm font-semibold text-foreground">{t("overview.investment.action.title")}</Text>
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
                  <Text class="text-sm text-foreground">{t(item().label)}</Text>
                </View>
              )}
            </Each>
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Each of={sortedInstruments()} key={(instrument) => instrument.id}>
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
                    "border-primary bg-muted": selectedActionInstrument()?.id === instrument().id,
                    "border-input": selectedActionInstrument()?.id !== instrument().id,
                  }}
                >
                  <Text class="text-sm text-foreground">{instrumentChipLabel(instrument())}</Text>
                </View>
              )}
            </Each>
          </View>
          <If when={actionKind() === "conversion"}>
            <Text class="text-xs text-muted-foreground">{t("overview.investment.action.conversionTarget")}</Text>
            <View class="flex-row flex-wrap gap-2">
              <Each of={sortedInstruments()} key={(instrument) => instrument.id}>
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
                    <Text class="text-sm text-foreground">{instrumentChipLabel(instrument())}</Text>
                  </View>
                )}
              </Each>
            </View>
            <View class="flex-row gap-2">
              <Chip
                testID="action-mode-ratio"
                label={t("portfolio.convertByRatio")}
                selected={actionConvertMode() === "ratio"}
                onPress={() => actionConvertMode.set("ratio")}
              />
              <Chip
                testID="action-mode-amount"
                label={t("portfolio.convertByAmount")}
                selected={actionConvertMode() === "amount"}
                onPress={() => {
                  actionConvertMode.set("amount");
                  if (!actionOutQty() && actionHoldingQuantity() > 0) {
                    actionOutQty.set(formatScaledTrim(actionHoldingQuantity() / 1e8));
                  }
                }}
              />
            </View>
          </If>
          <View class="flex-col gap-2 sm:flex-row">
            <If when={actionKind() === "split" || (actionKind() === "conversion" && actionConvertMode() === "ratio")}>
              <Input
                testID="action-ratio-num"
                value={actionRatioNum()}
                placeholder={t("overview.investment.action.ratioNum")}
                keyboardType="number-pad"
                onChange={(event) => actionRatioNum.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
              <Input
                testID="action-ratio-den"
                value={actionRatioDen()}
                placeholder={t("overview.investment.action.ratioDen")}
                keyboardType="number-pad"
                onChange={(event) => actionRatioDen.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </If>
            <If when={actionKind() === "conversion" && actionConvertMode() === "amount"}>
              <Input
                testID="action-out-qty"
                value={actionOutQty()}
                placeholder={t("portfolio.convertOutQty", { ticker: selectedActionInstrument()?.ticker ?? "" })}
                keyboardType="decimal-pad"
                onChange={(event) => actionOutQty.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
              <Input
                testID="action-in-qty"
                value={actionInQty()}
                placeholder={t("portfolio.convertInQty", {
                  ticker: shown().instruments.find((i) => i.id === actionTarget())?.ticker ?? "",
                })}
                keyboardType="decimal-pad"
                onChange={(event) => actionInQty.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </If>
            <If when={actionKind() === "bonus" || actionKind() === "rights"}>
              <Input
                testID="action-quantity"
                value={actionQuantity()}
                placeholder={t("overview.investment.action.quantity")}
                keyboardType="decimal-pad"
                onChange={(event) => actionQuantity.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </If>
            <If when={actionKind() === "rights"}>
              <Input
                testID="action-price"
                value={actionPrice()}
                placeholder={t("overview.investment.action.rightsPrice")}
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
          <If when={overConverting() !== null}>
            <Text testID="action-overconvert-warn" class="rounded-(--radius) border border-down/30 bg-muted px-3 py-2 text-xs text-down">
              {t("portfolio.overConvertWarn", overConverting()!)}
            </Text>
          </If>
          <Button label={t("overview.investment.action.submit")} testID="action-save" onPress={saveCorporateAction} />
          <If when={actionMessage() !== null}>
            <Text testID="action-message" class="text-xs text-muted-foreground">
              {actionMessage() ?? ""}
            </Text>
          </If>
        </View>
      </If>
      <If when={props.section === "option"}>

        <View class="gap-2">
          <Text class="text-sm font-semibold text-foreground">{t("overview.investment.option.title")}</Text>
          <View class="flex-row flex-wrap gap-2">
            <Each
              of={[
                { value: "expire", label: "overview.investment.option.expire" },
                { value: "exercise", label: "overview.investment.option.exercise" },
                { value: "assign", label: "overview.investment.option.assign" },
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
                  <Text class="text-sm text-foreground">{t(item().label)}</Text>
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
                    "border-primary bg-muted": selectedOptionActionInstrument()?.id === instrument().id,
                    "border-input": selectedOptionActionInstrument()?.id !== instrument().id,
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
          <Button label={t("overview.investment.option.submit")} testID="option-action-save" onPress={saveOptionAction} />
          <If when={optionActionMessage() !== null}>
            <Text testID="option-action-message" class="text-xs text-muted-foreground">
              {optionActionMessage() ?? ""}
            </Text>
          </If>
        </View>
      </If>
      <If when={props.section === "bond"}>

        <View class="gap-2">
          <Text class="text-sm font-semibold text-foreground">{t("overview.investment.bond.title")}</Text>
          <View class="flex-row flex-wrap gap-2">
            <Each
              of={[
                { value: "coupon", label: "overview.investment.bond.coupon" },
                { value: "maturity", label: "overview.investment.bond.maturity" },
                { value: "conversion", label: "overview.investment.bond.conversion" },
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
                  <Text class="text-sm text-foreground">{t(item().label)}</Text>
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
                    "border-primary bg-muted": selectedBondActionInstrument()?.id === instrument().id,
                    "border-input": selectedBondActionInstrument()?.id !== instrument().id,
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
          <Button label={t("overview.investment.bond.submit")} testID="bond-action-save" onPress={saveBondAction} />
          <If when={bondActionMessage() !== null}>
            <Text testID="bond-action-message" class="text-xs text-muted-foreground">
              {bondActionMessage() ?? ""}
            </Text>
          </If>
        </View>
      </If>
      <If when={props.section === "income"}>

        <View class="gap-2">
          <Text class="text-sm font-semibold text-foreground">{t("overview.investment.income.title")}</Text>
          <View class="flex-row flex-wrap gap-2">
            <Each
              of={[
                { value: "dividend", label: "overview.investment.income.dividend" },
                { value: "reinvest", label: "overview.investment.income.reinvest" },
                { value: "interest", label: "overview.investment.income.interest" },
                { value: "fee", label: "overview.investment.income.fee" },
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
                  <Text class="text-sm text-foreground">{t(item().label)}</Text>
                </View>
              )}
            </Each>
          </View>
          <If when={incomeKind() === "dividend" || incomeKind() === "reinvest"}>
            <View class="flex-row flex-wrap gap-2">
              <Each of={sortedInstruments()} key={(instrument) => instrument.id}>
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
                      "border-primary bg-muted": selectedIncomeInstrument()?.id === instrument().id,
                      "border-input": selectedIncomeInstrument()?.id !== instrument().id,
                    }}
                  >
                    <Text class="text-sm text-foreground">{instrumentChipLabel(instrument())}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
          <If when={(incomeKind() === "interest" || incomeKind() === "fee") && props.account.currencies.length > 1}>
            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="text-xs text-muted-foreground">{t("portfolio.currency")}</Text>
              <Each of={props.account.currencies} key={(code) => code}>
                {(code) => (
                  <Chip
                    testID={`income-currency-${code()}`}
                    label={code()}
                    selected={cashIncomeCurrency() === code()}
                    onPress={() => incomeCurrencyPick.set({ accountId: props.account.id, code: code() })}
                  />
                )}
              </Each>
            </View>
          </If>
          <View class="flex-col gap-2 sm:flex-row">
            <Input
              testID="income-gross"
              value={incomeGross()}
              placeholder={incomeKind() === "fee" ? t("overview.investment.income.feeAmount") : t("overview.investment.income.gross")}
              keyboardType="decimal-pad"
              onChange={(event) => onIncomeGrossChange(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <If when={incomeKind() !== "fee"}>
              <Input
                testID="income-tax"
                value={incomeTax()}
                placeholder={t("overview.investment.income.tax")}
                keyboardType="decimal-pad"
                onChange={(event) => onIncomeTaxChange(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </If>
            <If when={incomeKind() === "dividend" || incomeKind() === "interest"}>
              <Input
                testID="income-net"
                value={incomeNet()}
                placeholder={t("portfolio.netReceived", { currency: incomeCurrencyCode() })}
                keyboardType="decimal-pad"
                onChange={(event) => onIncomeNetChange(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </If>
            <If when={incomeKind() === "reinvest"}>
              <Input
                testID="income-price"
                value={incomePrice()}
                placeholder={t("overview.investment.income.reinvestPrice")}
                keyboardType="decimal-pad"
                onChange={(event) => {
                  incomePrice.set(event.value);
                  incomeUnits.set("");
                  incomeMessage.set(null);
                }}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
              <Input
                testID="income-units"
                value={incomeUnits()}
                placeholder={t("portfolio.reinvestUnits")}
                keyboardType="decimal-pad"
                onChange={(event) => onReinvestUnitsChange(event.value)}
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
          <If when={reinvestPreviewUnits() !== null}>
            <Text testID="income-reinvest-preview" class="text-xs text-muted-foreground">
              {t("portfolio.reinvestPreview", { units: reinvestPreviewUnits()! })}
            </Text>
          </If>
          <View
            role="button"
            testID="income-more-toggle"
            onPress={() => incomeMoreOpen.set(!incomeMoreOpen())}
            class="self-start py-1 active:opacity-70"
          >
            <Text class="text-xs text-primary">
              {`${incomeMoreOpen() ? "− " : "+ "}${t("portfolio.moreOptions")}`}
            </Text>
          </View>
          <If when={incomeMoreOpen()}>
            <Input
              testID="income-note"
              value={incomeNote()}
              placeholder={t("portfolio.noteOptional")}
              onChange={(event) => incomeNote.set(event.value)}
              class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </If>
          <Button label={t("overview.investment.income.submit")} testID="income-save" onPress={saveIncome} />
          <If when={incomeMessage() !== null}>
            <Text testID="income-message" class="text-xs text-muted-foreground">
              {incomeMessage() ?? ""}
            </Text>
          </If>
        </View>
      </If>
      <If when={props.section === "price"}>

        <View class="gap-2">
          <Text class="text-sm font-semibold text-foreground">{t("overview.investment.price.title")}</Text>
          <View class="flex-row flex-wrap gap-2">
            <Each of={sortedInstruments()} key={(instrument) => instrument.id}>
              {(instrument) => (
                <View
                  role="button"
                  testID={`price-instrument-${instrument().id}`}
                  onPress={() => {
                    priceInstrument.set(instrument().id);
                    priceQuoteTicker.set("");
                    priceMessage.set(null);
                  }}
                  class="rounded-full border px-3 py-1.5 active:opacity-70"
                  classList={{
                    "border-primary bg-muted": selectedPrice()?.id === instrument().id,
                    "border-input": selectedPrice()?.id !== instrument().id,
                  }}
                >
                  <Text class="text-sm text-foreground">{instrumentChipLabel(instrument())}</Text>
                </View>
              )}
            </Each>
          </View>
          <If when={pairQuoteOptions().length > 0}>
            <Text class="text-xs text-muted-foreground">{t("portfolio.priceMode")}</Text>
            <View class="flex-row flex-wrap gap-2">
              <Chip testID="price-quote-fiat" label={selectedPrice()?.currency ?? ""} selected={!priceQuoteTicker()}
                onPress={() => { priceQuoteTicker.set(""); priceMessage.set(null); }} />
              <Each of={pairQuoteOptions()} key={item => item.id}>
                {item => <Chip testID={`price-quote-${item().ticker}`} label={item().ticker} selected={priceQuoteTicker() === item().ticker}
                  onPress={() => {
                    priceQuoteTicker.set(item().ticker);
                    const live = defaultPairPrice(selectedPrice()?.ticker ?? "", item().ticker);
                    if (live !== null) priceAmount.set(formatScaledTrim(live));
                    priceMessage.set(null);
                  }} />}
              </Each>
            </View>
          </If>
          <View class="flex-col gap-2 sm:flex-row">
            <Input
              testID="price-amount"
              value={priceAmount()}
              placeholder={
                priceQuoteTicker()
                  ? t("portfolio.pairPrice", { pair: `${selectedPrice()?.ticker ?? ""}/${priceQuoteTicker()}` })
                  : selectedPrice() === null
                    ? t("overview.investment.price.price")
                    : t("overview.investment.price.priceWithCurrency", {
                        currency: selectedPrice()?.currency ?? "",
                      })
              }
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
          <Button label={t("overview.investment.price.submit")} testID="price-save" onPress={savePrice} />
          <If when={priceMessage() !== null}>
            <Text testID="price-message" class="text-xs text-muted-foreground">
              {priceMessage() ?? ""}
            </Text>
          </If>
        </View>
      </If>
    </View>
  );
}

export function PerformanceCard(props: { account: Account }) {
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
    benchmarkMessage.set(ok ? null : t("overview.performance.error.benchmarkSaveFailed"));
  };

  return (
    <Card class="gap-3">
      <Text class="text-base font-semibold text-foreground">{t("overview.performance.title")}</Text>
      <If when={perf() === null}>
        <Text class="text-xs text-muted-foreground">
          {t("overview.performance.empty")}
        </Text>
      </If>
      <If when={perf() !== null}>
        <Text class="text-xs text-muted-foreground">
          {t("overview.performance.range", {
            start: perf()?.startOn ?? "",
            end: perf()?.endOn ?? "",
            observations: perf()?.observations ?? 0,
          })}
        </Text>
        <If when={perf()}>{(row) => <ReturnChart performance={row()} testID="performance-chart" />}</If>
        <View class="flex-row gap-4">
          <Stat label="TWR" value={metric((row) => row.twr)} testID="performance-twr" />
          <Stat
            label={t("overview.performance.annualized")}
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
            label={t("overview.performance.maxDrawdown")}
            value={metric((row) => row.maxDrawdown)}
            testID="performance-max-drawdown"
          />
          <Stat
            label={t("overview.performance.volatility")}
            value={metric((row) => row.volatility)}
            testID="performance-volatility"
          />
          <Stat
            label={t("overview.performance.endValue")}
            value={amount((row) => row.endValueMinor)}
            testID="performance-end-value"
          />
        </View>
        <View class="flex-row gap-4">
          <Stat
            label={t("overview.performance.assetReturn")}
            value={metric((row) => row.assetReturn)}
            testID="performance-asset-return"
          />
          <Stat
            label={t("overview.performance.fxContribution")}
            value={metric((row) => row.fxReturn)}
            testID="performance-fx-return"
          />
          <Stat
            label={t("overview.performance.netFlow")}
            value={amount((row) => row.netFlowMinor)}
            testID="performance-net-flow"
          />
        </View>
        <View class="flex-row gap-4">
          <Stat
            label={t("overview.performance.benchmarkReturn")}
            value={perf()?.hasBenchmark ? metric((row) => row.benchmarkReturn) : "—"}
            testID="performance-benchmark"
          />
          <Stat
            label={t("overview.performance.excessReturn")}
            value={perf()?.hasBenchmark ? metric((row) => row.excessReturn) : "—"}
            testID="performance-excess"
          />
        </View>
        <If when={(perf()?.benchmarkName ?? "") !== ""}>
          <Text class="text-xs text-muted-foreground">{perf()?.benchmarkName ?? ""}</Text>
        </If>
        <If when={perf()?.partial && !perf()?.missingPrices && !perf()?.missingFx}>
          <Text testID="performance-warning" class="text-xs text-down">
            {t("overview.performance.warningPartial")}
          </Text>
        </If>
        <If when={perf()?.missingPrices ?? false}>
          <Text class="text-xs text-down">{t("overview.performance.warningMissingPrices")}</Text>
        </If>
        <If when={perf()?.missingFx ?? false}>
          <Text class="text-xs text-down">{t("overview.performance.warningMissingFx")}</Text>
        </If>
        <If when={perf()?.estimatedFx ?? false}>
          <Text class="text-xs text-muted-foreground">
            {t("overview.performance.warningEstimatedFx")}
          </Text>
        </If>
        <If when={(perf()?.benchmarkInstrumentId ?? "") !== "" && !(perf()?.hasBenchmark ?? false)}>
          <Text class="text-xs text-down">{t("overview.performance.warningNoBenchmark")}</Text>
        </If>
      </If>
      <View class="h-px w-full bg-border" />
      <View class="gap-2">
        <Text class="text-xs font-medium text-muted-foreground">{t("overview.performance.benchmarkLabel")}</Text>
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
            <Text class="text-sm text-foreground">{t("overview.performance.noBenchmark")}</Text>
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

/** An account's settings: its group, hiding and archiving, and a valuation for
 * manually valued kinds. */
export function AccountSettings(props: { account: Account }) {
  // The detail stays open while commands change the account, so read it from
  // the latest snapshot instead of the object captured when it opened.
  const account = () =>
    shown().accounts.find((item) => item.id === props.account.id) ?? props.account;
  const groupName = signal("");
  const groupWindow = signal(false);
  const valuation = signal("");
  const valuationDate = signal(today());
  const notice = signal<string | null>(null);
  const primaryBalance = () =>
    account().balances.find((balance) => balance.currency === account().primaryCurrency);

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
    notice.set(ok ? t("overview.accountDetail.updated") : t("overview.accountDetail.error.updateFailed"));
  };

  const createGroup = () => {
    const name = groupName().trim();
    if (!name) {
      notice.set(t("overview.accountDetail.error.groupNameRequired"));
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
      // The new group takes the account at once.
      const made = shown().groups.find((group) => group.name === name);
      if (made) updateAccount({ group_id: made.id });
      groupWindow.set(false);
    } else {
      notice.set(t("overview.accountDetail.error.groupCreateFailed"));
    }
  };

  const saveValuation = () => {
    const minor = parseMinor(valuation(), primaryBalance()?.scale ?? account().primaryScale);
    if (minor === null || minor < 0) {
      notice.set(t("overview.accountDetail.error.invalidValuation"));
      return;
    }
    if (!validDate(valuationDate())) {
      notice.set(t("overview.common.error.invalidDate"));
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
          description: t("overview.defaults.valuation"),
        },
      }),
    );
    if (ok) {
      valuation.set("");
      notice.set(null);
    } else {
      notice.set(t("overview.accountDetail.error.valuationSaveFailed"));
    }
  };

  return (
    <View testID="account-detail" class="gap-5">
        <Card class="gap-0 p-0">
          <View
            role="button"
            testID="account-group-open"
            onPress={() => groupWindow.set(true)}
            class="flex-row items-center gap-3 px-5 py-4 active:opacity-70"
          >
            <Text class="flex-1 text-sm font-medium text-foreground">{t("overview.accountDetail.groupTitle")}</Text>
            <Text testID="account-group-current" class="text-sm text-muted-foreground">
              {shown().groups.find((group) => group.id === account().groupId)?.name ?? t("overview.accountDetail.noGroup")}
            </Text>
            <Icon size="sm" name="forward" color={token("muted-foreground")} />
          </View>
        {/* Inside the card, so its closed placeholder takes no gap in the page. */}
        <AppWindow
          testID="group-window"
          closeTestID="group-window-close"
          title={t("overview.accountDetail.pickGroup")}
          open={groupWindow()}
          onClose={() => groupWindow.set(false)}
          width={400}
          height={480}
          content={() => (
            <View class="gap-4 p-4">
              <View class="overflow-hidden rounded-(--radius) border border-border">
                <Each of={[{ id: "", name: t("overview.accountDetail.noGroup") }, ...shown().groups]} key={(group) => group.id || "none"}>
                  {(group) => (
                    <View
                      role="radio"
                      testID={`account-group-${group().id || "none"}`}
                      accessibilityState={{ checked: account().groupId === group().id }}
                      onPress={() => {
                        updateAccount({ group_id: group().id });
                        groupWindow.set(false);
                      }}
                      class="flex-row items-center gap-3 border-b border-border px-4 py-3 active:bg-muted"
                    >
                      <Text class="flex-1 text-sm text-foreground">{group().name}</Text>
                      <If when={account().groupId === group().id}>
                        <Icon size="sm" name="check" color={token("primary")} />
                      </If>
                    </View>
                  )}
                </Each>
              </View>
              <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">{t("overview.accountDetail.newGroup")}</Text>
                <View class="flex-row items-center gap-2">
                  <Input
                    testID="group-name"
                    value={groupName()}
                    placeholder={t("overview.accountDetail.groupNamePlaceholder")}
                    onChange={(event) => groupName.set(event.value)}
                    class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
                  />
                  <Button label={t("overview.accountDetail.createGroup")} testID="create-group" variant="ghost" onPress={createGroup} />
                </View>
              </View>
            </View>
          )}
        />
        </Card>

        <If when={(VALUED_KINDS.includes(account().kind) || account().subtype === "insurance") && !account().archived}>
          <Card class="gap-3">
            <Text class="text-base font-semibold text-foreground">{t(account().subtype === "insurance" ? "portfolio.cashValue" : "overview.accountDetail.valuationTitle")}</Text>
            <View class="flex-col gap-3 sm:flex-row">
              <View class="flex-1 gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">
                  {t("overview.accountDetail.valuationAmountLabel", {
                    currency: account().primaryCurrency,
                  })}
                </Text>
                <Input
                  testID="valuation-amount"
                  value={valuation()}
                  placeholder={t("overview.accountDetail.valuationPlaceholder")}
                  keyboardType="decimal-pad"
                  onChange={(event) => valuation.set(event.value)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
                />
              </View>
              <View class="flex-1 gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">{t("overview.common.date")}</Text>
                <Input
                  testID="valuation-date"
                  value={valuationDate()}
                  onChange={(event) => valuationDate.set(event.value)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
                />
              </View>
            </View>
            <Button label={t("overview.accountDetail.saveValuation")} testID="save-valuation" onPress={saveValuation} />
          </Card>
        </If>

        <If when={notice() !== null}>
          <Text testID="account-notice" class="text-xs text-muted-foreground">
            {notice() ?? ""}
          </Text>
        </If>
    </View>
  );
}

/** Hiding and archiving an account: last on its settings, in red, each
 * asked again before it happens. */
export function AccountDangerZone(props: { account: Account }) {
  const account = () => shown().accounts.find((item) => item.id === props.account.id) ?? props.account;
  const asking = signal<"hide" | "archive" | null>(null);
  const error = signal<string | null>(null);
  const hasBalance = () => account().balances.some((balance) => balance.amountMinor !== 0);
  const update = (body: { hidden?: boolean; archived?: boolean }) => {
    const ok = applyPayload({ type: "update_account", account_id: account().id, ...body });
    error.set(ok ? null : t("overview.accountDetail.error.updateFailed"));
  };
  const Row = (row: { testID: string; label: string; detail?: string; disabled?: boolean; onPress: () => void }) => (
    <View
      role="button"
      testID={row.testID}
      disabled={row.disabled}
      onPress={row.onPress}
      class="gap-0.5 border-t border-border px-5 py-3.5 active:opacity-70"
      classList={{ "opacity-50": row.disabled === true }}
    >
      <Text class="text-sm font-medium text-down">{row.label}</Text>
      <If when={row.detail}>
        <Text class="text-xs text-muted-foreground">{row.detail ?? ""}</Text>
      </If>
    </View>
  );
  return (
    <View class="gap-2">
      <Text class="px-1 text-xs font-medium text-down">{t("overview.accountDetail.danger")}</Text>
      <Card class="gap-0 overflow-hidden p-0">
        <View class="-mt-px">
          {Row({
            testID: "toggle-hidden",
            label: account().hidden ? t("overview.accountDetail.unhide") : t("overview.accountDetail.hide"),
            onPress: () => (account().hidden ? update({ hidden: false }) : asking.set("hide")),
          })}
          {Row({
            testID: "archive-account",
            label: account().archived ? t("overview.accountDetail.unarchive") : t("overview.accountDetail.archive"),
            // Says why it is greyed out; the confirmation explains the rest.
            detail: !account().archived && hasBalance() ? t("overview.accountDetail.archiveBlocked") : undefined,
            disabled: !account().archived && hasBalance(),
            onPress: () => (account().archived ? update({ archived: false }) : asking.set("archive")),
          })}
        </View>
      </Card>
      <If when={error()}>
        <Text class="text-xs text-down">{error() ?? ""}</Text>
      </If>
      <ConfirmDialog
        open={asking() !== null}
        title={t(asking() === "archive" ? "overview.accountDetail.archiveAsk" : "overview.accountDetail.hideAsk", { name: account().name })}
        message={t(asking() === "archive" ? "overview.accountDetail.archiveDetail" : "overview.accountDetail.hideDetail")}
        confirmLabel={t(asking() === "archive" ? "overview.accountDetail.archive" : "overview.accountDetail.hide")}
        onCancel={() => asking.set(null)}
        onConfirm={() => {
          const what = asking();
          asking.set(null);
          if (what === "archive") update({ archived: true });
          else if (what === "hide") update({ hidden: true });
        }}
      />
    </View>
  );
}

export function IdentityCard() {
  const identity = () => shown().identity;
  const needsBackup = () => identity().recoveryPhrase !== "";
  const deviceLabel = (device: { id: string; status: string }) =>
    device.status === "active" ? (device.id === identity().deviceId ? t("overview.identity.device.current") : t("overview.identity.device.online")) : t("overview.identity.device.replaced");

  return (
    <View testID="identity-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("overview.identity.title")}</Text>
          <Text testID="identity-user" class="text-xs text-muted-foreground">
            {t("overview.identity.user", { userId: identity().userId })}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {t("overview.identity.deviceSummary", {
              deviceId: identity().deviceId,
              deviceName: identity().deviceName,
            })}
          </Text>
        </View>

        <If when={needsBackup()}>
          <View class="gap-2 rounded-(--radius) border border-border bg-muted p-3">
            <Text class="text-sm font-medium text-foreground">{t("overview.identity.recoveryTitle")}</Text>
            <Text testID="recovery-phrase" class="text-sm leading-6 text-foreground">
              {identity().recoveryPhrase}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {t("overview.identity.recoveryDetail")}
            </Text>
            <Button
              testID="confirm-recovery"
              label={t("overview.identity.recoveryConfirm")}
              onPress={() => {
                recoveryMessage.set(confirmRecovery());
              }}
            />
          </View>
        </If>
        <If when={!needsBackup()}>
          <Text testID="recovery-confirmed" class="text-xs text-muted-foreground">
            {t("overview.identity.recoveryConfirmed")}
          </Text>
        </If>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("overview.identity.devices")}</Text>
        <Each of={identity().devices} key={(device) => device.id}>
          {(device) => (
            <View testID={`device-${device().id}`} class="gap-0.5 rounded-(--radius) border border-border px-3 py-2">
              <View class="flex-row items-center justify-between">
                <Text class="text-sm text-foreground">{device().name || device().id}</Text>
                <Text class="text-xs text-muted-foreground">{deviceLabel(device())}</Text>
              </View>
              <Text class="text-xs text-muted-foreground">{device().id}</Text>
              <If when={device().lastCommandAt !== ""}>
                <Text class="text-xs text-muted-foreground">
                  {t("overview.identity.lastSigned", { time: device().lastCommandAt })}
                </Text>
              </If>
              <If when={device().replacedAt !== ""}>
                <Text class="text-xs text-down">
                  {t("overview.identity.disabledAt", { time: device().replacedAt })}
                </Text>
              </If>
            </View>
          )}
        </Each>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("overview.identity.recentCommands")}</Text>
        <If when={shown().commands.length === 0}>
          <Text class="text-xs text-muted-foreground">{t("overview.identity.emptyCommands")}</Text>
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
          <Text class="text-sm font-medium text-foreground">{t("overview.identity.recoverTitle")}</Text>
          <Text class="text-xs text-muted-foreground">
            {t("overview.identity.recoverDetail")}
          </Text>
          <Input
            testID="recovery-input"
            value={recoveryCodeInput()}
            placeholder={t("overview.identity.recoveryPlaceholder")}
            onChange={(event) => recoveryCodeInput.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
          />
          <Button
            testID="recover-identity"
            label={t("overview.identity.recoverAction")}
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
  owner: "overview.role.owner",
  editor: "overview.role.editor",
  viewer: "overview.role.viewer",
  none: "overview.role.none",
};

function roleLabel(role: string): string {
  const key = ROLE_LABELS[role];
  return key ? t(key) : role;
}

function memberStatusLabel(status: string): string {
  if (status === "active") return t("overview.member.status.active");
  if (status === "revoked") return t("overview.member.status.revoked");
  return status;
}

function MemberRow(props: { member: AclMember }) {
  const member = () => props.member;
  return (
    <View testID={`member-${member().userId}`} class="gap-2 rounded-(--radius) border border-border px-3 py-2">
      <View class="flex-row items-center justify-between">
        <Text class="text-sm font-medium text-foreground">
          {t("overview.member.nameRole", {
            name: member().name || member().userId,
            role: roleLabel(member().role),
          })}
        </Text>
        <Text class="text-xs text-muted-foreground">{memberStatusLabel(member().status)}</Text>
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
                label={t("overview.member.switchTo", { role: roleLabel(member().role) })}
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
                label={t("overview.member.revokeDevice")}
                variant="quiet"
                onPress={() => {
                  aclMessage.set(revokeDevice(device().id) ?? t("overview.member.deviceRevoked"));
                }}
              />
            </If>
          </View>
        )}
      </Each>
      <If when={shown().acl.role === "owner" && member().role !== "owner" && member().status === "active"}>
        <Button
          testID={`member-revoke-${member().userId}`}
          label={t("overview.member.revokeMember")}
          variant="ghost"
          onPress={() => {
            aclMessage.set(revokeMember(member().userId) ?? t("overview.member.memberRevoked"));
          }}
        />
      </If>
    </View>
  );
}

export function PermissionsCard() {
  const acl = () => shown().acl;
  const owner = () => acl().role === "owner";
  const editors = () =>
    acl().members.filter((member) => member.role === "editor" && member.status === "active");

  return (
    <View testID="permissions-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("overview.permissions.title")}</Text>
          <Text testID="acl-role" class="text-sm text-foreground">
            {t("overview.permissions.currentRole", { role: roleLabel(acl().role) })}
          </Text>
          <Text testID="cipher-header" class="text-xs text-muted-foreground">
            {`AES-256-GCM · epoch ${acl().epoch} · key ${acl().keyId.slice(0, 12)}`}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {t("overview.permissions.aclHeader", { rev: acl().rev })}
          </Text>
        </View>

        <View class="h-px w-full bg-border" />
        <Each of={acl().members} key={(member) => member.userId}>
          {(member) => <MemberRow member={member()} />}
        </Each>

        <If when={owner()}>
          <View class="h-px w-full bg-border" />
          <View class="gap-2">
            <Text class="text-sm font-medium text-foreground">{t("overview.permissions.transferTitle")}</Text>
            <View class="flex-row gap-2">
              <Button
                testID="transfer-old-editor"
                label={t("overview.permissions.oldOwnerEditor")}
                variant={transferRole() === "editor" ? "primary" : "ghost"}
                onPress={() => transferRole.set("editor")}
              />
              <Button
                testID="transfer-old-viewer"
                label={t("overview.permissions.oldOwnerViewer")}
                variant={transferRole() === "viewer" ? "primary" : "ghost"}
                onPress={() => transferRole.set("viewer")}
              />
              <Button
                testID="transfer-old-leave"
                label={t("overview.permissions.oldOwnerLeave")}
                variant={transferRole() === "leave" ? "primary" : "ghost"}
                onPress={() => transferRole.set("leave")}
              />
            </View>
            <If when={editors().length === 0}>
              <Text class="text-xs text-muted-foreground">{t("overview.permissions.noEditors")}</Text>
            </If>
            <Each of={editors()} key={(member) => member.userId}>
              {(member) => (
                <Button
                  testID={`transfer-owner-${member().userId}`}
                  label={t("overview.permissions.transferTo", {
                    name: member().name || member().userId,
                  })}
                  variant="quiet"
                  onPress={() => {
                    const failure = transferOwner(member().userId, transferRole());
                    transferMessage.set(failure ?? t("overview.permissions.transferred"));
                  }}
                />
              )}
            </Each>
          </View>

          <View class="h-px w-full bg-border" />
          <View class="gap-2">
            <Text class="text-sm font-medium text-foreground">{t("overview.permissions.addLocalTitle")}</Text>
            <Text class="text-xs text-muted-foreground">
              {t("overview.permissions.addLocalDetail")}
            </Text>
            <Input
              testID="member-name"
              value={memberName()}
              placeholder={t("overview.permissions.memberNamePlaceholder")}
              onChange={(event) => memberName.set(event.value)}
              class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
            />
            <View class="flex-row gap-2">
              <Button
                testID="member-role-editor"
                label={t("overview.role.editor")}
                variant={memberRole() === "editor" ? "primary" : "ghost"}
                onPress={() => memberRole.set("editor")}
              />
              <Button
                testID="member-role-viewer"
                label={t("overview.role.viewer")}
                variant={memberRole() === "viewer" ? "primary" : "ghost"}
                onPress={() => memberRole.set("viewer")}
              />
            </View>
            <Button
              testID="add-member"
              label={t("overview.permissions.addMember")}
              disabled={memberName().trim() === ""}
              onPress={() => {
                const message = addLocalMember(memberName(), memberRole());
                aclMessage.set(message ?? t("overview.permissions.memberAdded"));
                if (message === null) memberName.set("");
              }}
            />
            <Button
              testID="rotate-epoch"
              label={t("overview.permissions.rotateEpoch")}
              variant="ghost"
              onPress={() => {
                aclMessage.set(rotateEpoch() ?? t("overview.permissions.epochRotated"));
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

export function BookCard() {
  const books = () => shown().books;
  return (
    <View testID="book-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("overview.book.title")}</Text>
        </View>
        <Each of={books()} key={(book) => book.id}>
          {(book) => (
            <View class="flex-row items-center justify-between gap-3">
              <View class="flex-1 gap-0.5">
                <Text testID={`book-title-${book().id}`} class="text-sm font-medium text-foreground">
                  {book().name}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {book().active
                    ? t("overview.book.roleActive", { role: roleLabel(book().role) })
                    : roleLabel(book().role)}
                </Text>
              </View>
              <If when={!book().active}>
                <Button
                  testID={`book-switch-${book().name}`}
                  label={t("overview.book.open")}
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
        <Text class="text-sm font-medium text-foreground">{t("overview.book.createTitle")}</Text>
        <Input
          testID="book-name"
          value={bookName()}
          placeholder={t("overview.book.namePlaceholder")}
          onChange={(event) => bookName.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          testID="book-create"
          label={t("overview.book.createAction")}
          disabled={bookName().trim() === ""}
          onPress={() => {
            const message = createBook(bookName());
            bookMessage.set(message ?? t("overview.book.created"));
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

export function CrossBookCard() {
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
          <Text class="text-base font-semibold text-foreground">{t("overview.crossBook.title")}</Text>
        </View>

        <Text class="text-xs font-medium text-muted-foreground">{t("overview.crossBook.fromAccount")}</Text>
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

        <Text class="text-xs font-medium text-muted-foreground">{t("overview.crossBook.toBook")}</Text>
        <If when={otherBooks().length === 0}>
          <Text class="text-xs text-muted-foreground">{t("overview.crossBook.noOtherBooks")}</Text>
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

        <Text class="text-xs font-medium text-muted-foreground">{t("overview.crossBook.toAccount")}</Text>
        <If when={crossToBook() !== "" && targetAccounts().length === 0}>
          <Text class="text-xs text-muted-foreground">
            {t("overview.crossBook.noMatchingAccounts")}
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
          placeholder={t("overview.common.amount")}
          onChange={(event) => crossAmount.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Input
          testID="cross-description"
          value={crossDescription()}
          placeholder={t("overview.crossBook.description")}
          onChange={(event) => crossDescription.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          testID="cross-submit"
          label={t("overview.crossBook.submit")}
          disabled={source() === undefined || crossToBook() === "" || crossToAccount() === ""}
          onPress={() => {
            const account = source();
            const amount = account ? parseMinor(crossAmount(), account.primaryScale) : null;
            if (!account || amount === null || amount <= 0) {
              crossMessage.set(t("overview.crossBook.error.invalidAmount"));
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
              description: crossDescription().trim() || t("overview.defaults.crossBook"),
            });
            crossMessage.set(message ?? t("overview.crossBook.recorded"));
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
          <Text class="text-sm font-medium text-down">{t("overview.crossBook.orphansTitle")}</Text>
          <Text class="text-xs text-muted-foreground">
            {t("overview.crossBook.orphansDetail")}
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
                  label={t("overview.crossBook.revokeOrphan")}
                  variant="ghost"
                  onPress={() => {
                    crossMessage.set(
                      repairCrossBookTransfer(orphan().transactionId) ?? t("overview.crossBook.orphanRevoked"),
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
  member_added: "overview.audit.action.memberAdded",
  member_role_changed: "overview.audit.action.memberRoleChanged",
  member_revoked: "overview.audit.action.memberRevoked",
  device_added: "overview.audit.action.deviceAdded",
  device_revoked: "overview.audit.action.deviceRevoked",
  invite_created: "overview.audit.action.inviteCreated",
  invite_revoked: "overview.audit.action.inviteRevoked",
  epoch_rotated: "overview.audit.action.epochRotated",
};

function auditActionLabel(action: string): string {
  const key = AUDIT_ACTION_LABELS[action];
  return key ? t(key) : action;
}

export function AuditCard() {
  return (
    <View testID="audit-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("overview.audit.title")}</Text>
        </View>
        <If when={shown().audit.length === 0}>
          <Text class="text-xs text-muted-foreground">{t("overview.audit.empty")}</Text>
        </If>
        <Each
          of={shown().audit.slice(0, 20)}
          key={(entry) => `${entry.rev}-${entry.action}-${entry.target}-${entry.actorDeviceId}`}
        >
          {(entry) => (
            <View class="gap-0.5">
              <Text testID={`audit-${entry().rev}-${entry().action}`} class="text-xs text-foreground">
                {t("overview.audit.entry", {
                  rev: entry().rev,
                  action: auditActionLabel(entry().action),
                })}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {`${entry().actorName || entry().actorUserId || t("overview.audit.system")}${
                  entry().target ? ` → ${entry().target}` : ""
                }${entry().detail ? ` · ${lt(entry().detail)}` : ""} · ${entry().at}`}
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
      return t("overview.sync.inviteKind.member");
    case "member-device":
      return t("overview.sync.inviteKind.memberDevice");
    case "device":
      return t("overview.sync.inviteKind.device");
    default:
      return t("overview.sync.inviteKind.default");
  }
}

export function SyncCard() {
  const status = () => syncStatus();
  const preview = () => invitePreview();
  const role = () => shown().acl.role;
  const owner = () => role() === "owner";
  const member = () => role() === "editor" || role() === "viewer";
  return (
    <View testID="sync-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("overview.sync.title")}</Text>
          <Text testID="sync-transport" class="text-xs text-muted-foreground">
            {t("overview.sync.transport", { transport: status()?.transport ?? "LAN TCP" })}
          </Text>
          <Text testID="sync-message" class="text-sm text-foreground">
            {syncMessage() ?? status()?.message ?? t("overview.sync.notStarted")}
          </Text>
        </View>

        <If when={status()?.running ?? false}>
          <View class="h-px w-full bg-border" />
          <Text testID="sync-invite-kind" class="text-sm font-medium text-foreground">
            {inviteKindLabel(status()?.inviteKind ?? "")}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {t("overview.sync.inviteDetail")}
          </Text>
          <View selectable>
            <Text testID="sync-invite-code" class="text-xs leading-5 text-foreground">
              {status()?.invite ?? ""}
            </Text>
          </View>
          <If when={(status()?.sas ?? "") !== ""}>
            <Text testID="sync-sas" class="text-sm font-medium text-foreground">
              {t("overview.sync.sas", { sas: status()?.sas ?? "" })}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {t("overview.sync.sasDetail")}
            </Text>
          </If>
          <Button
            testID="sync-revoke"
            label={t("overview.sync.revokeInvite")}
            variant="ghost"
            onPress={() => {
              const message = revokeSync();
              syncMessage.set(message);
            }}
          />
        </If>

        <If when={owner()}>
          <View class="h-px w-full bg-border" />
          <Text class="text-sm font-medium text-foreground">{t("overview.sync.inviteMemberTitle")}</Text>
          <View class="flex-row gap-2">
            <Button
              testID="sync-invite-role-editor"
              label={t("overview.role.editor")}
              variant={inviteRole() === "editor" ? "primary" : "ghost"}
              onPress={() => inviteRole.set("editor")}
            />
            <Button
              testID="sync-invite-role-viewer"
              label={t("overview.role.viewer")}
              variant={inviteRole() === "viewer" ? "primary" : "ghost"}
              onPress={() => inviteRole.set("viewer")}
            />
          </View>
          <Button
            testID="sync-invite-member"
            label={status()?.inviteKind === "member" ? t("overview.sync.regenerateMemberInvite") : t("overview.sync.generateMemberInvite")}
            onPress={() => {
              const message = inviteMemberSync(inviteRole());
              syncMessage.set(message);
            }}
          />
          <Button
            testID="sync-start"
            label={status()?.inviteKind === "device" ? t("overview.sync.regenerateDeviceInvite") : t("overview.sync.inviteOtherDevice")}
            variant="ghost"
            onPress={() => {
              const message = startSync();
              syncMessage.set(message);
            }}
          />
        </If>

        <If when={member()}>
          <View class="h-px w-full bg-border" />
          <Text class="text-sm font-medium text-foreground">{t("overview.sync.addMyDeviceTitle")}</Text>
          <Button
            testID="sync-start-member-device"
            label={status()?.inviteKind === "member-device" ? t("overview.sync.regenerateDeviceInvite") : t("overview.sync.generateDeviceInvite")}
            onPress={() => {
              const message = startMemberDeviceSync();
              syncMessage.set(message);
            }}
          />
        </If>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("overview.sync.joinTitle")}</Text>
        <Text class="text-xs text-muted-foreground">
          {t("overview.sync.joinDetail")}
        </Text>
        <Input
          testID="sync-invite-input"
          value={inviteInput()}
          placeholder={t("overview.sync.invitePlaceholder")}
          onChange={(event) => {
            inviteInput.set(event.value);
            invitePreview.set(null);
            syncMessage.set(null);
          }}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          testID="sync-preview"
          label={t("overview.sync.previewInvite")}
          disabled={inviteInput().trim() === ""}
          onPress={() => {
            const message = previewSync(inviteInput());
            syncMessage.set(message);
          }}
        />
        <If when={preview() !== null}>
          <View testID="sync-preview-info" class="gap-2 rounded-(--radius) border border-border px-3 py-2">
            <Text class="text-sm font-medium text-foreground">
              {t("overview.sync.previewHeader", {
                kind: inviteKindLabel(preview()?.kind ?? ""),
                role: roleLabel(preview()?.role ?? ""),
              })}
            </Text>
            <Text class="text-sm text-foreground">
              {t("overview.sync.bookName", { name: preview()?.bookName ?? "" })}
            </Text>
            <Text testID="sync-preview-sas" class="text-base font-semibold text-foreground">
              {t("overview.sync.sas", { sas: preview()?.sas ?? "" })}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {t("overview.sync.sasCheck")}
            </Text>
            <If when={!(preview()?.canJoin ?? false)}>
              <Text testID="sync-preview-message" class="text-xs text-down">
                {preview()?.message ?? ""}
              </Text>
            </If>
            <Button
              testID="sync-join"
              label={t("overview.sync.joinAction")}
              disabled={!(preview()?.canJoin ?? false)}
              onPress={() => {
                syncMessage.set(t("overview.sync.joining"));
                const message = joinSync(inviteInput());
                syncMessage.set(message ?? t("overview.sync.joined"));
                if (message === null) inviteInput.set("");
              }}
            />
          </View>
        </If>

        <If when={(status()?.peers.length ?? 0) > 0}>
          <View class="h-px w-full bg-border" />
          <Text class="text-sm font-medium text-foreground">{t("overview.sync.peersTitle")}</Text>
          <Each of={status()?.peers ?? []} key={(peer) => peer.deviceId}>
            {(peer) => (
              <View testID={`sync-peer-${peer().deviceId}`} class="gap-0.5">
                <Text class="text-sm text-foreground">
                  {peer().connected
                    ? t("overview.sync.peerConnected", {
                        name: peer().name || peer().deviceId,
                      })
                    : t("overview.sync.peerDisconnected", {
                        name: peer().name || peer().deviceId,
                      })}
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

export function RelayCard() {
  const relay = () => shown().relay;
  const provider = () => relayProviderDraft() ?? relay().provider;
  const url = () => relayUrlDraft() ?? relay().url;
  const shared = () => relay().bookMode === "shared";
  const message = () =>
    relayMessage() ?? relay().message ?? t("overview.relay.notConfigured");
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
          <Text class="text-base font-semibold text-foreground">{t("overview.relay.title")}</Text>
          <Text testID="relay-mode" class="text-xs text-muted-foreground">
            {shared()
              ? t("overview.relay.modeShared")
              : t("overview.relay.modePersonal")}
          </Text>
          <Text testID="relay-message" class="text-sm text-foreground">
            {message()}
          </Text>
        </View>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("overview.relay.provider")}</Text>
        <View class="flex-row gap-2">
          <Button
            testID="relay-provider-official"
            label={t("overview.relay.official")}
            variant={provider() === "official" ? "primary" : "ghost"}
            onPress={() => {
              relayProviderDraft.set("official");
              relayUrlDraft.set("");
            }}
          />
          <Button
            testID="relay-provider-self-hosted"
            label={t("overview.relay.selfHosted")}
            variant={provider() === "self-hosted" ? "primary" : "ghost"}
            onPress={() => {
              relayProviderDraft.set("self-hosted");
              relayUrlDraft.set("");
            }}
          />
          <Button
            testID="relay-provider-custom"
            label={t("overview.relay.custom")}
            variant={provider() === "custom" ? "primary" : "ghost"}
            onPress={() => relayProviderDraft.set("custom")}
          />
        </View>
        <Input
          testID="relay-url"
          value={url()}
          placeholder={t("overview.relay.urlPlaceholder")}
          onChange={(event) => relayUrlDraft.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />

        <View class="flex-row gap-2">
          <Button
            testID="relay-save"
            label={t("overview.relay.save")}
            variant="ghost"
            disabled={url().trim() === "" && provider() !== "official"}
            onPress={() => save(relay().enabled)}
          />
          <If when={!relay().enabled}>
            <Button
              testID="relay-enable"
              label={t("overview.relay.enable")}
              onPress={() => save(true)}
            />
          </If>
          <If when={relay().enabled}>
            <Button
              testID="relay-sync"
              label={t("overview.relay.syncNow")}
              onPress={() => {
                const failure = syncRelay();
                relayMessage.set(failure);
              }}
            />
            <Button
              testID="relay-disable"
              label={t("overview.relay.disable")}
              variant="ghost"
              onPress={() => save(false)}
            />
          </If>
        </View>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("overview.relay.privacyTitle")}</Text>
        <Text testID="relay-token" class="text-xs text-muted-foreground">
          {t("overview.relay.tokenNote", { token: relay().tokenMasked })}
        </Text>
        <Text testID="relay-quota" class="text-xs text-muted-foreground">
          {t("overview.relay.quotaNote", {
            usage: relayBytesText(relay().usageBytes),
            quota: relayBytesText(relay().quotaBytes),
            percent: quotaPercent(),
            days: relay().retentionDays,
            devices: relay().maxDevices,
          })}
        </Text>
        <If when={!shared() && relay().mailbox !== ""}>
          <Text testID="relay-mailbox" class="text-xs text-muted-foreground">
            {t("overview.relay.mailbox", {
              prefix: relay().mailbox.slice(0, 12),
              suffix: relay().mailbox.slice(-6),
            })}
          </Text>
        </If>
        <Text testID="relay-eye" class="text-xs text-muted-foreground">
          {shared()
            ? t("overview.relay.visibilityShared")
            : t("overview.relay.visibilityPersonal")}
        </Text>
      </Card>
    </View>
  );
}

/** An account's balance per currency, and whether it is an asset or a debt. */
export function AccountBalances(props: { account: Account }) {
  return (
    <Card class="gap-3">
          <Each of={props.account.balances} key={(balance) => balance.currency}>
            {(balance) => (
              <View class="flex-row items-center justify-between">
                <Text class="text-sm text-muted-foreground">{balance().currency}</Text>
                <Text
                  testID={`account-balance-${balance().currency}`}
                  class="text-xl font-semibold"
                  classList={{ "text-down": balance().amountMinor < 0, "text-foreground": balance().amountMinor >= 0 }}
                >
                  {money(balance().amountMinor, balance().scale, balance().currency)}
                </Text>
              </View>
            )}
          </Each>
        </Card>
  );
}
