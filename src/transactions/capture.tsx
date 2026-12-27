// Automatic capture: an Android accessibility helper reads a payment page and
// sends a text snapshot here. Local deterministic rules turn it into a pending
// record and open the record form filled in with it; nothing enters the ledger
// until the user saves that form. Unknown or
// low-confidence pages may use the user's own cloud helper, never automatically
// and never instead of a page the local rules already recognized.

import { Clipboard, openUrl, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { errorText, lt } from "../i18n/runtime";
import { amountsMasked, secureGet, secureSet } from "../settings/security";
import process from "process";
import type { CaptureParse } from "wealth-native";
import { Wealth } from "wealth-native";
import { decimalText, money, shown, today } from "../data/state";
import { recordOpen } from "../shell/links";
import { IconBadge } from "../ui/icons";
import { CategoryBadge, categoryById, categoryPath, SwitchRow } from "../ui/pickers";
import { DetailLines, GroupLine, joined, Quiet, ReviewRow, RowNote } from "../ui/reviewRow";
import { Action, Button, Card } from "../ui/ui";
import { prefillRecord, readPageId } from "./record";

const PENDING_KEY = "wealth.capture.pending";
const HANDLED_KEY = "wealth.capture.handled";
const CLOUD_KEY = "wealth.capture.cloud";
const CONSENT_KEY = "wealth.capture.consent";
const MAX_PENDING = 50;
const HANDLED_TTL = 24 * 60 * 60 * 1000;

type PendingCapture = {
  id: string;
  snapshot: string;
  parse: CaptureParse;
  receivedAt: string;
};

type Handled = { id: string; at: number };

/** Pending captures, newest first. They live on this install, not in Loro. */
export const pendingCaptures = signal<PendingCapture[]>([]);
export const captureNotice = signal<string | null>(null);
export const cloudFallback = signal(false);
export const captureConsent = signal(false);

/** The pending capture to open in the record form once the ledger shows. */
const toRecord = signal<string | null>(null);
const cloudInputs = signal<Record<string, string>>({});

let loadPromise: Promise<void> | null = null;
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

/** Loads the queue once, before any link or screen can read or change it. */
export function ensureCaptureLoaded(): Promise<void> {
  if (!loadPromise) loadPromise = loadCaptureState();
  return loadPromise;
}

async function loadCaptureState() {
  try {
    const [raw, handledRaw, cloud, consent] = await Promise.all([
      secureGet(PENDING_KEY),
      secureGet(HANDLED_KEY),
      secureGet(CLOUD_KEY),
      secureGet(CONSENT_KEY),
    ]);
    handled = aliveHandled(handledRaw ? (JSON.parse(handledRaw) as Handled[]) : []);
    cloudFallback.set(cloud === "on");
    captureConsent.set(consent === "yes");
    if (raw) {
      const list = JSON.parse(raw) as PendingCapture[];
      const valid = list.filter((item) => item && item.snapshot && item.parse && item.id);
      pendingCaptures.set(valid);
    }
  } catch (reason) {
    captureNotice.set(t("capture.notice.loadFailed", { error: cleanError(reason) }));
  }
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
async function ingestParsed(snapshot: string, parse: CaptureParse): Promise<string | null> {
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
    parse,
    receivedAt: new Date().toISOString(),
  };
  const next = [item, ...list].slice(0, MAX_PENDING);
  pendingCaptures.set(next);
  await savePending(next);
  captureNotice.set(
    parse.candidate
      ? t("capture.notice.addedCandidate", { source: lt(parse.sourceName) || parse.sourcePackage })
      : t("capture.notice.addedUnrecognized"),
  );
  return item.id;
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

/** Handles `pennygrid://capture?payload=...` from the Android helper, the iOS
 * App Intent, desktop debugging and tests. Returns whether the link was a
 * capture link. The URL is untrusted: the Rust parser bounds it, and every
 * record still waits for an explicit confirmation. */
export async function handleCaptureLink(url: string, reveal: () => void): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "pennygrid:" || parsed.host !== "capture") return false;
  // The queue shows behind the form, for when it is closed without saving.
  reveal();
  const payload = parsed.searchParams.get("payload");
  if (!payload) {
    captureNotice.set(t("capture.notice.linkNoPayload"));
    return true;
  }
  let body: string;
  try {
    body = decodePayload(payload);
  } catch {
    captureNotice.set(t("capture.notice.linkUndecodable"));
    return true;
  }

  // The iOS App Intent sends OCR text plus the BYOK answer it already obtained.
  // The answer goes through the same Rust gate as every other cloud result.
  let wrapper: { kind?: unknown; snapshot?: unknown; cloud?: unknown } | null = null;
  try {
    const value = JSON.parse(body) as unknown;
    if (value && typeof value === "object" && "snapshot" in value) {
      wrapper = value as { kind?: unknown; snapshot?: unknown; cloud?: unknown };
    }
  } catch {
    // A plain snapshot is not wrapped; the existing path handles it.
  }
  if (
    wrapper !== null &&
    (wrapper.snapshot === null || typeof wrapper.snapshot !== "object" || Array.isArray(wrapper.snapshot))
  ) {
    captureNotice.set(t("capture.notice.linkNoSnapshot"));
    return true;
  }

  const snapshot = wrapper === null ? body : JSON.stringify(wrapper.snapshot);
  let id: string | null = null;
  await ensureCaptureLoaded();
  try {
    let parse = Wealth.captureParse(snapshot);
    if (parse.needsCloud && wrapper !== null && wrapper.cloud !== undefined && wrapper.cloud !== null) {
      try {
        parse = Wealth.captureApplyCloud(snapshot, JSON.stringify(wrapper.cloud));
      } catch (reason) {
        captureNotice.set(t("capture.notice.byokRejected", { error: cleanError(reason) }));
      }
    }
    id = await ingestParsed(snapshot, parse);
  } catch (reason) {
    captureNotice.set(t("capture.notice.parseFailed", { error: cleanError(reason) }));
  }
  toRecord.set(id);
  return true;
}

/** Takes a capture off the queue; the same page is not added again. */
async function settleCapture(id: string, notice: string) {
  const next = pendingCaptures().filter((candidate) => candidate.id !== id);
  pendingCaptures.set(next);
  captureNotice.set(notice);
  await savePending(next);
  await saveHandled([...handled, { id, at: Date.now() }]);
}

/** Forgets everything, after the local data was destroyed. */
export function resetCapture(): void {
  pendingCaptures.set([]);
  captureNotice.set(null);
  cloudFallback.set(false);
  captureConsent.set(false);
  toRecord.set(null);
  cloudInputs.set({});
  handled = [];
}

async function copyCloudRequest(item: PendingCapture) {
  try {
    const request = Wealth.captureCloudRequest(item.snapshot);
    await Clipboard.writeText(`${request.systemPrompt}\n\n${request.payloadJson}`);
    captureNotice.set(t("capture.notice.cloudCopied"));
  } catch (reason) {
    captureNotice.set(t("capture.notice.cloudRequestFailed", { error: cleanError(reason) }));
  }
}

async function applyCloudResult(item: PendingCapture) {
  const text = (cloudInputs()[item.id] ?? "").trim();
  if (text === "") {
    captureNotice.set(t("capture.notice.pasteCloudJson"));
    return;
  }
  try {
    const parse = Wealth.captureApplyCloud(item.snapshot, text);
    const updated: PendingCapture = { ...item, parse };
    const next = pendingCaptures().map((candidate) =>
      candidate.id === item.id ? updated : candidate,
    );
    pendingCaptures.set(next);
    cloudInputs.set({ ...cloudInputs(), [item.id]: "" });
    await savePending(next);
    captureNotice.set(t("capture.notice.cloudApplied"));
    toRecord.set(item.id);
  } catch (reason) {
    captureNotice.set(t("capture.notice.cloudInvalid", { error: cleanError(reason) }));
  }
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

async function setCloudFallback(on: boolean) {
  cloudFallback.set(on);
  try {
    await secureSet(CLOUD_KEY, on ? "on" : "off");
  } catch (reason) {
    captureNotice.set(t("capture.notice.saveCloudFailed", { error: cleanError(reason) }));
  }
}

const sourceName = (parse: CaptureParse) => lt(parse.sourceName) || parse.sourcePackage;

function CloudFallback(props: { item: PendingCapture; index: number }) {
  return (
    <View class="w-full flex-row flex-wrap items-center gap-2 pl-12">
      <Action label={t("capture.cloud.copy")} testID={`capture-cloud-copy-${props.index}`} onPress={() => void copyCloudRequest(props.item)} />
      <Input
        testID={`capture-cloud-result-${props.index}`}
        value={cloudInputs()[props.item.id] ?? ""}
        placeholder={t("capture.cloud.paste")}
        onChange={(event) => cloudInputs.set({ ...cloudInputs(), [props.item.id]: event.value })}
        class="min-w-40 flex-1 rounded-(--radius) border border-input bg-background px-3 py-1.5 text-sm text-foreground"
      />
      <Action label={t("capture.cloud.apply")} testID={`capture-cloud-apply-${props.index}`} onPress={() => void applyCloudResult(props.item)} />
    </View>
  );
}

function CaptureRow(props: { item: PendingCapture; index: number }) {
  const parse = () => props.item.parse;
  const candidate = () => parse().candidate;
  const income = () => candidate()?.kind === "income";
  const category = () => categoryFor(income() ? "income" : "expense", candidate()?.categoryHint ?? "");
  const account = () => shown().accounts.find((item) => item.id === accountFor(candidate()?.currency ?? ""))?.name ?? "";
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
        candidate() ? t(income() ? "record.kind.income" : "record.kind.expense") : t("capture.item.noAmount"),
        candidate() ? sourceName(parse()) : "",
        parse().template === "cloud.fallback" ? t("capture.item.cloud") : "",
        candidate() && parse().needsCloud ? t("capture.item.lowConfidence", { confidence: parse().confidence }) : "",
      ])}
      details={() => (
        <DetailLines
          lines={candidate() ? [joined([categoryPath(category(), ""), account()]), candidate()?.occurredOn || today()] : []}
        />
      )}
      amount={
        <If when={candidate()} else={ignore()}>
          <Text testID={`capture-amount-${props.index}`} class="text-sm font-medium" style={{ color: token(income() ? "up" : "down") }}>
            {amount()}
          </Text>
        </If>
      }
      decisions={
        <If when={candidate()}>
          <If
            when={!inForm()}
            else={<Text class="min-w-0 shrink text-xs text-muted-foreground">{t("capture.item.inForm")}</Text>}
          >
            {ignore()}
            <Action label={t("capture.item.check")} testID={`capture-record-${props.index}`} onPress={() => toRecord.set(props.item.id)} />
          </If>
        </If>
      }
    >
      <Each of={parse().warnings} key={(line) => line}>{(line) => <RowNote alert text={lt(line())} />}</Each>
      <If when={parse().needsCloud && parse().evidence.length > 0 && !amountsMasked()}>
        <RowNote text={joined(parse().evidence.map(lt))} />
      </If>
      <If when={parse().needsCloud && cloudFallback() && !inForm()}><CloudFallback item={props.item} index={props.index} /></If>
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
        <If when={pendingCaptures().some((item) => item.parse.needsCloud)}>
          <View class="flex-row flex-wrap items-center gap-x-2 gap-y-1 pl-12">
            <Text class="shrink text-xs text-muted-foreground">
              {t(cloudFallback() ? "capture.cloud.onHint" : "capture.cloud.offHint")}
            </Text>
            <If when={!cloudFallback()}>
              <View role="button" testID="capture-cloud-enable" onPress={() => void setCloudFallback(true)} class="active:opacity-70">
                <Text class="text-xs text-primary">{t("capture.cloud.enable")}</Text>
              </View>
            </If>
          </View>
        </If>
      </View>
    </If>
  );
}

/** The settings page: how pages get here, and the cloud fallback. */
export function CaptureSettings() {
  return (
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
      <View class="h-px w-full bg-border" />
      <SwitchRow
        title={t("capture.settings.cloudTitle")}
        detail={t("capture.settings.cloudDetail")}
        checked={cloudFallback()}
        onChange={(on) => void setCloudFallback(on)}
        testID="capture-cloud-toggle"
      />
      <If when={captureNotice() !== null}>
        <Text class="text-xs text-destructive">{captureNotice() ?? ""}</Text>
      </If>
    </Card>
  );
}
