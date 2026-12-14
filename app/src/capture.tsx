// Automatic capture: an Android accessibility helper reads a payment page and
// sends a text snapshot here. Local deterministic rules turn it into a pending
// record; nothing enters the ledger until the user confirms. Unknown or
// low-confidence pages may use the user's own cloud helper, never automatically
// and never instead of a page the local rules already recognized.

import { Clipboard, openUrl, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { errorText, lt } from "./i18n-runtime";
import { secureGet, secureSet } from "./security";
import process from "process";
import type { CaptureParse } from "wealth-native";
import { Wealth } from "wealth-native";
import {
  apply,
  canWrite,
  decimalText,
  money,
  nextCommandId,
  parseMinor,
  shown,
  today,
  validDate,
} from "./state";
import { Button, Card, Chip, SectionLabel } from "./ui";

const PENDING_KEY = "wealth.capture.pending";
const HANDLED_KEY = "wealth.capture.handled";
const CLOUD_KEY = "wealth.capture.cloud";
const CONSENT_KEY = "wealth.capture.consent";
const MAX_PENDING = 50;
const HANDLED_TTL = 24 * 60 * 60 * 1000;

type Draft = {
  kind: "expense" | "income";
  accountId: string;
  categoryId: string;
  amount: string;
  date: string;
  description: string;
};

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

const drafts = signal<Record<string, Draft>>({});
const cloudInputs = signal<Record<string, string>>({});

let loadPromise: Promise<void> | null = null;
let inboxStarted = false;let handled: Handled[] = [];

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

function draftFor(item: PendingCapture): Draft {
  const candidate = item.parse.candidate;
  const kind = candidate?.kind === "income" ? "income" : "expense";
  if (!candidate) {
    return {
      kind,
      accountId: accountFor(shown().baseCurrency),
      categoryId: categoryFor(kind, ""),
      amount: "",
      date: today(),
      description:
        item.parse.sourceName === ""
          ? t("capture.draft.screenPayment")
          : t("capture.draft.screenSource", { source: lt(item.parse.sourceName) }),
    };
  }
  const scale = scaleFor(candidate.currency);
  return {
    kind,
    accountId: accountFor(candidate.currency),
    categoryId: categoryFor(kind, candidate.categoryHint),
    amount: decimalText(candidate.amountMinor, scale),
    date: candidate.occurredOn === "" ? today() : candidate.occurredOn,
    description: candidate.description,
  };
}

function rememberDrafts(list: PendingCapture[]) {
  const next: Record<string, Draft> = { ...drafts() };
  for (const item of list) {
    if (next[item.id]) continue;
    try {
      next[item.id] = draftFor(item);
    } catch {
      // The ledger is still opening; the card computes its draft on first
      // render instead.
    }
  }
  drafts.set(next);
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
      rememberDrafts(valid);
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

async function ingestParsed(snapshot: string, parse: CaptureParse): Promise<boolean> {
  if (handled.some((item) => item.id === parse.fingerprint)) {
    captureNotice.set(t("capture.notice.alreadyConfirmed"));
    return false;
  }
  const list = pendingCaptures();
  if (list.some((item) => item.id === parse.fingerprint)) {
    captureNotice.set(t("capture.notice.alreadyPending"));
    return false;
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
  rememberDrafts(next);
  await savePending(next);
  captureNotice.set(
    parse.candidate
      ? t("capture.notice.addedCandidate", { source: lt(parse.sourceName) || parse.sourcePackage })
      : t("capture.notice.addedUnrecognized"),
  );
  return true;
}

/** Adds one snapshot to the local queue. It never writes the ledger. */
export async function ingestCapture(snapshot: string): Promise<boolean> {
  await ensureCaptureLoaded();
  try {
    return await ingestParsed(snapshot, Wealth.captureParse(snapshot));
  } catch (reason) {
    captureNotice.set(t("capture.notice.parseFailed", { error: cleanError(reason) }));
    return false;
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

/** Handles `wealth://capture?payload=...` from the Android helper, the iOS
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
  if (parsed.protocol !== "wealth:" || parsed.host !== "capture") return false;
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
  if (wrapper === null) {
    await ingestCapture(body);
    reveal();
    return true;
  }
  if (
    wrapper.snapshot === null ||
    typeof wrapper.snapshot !== "object" ||
    Array.isArray(wrapper.snapshot)
  ) {
    captureNotice.set(t("capture.notice.linkNoSnapshot"));
    return true;
  }

  const snapshot = JSON.stringify(wrapper.snapshot);
  await ensureCaptureLoaded();
  try {
    let parse = Wealth.captureParse(snapshot);
    if (parse.needsCloud && wrapper.cloud !== undefined && wrapper.cloud !== null) {
      try {
        parse = Wealth.captureApplyCloud(snapshot, JSON.stringify(wrapper.cloud));
      } catch (reason) {
        captureNotice.set(t("capture.notice.byokRejected", { error: cleanError(reason) }));
      }
    }
    await ingestParsed(snapshot, parse);
  } catch (reason) {
    captureNotice.set(t("capture.notice.parseFailed", { error: cleanError(reason) }));
  }
  reveal();
  return true;
}

function updateDraft(id: string, patch: Partial<Draft>) {
  const current = drafts()[id];
  if (!current) return;
  drafts.set({ ...drafts(), [id]: { ...current, ...patch } });
}

function pickDraftKind(id: string, kind: "expense" | "income") {
  updateDraft(id, { kind, categoryId: categoryFor(kind, "") });
}

async function confirmCapture(item: PendingCapture) {
  const draft = drafts()[item.id] ?? draftFor(item);
  if (!canWrite()) {
    captureNotice.set(t("capture.notice.readonly"));
    return;
  }
  const account = shown().accounts.find(
    (candidate) => candidate.id === draft.accountId && !candidate.archived,
  );
  if (!account) {
    captureNotice.set(t("capture.notice.selectAccount"));
    return;
  }
  const category = shown().categories.find(
    (candidate) => candidate.id === draft.categoryId && candidate.kind === draft.kind,
  );
  if (!category) {
    captureNotice.set(t("capture.notice.selectCategory"));
    return;
  }
  const currency = item.parse.candidate?.currency || account.primaryCurrency || shown().baseCurrency;
  const scale = scaleFor(currency);
  const minor = parseMinor(draft.amount, scale);
  if (minor === null || minor <= 0) {
    captureNotice.set(t("capture.notice.badAmount"));
    return;
  }
  if (!validDate(draft.date)) {
    captureNotice.set(t("capture.notice.badDate"));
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
        type: draft.kind === "expense" ? "post_expense" : "post_income",
        account_id: account.id,
        category_id: category.id,
        amount_minor: minor,
        currency,
        occurred_on: draft.date,
        description: draft.description.trim(),
      },
    }),
  );
  if (!ok) {
    captureNotice.set(t("capture.notice.confirmFailed"));
    return;
  }
  const next = pendingCaptures().filter((candidate) => candidate.id !== item.id);
  pendingCaptures.set(next);
  await savePending(next);
  await saveHandled([...handled, { id: item.id, at: Date.now() }]);
  captureNotice.set(
    t("capture.notice.confirmed", {
      amount: money(minor, scale, currency),
      description: draft.description.trim(),
    }),
  );
}

async function ignoreCapture(item: PendingCapture) {
  const next = pendingCaptures().filter((candidate) => candidate.id !== item.id);
  pendingCaptures.set(next);
  await savePending(next);
  await saveHandled([...handled, { id: item.id, at: Date.now() }]);
  captureNotice.set(t("capture.notice.ignored"));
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
    drafts.set({ ...drafts(), [item.id]: draftFor(updated) });
    cloudInputs.set({ ...cloudInputs(), [item.id]: "" });
    await savePending(next);
    captureNotice.set(t("capture.notice.cloudApplied"));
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
            <Text class="text-xs text-muted-foreground">{t("capture.cloud.offHint")}</Text>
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
  const draft = () => drafts()[props.item().id] ?? draftFor(props.item());
  const candidate = () => props.item().parse.candidate;
  const accounts = () => shown().accounts.filter((account) => !account.archived);
  const categories = () => shown().categories.filter((category) => category.kind === draft().kind);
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
        <View class="gap-2">
          <View class="flex-row flex-wrap items-baseline gap-2">
            <Text testID={`capture-amount-${props.index}`} class="text-xl font-semibold text-foreground">
              {money(
                candidate()?.amountMinor ?? 0,
                scaleFor(currency()),
                currency(),
              )}
            </Text>
            <Text class="text-sm text-foreground">{candidate()?.merchant ?? ""}</Text>
          </View>

          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">
              {t("capture.card.direction")}
            </Text>
            <View class="flex-row flex-wrap gap-2">
              <Chip
                label={t("capture.card.expense")}
                selected={draft().kind === "expense"}
                testID={`capture-kind-expense-${props.index}`}
                onPress={() => pickDraftKind(props.item().id, "expense")}
              />
              <Chip
                label={t("capture.card.income")}
                selected={draft().kind === "income"}
                testID={`capture-kind-income-${props.index}`}
                onPress={() => pickDraftKind(props.item().id, "income")}
              />
            </View>
          </View>

          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">
              {t("capture.card.account")}
            </Text>
            <View class="flex-row flex-wrap gap-2">
              <Each of={accounts()} key={(account) => account.id}>
                {(account) => (
                  <Chip
                    label={account().name}
                    selected={draft().accountId === account().id}
                    testID={`capture-account-${props.index}-${account().id}`}
                    onPress={() => updateDraft(props.item().id, { accountId: account().id })}
                  />
                )}
              </Each>
            </View>
          </View>

          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">
              {t("capture.card.category")}
            </Text>
            <View class="flex-row flex-wrap gap-2">
              <Each of={categories()} key={(category) => category.id}>
                {(category) => (
                  <Chip
                    label={category().name}
                    selected={draft().categoryId === category().id}
                    testID={`capture-category-${props.index}-${category().id}`}
                    onPress={() => updateDraft(props.item().id, { categoryId: category().id })}
                  />
                )}
              </Each>
            </View>
          </View>

          <View class="flex-col gap-3 sm:flex-row">
            <View class="flex-1 gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">
                {t("capture.card.amount", { currency: currency() })}
              </Text>
              <Input
                testID={`capture-field-amount-${props.index}`}
                value={draft().amount}
                keyboardType="decimal-pad"
                onChange={(event) => updateDraft(props.item().id, { amount: event.value })}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
              />
            </View>
            <View class="flex-1 gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">
                {t("capture.card.date")}
              </Text>
              <Input
                testID={`capture-field-date-${props.index}`}
                value={draft().date}
                onChange={(event) => updateDraft(props.item().id, { date: event.value })}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
              />
            </View>
          </View>

          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">
              {t("capture.card.description")}
            </Text>
            <Input
              testID={`capture-field-description-${props.index}`}
              value={draft().description}
              onChange={(event) => updateDraft(props.item().id, { description: event.value })}
              class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
            />
          </View>
        </View>
      </If>

      <Evidence lines={() => props.item().parse.evidence} />
      <Evidence lines={() => props.item().parse.warnings} warning />

      <CloudFallbackCard item={props.item} />

      <View class="flex-row flex-wrap gap-2">
        <If when={candidate() !== null}>
          <Button
            label={t("capture.card.confirm")}
            testID={`capture-confirm-${props.index}`}
            onPress={() => void confirmCapture(props.item())}
          />
        </If>
        <Button
          label={t("capture.card.ignore")}
          variant="ghost"
          testID={`capture-ignore-${props.index}`}
          onPress={() => void ignoreCapture(props.item())}
        />
      </View>
    </Card>
  );
}

/**
 * The pending-capture inbox, shown on the import screen. It never posts a
 * command by itself: the only write paths are the per-record confirm buttons.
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
