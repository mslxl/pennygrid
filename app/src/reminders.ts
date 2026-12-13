// Five purely local reminders. Every reminder is derived from the last
// synchronized snapshot on this device: no server push, no background job.
// nsh 0.7.2 can show a notification but cannot schedule one, so the app checks
// while it runs and shows what is due. Quiet hours defer a reminder to the
// quiet period's end, and every reminder is keyed so it is shown once.
//
// A press can only open the app (the platform has no notification action
// buttons here). The app routes the press to the same confirm screen the
// action would have opened and offers the local-only actions in its own sheet.

import { Notifications, signal } from "nsh";
import type { NotificationPermission } from "nsh";
import { secureGet, secureSet } from "./security";
import {
  daysBetween,
  shiftDay,
  widgetConfigs,
} from "./widgets";
import { money, planDue, shown, today } from "./state";

const SETTINGS_KEY = "wealth.reminders.settings";
const STATE_KEY = "wealth.reminders.state";
const CHECK_INTERVAL_MS = 60_000;
const SNOOZE_MS = 60 * 60_000;

export type ReminderKind = "daily" | "plan" | "card" | "loan" | "budget";

export const REMINDER_KINDS: { id: ReminderKind; label: string; note: string }[] = [
  { id: "daily", label: "每日记账", note: "当天还没有流水时提醒" },
  { id: "plan", label: "计划待确认", note: "待确认的计划到期时提醒" },
  { id: "card", label: "信用卡账单", note: "还款日 T-3 与当天" },
  { id: "loan", label: "贷款还款", note: "还款日 T-1 与当天" },
  { id: "budget", label: "预算阈值", note: "跨过 80% / 100% 时提醒" },
];

export interface QuietHours {
  enabled: boolean;
  start: string;
  end: string;
}

export interface ReminderSettings {
  enabled: boolean;
  types: Record<ReminderKind, boolean>;
  dailyTime: string;
  quiet: QuietHours;
  showAmounts: boolean;
  /** Per-object switches; missing means on. */
  objects: Record<string, boolean>;
}

export type ReminderTarget =
  | { type: "record"; kind?: "expense" | "income" | "transfer"; description?: string }
  | { type: "import" }
  | { type: "plans" }
  | { type: "plan-review" }
  | { type: "budget"; id: string }
  | { type: "card"; id: string }
  | { type: "loan"; id: string }
  | { type: "goal"; id: string };

export interface Reminder {
  id: string;
  kind: ReminderKind;
  title: string;
  body: string;
  target: ReminderTarget;
  /** The local day the reminder belongs to. */
  day: string;
  /** A local-only action may be finished without opening a confirm screen. */
  localAction: "daily-skip" | "budget-mute" | null;
}

interface ReminderState {
  notified: Record<string, string>;
  deferred: Record<string, string>;
  skippedDaily: Record<string, string>;
  mutedBudget: Record<string, string>;
}

export const reminderSettings = signal<ReminderSettings>(defaultSettings());
export const reminderSettingsLoaded = signal(false);
/** What the current run showed; the settings card lists it for review. */
export const reminderInbox = signal<Reminder[]>([]);
export const reminderStatus = signal<string | null>(null);
export const notificationPermission = signal<NotificationPermission | null>(null);
/** The reminder whose notification was pressed, with its action sheet. */
export const reminderAction = signal<Reminder | null>(null);

let state: ReminderState = emptyState();
let loaded: Promise<void> | null = null;
let started = false;
let timer: ReturnType<typeof setInterval> | null = null;
let navigate: ((target: ReminderTarget) => void) | null = null;

function defaultSettings(): ReminderSettings {
  return {
    enabled: false,
    types: { daily: false, plan: true, card: true, loan: true, budget: true },
    dailyTime: "21:00",
    quiet: { enabled: true, start: "22:00", end: "08:00" },
    showAmounts: false,
    objects: {},
  };
}

function emptyState(): ReminderState {
  return { notified: {}, deferred: {}, skippedDaily: {}, mutedBudget: {} };
}

function parseSettings(raw: string | null): ReminderSettings {
  if (!raw) return defaultSettings();
  try {
    const value = JSON.parse(raw) as Partial<ReminderSettings>;
    const fallback = defaultSettings();
    return {
      enabled: value.enabled === true,
      types: { ...fallback.types, ...(value.types ?? {}) },
      dailyTime: validTime(value.dailyTime) ? value.dailyTime! : fallback.dailyTime,
      quiet: {
        enabled: value.quiet?.enabled !== false,
        start: validTime(value.quiet?.start) ? value.quiet!.start : fallback.quiet.start,
        end: validTime(value.quiet?.end) ? value.quiet!.end : fallback.quiet.end,
      },
      showAmounts: value.showAmounts === true,
      objects: value.objects && typeof value.objects === "object" ? value.objects : {},
    };
  } catch {
    return defaultSettings();
  }
}

function parseState(raw: string | null): ReminderState {
  if (!raw) return emptyState();
  try {
    const value = JSON.parse(raw) as Partial<ReminderState>;
    return {
      notified: value.notified ?? {},
      deferred: value.deferred ?? {},
      skippedDaily: value.skippedDaily ?? {},
      mutedBudget: value.mutedBudget ?? {},
    };
  } catch {
    return emptyState();
  }
}

export function validTime(text: string | undefined | null): text is string {
  return typeof text === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(text);
}

function minutesOf(text: string): number {
  const [hours, minutes] = text.split(":").map(Number);
  return hours * 60 + minutes;
}

function minutesNow(now: Date): number {
  return now.getHours() * 60 + now.getMinutes();
}

function atLeast(now: Date, time: string): boolean {
  return minutesNow(now) >= minutesOf(time);
}

function toMinutes(now: Date): string {
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function inQuiet(now: Date, quiet: QuietHours): boolean {
  if (!quiet.enabled) return false;
  const current = minutesNow(now);
  const start = minutesOf(quiet.start);
  const end = minutesOf(quiet.end);
  return start <= end
    ? current >= start && current < end
    : current >= start || current < end;
}

/** The next quiet period end after `now`, as an ISO timestamp. */
function quietEnd(now: Date, quiet: QuietHours): Date {
  const end = minutesOf(quiet.end);
  const result = new Date(now);
  result.setHours(Math.floor(end / 60), end % 60, 0, 0);
  if (minutesNow(now) >= end) result.setDate(result.getDate() + 1);
  return result;
}

export function loadReminders(): Promise<void> {
  if (loaded) return loaded;
  loaded = (async () => {
    try {
      const [rawSettings, rawState] = await Promise.all([
        secureGet(SETTINGS_KEY),
        secureGet(STATE_KEY),
      ]);
      reminderSettings.set(parseSettings(rawSettings));
      state = parseState(rawState);
      try {
        notificationPermission.set(await Notifications.permission());
      } catch {
        notificationPermission.set("unavailable");
      }
    } catch (reason) {
      reminderStatus.set(String(reason).replace(/^Error: /, ""));
    } finally {
      reminderSettingsLoaded.set(true);
    }
  })();
  return loaded;
}

function persistSettings(next: ReminderSettings): void {
  reminderSettings.set(next);
  void secureSet(SETTINGS_KEY, JSON.stringify(next)).catch(() => undefined);
}

function persistState(): void {
  const cutoff = shiftDay(today(), -120);
  state.notified = keepRecent(state.notified, cutoff);
  state.deferred = keepRecent(state.deferred, cutoff);
  state.skippedDaily = keepRecent(state.skippedDaily, cutoff);
  state.mutedBudget = keepRecent(state.mutedBudget, cutoff);
  void secureSet(STATE_KEY, JSON.stringify(state)).catch(() => undefined);
}

function keepRecent(entries: Record<string, string>, cutoff: string): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (value.slice(0, 10) >= cutoff) next[key] = value;
  }
  return next;
}

export function updateReminderSettings(patch: Partial<ReminderSettings>): void {
  persistSettings({ ...reminderSettings(), ...patch });
}

export function toggleReminderType(kind: ReminderKind): void {
  const settings = reminderSettings();
  persistSettings({
    ...settings,
    types: { ...settings.types, [kind]: !settings.types[kind] },
  });
}

export function setObjectReminder(key: string, enabled: boolean): void {
  const settings = reminderSettings();
  persistSettings({ ...settings, objects: { ...settings.objects, [key]: enabled } });
}

export function objectReminderEnabled(key: string): boolean {
  return reminderSettings().objects[key] !== false;
}

/** Asks for notification permission when the user turns reminders on. */
export async function enableReminders(): Promise<void> {
  updateReminderSettings({ enabled: true });
  try {
    const permission = await Notifications.requestPermission();
    notificationPermission.set(permission);
    reminderStatus.set(
      permission === "granted"
        ? "提醒已开启"
        : permission === "denied"
          ? "系统拒绝了通知权限；可在系统设置中重新开启"
          : "当前平台不能显示通知",
    );
  } catch (reason) {
    notificationPermission.set("unavailable");
    reminderStatus.set(String(reason).replace(/^Error: /, ""));
  }
}

export function disableReminders(): void {
  updateReminderSettings({ enabled: false });
}

/** Shows one notification even outside quiet hours, for checking the setup. */
export async function sendTestNotification(): Promise<void> {
  try {
    await Notifications.show({
      id: `wealth.reminder.test.${Date.now()}`,
      title: "Wealth 测试提醒",
      body: "通知可以显示；金额默认不会出现在提醒里。",
      silent: false,
    });
    reminderStatus.set("测试提醒已发送");
  } catch (reason) {
    reminderStatus.set(String(reason).replace(/^Error: /, ""));
  }
}

/** The five reminder types, evaluated against the last local snapshot. */
export function dueReminders(now = new Date()): Reminder[] {
  const settings = reminderSettings();
  if (!settings.enabled) return [];
  const book = shown();
  const day = today();
  const reminders: Reminder[] = [];

  if (settings.types.daily && !state.skippedDaily[`${book.bookId}:${day}`]) {
    if (atLeast(now, settings.dailyTime) && !hasPostedToday(book.transactions, day)) {
      reminders.push({
        id: `wealth.reminder.daily.${book.bookId}.${day}`,
        kind: "daily",
        title: "今天还没有记账",
        body: "花一分钟记下今天的支出；也可以在提醒里选择今天跳过。",
        target: { type: "record", kind: "expense" },
        day,
        localAction: "daily-skip",
      });
    }
  }

  if (settings.types.plan && atLeast(now, "09:00")) {
    for (const occurrence of planDue()?.review ?? []) {
      if (occurrence.scheduledOn > day) continue;
      const plan = book.plans.find((entry) => entry.id === occurrence.planId);
      if (!plan || plan.autoPost || !objectReminderEnabled(`plan:${plan.id}`)) continue;
      const amount = settings.showAmounts
        ? `，${money(occurrence.amountMinor, occurrence.scale, occurrence.currency)}`
        : "";
      reminders.push({
        id: `wealth.reminder.plan.${book.bookId}.${occurrence.id}`,
        kind: "plan",
        title: `${plan.name}待确认`,
        body: `${occurrence.scheduledOn} 的这期计划在等你确认${amount}。`,
        target: { type: "plan-review" },
        day,
        localAction: null,
      });
    }
  }

  if (settings.types.card && atLeast(now, "09:30")) {
    for (const card of book.creditCards) {
      if (!objectReminderEnabled(`card:${card.accountId}`)) continue;
      if (card.remainingMinor <= 0 || card.status === "已还" || card.status === "无账单") continue;
      const offset = daysBetween(day, card.dueOn);
      if (offset !== 3 && offset !== 0) continue;
      const amount = settings.showAmounts
        ? `，本期剩余 ${money(card.remainingMinor, card.scale, card.currency)}`
        : "";
      reminders.push({
        id: `wealth.reminder.card.${book.bookId}.${card.accountId}.${card.dueOn}.${offset}`,
        kind: "card",
        title: offset === 0 ? `${card.accountName}今天还款` : `${card.accountName}还有 3 天还款`,
        body: `${card.dueOn} 到期${amount}。打开账单或记一笔还款。`,
        target: { type: "card", id: card.accountId },
        day,
        localAction: null,
      });
    }
  }

  if (settings.types.loan && atLeast(now, "09:30")) {
    for (const plan of book.plans) {
      if (plan.loanMethod === "" || plan.settledOn !== "") continue;
      if (!objectReminderEnabled(`loan:${plan.id}`)) continue;
      const payment = plan.loanSchedule.find((entry) => entry.status !== "posted");
      if (!payment) continue;
      const offset = daysBetween(day, payment.scheduledOn);
      if (offset !== 1 && offset !== 0) continue;
      const amount = settings.showAmounts
        ? `，本期 ${money(payment.paymentMinor, plan.scale, plan.currency)}`
        : "";
      reminders.push({
        id: `wealth.reminder.loan.${book.bookId}.${plan.id}.${payment.scheduledOn}.${offset}`,
        kind: "loan",
        title: offset === 0 ? `${plan.name}今天还款` : `${plan.name}明天还款`,
        body: `${payment.scheduledOn} 的还款在等你${amount}。`,
        target: { type: "loan", id: plan.id },
        day,
        localAction: null,
      });
    }
  }

  if (settings.types.budget) {
    for (const budget of book.budgets) {
      if (!objectReminderEnabled(`budget:${budget.id}`)) continue;
      for (const target of budget.targets) {
        if (target.amountMinor <= 0) continue;
        for (const threshold of thresholdsOf(budget.alertThresholds)) {
          if (target.usedPercent < threshold) continue;
          const scopeKey = `${book.bookId}:${budget.id}:${target.scope}:${target.targetId}:${budget.periodKey}`;
          if (state.mutedBudget[scopeKey]) continue;
          const amount = settings.showAmounts
            ? `${money(target.actualMinor, budget.scale, budget.currency)} / ${money(target.amountMinor, budget.scale, budget.currency)}`
            : `已用 ${target.usedPercent}%`;
          reminders.push({
            id: `wealth.reminder.budget.${book.bookId}.${budget.id}.${target.scope}.${target.targetId}.${budget.periodKey}.${threshold}`,
            kind: "budget",
            title: threshold >= 100 ? `${budget.name}已超预算` : `${budget.name}接近上限`,
            body: `${target.name}${amount}，本周期还剩 ${Math.max(0, daysBetween(day, budget.periodEnd))} 天。`,
            target: { type: "budget", id: budget.id },
            day,
            localAction: "budget-mute",
          });
        }
      }
    }
  }

  return reminders;
}

function thresholdsOf(configured: number[]): number[] {
  const values = new Set<number>([80, 100]);
  for (const value of configured) {
    if (Number.isFinite(value) && value > 0) values.add(Math.round(value));
  }
  return [...values].sort((left, right) => left - right);
}

function hasPostedToday(
  transactions: { status: string; occurredOn: string }[],
  day: string,
): boolean {
  return transactions.some(
    (transaction) => transaction.status === "posted" && transaction.occurredOn === day,
  );
}

/** Evaluates and shows every reminder that is due and not yet shown. */
export async function evaluateReminders(now = new Date()): Promise<Reminder[]> {
  const settings = reminderSettings();
  if (!settings.enabled) {
    reminderStatus.set("提醒未开启");
    return [];
  }
  const book = shown();
  const due = dueReminders(now);
  const quiet = inQuiet(now, settings.quiet);
  const deferredUntil = quiet ? quietEnd(now, settings.quiet).toISOString() : "";
  const fresh: Reminder[] = [];

  for (const reminder of due) {
    const key = `${book.bookId}:${reminder.id}`;
    if (state.notified[key]) continue;
    const deferred = state.deferred[key];
    if (deferred && deferred > now.toISOString()) {
      reminderStatus.set(`免打扰中；提醒顺延到 ${toMinutes(new Date(deferred))}`);
      continue;
    }
    if (quiet) {
      state.deferred[key] = deferredUntil;
      reminderStatus.set(`免打扰中；提醒顺延到 ${toMinutes(quietEnd(now, settings.quiet))}`);
      continue;
    }
    state.notified[key] = now.toISOString();
    fresh.push(reminder);
  }

  if (fresh.length > 0) {
    reminderInbox.set([...fresh, ...reminderInbox()].slice(0, 8));
    let shownCount = 0;
    for (const reminder of fresh) {
      try {
        const shownNow = await Notifications.show({
          id: reminder.id,
          title: reminder.title,
          body: reminder.body,
          silent: false,
        });
        if (!shownNow) {
          reminderStatus.set("通知没有显示；检查系统通知权限");
          break;
        }
        shownCount += 1;
      } catch (reason) {
        reminderStatus.set(String(reason).replace(/^Error: /, ""));
        break;
      }
    }
    if (shownCount > 0) reminderStatus.set(`已提醒 ${shownCount} 条`);
  } else if (!quiet) {
    reminderStatus.set("没有到期的提醒");
  }
  persistState();
  return fresh;
}

/** Starts the local press listener and a one-minute check while the app runs.
 * `openTarget` routes a pressed reminder into the app. */
export function startReminders(openTarget: (target: ReminderTarget) => void): void {
  if (started) return;
  started = true;
  navigate = openTarget;
  void loadReminders();
  try {
    Notifications.on("press", ({ id }) => {
      const reminder = reminderInbox().find((entry) => entry.id === id) ?? fromId(id);
      if (!reminder) return;
      reminderAction.set(reminder);
      openTarget(reminder.target);
    });
  } catch (reason) {
    reminderStatus.set(String(reason).replace(/^Error: /, ""));
  }
  if (timer !== null) clearInterval(timer);
  timer = setInterval(() => {
    void evaluateReminders();
  }, CHECK_INTERVAL_MS);
}

/** Rebuilds the action sheet from a pressed notification's id, so a press
 * that launched the app still has its actions. */
function fromId(id: string): Reminder | null {
  const parts = id.split(".");
  if (parts[0] !== "wealth" || parts[1] !== "reminder") return null;
  const kind = parts[2] as ReminderKind;
  if (!REMINDER_KINDS.some((entry) => entry.id === kind)) return null;
  const bookId = parts[3] ?? "";
  if (bookId !== shown().bookId) return null;
  switch (kind) {
    case "daily":
      return {
        id,
        kind,
        title: "今天还没有记账",
        body: "记一笔，或今天跳过。",
        target: { type: "record", kind: "expense" },
        day: today(),
        localAction: "daily-skip",
      };
    case "plan":
      return {
        id,
        kind,
        title: "有一期计划待确认",
        body: "打开计划页确认入账或跳过。",
        target: { type: "plan-review" },
        day: today(),
        localAction: null,
      };
    case "card":
      return {
        id,
        kind,
        title: "信用卡还款提醒",
        body: "打开账单查看本期应还。",
        target: { type: "card", id: parts[4] ?? "" },
        day: today(),
        localAction: null,
      };
    case "loan":
      return {
        id,
        kind,
        title: "贷款还款提醒",
        body: "打开计划页查看下一期。",
        target: { type: "loan", id: parts[4] ?? "" },
        day: today(),
        localAction: null,
      };
    case "budget":
      return {
        id,
        kind,
        title: "预算提醒",
        body: "打开预算查看执行情况。",
        target: { type: "budget", id: parts[4] ?? "" },
        day: today(),
        localAction: "budget-mute",
      };
    default:
      return null;
  }
}

/** The local-only half of a notification action. Write actions open the app's
 * confirm page instead of writing from the notification. */
export function resolveReminderAction(action: "skip" | "mute" | "snooze"): void {
  const reminder = reminderAction();
  if (!reminder) return;
  const book = shown();
  const key = `${book.bookId}:${reminder.id}`;
  if (action === "skip" && reminder.kind === "daily") {
    state.skippedDaily[`${book.bookId}:${today()}`] = today();
    reminderStatus.set("今天不再提醒记账");
  } else if (action === "mute" && reminder.kind === "budget") {
    const parts = reminder.id.split(".");
    const budgetId = parts[4] ?? "";
    const scope = parts[5] ?? "";
    const targetId = parts[6] ?? "";
    const periodKey = parts[7] ?? "";
    const scopeKey = `${book.bookId}:${budgetId}:${scope}:${targetId}:${periodKey}`;
    state.mutedBudget[scopeKey] = today();
    reminderStatus.set("本周期不再提醒这个预算");
  } else if (action === "snooze") {
    state.deferred[key] = new Date(Date.now() + SNOOZE_MS).toISOString();
    reminderStatus.set("1 小时后再提醒");
  }
  state.notified[key] = new Date().toISOString();
  persistState();
  reminderAction.set(null);
}

/** Opens the reminder's confirm route and closes the sheet. */
export function openReminderAction(): void {
  const reminder = reminderAction();
  if (!reminder) return;
  reminderAction.set(null);
  navigate?.(reminder.target);
}

/** Deep-links the current reminder into the same target, for tests and the UI. */
export function routeReminder(reminder: Reminder): void {
  navigate?.(reminder.target);
}

/** A settings hint: whether any widget instance currently shows amounts. */
export function widgetsExposeAmounts(): boolean {
  return widgetConfigs().some((config) => config.showAmounts && !config.lockScreen);
}
