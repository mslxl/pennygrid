// The app's one `pennygrid://` router. Widgets, Android shortcuts, the iOS App
// Intent and notifications all use the same links, so an entry point can never
// drift from the screen the app actually has. Links are untrusted input: the
// router recognises a fixed set of hosts and ignores everything else.

import { UrlScheme, signal } from "nsh";
import { captureNotice, handleCaptureLink } from "../transactions/capture";
import { focusPlansItem } from "../plans/focus";
import { prefillRecord } from "../transactions/record";
import type { CatalogAsset } from "../investments/assetCatalog";
import type { ReminderTarget } from "../widgets/reminders";

export type Tab = "home" | "activity" | "review" | "analytics" | "plans" | "assets" | "settings";

/** Where the app is: the shell, links, widgets and reminders all move these. */
export const tab = signal<Tab>("home");
/** The record form is a panel over the current screen, not a screen. */
export const recordOpen = signal(false);
/** The open settings row (`import`, `capture`, `sync`, …), when on settings. */
export const settingOpen = signal<string | null>(null);
/** The account whose detail the assets screen shows. */
export const openedAccount = signal<string | null>(null);

export function openRecord(): void {
  prefillRecord({ closeAfterSave: false });
  recordOpen.set(true);
}

export function openSetting(id: string): void {
  recordOpen.set(false);
  closeOverlays();
  captureNotice.set(null);
  tab.set("settings");
  settingOpen.set(id);
}

function openReview(): void {
  recordOpen.set(false);
  closeOverlays();
  tab.set("review");
}

/** Every holding, the market search, an asset outside the book, one in it, and
 * the retirement plan with its Risk Lab:
 * pages that lie over the current screen, each over the ones before. */
export const holdingsOpen = signal(false);
export const marketOpen = signal(false);
export const quotedAsset = signal<CatalogAsset | null>(null);
export const openedInstrument = signal<string | null>(null);
export const fireOpen = signal(false);

/** Leaves the pages that lie over the current screen. */
export function closeOverlays(): void {
  holdingsOpen.set(false);
  marketOpen.set(false);
  quotedAsset.set(null);
  openedInstrument.set(null);
  fireOpen.set(false);
}

/** Opens one account's detail from a widget, notification or deep link. */
export function openAccountDetail(accountId: string): void {
  recordOpen.set(false);
  closeOverlays();
  tab.set("assets");
  openedAccount.set(accountId);
}

let started = false;

/** Routes one link. Unknown links stay inert; a capture link keeps its payload
 * handling in `capture.tsx`. */
export function routeUrl(url: string): void {
  closeOverlays();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== "pennygrid:") return;
  const host = parsed.host.toLowerCase();
  const segment = parsed.pathname.replace(/^\/+/, "").split("/")[0] ?? "";

  if (host === "capture") {
    handleCaptureLink(url, openReview);
    return;
  }
  if (host === "screenshot") {
    openReview();
    return;
  }
  if (host === "add") {
    const kind = parsed.searchParams.get("kind");
    openRecord();
    prefillRecord({
      kind:
        kind === "income" || kind === "transfer" || kind === "expense"
          ? kind
          : undefined,
      amount: parsed.searchParams.get("amount") ?? undefined,
      description: parsed.searchParams.get("description") ?? undefined,
      accountId: parsed.searchParams.get("account") ?? undefined,
    });
    return;
  }
  if (host === "search") {
    recordOpen.set(false);
    tab.set("activity");
    return;
  }
  if (host === "budget" && segment) {
    recordOpen.set(false);
    tab.set("plans");
    focusPlansItem("budget", decodeURIComponent(segment));
    return;
  }
  if (host === "goal" && segment) {
    recordOpen.set(false);
    tab.set("plans");
    focusPlansItem("goal", decodeURIComponent(segment));
    return;
  }
  if (host === "portfolio" && segment) {
    openAccountDetail(decodeURIComponent(segment));
    return;
  }
  if (host === "card" && segment) {
    openAccountDetail(decodeURIComponent(segment));
    return;
  }
  if (host === "plan-review") {
    recordOpen.set(false);
    tab.set("plans");
    focusPlansItem("review", "");
    return;
  }
  if (host === "loan" && segment) {
    recordOpen.set(false);
    tab.set("plans");
    focusPlansItem("loan", decodeURIComponent(segment));
    return;
  }
  if (host === "plan" && segment) {
    recordOpen.set(false);
    tab.set("plans");
    focusPlansItem("plan", decodeURIComponent(segment));
  }
}

/** Opens the screen a reminder's action refers to. */
export function routeTarget(target: ReminderTarget): void {
  closeOverlays();
  switch (target.type) {
    case "record":
      openRecord();
      prefillRecord({
        kind: target.kind ?? "expense",
        description: target.description,
      });
      return;
    case "import":
      openSetting("import");
      return;
    case "plans":
      recordOpen.set(false);
      tab.set("plans");
      return;
    case "plan-review":
      recordOpen.set(false);
      tab.set("plans");
      focusPlansItem("review", "");
      return;
    case "budget":
      recordOpen.set(false);
      tab.set("plans");
      focusPlansItem("budget", target.id);
      return;
    case "goal":
      recordOpen.set(false);
      tab.set("plans");
      focusPlansItem("goal", target.id);
      return;
    case "card":
      openAccountDetail(target.id);
      return;
    case "loan":
      recordOpen.set(false);
      tab.set("plans");
      focusPlansItem("loan", target.id);
      return;
  }
}

/** Listens for every `pennygrid://` link once. */
export function startLinks(): void {
  if (started) return;
  started = true;
  UrlScheme.on("open", ({ url }) => routeUrl(url));
}
