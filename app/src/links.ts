// The app's one `wealth://` router. Widgets, Android shortcuts, the iOS App
// Intent and notifications all use the same links, so an entry point can never
// drift from the screen the app actually has. Links are untrusted input: the
// router recognises a fixed set of hosts and ignores everything else.

import { UrlScheme, signal } from "nsh";
import { handleCaptureLink } from "./capture";
import { openAccountDetail } from "./overview";
import { focusPlansItem } from "./plans";
import { prefillRecord } from "./record";
import type { ReminderTarget } from "./reminders";

export type Tab = "home" | "record" | "activity" | "analytics" | "plans" | "import";

export const tab = signal<Tab>("home");

let started = false;

/** Routes one link. Unknown links stay inert; a capture link keeps its payload
 * handling in `capture.tsx`. */
export function routeUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== "wealth:") return;
  const host = parsed.host.toLowerCase();
  const segment = parsed.pathname.replace(/^\/+/, "").split("/")[0] ?? "";

  if (host === "capture") {
    void handleCaptureLink(url, () => tab.set("import"));
    return;
  }
  if (host === "screenshot") {
    tab.set("import");
    return;
  }
  if (host === "add") {
    const kind = parsed.searchParams.get("kind");
    tab.set("record");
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
    tab.set("activity");
    return;
  }
  if (host === "budget" && segment) {
    tab.set("plans");
    focusPlansItem("budget", decodeURIComponent(segment));
    return;
  }
  if (host === "goal" && segment) {
    tab.set("plans");
    focusPlansItem("goal", decodeURIComponent(segment));
    return;
  }
  if (host === "portfolio" && segment) {
    tab.set("home");
    openAccountDetail(decodeURIComponent(segment));
    return;
  }
  if (host === "card" && segment) {
    tab.set("home");
    openAccountDetail(decodeURIComponent(segment));
    return;
  }
  if (host === "plan-review") {
    tab.set("plans");
    focusPlansItem("review", "");
    return;
  }
  if (host === "loan" && segment) {
    tab.set("plans");
    focusPlansItem("loan", decodeURIComponent(segment));
    return;
  }
  if (host === "plan" && segment) {
    tab.set("plans");
    focusPlansItem("plan", decodeURIComponent(segment));
  }
}

/** Opens the screen a reminder's action refers to. */
export function routeTarget(target: ReminderTarget): void {
  switch (target.type) {
    case "record":
      tab.set("record");
      prefillRecord({
        kind: target.kind ?? "expense",
        description: target.description,
      });
      return;
    case "import":
      tab.set("import");
      return;
    case "plans":
      tab.set("plans");
      return;
    case "plan-review":
      tab.set("plans");
      focusPlansItem("review", "");
      return;
    case "budget":
      tab.set("plans");
      focusPlansItem("budget", target.id);
      return;
    case "goal":
      tab.set("plans");
      focusPlansItem("goal", target.id);
      return;
    case "card":
      tab.set("home");
      openAccountDetail(target.id);
      return;
    case "loan":
      tab.set("plans");
      focusPlansItem("loan", target.id);
      return;
  }
}

/** Listens for every `wealth://` link once. */
export function startLinks(): void {
  if (started) return;
  started = true;
  UrlScheme.on("open", ({ url }) => routeUrl(url));
}
