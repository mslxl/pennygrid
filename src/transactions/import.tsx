// The import screen. The file is parsed into an in-memory batch: where every
// account and category goes is decided first, and rows can be skipped one by
// one. Nothing is written until both confirmations (`importReview.tsx`) are
// given; the commit is then a sequence of signed chunks. Opening balances come
// from the source ending balance the user enters; a mismatch is reported
// instead of silently balanced.

import { Picker, signal, Text, View } from "nsh";
import type { JSX } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { errorText, lt } from "../i18n/runtime";
import type { ImportAccount, ImportCategory, ImportPreview, ImportReport, ImportReview, ImportTemplate } from "wealth-native";
import {
  canWrite,
  cancelQianjiImport,
  commitImport,
  importApplyTemplate,
  importMapCategory,
  importRows,
  importSaveTemplate,
  importSelectBook,
  importSetAccount,
  importSetAmountMode,
  importSetMapping,
  importSetRow,
  importTemplates,
  money,
  previewQianjiImport,
  reviewImport,
  type ImportAccountTarget,
  shown,
  today,
  validDate,
} from "../data/state";
import { ACCOUNT_TYPE_SECTIONS, accountType, typeName } from "../accounts/accountTypes";
import { accountLabel, NO_ACCOUNT } from "../accounts/noAccount";
import { allCurrencyCodes, categoryLabel, currencyName, OptionPicker } from "../ui/pickers";
import { MAX_IMPORT_BYTES, readImportFile } from "./importFile";
import { loadImportRates } from "./importRates";
import { ImportConfirmation, importCategoryTarget, type ReviewStep } from "./importReview";
import { Button, Card, Chip, SectionLabel } from "../ui/ui";

const preview = signal<ImportPreview | null>(null);
const report = signal<ImportReport | null>(null);
const fileName = signal("");
/** The picked file, kept to read it again for another book. */
let picked: Uint8Array | null = null;
const review = signal<ImportReview | null>(null);
const reviewStep = signal<ReviewStep | null>(null);
/** What the review was made with; the commit takes the same. */
let reviewed: readonly [string, string, string, string] | null = null;
/** Percent written of a confirmed import. */
const progress = signal<number | null>(null);
const ratesBusy = signal(false);
/** The rates and prices already asked for, found or not. */
const triedRates = new Set<string>();
/** The account or category opened to change where it goes. */
const editing = signal("");
const mappingJson = signal("{}");
const amountMode = signal("net");
const templates = signal<ImportTemplate[]>(importTemplates());
const templateName = signal("");
const templateMessage = signal<string | null>(null);
const targetBookId = signal("");
const sourceBookId = signal("");
const message = signal<string | null>(null);
const busy = signal(false);
const rowOffset = signal(0);
const cutoffOn = signal(today());
const differenceMode = signal("suspense");
const balances = signal<Record<string, string>>({});
const PAGE = 50;

function cleanError(reason: unknown): string {
  return errorText(reason);
}

/** A preview row's category in the app's language. The ledger sends a category's
 * stored name, or a label of its own such as "new: …". */
function rowCategory(label: string): string {
  const category = preview()?.availableCategories.find((item) => item.name === label);
  return category ? categoryLabel(category) : lt(label);
}

function statusLabel(status: string): string {
  switch (status) {
    case "ready":
      return t("import.status.ready");
    case "warning":
      return t("import.status.warning");
    case "duplicate":
      return t("import.status.duplicate");
    case "skipped":
      return t("import.status.skipped");
    case "error":
      return t("import.status.error");
    default:
      return status;
  }
}

function mappingLabel(field: string, format: string): string {
  return t(`import.mapping.${format === "broker" ? "broker" : "qianji"}.${field}`);
}

function statusColor(status: string): string {
  if (status === "error") return "text-down";
  if (status === "warning" || status === "duplicate" || status === "skipped") {
    return "text-muted-foreground";
  }
  return "text-up";
}

function downloadError(reason: unknown) {
  message.set(cleanError(reason));
}

function mappingText(next: ImportPreview): string {
  const fields: Record<string, string> = {};
  for (const item of next.mapping) {
    if (item.header) fields[item.field] = item.header;
  }
  return JSON.stringify(fields);
}

async function pickFile() {
  try {
    const [file] = await Picker.pickFiles({
      filters: [
        { name: t("import.pick.filterName"), extensions: ["json", "csv", "xlsx", "txt"] },
      ],
      maxSize: MAX_IMPORT_BYTES,
    });
    if (!file) return;
    if (file.status === "tooLarge") {
      message.set(t("import.error.tooLarge"));
      return;
    }
    if (!file.file) return;
    busy.set(true);
    picked = await readImportFile(file.file, file.name);
    fileName.set(file.name);
    mappingJson.set("{}");
    amountMode.set("net");
    sourceBookId.set("");
    templateMessage.set(null);
    report.set(null);
    preview.set(null);
    message.set(null);
    rowOffset.set(0);
    balances.set({});
    editing.set("");
    await loadPreview(picked, file.name);
  } catch (reason) {
    downloadError(reason);
  } finally {
    busy.set(false);
  }
}

async function loadPreview(content: Uint8Array, name: string) {
  busy.set(true);
  try {
    const next = previewQianjiImport(
      name,
      content,
      mappingJson(),
      amountMode(),
      targetBookId() || shown().bookId,
      sourceBookId(),
    );
    triedRates.clear();
    refresh(next);
    mappingJson.set(mappingText(next));
    amountMode.set(next.amountMode);
    targetBookId.set(next.bookId);
    sourceBookId.set(next.sourceBookId);
    rowOffset.set(0);
    message.set(null);
  } catch (reason) {
    preview.set(null);
    downloadError(reason);
  } finally {
    busy.set(false);
  }
}

function cycleMapping(field: string, current: string) {
  const currentPreview = preview();
  if (!currentPreview) return;
  const headers = ["", ...currentPreview.headers];
  const index = Math.max(0, headers.indexOf(current));
  const next = headers[(index + 1) % headers.length];
  try {
    const updated = importSetMapping(currentPreview.batchId, field, next);
    mappingJson.set(mappingText(updated));
    amountMode.set(updated.amountMode);
    refresh(updated);
  } catch (reason) {
    downloadError(reason);
  }
}

function chooseAmountMode(mode: string) {
  const currentPreview = preview();
  if (!currentPreview) return;
  try {
    const updated = importSetAmountMode(currentPreview.batchId, mode);
    mappingJson.set(mappingText(updated));
    amountMode.set(updated.amountMode);
    refresh(updated);
  } catch (reason) {
    downloadError(reason);
  }
}

function applyTemplate(templateId: string) {
  const currentPreview = preview();
  if (!currentPreview) return;
  try {
    const updated = importApplyTemplate(currentPreview.batchId, templateId);
    mappingJson.set(mappingText(updated));
    amountMode.set(updated.amountMode);
    refresh(updated);
    templateMessage.set(t("import.mapping.applied"));
  } catch (reason) {
    downloadError(reason);
  }
}

function saveTemplate() {
  const currentPreview = preview();
  if (!currentPreview) return;
  if (templateName().trim() === "") {
    templateMessage.set(t("import.mapping.nameRequired"));
    return;
  }
  try {
    importSaveTemplate(currentPreview.batchId, templateName().trim());
    templates.set(importTemplates());
    templateName.set("");
    templateMessage.set(t("import.mapping.saved"));
  } catch (reason) {
    downloadError(reason);
  }
}

function refresh(next: ImportPreview) {
  preview.set(next);
  rowOffset.set(next.rowOffset);
  message.set(null);
  void fillRates();
}

/** Fetches the rates and prices the preview lacks, then works it out again. */
async function fillRates() {
  const current = preview();
  if (!current || ratesBusy() || current.missingRates.every((need) => triedRates.has(need.code))) return;
  ratesBusy.set(true);
  try {
    const next = await loadImportRates(current, triedRates);
    // Another file may have been picked meanwhile.
    if (next && preview()?.batchId === next.batchId) preview.set(next);
  } catch (reason) {
    downloadError(reason);
  } finally {
    ratesBusy.set(false);
  }
  void fillRates();
}

function retryRates() {
  triedRates.clear();
  void fillRates();
}

function setAccount(sourceId: string, target: ImportAccountTarget) {
  const current = preview();
  if (!current) return;
  try {
    refresh(importSetAccount(current.batchId, sourceId, target));
  } catch (reason) {
    downloadError(reason);
  }
}

function mapCategory(category: ImportCategory, targetCategoryId: string) {
  const current = preview();
  if (!current) return;
  try {
    refresh(importMapCategory(current.batchId, category, targetCategoryId));
  } catch (reason) {
    downloadError(reason);
  }
}

function toggleRow(rowNumber: number, included: boolean) {
  const current = preview();
  if (!current) return;
  try {
    refresh(importSetRow(current.batchId, rowNumber, included));
  } catch (reason) {
    downloadError(reason);
  }
}

function page(offset: number) {
  const current = preview();
  if (!current) return;
  try {
    const next = importRows(current.batchId, offset, PAGE);
    preview.set(next);
    rowOffset.set(next.rowOffset);
  } catch (reason) {
    downloadError(reason);
  }
}

function chooseTargetBook(bookId: string) {
  targetBookId.set(bookId);
  if (picked) void loadPreview(picked, fileName());
}

function chooseSourceBook(bookId: string) {
  const current = preview();
  if (!current) return;
  try {
    sourceBookId.set(bookId);
    refresh(importSelectBook(current.batchId, bookId));
  } catch (reason) {
    downloadError(reason);
  }
}

function balanceKey(sourceId: string, currency: string): string {
  return `${sourceId}|${currency}`;
}

function setBalance(key: string, value: string) {
  const next = { ...balances() };
  if (value.trim() === "") {
    delete next[key];
  } else {
    next[key] = value;
  }
  balances.set(next);
}

/** Shows what would be written, for the first of the two confirmations. */
function startReview() {
  const current = preview();
  if (!current) return;
  if (!canWrite()) {
    message.set(t("import.error.readOnly"));
    return;
  }
  if (!current.canCommit) {
    message.set(t("import.error.unresolvedRows"));
    return;
  }
  if (!validDate(cutoffOn())) {
    message.set(t("import.error.badCutoff"));
    return;
  }
  const input: Record<string, string> = {};
  for (const [key, value] of Object.entries(balances())) {
    if (value.trim() !== "") input[key] = value.trim();
  }
  try {
    reviewed = [current.batchId, JSON.stringify(input), cutoffOn(), differenceMode()];
    review.set(reviewImport(...reviewed));
    message.set(null);
    reviewStep.set("accounts");
  } catch (reason) {
    downloadError(reason);
  }
}

/** Both confirmations are given. */
async function commit() {
  const confirmed = review();
  if (!confirmed || !reviewed) return;
  busy.set(true);
  try {
    report.set(await commitImport(...reviewed, confirmed.digest, (done, total) => progress.set(Math.floor((done / Math.max(1, total)) * 100))));
    preview.set(null);
    message.set(null);
  } catch (reason) {
    downloadError(reason);
  } finally {
    reviewStep.set(null);
    progress.set(null);
    busy.set(false);
  }
}

function reset() {
  const current = preview();
  if (current) {
    try {
      cancelQianjiImport(current.batchId);
    } catch {
      // The batch may already have been committed.
    }
  }
  preview.set(null);
  report.set(null);
  fileName.set("");
  picked = null;
  review.set(null);
  editing.set("");
  mappingJson.set("{}");
  amountMode.set("net");
  balances.set({});
  message.set(null);
  rowOffset.set(0);
}

function ReportView(props: { report: ImportReport }) {
  return (
    <Card testID="import-report" class="gap-3">
      <View class="gap-1">
        <Text class="text-lg font-semibold text-foreground">{t("import.report.title")}</Text>
        <Text testID="import-report-message" class="text-sm text-muted-foreground">
          {lt(props.report.message)}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {`${props.report.fileName} → ${props.report.bookName}`}
        </Text>
      </View>
      <View class="flex-row flex-wrap gap-4">
        <View class="gap-1">
          <Text class="text-xs text-muted-foreground">{t("import.report.imported")}</Text>
          <Text testID="import-report-imported" class="text-base font-semibold text-foreground">
            {String(props.report.importedRows)}
          </Text>
        </View>
        <View class="gap-1">
          <Text class="text-xs text-muted-foreground">{t("import.report.skipped")}</Text>
          <Text class="text-base font-semibold text-foreground">{String(props.report.skippedRows)}</Text>
        </View>
        <View class="gap-1">
          <Text class="text-xs text-muted-foreground">{t("import.report.duplicate")}</Text>
          <Text class="text-base font-semibold text-foreground">{String(props.report.duplicateRows)}</Text>
        </View>
        <View class="gap-1">
          <Text class="text-xs text-muted-foreground">{t("import.report.candidate")}</Text>
          <Text testID="import-report-candidates" class="text-base font-semibold text-foreground">
            {String(props.report.candidateRows)}
          </Text>
        </View>
        <View class="gap-1">
          <Text class="text-xs text-muted-foreground">{t("import.report.pending")}</Text>
          <Text class="text-base font-semibold text-foreground">{String(props.report.pendingRows)}</Text>
        </View>
        <View class="gap-1">
          <Text class="text-xs text-muted-foreground">{t("import.report.failed")}</Text>
          <Text class="text-base font-semibold text-foreground">{String(props.report.failedRows)}</Text>
        </View>
      </View>
      <If when={props.report.reconcile.length > 0}>
        <View class="gap-2">
          <SectionLabel>{t("import.report.reconcile")}</SectionLabel>
          <Each of={props.report.reconcile} key={(item) => `${item.accountName}-${item.currency}`}>
            {(item) => (
              <View class="gap-0.5 rounded-(--radius) border border-border px-3 py-2">
                <Text class="text-sm font-medium text-foreground">
                  {`${item().accountName} · ${item().currency}`}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {t("import.report.reconcileLine", {
                    opening: money(item().openingMinor, item().scale, item().currency),
                    flow: money(item().importedFlowMinor, item().scale, item().currency),
                    sourceEnd: money(item().sourceEndMinor, item().scale, item().currency),
                  })}
                </Text>
                <Text
                  class="text-xs"
                  classList={{
                    "text-down": item().status === "difference",
                    "text-muted-foreground": item().status !== "difference",
                  }}
                >
                  {item().status === "matched"
                    ? t("import.report.matched")
                    : item().status === "unreconciled"
                      ? t("import.report.unreconciled")
                      : t("import.report.difference", {
                          amount: money(item().differenceMinor, item().scale, item().currency),
                        })}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={props.report.issues.length > 0}>
        <View class="gap-1.5">
          <SectionLabel>{t("import.report.issues")}</SectionLabel>
          <Each of={props.report.issues.slice(0, 12)} key={(issue) => `${issue.rowNumber}-${issue.level}-${issue.message}`}>
            {(issue) => (
              <Text class="text-xs text-muted-foreground">
                {t("import.report.issue", { row: issue().rowNumber, message: lt(issue().message) })}
              </Text>
            )}
          </Each>
        </View>
      </If>
      <Button
        label={t("import.report.again")}
        variant="ghost"
        testID="import-again"
        onPress={reset}
      />
    </Card>
  );
}

const list = (items: string[]) => items.join(t("import.mapping.listSeparator"));

/** Whether rates and prices are being fetched, or some could not be. */
function RatesNotice() {
  const missing = () => (preview()?.missingRates ?? []).map((need) => need.code.split(":")[1]);
  return (
    <If when={ratesBusy() || missing().length > 0}>
      <Card class="flex-row items-center justify-between gap-3">
        <Text testID="import-rates" class="min-w-0 flex-1 text-xs text-muted-foreground">
          {ratesBusy() ? t("import.rates.loading") : t("import.rates.missing", { codes: list(missing()) })}
        </Text>
        <If when={!ratesBusy()}>
          <Button label={t("import.rates.retry")} variant="ghost" testID="import-rates-retry" onPress={retryRates} />
        </If>
      </Card>
    </If>
  );
}

/** One row of a list that opens in place to be changed. */
function MappingRow(props: { id: string; title: string; detail: string; target: string; fixed?: boolean; children: JSX.Element }) {
  const open = () => editing() === props.id;
  return (
    <View class="border-b border-border last:border-b-0">
      <View
        role="button"
        testID={props.id}
        disabled={props.fixed}
        accessibilityState={{ expanded: open() }}
        onPress={() => editing.set(open() ? "" : props.id)}
        class="flex-row items-center gap-3 py-2.5 active:opacity-70"
      >
        <View class="min-w-0 flex-1 gap-0.5">
          <Text class="text-sm font-medium text-foreground">{props.title}</Text>
          <Text class="text-xs text-muted-foreground">{props.detail}</Text>
        </View>
        <Text testID={`${props.id}-target`} class="max-w-56 text-right text-sm text-foreground">{props.target}</Text>
        <If when={!props.fixed}>
          <Text class="text-sm text-muted-foreground">{open() ? "⌃" : "›"}</Text>
        </If>
      </View>
      <If when={open()}>
        <View class="gap-3 pb-3">{props.children}</View>
      </If>
    </View>
  );
}

function Field(props: { label: string; children: JSX.Element }) {
  return (
    <View class="min-w-40 flex-1 gap-1">
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      {props.children}
    </View>
  );
}

const INPUT = "rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground";
const COINS = ["USDT", "BTC", "ETH", "USDC", "SOL", "BNB", "XRP", "DOGE", "LTC", "ETC"];

/** Where one source account goes: a new account and what it is, one of the
 * book's, or the same as another source account. */
function AccountEditor(props: { account: ImportAccount; preview: ImportPreview }) {
  const account = () => props.account;
  const id = () => `import-account-${account().sourceId}`;
  const set = (target: ImportAccountTarget) => setAccount(account().sourceId, target);
  // Another account can be merged into while it does not follow a third.
  const others = () => props.preview.accounts.filter(
    (item) => item.sourceId !== account().sourceId && item.sourceId !== NO_ACCOUNT && item.mode !== "merge",
  );
  const types = () => ACCOUNT_TYPE_SECTIONS.flatMap((section) => section.types).map((type) => ({ id: type.id, label: typeName(type.id) }));
  const name = signal(account().name);
  const rename = () => {
    if (name().trim() !== account().name) set({ mode: "new", name: name().trim() });
  };
  return (
    <>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label={t("import.account.createNew")}
          selected={account().mode === "new"}
          testID={`${id()}-new`}
          onPress={() => set({ mode: "new", target: "" })}
        />
        <Chip
          label={accountLabel(NO_ACCOUNT, "")}
          selected={account().target === NO_ACCOUNT}
          testID={`${id()}-none`}
          onPress={() => set({ mode: "existing", target: NO_ACCOUNT, coin: "" })}
        />
        <OptionPicker
          testID={`${id()}-existing`}
          label={t("import.account.existing")}
          selected={account().mode === "existing"}
          value={account().mode === "existing" ? account().target : ""}
          options={props.preview.availableAccounts.map((option) => ({ id: option.id, label: `${option.name} · ${option.currency}` }))}
          onPick={(target) => set({ mode: "existing", target })}
        />
        <OptionPicker
          testID={`${id()}-merge`}
          label={t("import.account.merge")}
          selected={account().mode === "merge"}
          value={account().mode === "merge" ? account().target : ""}
          options={others().map((item) => ({ id: item.sourceId, label: item.label }))}
          onPick={(target) => set({ mode: "merge", target })}
        />
      </View>
      <View class="flex-row flex-wrap gap-3">
        <If when={account().mode === "new"}>
          <Field label={t("import.account.name")}>
            <Input
              testID={`${id()}-name`}
              value={name()}
              onChange={(event) => name.set(event.value)}
              onBlur={rename}
              onSubmit={rename}
              class={INPUT}
            />
          </Field>
          <Field label={t("import.account.type")}>
            <OptionPicker
              testID={`${id()}-type`}
              label={typeName(account().subtype)}
              value={account().subtype}
              options={types()}
              onPick={(subtype) => set({ subtype, kind: accountType(subtype)?.kind ?? "other" })}
            />
          </Field>
        </If>
        <Field label={t("import.account.currency")}>
          <OptionPicker
            testID={`${id()}-currency`}
            label={account().currency}
            value={account().currency}
            options={allCurrencyCodes().map((code) => ({ id: code, label: `${code} · ${currencyName(code)}` }))}
            onPick={(currency) => set({ currency })}
          />
        </Field>
        <Field label={t("import.account.coin")}>
          <OptionPicker
            testID={`${id()}-coin`}
            label={account().coin || t("import.account.noCoin")}
            value={account().coin}
            options={[{ id: "", label: t("import.account.noCoin") }, ...COINS.map((code) => ({ id: code, label: code }))]}
            onPick={(coin) => set(coin && account().mode === "new" ? { coin, kind: "investment", subtype: "crypto" } : { coin })}
          />
        </Field>
      </View>
      <If when={account().coin !== ""}>
        <Text class="text-xs text-muted-foreground">{t("import.account.coinHint", { coin: account().coin })}</Text>
      </If>
    </>
  );
}

function AccountMapping(props: { preview: ImportPreview }) {
  const target = (account: ImportAccount) => {
    const name = accountLabel(account.accountId, account.accountName);
    const own = account.coin ? `${name} · ${account.coin}` : name;
    return account.createNew ? t("import.account.willCreate", { name: own }) : own;
  };
  const detail = (account: ImportAccount) =>
    [
      t("import.account.line", { count: account.rows, from: account.firstOn, to: account.lastOn, currency: account.currency }),
      account.hint ? t(`import.account.hint.${account.hint}`) : "",
    ].filter(Boolean).join(" · ");
  return (
    <Card testID="import-accounts" class="gap-1">
      <SectionLabel>{t("import.account.section")}</SectionLabel>
      <Text class="pb-1 text-xs text-muted-foreground">{t("import.account.intro")}</Text>
      <Each of={props.preview.accounts} key={(account) => account.sourceId}>
        {(account) => (
          <MappingRow
            id={`import-account-${account().sourceId}`}
            title={accountLabel(account().sourceId, account().label)}
            detail={detail(account())}
            target={target(account())}
          >
            <AccountEditor account={account()} preview={props.preview} />
          </MappingRow>
        )}
      </Each>
    </Card>
  );
}

function CategoryMapping(props: { preview: ImportPreview }) {
  const options = (kind: string) => {
    const all = props.preview.availableCategories.filter((option) => option.kind === kind);
    return all.map((option) => ({ id: option.id, label: categoryLabel(option) }));
  };
  const target = (category: ImportCategory) => {
    const name = importCategoryTarget(category);
    return category.createNew ? t("import.account.willCreate", { name }) : name;
  };
  return (
    <If when={props.preview.categories.length > 0}>
      <Card testID="import-categories" class="gap-1">
        <SectionLabel>{t("import.category.section")}</SectionLabel>
        <Each of={props.preview.categories} key={(category) => `${category.kind}|${category.parent}|${category.name}`}>
          {(category) => {
            const id = () => `import-category-${category().kind}-${[category().parent, category().name].filter(Boolean).join("/")}`;
            return (
              <View classList={{ "pl-5": category().parent !== "" }}>
                <MappingRow
                  id={id()}
                  title={category().name}
                  detail={t(`import.category.${category().kind}Line`, { count: category().rows })}
                  target={target(category())}
                >
                  <View class="flex-row flex-wrap gap-1.5">
                    <Chip
                      label={t("import.category.createNew")}
                      selected={category().createNew}
                      testID={`${id()}-new`}
                      onPress={() => mapCategory(category(), "")}
                    />
                    <OptionPicker
                      testID={`${id()}-existing`}
                      label={t("import.category.existing")}
                      selected={!category().createNew}
                      value={category().mappedCategoryId}
                      options={options(category().kind)}
                      onPick={(picked) => mapCategory(category(), picked)}
                    />
                  </View>
                </MappingRow>
              </View>
            );
          }}
        </Each>
      </Card>
    </If>
  );
}

export function Import() {
  const books = () => shown().books;
  const current = () => preview();
  const rows = () => current()?.rows ?? [];
  const balancesToShow = () => current()?.balances ?? [];

  return (
    <View testID="import-scroll" class="gap-5">
      <If when={message() !== null}>
        <Card class="gap-1">
          <Text testID="import-error" class="text-sm text-down">{message() ?? ""}</Text>
        </Card>
      </If>

      <If when={report() !== null} else={
        <View class="gap-5">
          <Card class="gap-3">
            <SectionLabel>{t("import.targetBook.section")}</SectionLabel>
            <View class="flex-row flex-wrap gap-2">
              <Each of={books()} key={(book) => book.id}>
                {(book) => (
                  <Chip
                    label={
                      book().active
                        ? t("import.targetBook.currentChip", { name: book().name })
                        : book().name
                    }
                    selected={(targetBookId() || shown().bookId) === book().id}
                    testID={`import-target-${book().id}`}
                    onPress={() => chooseTargetBook(book().id)}
                  />
                )}
              </Each>
            </View>
            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                label={busy() ? t("import.pick.reading") : t("import.pick.choose")}
                testID="import-pick"
                disabled={busy()}
                onPress={() => void pickFile()}
              />
              <If when={fileName() !== ""}>
                <Text testID="import-file" class="text-xs text-muted-foreground">
                  {fileName()}
                </Text>
              </If>
            </View>
          </Card>

          <If when={current() !== null}>
            <View class="gap-3">
              <Card class="gap-3">
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <View class="gap-1">
                    <Text class="text-base font-semibold text-foreground">{t("import.preview.title")}</Text>
                    <Text testID="import-summary" class="text-xs text-muted-foreground">
                      {lt(current()?.message ?? "")}
                    </Text>
                    <Text testID="import-format" class="text-xs text-muted-foreground">
                      {(current()?.headers.length ?? 0) > 0
                        ? t("import.preview.formatWithColumns", {
                            format: (current()?.format ?? "").toUpperCase(),
                            count: current()?.headers.length ?? 0,
                          })
                        : (current()?.format ?? "").toUpperCase()}
                    </Text>
                  </View>
                  <Button
                    label={t("import.preview.commit")}
                    testID="import-commit"
                    disabled={busy() || ratesBusy() || !(current()?.canCommit ?? false)}
                    onPress={startReview}
                  />
                </View>
                <If when={(current()?.sourceBooks.length ?? 0) > 1}>
                  <View class="gap-1.5">
                    <SectionLabel>{t("import.sourceBook.section")}</SectionLabel>
                    <View class="flex-row flex-wrap gap-2">
                      <Each of={current()?.sourceBooks ?? []} key={(book) => book.id}>
                        {(book) => (
                          <Chip
                            label={t("import.sourceBook.chip", {
                              name: book().name,
                              count: book().rows,
                            })}
                            selected={current()?.sourceBookId === book().id}
                            testID={`import-source-${book().id}`}
                            onPress={() => chooseSourceBook(book().id)}
                          />
                        )}
                      </Each>
                    </View>
                  </View>
                </If>
              </Card>

              <If when={["csv", "xlsx", "broker"].includes(current()?.format ?? "")}>
                <Card class="gap-3">
                  <View class="flex-row flex-wrap items-center justify-between gap-2">
                    <SectionLabel>{t("import.mapping.section")}</SectionLabel>
                    <Text class="text-xs text-muted-foreground">
                      {t("import.mapping.columns", { count: current()?.headers.length ?? 0 })}
                    </Text>
                  </View>
                  <If when={current()?.format !== "broker"}>
                    <View class="flex-row flex-wrap gap-1.5">
                      <Chip
                        label={t("import.mapping.amountNet")}
                        selected={amountMode() === "net"}
                        testID="import-amount-net"
                        onPress={() => chooseAmountMode("net")}
                      />
                      <Chip
                        label={t("import.mapping.amountGross")}
                        selected={amountMode() === "gross"}
                        testID="import-amount-gross"
                        onPress={() => chooseAmountMode("gross")}
                      />
                    </View>
                  </If>
                  <If when={(current()?.unknownColumns.length ?? 0) > 0}>
                    <Text testID="import-unknown" class="text-xs text-down">
                      {t("import.mapping.unknownColumns", {
                        columns: (current()?.unknownColumns ?? []).join(
                          t("import.mapping.listSeparator"),
                        ),
                      })}
                    </Text>
                  </If>
                  <Each of={current()?.mapping ?? []} key={(item) => item.field}>
                    {(item) => (
                      <View class="flex-row items-center justify-between gap-2">
                        <Text class="text-xs text-foreground">
                          {`${mappingLabel(item().field, current()?.format ?? "")}${item().required ? " *" : ""}`}
                        </Text>
                        <Button
                          label={item().header || t("import.mapping.skip")}
                          variant="quiet"
                          testID={`import-map-${item().field}`}
                          onPress={() => cycleMapping(item().field, item().header)}
                        />
                      </View>
                    )}
                  </Each>
                  <If when={templates().length > 0}>
                    <View class="gap-1.5">
                      <SectionLabel>{t("import.mapping.templates")}</SectionLabel>
                      <View class="flex-row flex-wrap gap-1.5">
                        <Each of={templates()} key={(template) => template.id}>
                          {(template) => (
                            <Chip
                              label={t("import.mapping.templateChip", {
                                name: template().name,
                                format: template().format,
                              })}
                              selected={false}
                              testID={`import-template-${template().id}`}
                              onPress={() => applyTemplate(template().id)}
                            />
                          )}
                        </Each>
                      </View>
                    </View>
                  </If>
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Input
                      testID="import-template-name"
                      value={templateName()}
                      placeholder={t("import.mapping.templateName")}
                      onChange={(event) => templateName.set(event.value)}
                      class="w-40 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                    />
                    <Button
                      label={t("import.mapping.saveTemplate")}
                      variant="ghost"
                      testID="import-template-save"
                      disabled={busy()}
                      onPress={saveTemplate}
                    />
                  </View>
                  <If when={templateMessage() !== null}>
                    <Text testID="import-template-message" class="text-xs text-muted-foreground">
                      {templateMessage() ?? ""}
                    </Text>
                  </If>
                </Card>
              </If>

              <RatesNotice />
              <AccountMapping preview={current() as ImportPreview} />
              <CategoryMapping preview={current() as ImportPreview} />

              <Card class="gap-3">
                <SectionLabel>{t("import.reconcile.section")}</SectionLabel>
                <Each of={balancesToShow()} key={(balance) => balanceKey(balance.sourceId, balance.currency)}>
                  {(balance) => {
                    const key = balanceKey(balance().sourceId, balance().currency);
                    return (
                      <View class="flex-row items-center gap-3">
                        <View class="flex-1 gap-0.5">
                          <Text class="text-sm text-foreground">
                            {`${accountLabel(balance().sourceId, balance().accountLabel)} · ${balance().currency}`}
                          </Text>
                          <Text class="text-xs text-muted-foreground">
                            {t("import.reconcile.current", {
                              amount: balance().coin
                                ? `${balance().currentMinor / 1e8} ${balance().currency}`
                                : money(balance().currentMinor, balance().scale, balance().currency),
                            })}
                          </Text>
                        </View>
                        <Input
                          testID={`import-balance-${balance().sourceId}-${balance().currency}`}
                          value={balances()[key] ?? ""}
                          placeholder={t(balance().coin ? "import.reconcile.quantity" : "import.reconcile.placeholder")}
                          keyboardType="decimal-pad"
                          onChange={(event) => setBalance(key, event.value)}
                          class="w-40 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                        />
                      </View>
                    );
                  }}
                </Each>
                <View class="flex-row flex-wrap items-end gap-3">
                  <View class="flex-1 gap-1.5">
                    <Text class="text-xs text-muted-foreground">{t("import.reconcile.cutoff")}</Text>
                    <Input
                      testID="import-cutoff"
                      value={cutoffOn()}
                      placeholder="2026-12-09"
                      onChange={(event) => cutoffOn.set(event.value)}
                      class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
                    />
                  </View>
                  <View class="gap-1.5">
                    <Text class="text-xs text-muted-foreground">
                      {t("import.reconcile.differenceMode")}
                    </Text>
                    <View class="flex-row flex-wrap gap-1.5">
                      <Chip
                        label={t("import.reconcile.suspense")}
                        selected={differenceMode() === "suspense"}
                        testID="import-mode-suspense"
                        onPress={() => differenceMode.set("suspense")}
                      />
                      <Chip
                        label={t("import.reconcile.opening")}
                        selected={differenceMode() === "opening"}
                        testID="import-mode-opening"
                        onPress={() => differenceMode.set("opening")}
                      />
                      <Chip
                        label={t("import.reconcile.leave")}
                        selected={differenceMode() === "leave"}
                        testID="import-mode-leave"
                        onPress={() => differenceMode.set("leave")}
                      />
                    </View>
                  </View>
                </View>
              </Card>

              <Card class="gap-2">
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <SectionLabel>
                    {t("import.rows.section", {
                      start: current()?.rowOffset ?? 0,
                      end: (current()?.rowOffset ?? 0) + rows().length,
                    })}
                  </SectionLabel>
                  <View class="flex-row gap-2">
                    <Button
                      label={t("import.rows.previous")}
                      variant="ghost"
                      testID="import-prev"
                      disabled={(current()?.rowOffset ?? 0) <= 0}
                      onPress={() => page(Math.max(0, rowOffset() - PAGE))}
                    />
                    <Button
                      label={t("import.rows.next")}
                      variant="ghost"
                      testID="import-next"
                      disabled={(current()?.nextOffset ?? -1) < 0}
                      onPress={() => page(current()?.nextOffset ?? 0)}
                    />
                  </View>
                </View>
                <Each of={rows()} key={(row) => String(row.rowNumber)}>
                  {(row) => (
                    <View class="gap-1 border-b border-border py-2 last:border-b-0">
                      <View class="flex-row items-center gap-2">
                        <View class="flex-1 gap-0.5">
                          <Text class="text-sm font-medium text-foreground">
                            {`${row().occurredOn} · ${row().description || row().sourceType}`}
                          </Text>
                          <Text class="text-xs text-muted-foreground">
                            {`${row().sourceType} · ${row().accountLabel} · ${rowCategory(row().categoryLabel) || t("import.rows.uncategorized")} · ${money(
                              row().amountMinor,
                              row().scale,
                              row().currency,
                            )}`}
                          </Text>
                        </View>
                        <Text class={`text-xs ${statusColor(row().status)}`}>
                          {statusLabel(row().status)}
                        </Text>
                        <Button
                          label={row().included ? t("import.rows.skip") : t("import.rows.restore")}
                          variant="quiet"
                          testID={`import-row-${row().rowNumber}`}
                          disabled={row().status === "duplicate"}
                          onPress={() => toggleRow(row().rowNumber, !row().included)}
                        />
                      </View>
                      <If when={row().message !== ""}>
                        <Text class="text-xs text-muted-foreground">{lt(row().message)}</Text>
                      </If>
                    </View>
                  )}
                </Each>
              </Card>
            </View>
          </If>
        </View>
      }>
        <ReportView report={report() as ImportReport} />
      </If>
      <ImportConfirmation
        review={review()}
        step={reviewStep()}
        progress={progress()}
        onStep={(step) => progress() === null && reviewStep.set(step)}
        onConfirm={() => void commit()}
      />
    </View>
  );
}
