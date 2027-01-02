// The app's state: the ledger snapshot from `wealth-native`, shared by every
// screen. The documents live in Rust; their Loro history is kept in binary
// files, `ledger/` in the app's data folder, so the app opens where the user
// left it. A save adds a small file with what is new; now and then one file
// with everything replaces them.
//
// Persistence stays in TSX because only the engine's JS reaches the data folder
// on every platform (the web's is the browser's private file system) and
// `Storage`, which tells other windows of a new file. A host without a
// data folder (headless tests) keeps the ledger in `Storage` as text.

import { locale, signal } from "nsh";
import { dataDir, dataReady, Storage } from "./storage";
import { t } from "nsh/i18n";
import { errorText } from "../i18n/runtime";
import {
  amountsMasked,
  decodeValue,
  listLedgerFiles,
  readLedgerFile,
  removeLedgerFile,
  resetLocalSecurity,
  secureGet,
  secureSet,
  withLedgerFiles,
  writeLedgerFile,
} from "../settings/security";
import {
  Wealth,
  type HealthReport,
  type ImportPreview,
  type ImportReport,
  type ImportReview,
  type ImportTemplate,
  type InvitePreview,
  type NetWorthReport,
  type PerformancePoint,
  type PriceHistory,
  type PlanDue,
  type PlanOccurrence,
  type Snapshot,
  type SyncStatus,
} from "wealth-native";

// The ledger as text: on a host without a data folder, and from before the files.
const SNAPSHOT_KEY = "wealth.ledger";
// The name of the newest ledger file, so other windows learn of it.
const SAVED_KEY = "wealth.ledger.saved";

// `null` until the ledger opens; the shell shows the loading state while it is
// null.
export const portfolio = signal<Snapshot>(null as unknown as Snapshot);
// A version the user is looking at, without changing the document.
export const preview = signal<Snapshot | null>(null);
export const loading = signal(true);
/** Why the ledger could not be opened: there is nothing to show but this. */
export const openError = signal<string | null>(null);
/** Why the last change was refused. The ledger is as it was; the form that
 * sent the change shows it. */
export const error = signal<string | null>(null);
/** Why the last save failed. The changes are still open, but not stored. */
export const saveError = signal<string | null>(null);
export const syncStatus = signal<SyncStatus | null>(null);
// What the invitation in the input is for, after the user asks to see it.
export const invitePreview = signal<InvitePreview | null>(null);

let started = false;
let watching = false;
let syncWatching = false;
let lastReceived = 0;
let nativeDay = "";
// The text this instance last read or wrote; a change reporting it is its own,
// not another window's.
let lastSaved = "";

// Files are named `<generation>-<random>`. A ledger that takes the place of
// another (a backup, a joined book, a deletion) starts a new generation, and
// files of an older one no longer count. Within one, the files are parts of
// the same documents, in no order.
let generation = 0;
/** The files that are in the open ledger, with their sizes. */
const openFiles = new Map<string, number>();
/** So many files, or as many new bytes as the ledger had, become one file. */
const MAX_FILES = 64;

function generationOf(name: string): number {
  return Number.parseInt(name, 10);
}

/** Reads the newest generation's files that are not open yet. */
async function readNewFiles(): Promise<{ generation: number; files: Map<string, Uint8Array> }> {
  for (;;) {
    const names = (await listLedgerFiles()).filter((name) => /^\d+-[0-9a-f]+\.bin$/.test(name));
    const newest = Math.max(generation, ...names.map(generationOf));
    const files = new Map<string, Uint8Array>();
    let complete = true;
    for (const name of names) {
      if (generationOf(name) !== newest || openFiles.has(name)) continue;
      const bytes = await readLedgerFile(name);
      // Another window just replaced it with a file that holds the same.
      if (bytes === null) complete = false;
      else files.set(name, bytes);
    }
    if (complete) return { generation: newest, files };
  }
}

/** Takes in what other windows wrote. Returns the new state, or `null` when
 * they wrote nothing. */
async function openNewFiles(): Promise<Snapshot | null> {
  const found = await readNewFiles();
  if (found.files.size === 0) return null;
  const files = [...found.files.values()];
  const replaced = openFiles.size === 0 || found.generation !== generation;
  const opened = replaced ? Wealth.loadFiles(files) : Wealth.mergeFiles(files);
  if (replaced) openFiles.clear();
  generation = found.generation;
  for (const [name, bytes] of found.files) openFiles.set(name, bytes.length);
  return opened;
}

/** Writes what the files lack, and clears away those it replaces. */
async function writeNextFile(): Promise<void> {
  const sizes = [...openFiles.values()];
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const next = Wealth.nextFile(sizes.length >= MAX_FILES || (sizes.length > 1 && total > 2 * Math.max(...sizes)));
  if (!next) return;
  if (next.replaces) generation += 1;
  const name = `${generation}-${next.id}.bin`;
  await writeLedgerFile(name, next.bytes);
  Wealth.fileWritten();
  if (next.whole) {
    // Only files this one contains go; another window's new file stays.
    const old = (await listLedgerFiles()).filter(
      (file) => generationOf(file) < generation || (openFiles.has(file) && file !== name),
    );
    openFiles.clear();
    for (const file of old) await removeLedgerFile(file);
  }
  openFiles.set(name, next.bytes.length);
  await Storage.setItem(SAVED_KEY, name);
}

/** What the screens show: a previewed version, or the current ledger. */
export function shown(): Snapshot {
  syncNativeDay();
  return preview() ?? portfolio();
}

function syncNativeDay(): void {
  const next = today();
  if (next === nativeDay) return;
  Wealth.setToday(next);
  nativeDay = next;
}

/** Opens the ledger once; later calls share the same run. */
export async function start() {
  if (started) return;
  started = true;
  Wealth.reset();
  await refresh();
  watchOtherWindows();
  resumeSync();
}

let fillNewLedger: (() => Promise<Snapshot>) | null = null;

/** Has `fill` post into every ledger that opens with nothing kept (demo data). */
export function onNewLedger(fill: () => Promise<Snapshot>): void {
  fillNewLedger = fill;
}

/** Opens the stored ledger, or a new one when nothing was `kept`. One still in
 * `Storage` moves to a file, and only leaves `Storage` once the file is
 * written. */
async function openStored(): Promise<{ opened: Snapshot; kept: boolean }> {
  if (dataDir === null) {
    const saved = (await secureGet(SNAPSHOT_KEY)) ?? "";
    const opened = Wealth.load(saved);
    lastSaved = saved;
    return { opened, kept: saved !== "" };
  }
  await dataReady;
  openFiles.clear();
  const files = await withLedgerFiles(openNewFiles);
  if (files) return { opened: files, kept: true };
  const saved = await secureGet(SNAPSHOT_KEY);
  const opened = Wealth.load(saved ?? "");
  if (saved !== null) {
    await save();
    if (saveError() === null) await Storage.removeItem(SNAPSHOT_KEY);
  }
  return { opened, kept: saved !== null };
}

/** Reads the stored ledger into the screen. */
export async function refresh() {
  try {
    syncNativeDay();
    const { opened, kept } = await openStored();
    const fill = kept ? null : fillNewLedger;
    portfolio.set(fill ? await fill() : opened);
    if (fill) void save();
    preview.set(null);
    error.set(null);
    openError.set(null);
    catchUpPlans();
  } catch (reason) {
    openError.set(errorText(reason));
  } finally {
    loading.set(false);
  }
}

/** Daily net worth and its attribution for the active book. */
export function netWorthReport(from: string, to: string): NetWorthReport {
  return Wealth.netWorthReport(from, to);
}

/** Runs the read-only data health check over the active book. */
export function runDataHealth(): HealthReport {
  return Wealth.dataHealth();
}

/** Caches public market or broker quotes on this device only (never written to the Book). */
export function cacheQuotes(
  quotes: { instrumentId: string; priceScaled: number; currency: string; occurredOn: string }[],
): void {
  if (quotes.length === 0) return;
  try {
    portfolio.set(Wealth.cacheQuotes(JSON.stringify(quotes)));
  } catch {
    // Ignore invalid quotes; manual and trade prices remain untouched.
  }
}

/** Caches daily closes for the return and price charts, on this device only. */
export function cachePriceHistory(
  history: { instrumentId: string; currency: string; days: string[]; pricesScaled: number[] }[],
): void {
  try {
    portfolio.set(Wealth.cachePriceHistory(JSON.stringify(history)));
  } catch {
    // The charts keep the prices they had.
  }
}

/** Every known price of an instrument, in today's units. */
export function priceHistory(instrumentId: string): PriceHistory {
  return Wealth.priceHistory(instrumentId);
}

/** The daily return path of an investment account; of all as one when empty. */
export function returnHistory(accountId: string): PerformancePoint[] {
  return Wealth.returnHistory(accountId);
}

/** Caches public exchange trading-pair quotes on this device only (never written to the Book). */
export function cachePairQuotes(
  quotes: { baseTicker: string; quoteTicker: string; priceScaled: number; occurredOn: string; exchange?: string }[],
): void {
  if (quotes.length === 0) return;
  try {
    portfolio.set(Wealth.cachePairQuotes(JSON.stringify(quotes)));
  } catch {
    // Ignore invalid quotes; manual and trade pair prices remain untouched.
  }
}

/** Signs and applies one business payload with the active device. The ledger
 * takes a `commandId` once. */
export function applyPayload(payload: object, commandId = nextCommandId()): boolean {
  return apply(
    JSON.stringify({
      command_id: commandId,
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload,
    }),
  );
}

/** What the plans do from `from` through `to`: posted, skipped or planned. */
export function planSchedule(from: string, to: string): PlanOccurrence[] {
  return Wealth.planSchedule(from, to);
}

/** Edits the same category, date, note, payee or event on several expense/income rows in
 * one signed command. Returns a message on failure. */
export function bulkUpdateTransactions(
  transactionIds: string[],
  fields: { categoryId?: string; occurredOn?: string; description?: string; payee?: string; eventId?: string },
): string | null {
  const payload: Record<string, unknown> = {
    type: "bulk_update_transactions",
    transaction_ids: transactionIds,
  };
  if (fields.categoryId) payload.category_id = fields.categoryId;
  if (fields.occurredOn) payload.occurred_on = fields.occurredOn;
  if (fields.description) payload.description = fields.description;
  if (fields.payee) payload.payee = fields.payee;
  if (fields.eventId) payload.event_id = fields.eventId;
  if (applyPayload(payload)) return null;
  return error() ?? t("state.error.bulkUpdate");
}

/** Reverses several rows in one signed command; the originals stay. */
export function bulkReverseTransactions(transactionIds: string[]): string | null {
  if (
    applyPayload({
      type: "bulk_reverse_transactions",
      transaction_ids: transactionIds,
      occurred_on: today(),
      // Written once in the language the user has at the time, like any
      // description they type.
      description: t("state.defaults.bulkReverse"),
    })
  ) {
    return null;
  }
  return error() ?? t("state.error.bulkReverse");
}

/** The last catch-up of recurring plans: what was posted, what waits. */
export const planDue = signal<PlanDue | null>(null);

/** Materializes due recurring plans through today. A few auto-post
 * occurrences are posted at once; a long offline gap and confirm-mode plans
 * wait in the review list. Returns a message on failure. */
export function catchUpPlans(): string | null {
  try {
    const due = Wealth.planDue(today());
    planDue.set(due);
    portfolio.set(due.snapshot);
    if (due.autoPosted > 0) void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Posts or skips reviewed occurrences, then refreshes the review list. */
export function resolvePlans(
  items: { planId: string; scheduledOn: string }[],
  action: "post" | "skip",
): string | null {
  try {
    portfolio.set(Wealth.planResolve(JSON.stringify(items), action));
    void save();
    return catchUpPlans();
  } catch (reason) {
    return errorText(reason);
  }
}

/** Runs one business command with the active device's signature, saves the
 * result and shows it. The Rust side also rejects unsigned or altered JSON. */
export function apply(command: string): boolean {
  try {
    const next = Wealth.dispatch(Wealth.sign(command));
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    void save();
    return true;
  } catch (reason) {
    error.set(errorText(reason));
    return false;
  }
}

/** Signs and applies several payloads under their own ids. One the ledger
 * refuses does not stop the rest: what it said of each, empty when applied. */
export function applyAll(commands: { id: string; payload: object }[]): string[] {
  if (commands.length === 0) return [];
  const result = Wealth.dispatchAll(JSON.stringify(commands), new Date().toISOString());
  portfolio.set(result.snapshot);
  preview.set(null);
  void save();
  return result.errors;
}

/** Marks the recovery code as backed up. Returns a message on failure. */
export function confirmRecovery(): string | null {
  try {
    const next = Wealth.confirmRecovery();
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Restores the user root from a 24-word code and registers this install as a
 * new device. Returns a message on failure. */
export function recoverIdentity(phrase: string): string | null {
  try {
    const next = Wealth.recoverIdentity(phrase);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Whether the current role may write to the ledger. */
export function canWrite(): boolean {
  return portfolio().acl.role === "owner" || portfolio().acl.role === "editor";
}

/** Adds a local preview member; owner only. Returns a message on failure. */
export function addLocalMember(name: string, role: string): string | null {
  try {
    const next = Wealth.addLocalMember(name, role);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Opens another book this install holds. Direct sync belongs to one book,
 * so its card is reset when the active book changes. */
export function switchBook(bookId: string): string | null {
  try {
    const next = Wealth.switchBook(bookId);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    syncStatus.set(null);
    invitePreview.set(null);
    lastReceived = 0;
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Names the new book and its cash account in `language`, when the first-run
 * guide changes it. */
export function localizeStarterNames(language: "zh" | "en"): void {
  try {
    // Set here too: the app's own effect may only run after the guide's.
    Wealth.setLanguage(language);
    const next = Wealth.localizeStarterNames();
    if (!next) return;
    portfolio.set(next);
    void save();
  } catch {
    // They keep the names they have.
  }
}

/** Creates an empty book owned by this identity and opens it. */
export function createBook(name: string): string | null {
  try {
    const next = Wealth.createBook(name);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    syncStatus.set(null);
    invitePreview.set(null);
    lastReceived = 0;
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Writes the passphrase-protected `.pennygrid` package. */
export function exportWealthPackage(passphrase: string): string {
  return Wealth.exportWealth(passphrase);
}

/** Opens a `.pennygrid` package and replaces the local ledger with it. */
export function importWealthPackage(
  passphrase: string,
  recoveryPhrase: string,
  packageText: string,
): string | null {
  try {
    const next = Wealth.importWealth(passphrase, recoveryPhrase, packageText);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    syncStatus.set(null);
    invitePreview.set(null);
    lastReceived = 0;
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Hands ownership to an existing editor with a new epoch. */
export function transferOwner(targetUserId: string, oldOwnerRole: string): string | null {
  try {
    const next = Wealth.transferOwner(targetUserId, oldOwnerRole);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    invitePreview.set(null);
    applySyncStatus(Wealth.syncStatus());
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Deletes this device's copy of one book. */
export function deleteLocalBook(bookId: string): string | null {
  try {
    const next = Wealth.deleteLocalBook(bookId);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    syncStatus.set(null);
    invitePreview.set(null);
    lastReceived = 0;
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Builds a signed leave request and removes this device's copy. */
export function leaveBook(bookId: string): { request: string; error: string | null } {
  try {
    const receipt = Wealth.leaveBook(bookId);
    portfolio.set(receipt.snapshot);
    preview.set(null);
    error.set(null);
    syncStatus.set(null);
    invitePreview.set(null);
    lastReceived = 0;
    void save();
    return { request: receipt.request, error: null };
  } catch (reason) {
    return { request: "", error: errorText(reason) };
  }
}

/** The Owner verifies a member's signed leave request and revokes it. */
export function processLeaveRequest(request: string): string | null {
  try {
    const next = Wealth.processLeaveRequest(request);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    invitePreview.set(null);
    applySyncStatus(Wealth.syncStatus());
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Owner deletes a book after typing its exact name. */
export function deleteBook(
  bookId: string,
  confirmName: string,
): { tombstone: string; error: string | null } {
  try {
    const receipt = Wealth.deleteBook(bookId, confirmName);
    portfolio.set(receipt.snapshot);
    preview.set(null);
    error.set(null);
    syncStatus.set(null);
    invitePreview.set(null);
    lastReceived = 0;
    void save();
    return { tombstone: receipt.tombstone, error: null };
  } catch (reason) {
    return { tombstone: "", error: errorText(reason) };
  }
}

/** Destroys the local profile and starts a fresh identity with a new code. */
export async function destroyProfile(): Promise<string | null> {
  try {
    const next = Wealth.destroyProfile();
    await resetLocalSecurity();
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    syncStatus.set(null);
    invitePreview.set(null);
    lastReceived = 0;
    await save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Revokes a member and all its devices; the book key rotates. */
export function revokeMember(userId: string): string | null {
  try {
    const next = Wealth.revokeMember(userId);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    invitePreview.set(null);
    applySyncStatus(Wealth.syncStatus());
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Revokes one device; the book key rotates. */
export function revokeDevice(deviceId: string): string | null {
  try {
    const next = Wealth.revokeDevice(deviceId);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    invitePreview.set(null);
    applySyncStatus(Wealth.syncStatus());
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

export interface CrossBookTransferInput {
  fromAccountId: string;
  toBookId: string;
  toAccountId: string;
  amountMinor: number;
  currency: string;
  toCurrency: string;
  toAmountMinor: number;
  occurredOn: string;
  description: string;
}

/** Moves money between two books this install holds. Both legs share a group
 * id; a failure after the first leg leaves a repairable orphan. */
export function postCrossBookTransfer(input: CrossBookTransferInput): string | null {
  try {
    const next = Wealth.postCrossBookTransfer(
      input.fromAccountId,
      input.toBookId,
      input.toAccountId,
      input.amountMinor,
      input.currency,
      input.toCurrency,
      input.toAmountMinor,
      input.occurredOn,
      input.description,
    );
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    void save();
    return null;
  } catch (reason) {
    try {
      portfolio.set(Wealth.current());
    } catch {
      // The error below is the one worth showing.
    }
    return errorText(reason);
  }
}

/** Reverses an orphaned cross-book leg in its own book. */
export function repairCrossBookTransfer(transactionId: string): string | null {
  try {
    const next = Wealth.repairCrossBookTransfer(transactionId);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Makes one of this install's local device keys the signer. */
export function switchDevice(deviceId: string): string | null {
  try {
    const next = Wealth.switchDevice(deviceId);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

/** Retires the active book key and signs the next epoch; owner only. */
export function rotateEpoch(): string | null {
  try {
    const next = Wealth.rotateEpoch();
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    void save();
    return null;
  } catch (reason) {
    return errorText(reason);
  }
}

function applySyncStatus(status: SyncStatus): void {
  syncStatus.set(status);
  lastReceived = status.received;
  watchSync();
}

/** Reconnects to the other devices of the books here, if there are any.
 * Asking for the status is what starts and keeps the native side running. */
function resumeSync(): void {
  if (openError()) return;
  try {
    const status = Wealth.syncStatus();
    if (status.paired) applySyncStatus(status);
  } catch (reason) {
    console.warn("sync could not start", reason);
  }
}

/** The native module throws `Error: …`; the card shows just the message. */
function syncError(reason: unknown): string {
  return errorText(reason);
}

/** Shows an invitation for another device. */
export function startSync(): string | null {
  try {
    applySyncStatus(Wealth.syncStart());
    return null;
  } catch (reason) {
    return syncError(reason);
  }
}

/** Invites a new member user; `role` is `editor` or `viewer`. */
export function inviteMemberSync(role: string): string | null {
  try {
    applySyncStatus(Wealth.syncInviteMember(role));
    return null;
  } catch (reason) {
    return syncError(reason);
  }
}

/** Invites another device of the current member user. */
export function startMemberDeviceSync(): string | null {
  try {
    applySyncStatus(Wealth.syncStartMemberDevice());
    return null;
  } catch (reason) {
    return syncError(reason);
  }
}

/** Drops the current invitation before it is used. */
export function revokeSync(): string | null {
  try {
    applySyncStatus(Wealth.syncRevoke());
    return null;
  } catch (reason) {
    return syncError(reason);
  }
}

/** Reads what an invitation is for, without joining. */
export function previewSync(invite: string): string | null {
  try {
    invitePreview.set(Wealth.syncPreview(invite));
    return null;
  } catch (reason) {
    invitePreview.set(null);
    return syncError(reason);
  }
}

/** Joins the ledger an invitation names, replacing this empty install. */
export function joinSync(invite: string): string | null {
  try {
    const next = Wealth.syncJoin(invite);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    invitePreview.set(null);
    applySyncStatus(Wealth.syncStatus());
    void save();
    return null;
  } catch (reason) {
    return syncError(reason);
  }
}

/** Saves the relay provider/address and turns the optional relay on or off.
 * The devices then connect through it by themselves when they need to. */
export function configureRelay(
  provider: string,
  url: string,
  enabled: boolean,
): string | null {
  try {
    const next = Wealth.relayConfigure(provider, url, enabled);
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    void save();
    // With the relay on, the native side syncs by itself while this looks.
    watchSync();
    return null;
  } catch (reason) {
    try {
      portfolio.set(Wealth.current());
    } catch {
      // The relay error is the one worth showing.
    }
    void save();
    return syncError(reason);
  }
}

/** Parses a picked file into an in-memory preview batch. */
export function previewQianjiImport(
  fileName: string,
  bytes: Uint8Array,
  mappingJson: string,
  amountMode: string,
  targetBookId: string,
  sourceBookId: string,
): ImportPreview {
  return Wealth.importPreview(fileName, bytes, mappingJson, amountMode, targetBookId, sourceBookId);
}

/** Column mapping templates saved on this device. */
export function importTemplates(): ImportTemplate[] {
  return Wealth.importTemplates();
}

/** Saves the current batch mapping under a name. */
export function importSaveTemplate(batchId: string, name: string): ImportTemplate {
  return Wealth.importSaveTemplate(batchId, name);
}

/** Applies a saved mapping template and re-reads the file. */
export function importApplyTemplate(batchId: string, templateId: string): ImportPreview {
  return Wealth.importApplyTemplate(batchId, templateId);
}

/** Maps one canonical column to a source header (empty clears it). */
export function importSetMapping(
  batchId: string,
  field: string,
  header: string,
): ImportPreview {
  return Wealth.importSetMapping(batchId, field, header);
}

/** Switches a batch between net and gross amount interpretation. */
export function importSetAmountMode(batchId: string, amountMode: string): ImportPreview {
  return Wealth.importSetAmountMode(batchId, amountMode);
}

/** Reads a page of a batch's rows: those of one status, or all when empty. */
export function importRows(batchId: string, status: string, offset: number, limit: number): ImportPreview {
  return Wealth.importRows(batchId, status, offset, limit);
}

/** Switches the source Qianji book inside one export. */
export function importSelectBook(batchId: string, sourceBookId: string): ImportPreview {
  return Wealth.importSelectBook(batchId, sourceBookId);
}

/** What can be decided about a source account; what is left out stays. */
export interface ImportAccountTarget {
  mode?: "new" | "existing" | "merge";
  /** An account's id, or the source account to merge into. */
  target?: string;
  name?: string;
  kind?: string;
  subtype?: string;
  currency?: string;
  coin?: string;
  /** The new account stays out of the total assets. */
  outside_net_worth?: boolean;
}

/** Decides where a source account's entries go. */
export function importSetAccount(batchId: string, sourceId: string, target: ImportAccountTarget): ImportPreview {
  return Wealth.importSetAccount(batchId, sourceId, JSON.stringify(target));
}

/** Gives a batch daily values in US dollars, by `fiat:CNY` or `coin:BTC`. */
export function importSetRates(batchId: string, rates: Record<string, [string, number][]>): ImportPreview {
  return Wealth.importSetRates(batchId, JSON.stringify(rates));
}

/** Says what accounts hold after the import, in minor units by
 * `accountId|CURRENCY`, for the next review. */
export function importSetBalances(batchId: string, balances: Record<string, number>, day: string): void {
  Wealth.importSetBalances(batchId, JSON.stringify(balances), day);
}

/** Maps a source category to an existing category, or to a new one when empty. */
export function importMapCategory(
  batchId: string,
  category: { parent: string; name: string; kind: string },
  targetCategoryId: string,
): ImportPreview {
  return Wealth.importMapCategory(batchId, category.parent, category.name, category.kind, targetCategoryId);
}

/** Includes or skips one source row. */
export function importSetRow(
  batchId: string,
  rowNumber: number,
  included: boolean,
): ImportPreview {
  return Wealth.importSetRow(batchId, rowNumber, included);
}

/** The ending balances a source states, as `importCommit` takes them. */
interface ImportEnds {
  balancesJson: string;
  cutoffOn: string;
}
const NO_ENDS: ImportEnds = { balancesJson: "{}", cutoffOn: "" };

/** What committing with the same balances would change. Writes nothing. */
export function reviewImport(batchId: string, ends = NO_ENDS): ImportReview {
  return Wealth.importReview(batchId, ends.balancesJson, ends.cutoffOn);
}

/** Commits a preview batch in signed blocks and shows the result. `confirmed`
 * is the digest of the review agreed to; nothing else is ever written. The app
 * gets a turn after each block, told how far it is. */
export async function commitImport(
  batchId: string,
  confirmed: string,
  onProgress?: (done: number, total: number) => void,
  ends = NO_ENDS,
): Promise<ImportReport> {
  let progress = Wealth.importCommit(batchId, ends.balancesJson, ends.cutoffOn, confirmed);
  try {
    while (!progress.report) {
      onProgress?.(progress.done, progress.total);
      await new Promise((resolve) => setTimeout(resolve, 0));
      progress = Wealth.importStep(batchId);
    }
  } finally {
    // What is written stays, whatever stopped the rest.
    portfolio.set(Wealth.current());
    error.set(null);
    void save();
  }
  return progress.report;
}

/** Drops an uncommitted import batch. */
export function cancelQianjiImport(batchId: string): void {
  Wealth.importCancel(batchId);
}

/** Refreshes the screen when another device's changes arrive. */
function watchSync() {
  if (syncWatching) return;
  syncWatching = true;
  setInterval(() => {
    try {
      const status = Wealth.syncStatus();
      syncStatus.set(status);
      if (status.received !== lastReceived) {
        lastReceived = status.received;
        portfolio.set(Wealth.current());
        preview.set(null);
        void save();
      }
    } catch (reason) {
      console.warn("the sync status could not be read", reason);
    }
  }, 700);
}

/** Shows a snapshot without changing the document. */
export function showPreview(snapshot: Snapshot): void {
  preview.set(snapshot);
}

/** Returns to the current ledger. */
export function showLatest(): void {
  preview.set(null);
}

/** Merges what another tab or window of the app writes into this document. */
function watchOtherWindows() {
  if (watching) return;
  watching = true;
  Storage.on("change", ({ key, value }) => {
    if (!started || !value) return;
    if (dataDir !== null) {
      if (key === SAVED_KEY) void mergeStoredFiles();
      return;
    }
    if (key !== null && key !== SNAPSHOT_KEY) return;
    let decoded: string;
    try {
      decoded = decodeValue(value);
    } catch (reason) {
      console.warn("a ledger change from another window could not be opened", reason);
      return;
    }
    if (decoded === lastSaved) return;
    try {
      const merged = Wealth.importUpdate(decoded);
      lastSaved = decoded;
      portfolio.set(merged);
      preview.set(null);
    } catch (reason) {
      console.warn("a ledger change from another window could not be merged", reason);
    }
  });
}

/** Shows what another window wrote. */
async function mergeStoredFiles() {
  try {
    const merged = await withLedgerFiles(openNewFiles);
    if (!merged) return;
    portfolio.set(merged);
    preview.set(null);
    // Changes made in both at once may have been settled; most often nothing.
    void save();
  } catch (reason) {
    console.warn("a ledger change from another window could not be merged", reason);
  }
}

/** Stores what changed in the documents. What another window stored since the
 * last read is taken in first. */
// Saves run one after another: two at once could read the stored copy the other
// has not replaced yet, and lose what was just written.
let saving: Promise<void> = Promise.resolve();
export function save(): Promise<void> {
  saving = saving.then(saveNow);
  return saving;
}

async function saveNow() {
  try {
    if (dataDir === null) {
      const stored = await secureGet(SNAPSHOT_KEY);
      if (stored && stored !== lastSaved) Wealth.importUpdate(stored);
      const snapshot = Wealth.exportUpdate();
      lastSaved = snapshot;
      await secureSet(SNAPSHOT_KEY, snapshot);
    } else {
      await withLedgerFiles(async () => {
        const merged = openFiles.size > 0 ? await openNewFiles() : null;
        if (merged) portfolio.set(merged);
        await writeNextFile();
      });
    }
    saveError.set(null);
  } catch (reason) {
    saveError.set(errorText(reason));
  }
}

/** The currencies the app offers, each with its symbol and decimal places. */
export const CURRENCIES = Wealth.currencyCatalog();

/** A currency's symbol: the book's, else the app's list's, so one the book
 * does not have yet reads the same. Empty for a code neither knows. */
export function currencySymbol(code: string): string {
  const known = shown().currencies.find((item) => item.code === code) ?? CURRENCIES.find((item) => item.code === code);
  return known?.symbol ?? "";
}

/** An amount in the app's language, with the currency's own symbol: the
 * system's short one is "$" for US, Singapore and Hong Kong dollars alike. */
export function currencyText(amount: number, currency: string, options: Intl.NumberFormatOptions): string {
  const text = new Intl.NumberFormat(locale(), { style: "currency", currency, currencyDisplay: "code", ...options }).format(amount);
  const symbol = currencySymbol(currency) || currency;
  // The code is set off by a space; a symbol stands at the number.
  return /^\p{L}+$/u.test(symbol) ? text.replace(currency, () => symbol) : text.replace(new RegExp(`${currency}\\s?`), () => symbol);
}

/** Formats integer minor units as a currency string. */
export function money(minor: number, scale: number, currency: string): string {
  if (amountsMasked()) return "••••";
  return currencyText(minor / 10 ** scale, currency, { minimumFractionDigits: scale, maximumFractionDigits: scale });
}

/** Formats integer minor units with an explicit sign. */
export function signedMoney(minor: number, scale: number, currency: string): string {
  return `${minor >= 0 ? "+" : "−"}${money(Math.abs(minor), scale, currency)}`;
}

let commandCounter = 0;

/** A command id unique within this app run. */
export function nextCommandId(): string {
  commandCounter += 1;
  return `cmd-${Date.now().toString(36)}-${commandCounter}`;
}

/** Today's calendar day on the device's clock, `YYYY-MM-DD`. */
export function today(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Whether `text` is a calendar day in `YYYY-MM-DD` shape. */
export function validDate(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text.trim());
}

/** Formats integer minor units as an editable decimal string. */
export function decimalText(minor: number, scale: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  const unit = 10 ** scale;
  const whole = Math.floor(abs / unit);
  if (scale === 0) return `${sign}${whole}`;
  return `${sign}${whole}.${String(abs % unit).padStart(scale, "0")}`;
}

/** Parses a decimal string into integer minor units; null when it does not fit. */
export function parseMinor(text: string, scale: number): number | null {
  const cleaned = text.trim().replace(/[,，\s¥$]/g, "");
  if (!cleaned) return null;
  const match = /^(-?)(\d+)(?:\.(\d*))?$/.exec(cleaned);
  if (!match) return null;
  const fraction = match[3] ?? "";
  if (fraction.length > scale) return null;
  const whole = Number(match[2]);
  if (!Number.isSafeInteger(whole)) return null;
  const padded = fraction.padEnd(scale, "0");
  const minor = whole * 10 ** scale + (scale > 0 ? Number(padded || "0") : 0);
  if (!Number.isSafeInteger(minor)) return null;
  return (match[1] === "-" ? -1 : 1) * minor;
}

const KIND_KEYS: Record<string, string> = {
  cash: "state.kind.cash",
  bank: "state.kind.bank",
  credit: "state.kind.credit",
  loan: "state.kind.loan",
  investment: "state.kind.investment",
  property: "state.kind.property",
  vehicle: "state.kind.vehicle",
  collectible: "state.kind.collectible",
  receivable: "state.kind.receivable",
  payable: "state.kind.payable",
  saving: "state.kind.saving",
  wallet: "state.kind.wallet",
  prepaid: "state.kind.prepaid",
  social: "state.kind.social",
  other: "state.kind.other",
};

export function kindLabel(kind: string): string {
  const key = KIND_KEYS[kind];
  return key ? t(key) : kind;
}
