// The import under way: the picked file's in-memory batch and what the user
// decides about it. Nothing is written until both confirmations
// (`importReview.tsx`) are given; the commit is then a sequence of signed
// blocks.

import { Picker, signal } from "nsh";
import { t } from "nsh/i18n";
import { errorText, lt } from "../i18n/runtime";
import type { ImportBalance, ImportCategory, ImportPreview, ImportReport, ImportReview, ImportTemplate } from "wealth-native";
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
  importSetBalances,
  importSetMapping,
  importSetRow,
  importTemplates,
  previewQianjiImport,
  reviewImport,
  type ImportAccountTarget,
  parseMinor,
  shown,
  today,
} from "../data/state";
import { DEBT_KINDS } from "../accounts/accountTypes";
import { categoryLabel } from "../ui/pickers";
import { MAX_IMPORT_BYTES, readImportFile } from "./importFile";
import { loadImportRates } from "./importRates";
import type { ReviewStep } from "./importReview";

export const preview = signal<ImportPreview | null>(null);
export const report = signal<ImportReport | null>(null);
export const fileName = signal("");
/** The picked file, kept to read it again for another book. */
let picked: Uint8Array | null = null;
export const review = signal<ImportReview | null>(null);
export const reviewStep = signal<ReviewStep | null>(null);
/** Percent written of a confirmed import. */
export const progress = signal<number | null>(null);
export const ratesBusy = signal(false);
/** The rates and prices already asked for, found or not. */
const triedRates = new Set<string>();
/** The steps of the import window, and the pages one can turn to from any. */
export const STEPS = ["accounts", "categories", "balances"] as const;
export type Step = (typeof STEPS)[number];
export const step = signal<Step>("accounts");
export const sidePage = signal<"rows" | "columns" | null>(null);
export const flowOpen = signal(false);
/** The source account or category opened to change where it goes. */
export const openedAccount = signal("");
export const openedCategory = signal("");
/** What the user typed as an account's balance, by `balanceKey`. */
export const balances = signal<Record<string, string>>({});
/** Rows listed: of one status, or all. */
export const rowStatus = signal("");
const mappingJson = signal("{}");
export const amountMode = signal("net");
export const templates = signal<ImportTemplate[]>(importTemplates());
export const templateName = signal("");
export const templateMessage = signal<string | null>(null);
export const targetBookId = signal("");
const sourceBookId = signal("");
export const message = signal<string | null>(null);
export const busy = signal(false);
const rowOffset = signal(0);
const PAGE = 50;

function cleanError(reason: unknown): string {
  return errorText(reason);
}

/** A preview row's category in the app's language. The ledger sends a category's
 * stored name, or a label of its own such as "new: …". */
export function rowCategory(label: string): string {
  const category = preview()?.availableCategories.find((item) => item.name === label);
  return category ? categoryLabel(category) : lt(label);
}

export function statusLabel(status: string): string {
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

export function mappingLabel(field: string, format: string): string {
  return t(`import.mapping.${format === "broker" ? "broker" : "qianji"}.${field}`);
}

export function statusColor(status: string): string {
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

/** Opens the window on its first step, or on the columns when the file's
 * could not be told. */
function openFlow() {
  step.set("accounts");
  openedAccount.set("");
  openedCategory.set("");
  rowStatus.set("");
  sidePage.set(columnsMissing() ? "columns" : null);
  flowOpen.set(true);
}

const columnsMissing = () => (preview()?.mapping ?? []).some((item) => item.required && !item.header);

export async function pickFile() {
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
    balances.set({});
    report.set(null);
    preview.set(null);
    message.set(null);
    rowOffset.set(0);
    await loadPreview(picked, file.name);
    if (preview()) openFlow();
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

/** Reads a field from another column of the file; empty: not at all. */
export function mapColumn(field: string, header: string) {
  const current = preview();
  if (!current) return;
  try {
    const updated = importSetMapping(current.batchId, field, header);
    mappingJson.set(mappingText(updated));
    amountMode.set(updated.amountMode);
    refresh(updated);
  } catch (reason) {
    downloadError(reason);
  }
}

export function chooseAmountMode(mode: string) {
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

export function applyTemplate(templateId: string) {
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

export function saveTemplate() {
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

export function retryRates() {
  triedRates.clear();
  void fillRates();
}

export function setAccount(sourceId: string, target: ImportAccountTarget) {
  const current = preview();
  if (!current) return;
  try {
    refresh(importSetAccount(current.batchId, sourceId, target));
  } catch (reason) {
    downloadError(reason);
  }
}

export function mapCategory(category: ImportCategory, targetCategoryId: string) {
  const current = preview();
  if (!current) return;
  try {
    refresh(importMapCategory(current.batchId, category, targetCategoryId));
  } catch (reason) {
    downloadError(reason);
  }
}

export function toggleRow(rowNumber: number, included: boolean) {
  const current = preview();
  if (!current) return;
  const offset = rowOffset();
  try {
    refresh(importSetRow(current.batchId, rowNumber, included));
    // The change previews the first page again; stay on this one.
    page(offset);
  } catch (reason) {
    downloadError(reason);
  }
}

export function page(offset: number) {
  const current = preview();
  if (!current) return;
  try {
    const next = importRows(current.batchId, rowStatus(), offset, PAGE);
    preview.set(next);
    rowOffset.set(next.rowOffset);
  } catch (reason) {
    downloadError(reason);
  }
}

export function chooseTargetBook(bookId: string) {
  targetBookId.set(bookId);
  if (picked) void loadPreview(picked, fileName());
}

export function chooseSourceBook(bookId: string) {
  const current = preview();
  if (!current) return;
  try {
    sourceBookId.set(bookId);
    refresh(importSelectBook(current.batchId, bookId));
  } catch (reason) {
    downloadError(reason);
  }
}

/** Lists the rows of one status, from the first page. */
export function showRows(status: string) {
  rowStatus.set(status);
  sidePage.set("rows");
  page(0);
}

export const balanceKey = (balance: ImportBalance) => `${balance.accountId}|${balance.currency}`;

export function setBalance(key: string, text: string) {
  balances.set({ ...balances(), [key]: text });
}

/** The balance typed, signed as the ledger keeps it: a debt is typed as what
 * is owed and kept below zero. Null when it does not read as one. */
export function enteredBalance(balance: ImportBalance, kind: string): number | null {
  const minor = parseMinor(balances()[balanceKey(balance)] ?? "", balance.scale);
  const debt = DEBT_KINDS.includes(kind);
  if (minor === null || (minor < 0 && (debt || balance.coin))) return null;
  return debt && minor !== 0 ? -minor : minor;
}

/** The balances typed for the accounts as they are now mapped, or null when
 * one of them is wrong: the message then says which. */
function finalBalances(current: ImportPreview): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const balance of current.balances) {
    const key = balanceKey(balance);
    if (!(balances()[key] ?? "").trim()) continue;
    const account = current.accounts.find((item) => item.accountId === balance.accountId && item.mode !== "merge");
    const existing = current.availableAccounts.find((item) => item.id === balance.accountId);
    const minor = enteredBalance(balance, (existing ?? account)?.kind ?? "");
    if (minor === null) {
      step.set("balances");
      message.set(t("import.error.badBalance", { name: account?.accountName ?? "", code: balance.currency }));
      return null;
    }
    out[key] = minor;
  }
  return out;
}

/** Shows what would be written, for the first of the two confirmations. */
export function startReview() {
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
  const finals = finalBalances(current);
  if (!finals) return;
  try {
    importSetBalances(current.batchId, finals, today());
    review.set(reviewImport(current.batchId));
    message.set(null);
    reviewStep.set("accounts");
  } catch (reason) {
    downloadError(reason);
  }
}

/** Both confirmations are given. */
export async function commit() {
  const [current, confirmed] = [preview(), review()];
  if (!current || !confirmed) return;
  busy.set(true);
  try {
    report.set(await commitImport(current.batchId, confirmed.digest, (done, total) => progress.set(Math.floor((done / Math.max(1, total)) * 100))));
    preview.set(null);
    message.set(null);
    flowOpen.set(false);
  } catch (reason) {
    downloadError(reason);
  } finally {
    reviewStep.set(null);
    progress.set(null);
    busy.set(false);
  }
}

export function reset() {
  const current = preview();
  if (current) {
    try {
      cancelQianjiImport(current.batchId);
    } catch {
      // The batch may already have been committed.
    }
  }
  flowOpen.set(false);
  preview.set(null);
  report.set(null);
  fileName.set("");
  picked = null;
  review.set(null);
  balances.set({});
  mappingJson.set("{}");
  amountMode.set("net");
  message.set(null);
  rowOffset.set(0);
}

export const joinNames = (items: string[]) => items.join(t("import.mapping.listSeparator"));
