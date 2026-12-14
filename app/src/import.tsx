// The Qianji JSON import. The file is parsed into an in-memory batch: accounts
// and categories are mapped first, rows can be skipped one by one, and the
// commit is a sequence of signed chunks. Opening balances come from the source
// ending balance the user enters; a mismatch is reported instead of silently
// balanced.

import { Picker, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { errorText, lt } from "./i18n-runtime";
import type { ImportPreview, ImportReport, ImportTemplate } from "wealth-native";
import {
  canWrite,
  cancelQianjiImport,
  commitQianjiImport,
  importApplyTemplate,
  importMapAccount,
  importMapCategory,
  importRows,
  importSaveTemplate,
  importSelectBook,
  importSetAmountMode,
  importSetMapping,
  importSetRow,
  importTemplates,
  money,
  previewQianjiImport,
  shown,
  today,
  validDate,
} from "./state";
import { BrokerSyncCard } from "./broker";
import { CaptureInbox } from "./capture";
import { Button, Card, Chip, SectionLabel } from "./ui";

const preview = signal<ImportPreview | null>(null);
const report = signal<ImportReport | null>(null);
const fileName = signal("");
const rawBase64 = signal("");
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

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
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
    const [picked] = await Picker.pickFiles({
      filters: [
        { name: t("import.pick.filterName"), extensions: ["json", "csv", "xlsx", "txt"] },
      ],
      maxSize: 128 * 1024 * 1024,
    });
    if (!picked || !picked.file) return;
    if (picked.status === "tooLarge") {
      message.set(t("import.error.tooLarge"));
      return;
    }
    const bytes = new Uint8Array(await picked.file.arrayBuffer());
    fileName.set(picked.name);
    rawBase64.set(toBase64(bytes));
    mappingJson.set("{}");
    amountMode.set("net");
    sourceBookId.set("");
    templateMessage.set(null);
    report.set(null);
    preview.set(null);
    message.set(null);
    rowOffset.set(0);
    balances.set({});
    await loadPreview(rawBase64(), picked.name);
  } catch (reason) {
    downloadError(reason);
  }
}

async function loadPreview(content: string, name: string) {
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
    preview.set(next);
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
}

function mapAccount(sourceId: string, targetAccountId: string) {
  const current = preview();
  if (!current) return;
  try {
    refresh(importMapAccount(current.batchId, sourceId, targetAccountId));
    rowOffset.set(0);
  } catch (reason) {
    downloadError(reason);
  }
}

function mapCategory(name: string, kind: string, targetCategoryId: string) {
  const current = preview();
  if (!current) return;
  try {
    refresh(importMapCategory(current.batchId, name, kind, targetCategoryId));
    rowOffset.set(0);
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
  if (rawBase64()) {
    void loadPreview(rawBase64(), fileName());
  }
}

function chooseSourceBook(bookId: string) {
  const current = preview();
  if (!current) return;
  try {
    sourceBookId.set(bookId);
    const next = importSelectBook(current.batchId, bookId);
    preview.set(next);
    rowOffset.set(0);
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

function commit() {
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
  busy.set(true);
  try {
    const input: Record<string, string> = {};
    for (const [key, value] of Object.entries(balances())) {
      if (value.trim() !== "") input[key] = value.trim();
    }
    const result = commitQianjiImport(
      current.batchId,
      JSON.stringify(input),
      cutoffOn(),
      differenceMode(),
    );
    report.set(result);
    preview.set(null);
    message.set(null);
  } catch (reason) {
    downloadError(reason);
  } finally {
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
  rawBase64.set("");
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

export function Import() {
  const books = () => shown().books;
  const current = () => preview();
  const accounts = () => current()?.accounts ?? [];
  const categories = () => current()?.categories ?? [];
  const rows = () => current()?.rows ?? [];
  const balancesToShow = () => current()?.balances ?? [];

  return (
    <Scroll testID="import-scroll" class="flex-1">
      <View class="gap-5 p-5 pt-6">
        <View class="gap-1">
          <Text class="text-2xl font-semibold text-foreground">{t("import.title")}</Text>
          <Text class="text-sm text-muted-foreground">{t("import.intro")}</Text>
        </View>

        <CaptureInbox />
        <BrokerSyncCard />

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
                        {current()?.message ?? ""}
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
                      disabled={busy() || !(current()?.canCommit ?? false)}
                      onPress={commit}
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

                <Card class="gap-3">
                  <SectionLabel>{t("import.account.section")}</SectionLabel>
                  <Each of={accounts()} key={(account) => account.sourceId}>
                    {(account) => (
                      <View class="gap-1.5 rounded-(--radius) border border-border px-3 py-2">
                        <Text class="text-sm font-medium text-foreground">
                          {t("import.account.line", {
                            label: account().label,
                            currency: account().currency,
                            count: account().rows,
                          })}
                        </Text>
                        <Text class="text-xs text-muted-foreground">
                          {t("import.account.existing", {
                            name: lt(account().mappedAccountName),
                            amount: money(
                              account().currentMinor,
                              account().scale,
                              account().currency,
                            ),
                          })}
                        </Text>
                        <View class="flex-row flex-wrap gap-1.5">
                          <Chip
                            label={t("import.account.createNew")}
                            selected={account().createNew}
                            testID={`import-account-new-${account().sourceId}`}
                            onPress={() => mapAccount(account().sourceId, "")}
                          />
                          <Each of={current()?.availableAccounts ?? []} key={(option) => option.id}>
                            {(option) => (
                              <Chip
                                label={`${option().name} · ${option().currency}`}
                                selected={!account().createNew && account().mappedAccountId === option().id}
                                testID={`import-account-${account().sourceId}-${option().id}`}
                                onPress={() => mapAccount(account().sourceId, option().id)}
                              />
                            )}
                          </Each>
                        </View>
                      </View>
                    )}
                  </Each>
                </Card>

                <If when={categories().length > 0}>
                <Card class="gap-3">
                  <SectionLabel>{t("import.category.section")}</SectionLabel>
                  <Each of={categories()} key={(category) => `${category.kind}-${category.name}`}>
                    {(category) => (
                      <View class="gap-1.5 rounded-(--radius) border border-border px-3 py-2">
                        <Text class="text-sm font-medium text-foreground">
                          {category().kind === "expense"
                            ? t("import.category.expenseLine", {
                                name: category().name,
                                count: category().rows,
                              })
                            : t("import.category.incomeLine", {
                                name: category().name,
                                count: category().rows,
                              })}
                        </Text>
                        <Text class="text-xs text-muted-foreground">
                          {lt(category().mappedCategoryName)}
                        </Text>
                        <View class="flex-row flex-wrap gap-1.5">
                          <Chip
                            label={t("import.category.createNew")}
                            selected={category().createNew}
                            testID={`import-category-new-${category().kind}-${category().name}`}
                            onPress={() => mapCategory(category().name, category().kind, "")}
                          />
                          <Each
                            of={(current()?.availableCategories ?? []).filter(
                              (option) => option.kind === category().kind,
                            )}
                            key={(option) => option.id}
                          >
                            {(option) => (
                              <Chip
                                label={option().name}
                                selected={
                                  !category().createNew &&
                                  category().mappedCategoryId === option().id
                                }
                                testID={`import-category-${category().kind}-${category().name}-${option().id}`}
                                onPress={() =>
                                  mapCategory(category().name, category().kind, option().id)
                                }
                              />
                            )}
                          </Each>
                        </View>
                      </View>
                    )}
                  </Each>
                </Card>
                </If>

                <Card class="gap-3">
                  <SectionLabel>{t("import.reconcile.section")}</SectionLabel>
                  <Text class="text-xs text-muted-foreground">{t("import.reconcile.detail")}</Text>
                  <Each of={balancesToShow()} key={(balance) => balanceKey(balance.sourceId, balance.currency)}>
                    {(balance) => {
                      const key = balanceKey(balance().sourceId, balance().currency);
                      return (
                        <View class="flex-row items-center gap-3">
                          <View class="flex-1 gap-0.5">
                            <Text class="text-sm text-foreground">
                              {`${balance().accountLabel} · ${balance().currency}`}
                            </Text>
                            <Text class="text-xs text-muted-foreground">
                              {t("import.reconcile.current", {
                                amount: money(
                                  balance().currentMinor,
                                  balance().scale,
                                  balance().currency,
                                ),
                              })}
                            </Text>
                          </View>
                          <Input
                            testID={`import-balance-${balance().sourceId}-${balance().currency}`}
                            value={balances()[key] ?? ""}
                            placeholder={t("import.reconcile.placeholder")}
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
                              {`${row().sourceType} · ${row().accountLabel} · ${row().categoryLabel || t("import.rows.uncategorized")} · ${money(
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
      </View>
    </Scroll>
  );
}
