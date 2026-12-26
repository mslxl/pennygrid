// Automatic capture: an Android accessibility helper reads a payment page and
// sends a text snapshot here. Local deterministic rules turn it into a pending
// record and open the record form filled in with it; nothing enters the ledger
// until the user saves that form. Unknown or
// low-confidence pages may use the user's own cloud helper, never automatically
// and never instead of a page the local rules already recognized.

import { Clipboard, openUrl, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { errorText, lt } from "../i18n/runtime";
import { secureGet, secureSet } from "../settings/security";
import process from "process";
import type { CaptureParse } from "wealth-native";
import { Wealth } from "wealth-native";
import { decimalText, money, shown, today } from "../data/state";
import { recordOpen } from "../shell/links";
import { Button, Card, Chip, SectionLabel } from "../ui/ui";
import { prefillRecord } from "./record";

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
  cloud: boolean;
};

type Handled = { id: string; at: number };

/** Pending captures, newest first. They live on this install, not in Loro. */
export const pendingCaptures = signal<PendingCapture[]>([]);
export const captureLoaded = signal(false);
export const captureNotice = signal<string | null>(null);
export const cloudFallback = signal(false);
export const captureConsent = signal(false);

/** The pending capture to open in the record form once the ledger shows. */
const toRecord = signal<string | null>(null);
const cloudInputs = signal<Record<string, string>>({});

let loadPromise: Promise<void> | null = null;
let inboxStarted = false;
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
  } finally {
    captureLoaded.set(true);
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
    cloud: false,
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
  // The queue shows behind the form, for when it is closed without saving.
  reveal();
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
    const updated: PendingCapture = { ...item, parse, cloud: true };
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
    captureNotice.set(
      on ? t("capture.notice.cloudEnabled") : t("capture.notice.cloudDisabled"),
    );
  } catch (reason) {
    captureNotice.set(t("capture.notice.saveCloudFailed", { error: cleanError(reason) }));
  }
}

function SourceLine(props: { item: () => PendingCapture }) {
  const parse = () => props.item().parse;
  return (
    <View class="gap-1">
      <View class="flex-row flex-wrap items-center gap-2">
        <Text class="text-sm font-medium text-foreground">
          {lt(parse().sourceName) || parse().sourcePackage}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {parse().needsCloud
            ? t("capture.source.lowConfidence", { confidence: parse().confidence })
            : t("capture.source.localConfidence", { confidence: parse().confidence })}
        </Text>
        <If when={props.item().cloud}>
          <Text class="text-xs text-muted-foreground">{t("capture.source.cloudFallback")}</Text>
        </If>
      </View>
      <Text class="text-xs text-muted-foreground">
        {t("capture.source.detail", {
          template: lt(parse().template) || t("capture.source.noTemplate"),
          time: props.item().receivedAt.slice(0, 16).replace("T", " "),
        })}
      </Text>
    </View>
  );
}

function Evidence(props: { lines: () => string[]; warning?: boolean }) {
  return (
    <View class="gap-0.5">
      <Each of={props.lines()} key={(line) => line}>
        {(line) => (
          <Text
            classList={{
              "text-xs text-muted-foreground": !props.warning,
              "text-xs text-down": props.warning,
            }}
          >
            {lt(line())}
          </Text>
        )}
      </Each>
    </View>
  );
}

function CloudFallbackCard(props: { item: () => PendingCapture }) {
  const parse = () => props.item().parse;
  return (
    <If when={parse().needsCloud}>
      <View class="gap-2 rounded-(--radius) border border-dashed border-border bg-muted/30 p-3">
        <Text class="text-xs text-muted-foreground">
          {lt(parse().cloudReason) || t("capture.cloud.reasonFallback")}
        </Text>
        <If
          when={cloudFallback()}
        else={
          <View class="gap-1">
            <Button
              label={t("capture.cloud.enable")}
              variant="ghost"
              testID="capture-cloud-enable"
              onPress={() => void setCloudFallback(true)}
            />
          </View>
        }
      >
        <View class="gap-2">
          <Text class="text-xs text-muted-foreground">{t("capture.cloud.onHint")}</Text>
          <Button
            label={t("capture.cloud.copy")}
            variant="ghost"
            testID="capture-cloud-copy"
            onPress={() => void copyCloudRequest(props.item())}
          />
          <Input
            testID="capture-cloud-result"
            value={cloudInputs()[props.item().id] ?? ""}
            placeholder='{"kind":"expense","amount":"12.34",...}'
            onChange={(event) =>
              cloudInputs.set({ ...cloudInputs(), [props.item().id]: event.value })
            }
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground"
          />
          <View class="flex-row flex-wrap gap-2">
            <Button
              label={t("capture.cloud.apply")}
              testID="capture-cloud-apply"
              onPress={() => void applyCloudResult(props.item())}
            />
            <Button
              label={t("capture.cloud.disable")}
              variant="quiet"
              testID="capture-cloud-disable"
              onPress={() => void setCloudFallback(false)}
            />
          </View>
        </View>
        </If>
      </View>
    </If>
  );
}

function CaptureCard(props: { item: () => PendingCapture; index: number }) {
  const candidate = () => props.item().parse.candidate;
  const currency = () => candidate()?.currency || shown().baseCurrency;

  return (
    <Card testID={`capture-card-${props.index}`} class="gap-3">
      <SourceLine item={props.item} />

      <If
        when={candidate() !== null}
        else={
          <View class="gap-1">
            <Text class="text-sm font-medium text-foreground">
              {t("capture.card.noCandidateTitle")}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {t("capture.card.noCandidateDetail")}
            </Text>
          </View>
        }
      >
        <View class="flex-row flex-wrap items-baseline gap-2">
          <Text testID={`capture-amount-${props.index}`} class="text-xl font-semibold text-foreground">
            {money(candidate()?.amountMinor ?? 0, scaleFor(currency()), currency())}
          </Text>
          <Text class="text-sm text-foreground">{candidate()?.merchant ?? ""}</Text>
        </View>
      </If>

      <Evidence lines={() => props.item().parse.evidence} />
      <Evidence lines={() => props.item().parse.warnings} warning />

      <CloudFallbackCard item={props.item} />

      <View class="flex-row flex-wrap gap-2">
        <If when={candidate() !== null}>
          <Button
            label={t("capture.card.record")}
            testID={`capture-record-${props.index}`}
            onPress={() => toRecord.set(props.item().id)}
          />
        </If>
        <Button
          label={t("capture.card.ignore")}
          variant="ghost"
          testID={`capture-ignore-${props.index}`}
          onPress={() => void settleCapture(props.item().id, t("capture.notice.ignored"))}
        />
      </View>
    </Card>
  );
}

/**
 * The pending-capture inbox, on its own settings page. It never writes: each
 * capture is recorded by saving the record form it opens.
 */
export function CaptureInbox() {
  if (!inboxStarted) {
    inboxStarted = true;
    void ensureCaptureLoaded();
  }

  return (
    <Card testID="capture-inbox" class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="gap-1">
          <SectionLabel>{t("capture.inbox.title")}</SectionLabel>
          <Text class="text-base font-semibold text-foreground">
            {t("capture.inbox.pendingCount", { count: pendingCaptures().length })}
          </Text>
        </View>
        <Chip
          label={cloudFallback() ? t("capture.inbox.cloudOn") : t("capture.inbox.cloudOff")}
          selected={cloudFallback()}
          testID="capture-cloud-toggle"
          onPress={() => void setCloudFallback(!cloudFallback())}
        />
      </View>

      <Text class="text-sm text-muted-foreground">{t("capture.inbox.summary")}</Text>

      <If when={process.platform === "android"}>
        <View class="gap-2 rounded-(--radius) border border-border bg-muted/30 p-3">
          <Text class="text-xs text-muted-foreground">{t("capture.inbox.androidHint")}</Text>
          <If
            when={!captureConsent()}
            else={
              <Button
                label={t("capture.inbox.openSettings")}
                variant="ghost"
                testID="capture-open-settings"
                onPress={() => void consentToCapture()}
              />
            }
          >
            <Button
              label={t("capture.inbox.consent")}
              testID="capture-consent"
              onPress={() => void consentToCapture()}
            />
          </If>
        </View>
      </If>

      <If when={process.platform === "ios"}>
        <View class="gap-2 rounded-(--radius) border border-border bg-muted/30 p-3">
          <Text class="text-xs text-muted-foreground">{t("capture.inbox.iosHint")}</Text>
          <Button
            label={t("capture.inbox.openShortcuts")}
            variant="ghost"
            testID="capture-open-shortcuts"
            onPress={() => void openUrl("shortcuts://")}
          />
        </View>
      </If>

      <If when={captureNotice() !== null}>
        <Text testID="capture-notice" class="text-xs text-muted-foreground">
          {captureNotice() ?? ""}
        </Text>
      </If>

      <If
        when={captureLoaded()}
        else={
          <Text class="text-xs text-muted-foreground">{t("capture.inbox.loading")}</Text>
        }
      >
        <If
          when={pendingCaptures().length > 0}
          else={
            <View class="gap-1">
              <Text testID="capture-empty" class="text-xs text-muted-foreground">
                {t("capture.inbox.emptyTitle")}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {t("capture.inbox.emptyDetail")}
              </Text>
            </View>
          }
        >
          <View class="gap-3">
            <Each of={pendingCaptures()} key={(item) => item.id}>
              {(item) => <CaptureCard item={item} index={pendingCaptures().indexOf(item())} />}
            </Each>
          </View>
        </If>
      </If>
    </Card>
  );
}
