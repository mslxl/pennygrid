// Automatic capture: an Android accessibility helper reads a payment page, or
// the user takes a screenshot of one, and it comes here. Local deterministic
// rules turn its text into a pending record; what they cannot read, and every
// screenshot, goes to the user's own AI when one is set up (`captureAi.ts`).
// The record form then opens filled in with it: nothing enters the ledger
// until the user saves that form.

import { openUrl, Picker, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { errorText, lt } from "../i18n/runtime";
import { amountsMasked, locked, secureGet, secureSet } from "../settings/security";
import process from "process";
import type { CaptureParse } from "wealth-native";
import { Wealth } from "wealth-native";
import { decimalText, money, shown, today } from "../data/state";
import { openSetting, recordOpen, tab } from "../shell/links";
import { IconBadge } from "../ui/icons";
import { CategoryBadge, categoryById, categoryPath, SwitchRow } from "../ui/pickers";
import { DetailLines, GroupLine, joined, Quiet, ReviewRow, RowNote } from "../ui/reviewRow";
import { Action, Button, Card } from "../ui/ui";
import {
  aiReady,
  aiSees,
  askAi,
  captureAi,
  chatUrl,
  keepOnlyPictures,
  keepPicture,
  keepsApiKey,
  loadCaptureAi,
  resetCaptureAi,
  saveCaptureAi,
} from "./captureAi";
import type { CaptureAi } from "./captureAi";
import { prefillRecord, readPageId } from "./record";

const PENDING_KEY = "wealth.capture.pending";
const HANDLED_KEY = "wealth.capture.handled";
const CONSENT_KEY = "wealth.capture.consent";
const MAX_PENDING = 50;
const HANDLED_TTL = 24 * 60 * 60 * 1000;
/** The screenshots read at once. */
const MAX_PICKED = 10;

type PendingCapture = {
  id: string;
  snapshot: string;
  /** The name of the screenshot, empty for a page that came as text. */
  image: string;
  parse: CaptureParse;
  receivedAt: string;
};

type Handled = { id: string; at: number };

/** Pending captures, newest first. They live on this install, not in Loro. */
export const pendingCaptures = signal<PendingCapture[]>([]);
export const captureNotice = signal<string | null>(null);
export const captureConsent = signal(false);

/** The pending capture to open in the record form once the ledger shows. */
const toRecord = signal<string | null>(null);
/** The captures the AI is reading now, and why it could not read others. */
const aiReading = signal<string[]>([]);
const aiErrors = signal<Record<string, string>>({});

let loadPromise: Promise<void> | null = null;
let loaded = false;
/** Links that came before the queue could be read. */
let waitingLinks: string[] = [];
let handled: Handled[] = [];

function cleanError(reason: unknown): string {
  return errorText(reason);
}

function scaleFor(currency: string): number {
  return (
    shown().currencies.find((item) => item.code === currency)?.scale ?? shown().baseScale
  );
}

function accountFor(currency: string): string {
  const accounts = shown().accounts.filter((account) => !account.archived);
  return (
    accounts.find((account) => account.primaryCurrency === currency)?.id ??
    accounts[0]?.id ??
    ""
  );
}

function categoryFor(kind: string, hint: string): string {
  const categories = shown().categories.filter((category) => category.kind === kind);
  return (
    categories.find((category) => category.name === hint)?.id ??
    categories.find(
      (category) => hint !== "" && (category.name.includes(hint) || hint.includes(category.name)),
    )?.id ??
    categories[0]?.id ??
    ""
  );
}

/** Opens the record form with the capture that waits for it, if any. The app
 * calls this once the ledger is open and unlocked: a link can come before. */
export function openWaitingCapture(): void {
  const item = pendingCaptures().find((candidate) => candidate.id === toRecord());
  toRecord.set(null);
  const candidate = item?.parse.candidate;
  if (!item || !candidate) return;
  const kind = candidate.kind === "income" ? "income" : "expense";
  prefillRecord({
    kind,
    accountId: accountFor(candidate.currency),
    amount: decimalText(candidate.amountMinor, scaleFor(candidate.currency)),
    description: candidate.description,
    closeAfterSave: true,
    readPage: {
      id: item.id,
      currency: candidate.currency,
      categoryId: categoryFor(kind, candidate.categoryHint),
      day: candidate.occurredOn || today(),
      payee: candidate.merchant.trim(),
      warnings: item.parse.warnings.map(lt),
      onRecorded: () => void settleCapture(item.id, t("capture.notice.confirmed")),
    },
  });
  recordOpen.set(true);
}

function aliveHandled(list: Handled[]): Handled[] {
  const cutoff = Date.now() - HANDLED_TTL;
  return list.filter((item) => item.at >= cutoff);
}

/** Loads the queue once and takes the links that came before. The app calls
 * this whenever the ledger is open and unlocked: neither the queue nor the
 * AI's key can be read earlier. */
export async function startCapture(): Promise<void> {
  loadPromise ??= loadCaptureState();
  await loadPromise;
  loaded = true;
  if (locked()) return;
  const links = waitingLinks;
  waitingLinks = [];
  for (const link of links) await takeLink(link);
}

async function loadCaptureState() {
  try {
    const [raw, handledRaw, consent] = await Promise.all([
      secureGet(PENDING_KEY),
      secureGet(HANDLED_KEY),
      secureGet(CONSENT_KEY),
      loadCaptureAi(),
    ]);
    handled = aliveHandled(handledRaw ? (JSON.parse(handledRaw) as Handled[]) : []);
    captureConsent.set(consent === "yes");
    if (raw) {
      const list = JSON.parse(raw) as PendingCapture[];
      const valid = list.filter((item) => item && item.snapshot && item.parse && item.id);
      pendingCaptures.set(valid);
    }
    await dropPictures();
  } catch (reason) {
    captureNotice.set(t("capture.notice.loadFailed", { error: cleanError(reason) }));
  }
}

/** Deletes the screenshots no pending capture needs any more. */
async function dropPictures() {
  const needed = pendingCaptures().filter((item) => !item.parse.candidate).map((item) => item.image);
  await keepOnlyPictures(needed).catch((reason) => console.warn(String(reason)));
}

async function savePending(list: PendingCapture[]) {
  try {
    await secureSet(PENDING_KEY, JSON.stringify(list));
  } catch (reason) {
    captureNotice.set(t("capture.notice.savePendingFailed", { error: cleanError(reason) }));
  }
}

async function saveHandled(next: Handled[]) {
  handled = aliveHandled(next);
  try {
    await secureSet(HANDLED_KEY, JSON.stringify(handled));
  } catch (reason) {
    captureNotice.set(t("capture.notice.saveHandledFailed", { error: cleanError(reason) }));
  }
}

/** Queues a parsed page. Returns the pending capture it is, new or already
 * there, or null when it was recorded or ignored before. */
async function ingestParsed(snapshot: string, parse: CaptureParse, image: string): Promise<string | null> {
  if (handled.some((item) => item.id === parse.fingerprint)) {
    captureNotice.set(t("capture.notice.alreadyConfirmed"));
    return null;
  }
  const list = pendingCaptures();
  if (list.some((item) => item.id === parse.fingerprint)) {
    captureNotice.set(t("capture.notice.alreadyPending"));
    return parse.fingerprint;
  }
  const item: PendingCapture = {
    id: parse.fingerprint,
    snapshot,
    image,
    parse,
    receivedAt: new Date().toISOString(),
  };
  const next = [item, ...list].slice(0, MAX_PENDING);
  pendingCaptures.set(next);
  await savePending(next);
  captureNotice.set(
    parse.candidate
      ? t("capture.notice.addedCandidate", { source: lt(parse.sourceName) || parse.sourcePackage })
      : canAsk(item) ? null : t("capture.notice.addedUnrecognized"),
  );
  return item.id;
}

/** Reads a page or screenshot that just came: the record form opens with what
 * the local rules are sure of, and the AI reads the rest first. */
async function ingest(snapshot: string, image = ""): Promise<void> {
  try {
    const id = await ingestParsed(snapshot, Wealth.captureParse(snapshot), image);
    const item = pendingCaptures().find((candidate) => candidate.id === id);
    if (!item) return;
    if (canAsk(item)) await readWithAi(item.id);
    else toRecord.set(item.id);
  } catch (reason) {
    captureNotice.set(t("capture.notice.parseFailed", { error: cleanError(reason) }));
  } finally {
    await dropPictures();
  }
}

/** Queues a screenshot for the AI. */
async function ingestPicture(bytes: Uint8Array, source: string, capturedAt: string): Promise<void> {
  let image: string;
  try {
    image = keepPicture(bytes);
  } catch (reason) {
    captureNotice.set(t("capture.notice.pictureFailed", { error: cleanError(reason) }));
    return;
  }
  await ingest(JSON.stringify({ package: source, captured_at: capturedAt, image }), image);
}

/** Whether the AI may be asked about this one: it has to see for a screenshot. */
const canAsk = (item: PendingCapture) => item.parse.needsCloud && (item.image === "" ? aiReady() : aiSees());

/** Lets the AI read a pending capture. Its answer passes the same checks in
 * Rust whatever the model wrote, and is still only a guess to check. */
async function readWithAi(id: string): Promise<void> {
  const item = pendingCaptures().find((candidate) => candidate.id === id);
  if (!item || aiReading().includes(id)) return;
  aiReading.set([...aiReading(), id]);
  const { [id]: _, ...otherErrors } = aiErrors();
  aiErrors.set(otherErrors);
  const waits = () => pendingCaptures().some((candidate) => candidate.id === id);
  try {
    const parse = Wealth.captureApplyCloud(item.snapshot, await askAi(item.snapshot, item.image));
    // Recorded or ignored meanwhile.
    if (!waits()) return;
    const next = pendingCaptures().map((candidate) => (candidate.id === id ? { ...candidate, parse } : candidate));
    pendingCaptures.set(next);
    await savePending(next);
    await dropPictures();
    // Only for who still waits for it, not over what they went on to do.
    if (tab() === "review" && !recordOpen()) toRecord.set(id);
  } catch (reason) {
    if (waits()) aiErrors.set({ ...aiErrors(), [id]: cleanError(reason) });
  } finally {
    aiReading.set(aiReading().filter((other) => other !== id));
  }
}

/** Lets the user pick screenshots for the AI to read. */
export async function pickScreenshots(): Promise<void> {
  try {
    const picked = await Picker.pickImages({ multiple: true, limit: MAX_PICKED });
    const now = new Date();
    const at = `${today()}T${[now.getHours(), now.getMinutes(), now.getSeconds()].map((part) => String(part).padStart(2, "0")).join(":")}`;
    await Promise.all(
      picked.map(async ({ file }) => ingestPicture(new Uint8Array(await file.arrayBuffer()), "app.image", at)),
    );
  } catch (reason) {
    captureNotice.set(t("capture.notice.pictureFailed", { error: cleanError(reason) }));
  }
}

function decodePayload(value: string): string {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new TextDecoder().decode(bytes);
}

/** Handles `pennygrid://capture?payload=...`, a page's text from the Android
 * helper or the iOS App Intent, and `?image=...`, a screenshot the App Intent
 * left for the app. The URL is untrusted: the Rust parser bounds it, and every
 * record still waits for an explicit confirmation. */
export function handleCaptureLink(url: string, reveal: () => void): void {
  // The queue shows behind the form, for when it is closed without saving.
  reveal();
  if (loaded && !locked()) void takeLink(url);
  else waitingLinks.push(url);
}

async function takeLink(url: string): Promise<void> {
  const params = new URL(url).searchParams;
  const name = params.get("image");
  if (name) {
    let bytes: Uint8Array | null = null;
    try {
      bytes = Wealth.captureTakePicture(name);
    } catch (reason) {
      captureNotice.set(t("capture.notice.pictureFailed", { error: cleanError(reason) }));
      return;
    }
    if (bytes) await ingestPicture(bytes, "ios.shortcut", params.get("at") ?? "");
    else captureNotice.set(t("capture.ai.pictureGone"));
    return;
  }
  const payload = params.get("payload");
  if (!payload) {
    captureNotice.set(t("capture.notice.linkNoPayload"));
    return;
  }
  let snapshot: string;
  try {
    snapshot = decodePayload(payload);
  } catch {
    captureNotice.set(t("capture.notice.linkUndecodable"));
    return;
  }
  await ingest(snapshot);
}

/** Takes a capture off the queue; the same page is not added again. */
async function settleCapture(id: string, notice: string) {
  const next = pendingCaptures().filter((candidate) => candidate.id !== id);
  pendingCaptures.set(next);
  captureNotice.set(notice);
  await savePending(next);
  await saveHandled([...handled, { id, at: Date.now() }]);
  await dropPictures();
}

/** Forgets everything, after the local data was destroyed. */
export function resetCapture(): void {
  pendingCaptures.set([]);
  captureNotice.set(null);
  captureConsent.set(false);
  toRecord.set(null);
  aiErrors.set({});
  waitingLinks = [];
  handled = [];
  resetCaptureAi();
}

async function consentToCapture() {
  captureConsent.set(true);
  try {
    await secureSet(CONSENT_KEY, "yes");
  } catch (reason) {
    captureNotice.set(t("capture.notice.saveConsentFailed", { error: cleanError(reason) }));
  }
  try {
    await openUrl("intent:#Intent;action=android.settings.ACCESSIBILITY_SETTINGS;end");
  } catch (reason) {
    captureNotice.set(
      t("capture.notice.openSettingsFailed", { error: cleanError(reason) }),
    );
  }
}

const sourceName = (parse: CaptureParse) => lt(parse.sourceName) || parse.sourcePackage;

function CaptureRow(props: { item: PendingCapture; index: number }) {
  const parse = () => props.item.parse;
  const candidate = () => parse().candidate;
  const income = () => candidate()?.kind === "income";
  const category = () => categoryFor(income() ? "income" : "expense", candidate()?.categoryHint ?? "");
  const account = () => shown().accounts.find((item) => item.id === accountFor(candidate()?.currency ?? ""))?.name ?? "";
  const reading = () => aiReading().includes(props.item.id);
  const error = () => aiErrors()[props.item.id];
  // The AI may still find what the rules did not, and a missing amount is said
  // under the title already.
  const warnings = () => (reading() ? [] : parse().warnings.filter((line) => line !== "没有识别到金额"));
  const inForm = () => recordOpen() && readPageId() === props.item.id;
  const amount = () => {
    const read = candidate();
    return read ? `${income() ? "+" : "-"}${money(read.amountMinor, scaleFor(read.currency), read.currency)}` : "";
  };
  const ignore = () => (
    <Quiet
      label={t("capture.item.ignore")}
      testID={`capture-ignore-${props.index}`}
      onPress={() => void settleCapture(props.item.id, t("capture.notice.ignored"))}
    />
  );
  const ask = () => (
    <If when={canAsk(props.item) && !reading()}>
      <Action
        label={t(error() ? "capture.ai.retry" : "capture.ai.read")}
        testID={`capture-ai-${props.index}`}
        onPress={() => void readWithAi(props.item.id)}
      />
    </If>
  );
  return (
    <ReviewRow
      testID={`capture-item-${props.index}`}
      badge={
        <If when={candidate()} else={<IconBadge name="capture" color={token("muted-foreground")} />}>
          <CategoryBadge id={category()} name={categoryById(category())?.name ?? ""} />
        </If>
      }
      title={candidate()?.merchant || lt(candidate()?.description ?? "") || sourceName(parse())}
      subtitle={joined([
        candidate() ? t(income() ? "record.kind.income" : "record.kind.expense") : reading() ? "" : t(props.item.image ? "capture.ai.unread" : "capture.item.noAmount"),
        candidate() ? sourceName(parse()) : "",
        parse().template === "ai.read" ? t("capture.item.ai") : "",
        reading() ? t("capture.ai.reading") : candidate() && parse().needsCloud ? t("capture.item.lowConfidence", { confidence: parse().confidence }) : "",
      ])}
      details={() => (
        <DetailLines
          lines={candidate() ? [joined([categoryPath(category(), ""), account()]), candidate()?.occurredOn || today()] : []}
        />
      )}
      amount={
        <If when={candidate()}>
          <Text testID={`capture-amount-${props.index}`} class="text-sm font-medium" style={{ color: token(income() ? "up" : "down") }}>
            {amount()}
          </Text>
        </If>
      }
      decisions={
        <If when={candidate()} else={<>{ignore()}{ask()}</>}>
          <If
            when={!inForm()}
            else={<Text class="min-w-0 shrink text-xs text-muted-foreground">{t("capture.item.inForm")}</Text>}
          >
            {ignore()}
            {ask()}
            <Action label={t("capture.item.check")} testID={`capture-record-${props.index}`} onPress={() => toRecord.set(props.item.id)} />
          </If>
        </If>
      }
    >
      <If when={error()}>
        <RowNote alert testID={`capture-ai-error-${props.index}`} text={error() ?? ""} />
      </If>
      <Each of={warnings()} key={(line) => line}>{(line) => <RowNote alert text={lt(line())} />}</Each>
      <If when={parse().needsCloud && !reading() && parse().evidence.length > 0 && !amountsMasked()}>
        <RowNote text={joined(parse().evidence.map(lt))} />
      </If>
    </ReviewRow>
  );
}

/** The read pages that wait, on the review page. They are guesses: each is
 * recorded by saving the record form it opens. */
export function CaptureQueue() {
  return (
    <If when={pendingCaptures().length > 0}>
      <View testID="capture-queue" class="gap-0.5">
        <GroupLine left={t("app.settings.capture")} right={t("capture.item.guessed")} />
        <Each of={pendingCaptures()} key={(item) => item.id}>
          {(item) => <CaptureRow item={item()} index={pendingCaptures().indexOf(item())} />}
        </Each>
        <If when={pendingCaptures().some((item) => item.parse.needsCloud && !canAsk(item))}>
          <View class="flex-row flex-wrap items-center gap-x-2 gap-y-1 pl-12">
            <Text class="shrink text-xs text-muted-foreground">
              {t(aiReady() ? "capture.ai.blindHint" : "capture.ai.offHint")}
            </Text>
            <View role="button" testID="capture-ai-setup" onPress={() => openSetting("capture")} class="active:opacity-70">
              <Text class="text-xs text-primary">{t("capture.ai.setUp")}</Text>
            </View>
          </View>
        </If>
      </View>
    </If>
  );
}

type AiFields = Pick<CaptureAi, "endpoint" | "model" | "apiKey">;
/** What is typed and not saved yet. */
const aiDraft = signal<AiFields | null>(null);
const aiError = signal<string | null>(null);

async function saveAi(change: Partial<CaptureAi>): Promise<boolean> {
  try {
    await saveCaptureAi(change);
    aiError.set(null);
    return true;
  } catch (reason) {
    aiError.set(t("capture.ai.saveFailed", { error: cleanError(reason) }));
    return false;
  }
}

async function saveAiFields(fields: AiFields) {
  const trimmed = { endpoint: fields.endpoint.trim(), model: fields.model.trim(), apiKey: fields.apiKey.trim() };
  if (chatUrl(trimmed.endpoint) === null) aiError.set(t("capture.ai.endpointInvalid"));
  else if (trimmed.model === "") aiError.set(t("capture.ai.modelMissing"));
  else if (await saveAi(trimmed)) aiDraft.set(null);
}

function AiField(props: { field: keyof AiFields; label: string; placeholder: string; masked?: boolean }) {
  const fields = (): AiFields => aiDraft() ?? captureAi();
  return (
    <View class="gap-1">
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Input
        testID={`capture-ai-${props.field}`}
        value={fields()[props.field]}
        placeholder={props.placeholder}
        masked={props.masked}
        autoCapitalize="none"
        autoCorrect={false}
        onChange={(event) => {
          const { endpoint, model, apiKey } = fields();
          aiDraft.set({ endpoint, model, apiKey, [props.field]: event.value });
        }}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
    </View>
  );
}

/** The user's own AI: where it is, and whether it sees. */
function AiSettings() {
  const url = () => chatUrl((aiDraft() ?? captureAi()).endpoint);
  return (
    <Card testID="capture-ai-settings" class="gap-3">
      <SwitchRow
        title={t("capture.ai.title")}
        detail={t("capture.ai.detail")}
        checked={captureAi().enabled}
        onChange={(enabled) => void saveAi({ enabled })}
        testID="capture-ai-enabled"
      />
      <If when={captureAi().enabled}>
        <View class="gap-1">
          <AiField field="endpoint" label={t("capture.ai.endpoint")} placeholder="https://api.example.com/v1" />
          <If when={url()}>
            <Text testID="capture-ai-url" class="text-xs text-muted-foreground">
              {t(url()?.startsWith("http:") ? "capture.ai.sendsToPlain" : "capture.ai.sendsTo", { url: url() ?? "" })}
            </Text>
          </If>
        </View>
        <AiField field="model" label={t("capture.ai.model")} placeholder={t("capture.ai.modelPlaceholder")} />
        <View class="gap-1">
          <AiField field="apiKey" label={t("capture.ai.key")} placeholder={t("capture.ai.keyPlaceholder")} masked />
          <Text class="text-xs text-muted-foreground">
            {t(keepsApiKey() ? "capture.ai.keySealed" : "capture.ai.keySession")}
          </Text>
        </View>
        <If when={aiDraft() !== null}>
          <View class="flex-row">
            <Button label={t("capture.ai.save")} testID="capture-ai-save" onPress={() => void saveAiFields(aiDraft() ?? captureAi())} />
          </View>
        </If>
        <View class="h-px w-full bg-border" />
        <SwitchRow
          title={t("capture.ai.image")}
          detail={t("capture.ai.imageDetail")}
          checked={captureAi().image}
          onChange={(image) => void saveAi({ image })}
          testID="capture-ai-image"
        />
      </If>
      <If when={aiError() !== null}>
        <Text testID="capture-ai-settings-error" class="text-sm text-destructive">{aiError() ?? ""}</Text>
      </If>
    </Card>
  );
}

/** The settings page: how pages get here, and the AI that reads them. */
export function CaptureSettings() {
  aiDraft.set(null);
  aiError.set(null);
  return (
    <View class="gap-4">
      <Card testID="capture-settings" class="gap-3">
        <Text class="text-sm text-muted-foreground">{t("capture.settings.summary")}</Text>
        <If when={process.platform === "android"}>
          <Text class="text-xs text-muted-foreground">{t("capture.settings.androidHint")}</Text>
          <View class="flex-row">
            <If
              when={!captureConsent()}
              else={
                <Button
                  label={t("capture.settings.openSettings")}
                  variant="ghost"
                  testID="capture-open-settings"
                  onPress={() => void consentToCapture()}
                />
              }
            >
              <Button label={t("capture.settings.consent")} testID="capture-consent" onPress={() => void consentToCapture()} />
            </If>
          </View>
        </If>
        <If when={process.platform === "ios"}>
          <Text class="text-xs text-muted-foreground">{t("capture.settings.iosHint")}</Text>
          <View class="flex-row">
            <Button
              label={t("capture.settings.openShortcuts")}
              variant="ghost"
              testID="capture-open-shortcuts"
              onPress={() => void openUrl("shortcuts://")}
            />
          </View>
        </If>
        <If when={captureNotice() !== null}>
          <Text class="text-xs text-destructive">{captureNotice() ?? ""}</Text>
        </If>
      </Card>
      <AiSettings />
    </View>
  );
}
