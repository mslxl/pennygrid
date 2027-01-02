// `nsh test` opens the app headless, on a fresh engine per test, and takes the
// steps a user would. The ledger lives in the Rust/Loro module
// (`ext/wealth-native`), so these tests exercise the real documents and their
// derived balances, not a mock.

import { expect, open, test } from "nsh/test";
import type { StubRequest, StubResponse } from "nsh/test";
import { Wealth } from "wealth-native";

/** Storage of an app whose first-run guide is already finished. */
// Amounts are typed into text fields; the keypad has its own tests.
const ONBOARDED = { "wealth.onboarding": "done", "wealth.entry.keypad": "off" };

type AppHandle = Awaited<ReturnType<typeof open>>;

// ---------------------------------------------------------------- navigation
// The shell keeps account actions in Assets (forms in a side sheet, rare ones
// behind ⋮), preferences as rows of Settings, and the record form as a panel.

/** Presses a sidebar item, `tab-<id>`. The desktop sidebar drops its testIDs
 * (shell.tsx `SideItem`), so fall back to its accessibility label. */
const TAB_LABELS: Record<string, string> = {
  home: "概览",
  activity: "流水",
  review: "待审核",
  analytics: "分析",
  plans: "规划",
  assets: "资产",
  settings: "设置",
  record: "记一笔",
  more: "更多",
};
async function tab(app: AppHandle, id: keyof typeof TAB_LABELS) {
  await app.press(app.shows(`id:tab-${id}`) ? `id:tab-${id}` : `label:${TAB_LABELS[id]}`);
}

/** The Assets account list, leaving any open account detail. */
async function assetsList(app: AppHandle) {
  await tab(app, "assets");
  if (app.shows("id:account-back")) await app.press("id:account-back");
}

/** Opens a sheet from the Assets ⋮ menu. */
async function assetsMenu(app: AppHandle, item: "cross") {
  await assetsList(app);
  await app.press("id:assets-more");
  await app.press(`id:menu-${item}`);
}

/** Sets the cash account's balance from its detail (Edit balance, set directly: its opening
 * balance on a new account), then goes back to Assets. */
async function postOpening(app: AppHandle, amount: string, options: { date?: string; currency?: string } = {}) {
  await openAccount(app, "现金");
  await app.press("id:account-edit-balance");
  await app.waitFor("id:balance-editor");
  if (options.currency) await app.press(`id:balance-currency-${options.currency}`);
  await app.type("id:balance-new", amount);
  if (options.date) await pickDay(app, "balance-date", options.date);
  await app.press("id:balance-save");
  await app.waitFor("id:balance-editor", { state: "gone" });
  await app.press("id:account-back");
  await app.waitFor("id:account-back", { state: "gone" });
}

/** Creates an account from Assets › New account (kind, no bank, name, and a
 * currency when given), then closes the sheet. */
async function createAccount(app: AppHandle, name: string, kind: string, currency?: string, institution?: string) {
  await assetsList(app);
  await app.press("id:assets-new-account");
  await app.press(`id:account-kind-${kind}`);
  if (institution) await app.press(`id:institution-${institution}`);
  else if (app.shows("id:account-bank-skip")) await app.press("id:account-bank-skip");
  await app.clear("id:account-name");
  await app.type("id:account-name", name);
  if (currency) {
    if (app.shows("id:account-currency")) {
      await app.press("id:account-currency");
      await app.press(`id:account-currency-${currency}`);
    } else if (app.shows(`id:account-primary-${currency}`)) {
      await app.press(`id:account-primary-${currency}`);
    }
  }
  await app.press("id:create-account");
  await app.waitFor("id:assets-new-account");
  await app.waitFor(`text:${name}`);
}

/** Opens an account's detail in Assets, on one of its segments when given. */
async function openAccount(
  app: AppHandle,
  name: string,
  segment?: "overview" | "activity" | "holdings" | "bills" | "settings",
) {
  await assetsList(app);
  if (app.shows("id:sheet-close")) await closeSheet(app);
  await app.press(`text:${name} >> nth=0`);
  // A multi-currency account opens its balances first (a press on an open
  // one folds them).
  if (!app.shows("id:account-back") && !app.shows("text:查看账户详情")) await app.press(`text:${name} >> nth=0`);
  if (!app.shows("id:account-back")) await app.press("text:查看账户详情 >> nth=0");
  await app.waitFor("id:account-back");
  if (segment) await app.press(`id:seg-${segment}`);
}

/** Makes an account hold `codes` besides its own currency, paying as `mode`
 * says, from its Settings. */
async function makeMultiCurrency(app: AppHandle, name: string, codes: string[], mode: "fixed" | "spend") {
  await openAccount(app, name, "settings");
  await app.press("id:account-multi");
  for (const code of codes) {
    await app.press("id:account-held-add");
    await app.press(`id:account-held-add-${code}`);
  }
  await app.press(`id:account-mode-${mode}`);
  await app.press("id:account-currencies-save");
  await app.waitFor("text:已保存。");
  await app.press("id:account-back");
}

/** Opens an investment account's holdings view. Investment writes use the
 * unified Record transfer flow. */
async function openInvestment(app: AppHandle, name: string) {
  await openAccount(app, name);
  await app.press("id:seg-holdings");
  await app.waitFor("id:position-display");
}

/** Opens one row of Settings. */
async function goSetting(app: AppHandle, id: string) {
  await tab(app, "settings");
  await app.press(`id:setting-${id}`);
}

/** Closes the record panel and waits for it to slide out. */
async function closeRecord(app: AppHandle) {
  await app.press("id:record-close");
  await app.waitUntil(() => !app.shows("id:record-amount"));
}

/** Closes the open sheet and waits for it to slide out. */
async function closeSheet(app: AppHandle) {
  await app.press("id:sheet-close");
  await app.waitUntil(() => !app.shows("id:sheet-close"));
}

/** Opens the record panel; the sidebar item toggles it, so only when closed. */
/** A fixed moment for tests that pick days on a calendar: 2026-12-18 12:00. */
const DEC_18 = { time: new Date(2026, 11, 18, 12, 0) };

/** Picks a day (`YYYY-MM-DD`) of the month the date-time field `id` shows. */
async function pickDay(app: AppHandle, id: string, day: string) {
  await app.press(`id:${id}`);
  await app.press(`id:${id}-day-${day}`);
  await app.press(`id:${id}-done`);
}

async function openRecord(app: AppHandle) {
  if (!app.shows("id:record-amount")) await tab(app, "record");
  await app.waitFor("id:record-amount");
}

/** Picks the file `onPick` offers and waits for the import window. */
async function pickImport(app: AppHandle) {
  await app.waitFor("id:import-pick");
  await app.press("id:import-pick");
  await app.waitFor("id:import-summary");
}

/** Goes through to the end of the import and gives both confirmations. */
async function confirmImport(app: AppHandle) {
  await app.press("id:import-step-balances");
  await app.press("id:import-commit");
  await app.waitFor("id:import-confirm-accounts");
  await app.press("id:import-confirm-accounts");
  await app.waitFor("id:import-confirm-contents");
  await app.press("id:import-confirm-contents");
  await app.waitFor("id:import-report");
}

/** Opens a Plans form (`plan`, `installment`, `loan`, `saving`, `budget`,
 * `goal`) in the sheet, on the sub-view that lists what it creates. */
async function planForm(
  app: AppHandle,
  kind: "plan" | "installment" | "loan" | "saving" | "budget" | "goal",
) {
  const segment = kind === "budget" ? "budgets" : kind === "goal" ? "goals" : "plans";
  await tab(app, "plans");
  await app.press(`id:seg-${segment}`);
  await app.press("id:plans-new");
  await app.press(`id:plans-new-${kind}`);
}

/** Opens an expense's detail in Activity and starts a linked refund or
 * reimbursement from it. */
async function startRecovery(app: AppHandle, description: string, kind: "refund" | "reimbursement") {
  await tab(app, "activity");
  await app.press(`id:activity-scroll >> text:${description}`);
  await app.waitFor("id:tx-detail");
  await app.press(`id:start-${kind}`);
  await app.waitFor(kind === "refund" ? "id:recovery-target" : "id:reimburse-form");
}

/** Scrolls the scroll view around `selector` until it is fully on screen. */
async function reveal(app: AppHandle, selector: string) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const box = app.layout(selector);
    if (!box || !box.clipped) return;
    await app.scroll(selector, box.y > 450 ? 400 : -400);
  }
}

test("records an opening balance and derives the net worth", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "12345.67");
  await app.waitFor("¥12,345.67");
  await tab(app, "home");
  expect(app.texts()).toContain("期初余额");
});

test("records an expense and moves balances, category totals and net worth", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");

  await openRecord(app);
  await app.type("id:record-amount", "88.50");
  await app.type("id:record-description", "午饭");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await tab(app, "home");
  await app.waitFor("¥911.50");
  await tab(app, "analytics");
  await app.waitFor("id:analytics-category-cat-food");
  expect(app.texts()).toContain("餐饮");
  expect(app.texts()).toContain("¥88.50");

  await tab(app, "activity");
  await app.waitFor("午饭");
});

test("edits a transaction and re-derives its totals", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");
  await openRecord(app);
  await app.type("id:record-amount", "88.50");
  await app.type("id:record-description", "午饭");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await tab(app, "activity");
  await app.press("text:午饭");
  await app.waitFor("流水详情");
  await app.clear("id:edit-amount");
  await app.type("id:edit-amount", "125.50");
  await app.press("id:edit-category-cat-transport");
  await app.press("id:save-edit");
  await app.waitFor("id:activity-scroll");
  expect(app.texts()).toContain("-¥125.50");

  await tab(app, "home");
  await app.waitFor("¥874.50");
  await tab(app, "analytics");
  await app.waitFor("id:analytics-category-cat-transport");
  expect(app.texts()).toContain("交通");
  expect(app.texts()).toContain("¥125.50");
});

test("repays a credit card without counting the transfer as spending", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");

  await createAccount(app, "招行信用卡", "credit");

  // Spend 200 on the card: the liability grows and net worth falls.
  await openRecord(app);
  await app.press("id:record-dock >> text:招行信用卡");
  await app.type("id:record-amount", "200");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await tab(app, "home");
  await app.waitFor("¥800.00");
  await tab(app, "analytics");
  await app.waitFor("id:analytics-category-cat-food");
  expect(app.texts()).toContain("餐饮");
  expect(app.texts()).toContain("¥200.00");

  // Repay 150 from cash: assets and liabilities fall together, net worth and
  // the category total stay where they were.
  await openRecord(app);
  await app.press("id:record-kind-transfer");
  await app.press("id:transfer-from");
  await app.press("label:从 现金");
  await app.press("id:transfer-to");
  await app.press("label:到 招行信用卡");
  await app.type("id:record-amount", "150");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await tab(app, "home");
  await app.waitFor("¥850.00");
  await tab(app, "analytics");
  await app.press("id:seg-networth");
  await app.waitFor("id:analytics-liabilities");
  expect(app.texts()).toContain("¥50.00");
  await app.press("id:seg-consumption");
  await app.waitFor("id:analytics-category-cat-food");
  expect(app.texts()).toContain("¥200.00");

  await openAccount(app, "招行信用卡");
  expect(app.texts()).toContain("-¥50.00");

  await tab(app, "activity");
  await app.waitFor("还款");
  expect(
    app.texts().some((text) => text.startsWith("转账 · 现金 → 招行信用卡")),
  ).toBe(true);
});

test("links a refund and a reimbursement to an expense", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");

  await openRecord(app);
  await app.type("id:record-amount", "200");
  await app.type("id:record-description", "午饭");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  // A refund or reimbursement starts from the expense's detail, already
  // linked to it, with the open amount prefilled.
  await startRecovery(app, "午饭", "refund");
  await app.clear("id:record-amount");
  await app.type("id:record-amount", "50");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await startRecovery(app, "午饭", "reimbursement");
  expect(app.value("id:reimburse-amount")).toBe("150.00");
  await app.clear("id:reimburse-amount");
  await app.type("id:reimburse-amount", "120");
  await app.waitFor("text:还差的 ¥30.00 之后会到账");
  await app.press("id:reimburse-save");
  await app.waitUntil(() => !app.shows("id:reimburse-form"));

  await tab(app, "home");
  await app.waitFor("¥970.00");
  await tab(app, "analytics");
  await app.waitFor("id:analytics-category-cat-food");
  expect(app.texts()).toContain("餐饮");
  expect(app.texts()).toContain("¥30.00");

  await tab(app, "activity");
  await app.press("text:午饭");
  await app.waitFor("id:tx-detail");
  expect(app.texts()).toContain("部分报销");
  // The expense and its reimbursement lead to each other.
  await app.press("id:tx-related >> text:报销 · 午饭");
  await app.waitFor("text:关联原支出「午饭」，冲减其分类合计。");
  await app.press("id:tx-related >> text:午饭");
  await app.waitFor("id:edit-amount");
  await app.press("id:sheet-back");
  await app.waitFor("text:关联原支出「午饭」，冲减其分类合计。");
  await app.press("id:sheet-back");
  await app.waitFor("id:edit-amount");
  expect(app.texts()).toContain("¥120.00");
  expect(app.texts()).toContain("¥30.00");
  await closeSheet(app);
  await app.waitFor("id:activity-scroll");
});

test("reimburses everything awaited, or an event's expenses, with one total", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");
  await createAccount(app, "工资卡", "bank");
  await goSetting(app, "events");
  await app.press("id:event-new");
  await app.type("id:event-name", "出差");
  await app.press("id:event-save");
  await app.waitFor("id:event-出差");
  const spend = async (amount: string, name: string, mark: boolean, event: boolean) => {
    await openRecord(app);
    await app.type("id:record-amount", amount);
    await app.type("id:record-description", name);
    if (mark) await app.press("id:record-reimbursable");
    if (event) {
      await app.press("id:record-event");
      await app.press("id:record-event-出差");
    }
    await app.press("id:save-record");
    await app.waitFor("id:record-saved");
    await closeRecord(app);
  };
  await spend("100", "打车", true, false);
  await spend("200", "住宿", true, false);
  await spend("30", "高铁", false, true);
  await spend("50", "晚饭", false, true);

  await tab(app, "home");
  await app.waitFor("text:待报销 2 笔 · ¥300.00");
  await app.press("id:home-awaiting");
  await app.waitFor("id:awaiting-reimburse");
  expect(app.shows("id:activity-scroll >> text:高铁")).toBe(false);

  // Less arrives, in another account than the paying one, with more to come:
  // the older expense is settled first.
  await app.press("id:awaiting-reimburse");
  await app.waitFor("id:reimburse-form");
  await app.press("id:reimburse-account");
  await app.press("id:reimburse-account-acc-cash");
  await app.clear("id:reimburse-amount");
  await app.type("id:reimburse-amount", "250");
  await app.press("id:reimburse-more");
  await app.press("text:确认 ¥250.00 到账 现金");
  await app.waitUntil(() => !app.shows("id:reimburse-form"));
  await app.waitFor("text:待报销 1 笔 · ¥50.00");

  // What arrived together says so, and its parts lead to each other.
  await app.press("id:awaiting-toggle");
  await app.waitFor("text:同次到账共 ¥250.00");
  await app.press("id:activity-scroll >> text:报销 · 打车");
  await app.waitFor("id:tx-payment");
  await app.waitFor("id:tx-payment >> text:¥250.00");
  await app.press("id:tx-payment >> text:报销 · 住宿");
  await app.waitFor("text:关联原支出「住宿」，冲减其分类合计。");
  await closeSheet(app);
  await app.press("id:awaiting-toggle");

  // The rest comes short and is settled with it.
  await app.press("id:awaiting-reimburse");
  await app.clear("id:reimburse-amount");
  await app.type("id:reimburse-amount", "40");
  await app.press("text:确认 ¥40.00 到账 现金");
  await app.waitUntil(() => !app.shows("id:reimburse-form"));
  await app.waitFor("text:没有待报销的支出");
  await app.press("id:awaiting-toggle");
  await app.waitFor("text:实际支出 ¥10.00");

  // An event's expenses need no mark; one is left out, and more arrives.
  await goSetting(app, "events");
  await app.press("id:event-出差");
  await app.press("id:event-reimburse");
  await app.waitFor("id:reimburse-form");
  expect(app.value("id:reimburse-amount")).toBe("80.00");
  await app.press("id:reimburse-row-晚饭");
  expect(app.value("id:reimburse-amount")).toBe("30.00");
  await app.clear("id:reimburse-amount");
  await app.type("id:reimburse-amount", "35");
  expect(app.shows("id:reimburse-more")).toBe(false);
  await app.press("id:reimburse-save");
  await app.waitUntil(() => !app.shows("id:reimburse-form"));
  await tab(app, "home");
  await app.waitFor("¥1,325.00");

  // An account in another currency: what arrives settles the open amount.
  await createAccount(app, "美元卡", "bank", "USD");
  await tab(app, "activity");
  await startRecovery(app, "晚饭", "reimbursement");
  await app.press("id:reimburse-account");
  await app.press("text:美元卡");
  await app.clear("id:reimburse-amount");
  await app.type("id:reimburse-amount", "70");
  await app.press("text:确认 $70.00 到账 美元卡");
  await app.waitUntil(() => !app.shows("id:reimburse-form"));
  await app.press("id:activity-scroll >> text:晚饭");
  await app.waitFor("id:tx-detail");
  expect(app.texts()).toContain("已报销");
  expect(app.texts()).toContain("¥0.00");
  expect(app.shows("id:tx-reimbursable")).toBe(false);
  await closeSheet(app);

  // What nobody pays back is self-paid, until it is marked again.
  await spend("60", "加班餐", true, false);
  await tab(app, "activity");
  await app.press("id:awaiting-toggle");
  await app.press("id:awaiting-reimburse");
  await app.press("text:把勾选的 1 笔标为未通过");
  await app.waitUntil(() => !app.shows("id:reimburse-form"));
  await app.press("id:awaiting-toggle");
  await app.press("id:activity-scroll >> text:加班餐");
  await app.waitFor("id:tx-detail");
  expect(app.texts()).toContain("报销未通过");
  await app.press("id:tx-reimbursable");
  await app.waitFor("text:待报销 1 笔 · ¥60.00");
});

test("keeps hand-entered entries out of income and spending, or out of budgets", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");
  const spend = async (amount: string, name: string, chip?: string) => {
    await openRecord(app);
    await app.type("id:record-amount", amount);
    await app.type("id:record-description", name);
    if (chip) {
      await app.press("id:record-exclude");
      await app.press(chip);
    }
    await app.press("id:save-record");
    await app.waitFor("id:record-saved");
    await closeRecord(app);
  };
  await spend("30", "代付", "id:record-exclude-income-expense");
  await spend("50", "大件", "id:record-exclude-budget");
  // The marks do not carry over to the next entry.
  await spend("100", "午饭");

  await planForm(app, "budget");
  await app.waitFor("id:budget-save");
  await app.type("id:budget-name", "本月预算");
  await app.type("id:budget-amount", "200");
  await app.press("id:budget-add-target");
  await app.press("id:budget-save");
  await app.waitFor("预算已保存");
  await tab(app, "analytics");
  await app.waitFor("text:¥150.00");
  await app.waitFor("id:panel-consumption-budgets");
  await app.waitFor("text:¥130.00 / ¥200.00");
  await tab(app, "home");
  await app.waitFor("text:本月  支出 ¥150.00  |  收入 ¥0.00");

  // The day's total leaves it out too, until the mark is taken off.
  await tab(app, "activity");
  await app.waitFor("text:支 ¥150.00");
  await app.press("id:activity-scroll >> text:代付");
  await app.waitFor("id:tx-detail");
  await app.press("id:tx-exclude-income-expense");
  await app.press("id:tx-exclude-budget");
  await closeSheet(app);
  await app.waitFor("text:支 ¥180.00");
  await tab(app, "analytics");
  await app.waitFor("text:¥100.00 / ¥200.00");
});

test("deletes a mistaken transaction and shows it again when asked", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");

  await openRecord(app);
  await app.press("id:record-category-cat-transport");
  await app.type("id:record-amount", "30");
  await app.type("id:record-description", "打车");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await tab(app, "home");
  await app.waitFor("¥970.00");
  await tab(app, "analytics");
  await app.waitFor("id:analytics-category-cat-transport");
  expect(app.texts()).toContain("交通");

  await tab(app, "activity");
  await app.press("text:打车");
  await app.waitFor("id:tx-detail");
  await app.press("id:delete-tx");
  await app.press("id:confirm-cancel");
  await app.press("id:delete-tx");
  await app.press("id:confirm-ok");
  await app.waitFor("id:activity-scroll");

  await tab(app, "home");
  await app.waitFor("¥1,000.00");
  await app.waitFor("text:本月  支出 ¥0.00  |  收入 ¥0.00");
  await tab(app, "analytics");
  await app.waitFor("id:seg-consumption");
  expect(app.shows("id:analytics-category-cat-transport")).toBe(false);

  await tab(app, "activity");
  await app.waitFor("id:activity-scroll");
  expect(app.texts().some((text) => text.includes("打车"))).toBe(false);
  await app.press("id:filter-toggle");
  await app.press("id:filter-deleted");
  await app.press("text:打车");
  await app.waitFor("id:tx-detail");
  expect(app.texts()).toContain("已删除");
  await closeSheet(app);
  await app.waitFor("id:activity-scroll");
  await app.waitFor("text:冲正 · 打车");
});

test("fills in an exchange rate by itself once the network is back", async () => {
  let online = false;
  const app = await open("./App.tsx", {
    width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN", clock: DEC_18,
    network: {
      "GET https://open.er-api.com/v6/latest/USD": () =>
        online ? { body: { result: "success", rates: { USD: 1, CNY: 7 } } } : { status: 503 },
    },
  });
  await app.waitFor("净资产");
  await makeMultiCurrency(app, "现金", ["USD"], "spend");
  // Nothing held in dollars needs no rate.
  await tab(app, "home");
  expect(app.shows("● 缺汇率")).toBe(false);
  await postOpening(app, "10", { currency: "USD" });
  await tab(app, "home");
  await app.waitFor("● 缺汇率");

  online = true;
  await app.clock?.runFor(61_000);
  await app.waitFor("¥70.00");
  expect(app.shows("● 缺汇率")).toBe(false);
});

test("holds multiple currencies, converts at the rate and books FX loss", async () => {
  // The day's market rates come in at start and go into the book.
  const app = await open("./App.tsx", {
    width: 1280,
    height: 900,
    storage: { ...ONBOARDED },
    locale: "zh-CN",
    network: { "GET https://open.er-api.com/v6/latest/USD": { body: { result: "success", rates: { USD: 1, CNY: 7 } } } },
  });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");

  // The USD rate turns a foreign bucket into base-currency net worth.
  await makeMultiCurrency(app, "现金", ["USD"], "spend");
  await postOpening(app, "10", { currency: "USD" });
  await app.waitFor("¥1,070.00");

  await createAccount(app, "美元账户", "bank", "USD");

  // Spend USD 4 from the same cash account: the CNY and USD buckets coexist.
  await openRecord(app);
  await app.press("id:record-dock >> text:现金");
  await app.press("id:record-currency");
  await app.press("id:record-currency-USD");
  await app.type("id:record-amount", "4");
  await app.type("id:record-description", "美元午餐");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await tab(app, "home");
  await app.waitFor("¥1,042.00");
  await app.waitFor("text:本月  支出 ¥28.00  |  收入 ¥0.00");
  await tab(app, "analytics");
  await app.waitFor("id:analytics-category-cat-food");
  expect(app.texts()).toContain("¥28.00");

  await openAccount(app, "现金");
  await app.waitFor("id:account-balance-USD");
  expect(app.texts()).toContain("¥1,000.00");
  expect(app.texts()).toContain("$6.00");
  await app.press("id:account-back");

  // CNY 72 buys USD 10 at 7.0: the extra CNY 2 is a realized FX loss, not a
  // silent net-worth change and not spending in a normal category.
  await openRecord(app);
  await app.press("id:record-kind-transfer");
  await app.press("id:transfer-from");
  await app.press("label:从 现金");
  await app.press("id:transfer-to");
  await app.press("label:到 美元账户");
  await app.press("id:transfer-currency");
  await app.press("id:transfer-currency-CNY");
  // The USD account holds only USD: what it takes in is USD.
  await app.type("id:record-amount", "72");
  await app.type("id:record-to-amount", "10");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await tab(app, "home");
  await app.waitFor("¥1,040.00");
  await tab(app, "analytics");
  await app.waitFor("id:seg-consumption");
  await reveal(app, "id:category-total-cat-fx-loss");
  expect(app.texts()).toContain("汇兑损失");
  expect(app.texts()).toContain("¥2.00");

  await tab(app, "activity");
  await app.press("text:购汇");
  await app.waitFor("id:tx-detail");
  expect(app.texts()).toContain("到账 $10.00");
});

test("groups, hides, values and archives a manually valued account", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await createAccount(app, "自住房", "property");

  await openAccount(app, "自住房", "settings");
  await app.waitFor("id:account-detail");
  await app.type("id:valuation-amount", "500000");
  await app.press("id:save-valuation");
  await app.waitFor("¥500,000.00");

  // A group is made from the account's group picker, and takes it at once.
  await app.press("id:account-group-open");
  await app.type("id:group-name", "资产");
  await app.press("id:create-group");
  await app.waitFor("id:group-window", { state: "gone" });
  expect(app.texts()).toContain("资产");
  await app.press("id:account-back");
  await app.waitUntil(() => app.texts().includes("资产"));

  // Hiding keeps the value in net worth and keeps the account visible.
  await openAccount(app, "自住房", "settings");
  await app.waitFor("id:account-detail");
  await reveal(app, "id:toggle-hidden");
  await app.press("id:toggle-hidden");
  // Asked again first.
  await app.waitFor("id:confirm-dialog");
  await app.press("id:confirm-ok");
  await app.waitFor("取消隐藏");
  await app.press("id:account-back");
  await app.waitFor("id:hidden-note");
  expect(app.texts()).toContain("已隐藏");
  expect(app.texts()).toContain("¥500,000.00");

  // Left out of the total assets, it is still listed with its value.
  await openAccount(app, "自住房", "settings");
  await app.waitFor("id:account-outside");
  await app.press("id:account-outside");
  await app.press("id:account-back");
  await app.waitFor("id:hint-outside");
  await app.waitFor("text:不计入总资产");
  expect(app.texts()).toContain("¥500,000.00");
  await tab(app, "home");
  await app.waitFor("text:¥0.00");
  expect(app.texts().indexOf("¥0.00")).toBe(app.texts().indexOf("净资产") + 1);

  // Archiving is refused while the value is non-zero, then works at zero.
  await openAccount(app, "自住房", "settings");
  await app.waitFor("id:account-detail");
  expect(app.enabled("id:archive-account")).toBe(false);
  await app.type("id:valuation-amount", "0");
  await app.press("id:save-valuation");
  await app.waitFor("¥0.00");
  await reveal(app, "id:archive-account");
  await app.press("id:archive-account");
  await app.press("id:confirm-ok");
  await app.waitFor("取消归档");
  await app.press("id:account-back");
  await app.waitFor("已归档");
  expect(app.texts()).toContain("¥0.00");
});

test("creates a local identity and recovers it on a new device", async () => {
  const first = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await first.waitFor("净资产");
  await goSetting(first, "identity");
  await first.waitFor("id:identity-card");

  const phrase = first.texts().find((text) => text.trim().split(/\s+/).length === 24);
  expect(phrase !== undefined).toBe(true);
  if (!phrase) return;
  const user = first.texts().find((text) => text.startsWith("用户 "));
  const device = first.texts().find((text) => text.startsWith("当前设备 "));
  expect(user !== undefined).toBe(true);
  expect(device !== undefined).toBe(true);

  await first.press("id:confirm-recovery");
  await first.waitFor("id:recovery-confirmed");
  expect(first.shows("id:recovery-phrase")).toBe(false);

  // A separate app with empty storage is a new device: it starts with its own
  // identity, then the old 24-word code restores the user root.
  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await second.waitFor("净资产");
  await goSetting(second, "identity");
  await second.waitFor("id:identity-card");
  const deviceBefore = second.texts().find((text) => text.startsWith("当前设备 "));
  expect(deviceBefore !== undefined).toBe(true);
  expect(deviceBefore !== device).toBe(true);

  await second.type("id:recovery-input", phrase);
  await second.press("id:recover-identity");
  await second.waitFor("已替换");

  expect(second.texts().find((text) => text.startsWith("用户 "))).toBe(user);
  expect(second.texts().find((text) => text.startsWith("当前设备 "))).not.toBe(deviceBefore);

  // The recovered device signs the next write, so the ledger stays usable.
  await postOpening(second, "1");
  await second.waitFor("¥1.00");
  await goSetting(second, "identity");
  expect(second.texts().some((text) => text.startsWith("cmd-"))).toBe(true);
});

test("stores the ledger as ciphertext without plaintext amounts", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "12345.67");
  await app.waitFor("¥12,345.67");
  await app.waitUntil(() =>
    Object.values(app.storage())
      .map(String)
      .some((value) => value.includes("AES-256-GCM")),
  );
  const raw = Object.values(app.storage()).map(String).join("\n");
  expect(raw.includes("12345.67")).toBe(false);
  expect(raw.includes("期初余额")).toBe(false);
  expect(raw.includes("post_opening")).toBe(false);
  expect(raw.includes("ciphertext")).toBe(true);
});

test("switches roles, enforces write access and rotates the book key", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "100");
  await app.waitFor("¥100.00");

  await goSetting(app, "members");
  await app.waitFor("id:permissions-card");
  expect(app.texts()).toContain("当前角色 所有者");
  expect(app.texts().some((text) => text.startsWith("AES-256-GCM · epoch 1"))).toBe(true);

  // The owner adds one editor and one viewer; the editor can record, the
  // viewer cannot, and neither can manage members or keys.
  await app.type("id:member-name", "编辑者");
  await app.press("id:member-role-editor");
  await app.press("id:add-member");
  await app.waitFor("成员已添加");
  await app.type("id:member-name", "只读者");
  await app.press("id:member-role-viewer");
  await app.press("id:add-member");
  await app.waitFor("成员已添加");

  await app.press("id:act-as-editor");
  await app.waitFor("当前角色 编辑者");
  expect(app.shows("id:add-member")).toBe(false);
  expect(app.shows("id:rotate-epoch")).toBe(false);

  await openRecord(app);
  await app.type("id:record-amount", "10");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await tab(app, "home");
  await app.waitFor("¥90.00");

  await goSetting(app, "members");
  await app.waitFor("id:permissions-card");
  await app.press("id:act-as-viewer");
  await app.waitFor("当前角色 只读");
  expect(app.shows("id:rotate-epoch")).toBe(false);

  await openRecord(app);
  await app.waitFor("id:record-read-only");
  expect(app.enabled("id:save-record")).toBe(false);
  await app.type("id:record-amount", "5");
  await tab(app, "home");
  await app.waitFor("¥90.00");

  await goSetting(app, "members");
  await app.waitFor("id:permissions-card");
  await app.press("id:act-as-owner");
  await app.waitFor("当前角色 所有者");
  await app.press("id:rotate-epoch");
  await app.waitFor("已轮换账本密钥");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("AES-256-GCM · epoch 2")));
});

test("joins another device's book from the first-run guide", async () => {
  const first = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await first.waitFor("净资产");
  await postOpening(first, "100");
  await goSetting(first, "sync");
  await first.press("id:sync-start");
  await first.waitUntil(() => first.texts().some((text) => INVITE_CODE.test(text)));
  const invite = first.texts().find((text) => INVITE_CODE.test(text)) ?? "";

  const second = await open("./App.tsx", { width: 390, height: 844, platform: "ios", storage: {}, locale: "en-US" });
  await second.waitFor("id:onboarding");
  expect((second.layout("id:onboarding-start-sync")?.y ?? Infinity) < 640).toBe(true);
  await second.press("id:onboarding-start-sync");
  await second.press("id:onboarding-next");
  await second.waitFor("id:onboarding-join");
  // Only joining leads on, and one can still go back and choose otherwise.
  expect(second.shows("id:onboarding-next")).toBe(false);
  await second.press("id:onboarding-back");
  await second.press("id:onboarding-next");
  await second.type("id:sync-invite-input", invite);
  await second.press("id:sync-preview");
  await second.waitFor("id:sync-preview-info");
  await second.press("id:sync-join");
  await second.waitFor("id:onboarding-finish");
  await second.press("id:onboarding-finish");
  await second.waitFor("¥100.00");
  await second.waitUntil(() => second.storage()["wealth.onboarding"] === "done");
  // The book keeps the name its owner sees.
  await tab(first, "home");
  expect(first.texts()).toContain("¥100.00");
});

test("offers no joining in the first-run guide on the web", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, platform: "web", storage: {}, locale: "zh-CN" });
  await app.waitFor("id:onboarding-start-import");
  expect(app.shows("id:onboarding-start-sync")).toBe(false);
});

test("pairs two devices over the LAN and converges their edits", async () => {
  const first = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await first.waitFor("净资产");
  await postOpening(first, "100");
  await first.waitFor("¥100.00");

  // The owner makes a one-time invitation carrying this machine's LAN address.
  await goSetting(first, "sync");
  await first.waitFor("id:sync-card");
  await first.press("id:sync-start");
  await first.waitUntil(() => first.texts().some((text) => text.match(INVITE_CODE) !== null));
  const invite = first.texts().find((text) => text.match(INVITE_CODE) !== null);
  expect(invite !== undefined).toBe(true);
  if (!invite) return;

  // A second, empty install joins by the invitation. It receives the root,
  // ACL and Book, but keeps its own device key.
  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await second.waitFor("净资产");
  await goSetting(second, "sync");
  await second.waitFor("id:sync-card");
  await second.type("id:sync-invite-input", invite);
  await second.press("id:sync-preview");
  await second.waitFor("id:sync-preview-info");
  await openSyncJoin(second);
  await second.press("id:sync-join");
  await second.waitFor("已加入账本");
  await tab(second, "home");
  await second.waitFor("¥100.00");

  // Each side edits while connected; the other applies the signed command.
  await openRecord(second);
  await second.type("id:record-amount", "10");
  await second.type("id:record-description", "第二台");
  await second.press("id:save-record");
  await second.waitFor("id:record-saved");
  await tab(first, "home");
  await first.waitFor("¥90.00");

  await openRecord(first);
  await first.type("id:record-amount", "5");
  await first.type("id:record-description", "第一台");
  await first.press("id:save-record");
  await first.waitFor("id:record-saved");
  await tab(second, "home");
  await second.waitFor("¥85.00");

  // Both command logs agree, including the commands signed before pairing.
  await tab(first, "activity");
  await first.waitFor("第二台");
  await tab(second, "activity");
  await second.waitFor("第一台");
});

test("invites a member who keeps an identity and adds a second device", async () => {
  const owner = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await owner.waitFor("净资产");
  await postOpening(owner, "100");
  await owner.waitFor("¥100.00");

  // The owner invites a new member as an editor; the card shows the SAS the
  // member's screen must also show.
  await goSetting(owner, "sync");
  await owner.waitFor("id:sync-card");
  await owner.press("id:sync-invite-role-editor");
  await owner.press("id:sync-invite-member");
  await owner.waitFor("id:sync-invite-code");
  await owner.waitUntil(() => owner.texts().some((text) => text.match(INVITE_CODE) !== null));
  const memberInvite = owner.texts().find((text) => text.match(INVITE_CODE) !== null);
  expect(memberInvite !== undefined).toBe(true);
  if (!memberInvite) return;

  // The member joins with its own UserID and device key, then shares the book.
  const member = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await member.waitFor("净资产");
  await goSetting(member, "sync");
  await member.waitFor("id:sync-card");
  await member.type("id:sync-invite-input", memberInvite);
  await member.press("id:sync-preview");
  await member.waitFor("id:sync-preview-info");
  await openSyncJoin(member);
  await member.press("id:sync-join");
  await member.waitFor("已加入账本");
  await tab(member, "home");
  await member.waitFor("¥100.00");
  await goSetting(member, "members");
  await member.waitFor("当前角色 编辑者");

  await openRecord(member);
  await member.type("id:record-amount", "10");
  await member.type("id:record-description", "成员一笔");
  await member.press("id:save-record");
  await member.waitFor("id:record-saved");
  await tab(owner, "home");
  await owner.waitFor("¥90.00");

  // The member adds another device under the same member user.
  await goSetting(member, "sync");
  await member.waitFor("id:sync-card");
  await member.press("id:sync-start-member-device");
  await member.waitUntil(() =>
    member.texts().includes("成员设备邀请") && member.texts().some((text) => text.match(INVITE_CODE) !== null),
  );
  const deviceInvite = member.texts().find((text) => text.match(INVITE_CODE) !== null);
  expect(deviceInvite !== undefined).toBe(true);
  if (!deviceInvite) return;

  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await second.waitFor("净资产");
  await goSetting(second, "sync");
  await second.waitFor("id:sync-card");
  await second.type("id:sync-invite-input", deviceInvite);
  await second.press("id:sync-preview");
  await second.waitFor("id:sync-preview-info");
  await openSyncJoin(second);
  await second.press("id:sync-join");
  await second.waitFor("已加入账本");
  await tab(second, "home");
  await second.waitFor("¥90.00");
  await goSetting(second, "members");
  await second.waitFor("当前角色 编辑者");

  // Three devices edit and converge.
  await openRecord(second);
  await second.type("id:record-amount", "5");
  await second.type("id:record-description", "成员第二台");
  await second.press("id:save-record");
  await second.waitFor("id:record-saved");
  await tab(owner, "home");
  await owner.waitFor("¥85.00");
  await tab(member, "home");
  await member.waitFor("¥85.00");
});

test("rejects used, revoked and expired invitations and keeps viewers read-only", async () => {
  const owner = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await owner.waitFor("净资产");
  await postOpening(owner, "50");
  await owner.waitFor("¥50.00");
  await goSetting(owner, "sync");
  await owner.waitFor("id:sync-card");
  await owner.press("id:sync-invite-role-editor");
  await owner.press("id:sync-invite-member");
  await owner.waitFor("id:sync-invite-code");
  await owner.waitUntil(() => owner.texts().some((text) => text.match(INVITE_CODE) !== null));
  const firstInvite = owner.texts().find((text) => text.match(INVITE_CODE) !== null);
  expect(firstInvite !== undefined).toBe(true);
  if (!firstInvite) return;

  const member = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await member.waitFor("净资产");
  await goSetting(member, "sync");
  await member.waitFor("id:sync-card");
  await member.type("id:sync-invite-input", firstInvite);
  await member.press("id:sync-preview");
  await member.waitFor("id:sync-preview-info");
  await openSyncJoin(member);
  await member.press("id:sync-join");
  await member.waitFor("已加入账本");

  // The same one-time invitation cannot be used by a third install.
  const outsider = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await outsider.waitFor("净资产");
  await goSetting(outsider, "sync");
  await outsider.waitFor("id:sync-card");
  await outsider.type("id:sync-invite-input", firstInvite);
  await outsider.press("id:sync-preview");
  await outsider.waitFor("id:sync-preview-info");
  await openSyncJoin(outsider);
  await outsider.press("id:sync-join");
  await outsider.waitFor("邀请码已被另一台设备使用");

  // A revoked invitation is refused even though its code is still valid.
  await owner.press("id:sync-revoke");
  await owner.waitFor("邀请已撤销");
  await openSyncJoin(outsider);
  await outsider.press("id:sync-join");
  await outsider.waitFor("邀请已撤销");

  // A viewer joins and can read, but the write controls stay disabled.
  await owner.press("id:sync-invite-role-viewer");
  await owner.press("id:sync-invite-member");
  await owner.waitUntil(() =>
    owner.texts().some(
      (text) => text.match(INVITE_CODE) !== null && text !== firstInvite,
    ),
  );
  const viewerInvite = owner.texts().find(
    (text) => text.match(INVITE_CODE) !== null && text !== firstInvite,
  );
  expect(viewerInvite !== undefined).toBe(true);
  if (!viewerInvite) return;
  await outsider.clear("id:sync-invite-input");
  await outsider.type("id:sync-invite-input", viewerInvite);
  await outsider.press("id:sync-preview");
  await outsider.waitFor("id:sync-preview-info");
  await openSyncJoin(outsider);
  await outsider.press("id:sync-join");
  await outsider.waitFor("已加入账本");
  await tab(outsider, "home");
  await outsider.waitFor("¥50.00");
  await goSetting(outsider, "members");
  await outsider.waitFor("当前角色 只读");
  await openRecord(outsider);
  await outsider.waitFor("id:record-read-only");
  expect(outsider.enabled("id:save-record")).toBe(false);
  await tab(outsider, "home");
  await outsider.waitFor("¥50.00");

  // A code with a wrong digit finds the device, which refuses it.
  await owner.press("id:sync-invite-role-editor");
  await owner.press("id:sync-invite-member");
  const fresh = (text: string) => text.match(INVITE_CODE) !== null && text !== firstInvite && text !== viewerInvite;
  await owner.waitUntil(() => owner.texts().some(fresh));
  const next = owner.texts().find(fresh);
  if (!next) throw new Error("no invitation");
  await goSetting(outsider, "sync");
  await outsider.clear("id:sync-invite-input");
  await outsider.type("id:sync-invite-input", next.slice(0, 8) + (next[8] === "0" ? "1" : "0"));
  await outsider.press("id:sync-preview");
  await outsider.waitFor("邀请码不正确", { timeout: 15000 });
});

test("keeps the ledger in storage across a reload", async () => {
  const first = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await first.waitFor("净资产");
  await postOpening(first, "987.65");
  await first.waitFor("¥987.65");
  await first.waitUntil(() => Object.keys(first.storage()).length > 0);
  const saved = first.storage();

  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: saved, locale: "zh-CN" });
  await second.waitFor("¥987.65");
  expect(second.texts()).toContain("现金");
});

test("keeps books apart, transfers across them and records audit entries", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "100");
  await app.waitFor("¥100.00");

  // A second book starts empty and keeps its own balance.
  await goSetting(app, "books");
  await app.type("id:book-name", "旅行");
  await app.press("id:book-create");
  await app.waitFor("id:book-message");
  await tab(app, "home");
  await app.waitFor("¥0.00");
  await postOpening(app, "50");
  await app.waitFor("¥50.00");

  // Reopen the main book and transfer 30 to the travel book.
  await goSetting(app, "books");
  await app.press("id:book-switch-我的账本");
  await tab(app, "home");
  await app.waitFor("¥100.00");
  await goSetting(app, "cross");
  await app.waitFor("id:cross-book-card");
  await app.press("id:cross-from-acc-cash");
  await app.press("id:cross-book-旅行");
  await app.press("id:cross-to-acc-cash");
  await app.type("id:cross-amount", "30");
  await app.press("id:cross-submit");
  await app.waitFor("id:cross-message");
  expect(app.texts()).toContain("已记账");
  await tab(app, "home");
  await app.waitFor("¥70.00");

  // The destination book received the other leg.
  await goSetting(app, "books");
  await app.press("id:book-switch-旅行");
  await tab(app, "home");
  await app.waitFor("¥80.00");

  // Member management and key rotation write signed audit entries.
  await goSetting(app, "members");
  await app.waitFor("id:permissions-card");
  await app.type("id:member-name", "临时成员");
  await app.press("id:add-member");
  await app.waitFor("成员已添加");
  await app.press("id:rotate-epoch");
  await app.waitFor("id:acl-message");
  await app.press("text:撤销成员");
  await app.waitFor("成员已撤销");
  await goSetting(app, "audit");
  expect(app.texts().some((text) => text.includes("密钥轮换"))).toBe(true);
  expect(app.texts().some((text) => text.includes("撤销成员"))).toBe(true);

  // Both books survive a relaunch; the travel book is the active one.
  await app.waitUntil(() => Object.keys(app.storage()).length > 0);
  const saved = app.storage();
  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: saved, locale: "zh-CN" });
  await second.waitFor("¥80.00");
  await goSetting(second, "books");
  await second.press("id:book-switch-我的账本");
  await tab(second, "home");
  await second.waitFor("¥70.00");
});

test("configures a relay and refuses an address that is not safe", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await goSetting(app, "relay");
  await app.waitFor("id:relay-card");

  await app.press("id:relay-provider-self-hosted");
  await app.type("id:relay-url", "http://relay.example.com");
  await app.press("id:relay-enable");
  await app.waitFor("公网 relay 必须使用 https://");
  // Choosing a provider empties the address.
  await app.press("id:relay-provider-self-hosted");
  await app.type("id:relay-url", "127.0.0.1:1");
  await app.press("id:relay-enable");
  await app.waitFor("id:relay-disable");
  await app.waitFor("relay 已启用，需要时自动连接");
  await app.press("id:relay-disable");
  await app.waitFor("relay 已关闭；同一网络内仍可直连");
  await app.press("id:relay-enable");
  await app.waitFor("id:relay-disable");

  // The settings survive a relaunch.
  await app.waitUntil(() => Object.keys(app.storage()).length > 0);
  const saved = app.storage();
  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: saved, locale: "zh-CN" });
  await second.waitFor("净资产");
  await goSetting(second, "relay");
  await second.waitFor("id:relay-disable");
  expect(second.texts()).toContain("relay 已启用，需要时自动连接");
});

// A compact Qianji export: two source books, an expense, an income, and a
// refund linked to the first expense. Account ids are opaque, as in a real
// backup.
// A Qianji export that exercises the report conventions: one ordinary
// expense, one excluded from income/expense, one excluded only from budgets,
// a linked refund, and a transfer. It must import as five rows.
const QIANJI_EXCLUDED = JSON.stringify([
  {
    key: "e1",
    type: "支出",
    date: "2026-01-02 12:30:00",
    money: 100,
    currency: "CNY",
    category: "餐饮",
    asset: "a1",
    remark: "正常午餐",
    bookid: "b1",
    bookname: "日常账本",
  },
  {
    key: "e2",
    type: "支出",
    date: "2026-01-03 12:30:00",
    money: 30,
    currency: "CNY",
    category: "餐饮",
    asset: "a1",
    remark: "不计收支",
    billflag: "1",
    bookid: "b1",
    bookname: "日常账本",
  },
  {
    key: "e3",
    type: "支出",
    date: "2026-01-04 12:30:00",
    money: 50,
    currency: "CNY",
    category: "购物",
    asset: "a1",
    remark: "不计预算",
    billflag: "2",
    bookid: "b1",
    bookname: "日常账本",
  },
  {
    key: "e4",
    type: "退款",
    date: "2026-01-05 09:00:00",
    money: 20,
    currency: "CNY",
    category: "餐饮",
    asset: "a1",
    sourceid: "e1",
    remark: "退款",
    bookid: "b1",
    bookname: "日常账本",
  },
  {
    key: "e5",
    type: "转账",
    date: "2026-01-06 09:00:00",
    money: 200,
    currency: "CNY",
    from: "a1",
    target: "a2",
    remark: "转存",
    bookid: "b1",
    bookname: "日常账本",
  },
]);

const QIANJI_MINI = JSON.stringify([
  {
    key: "k1",
    type: "支出",
    date: "2026-01-02 12:30:00",
    money: 100,
    currency: "CNY",
    category: "餐饮",
    asset: "a1",
    remark: "午饭",
    bookid: "b1",
    bookname: "日常账本",
  },
  {
    key: "k2",
    type: "收入",
    date: "2026-01-05 08:00:00",
    money: 500,
    currency: "CNY",
    category: "工资",
    asset: "a1",
    remark: "工资",
    bookid: "b1",
    bookname: "日常账本",
  },
  {
    key: "k3",
    type: "退款",
    date: "2026-01-06 09:00:00",
    money: 20,
    currency: "CNY",
    category: "餐饮",
    asset: "a1",
    sourceid: "k1",
    remark: "退款",
    bookid: "b1",
    bookname: "日常账本",
  },
  {
    key: "k4",
    type: "支出",
    date: "2026-01-07 10:00:00",
    money: 40,
    currency: "CNY",
    category: "购物",
    asset: "a2",
    remark: "家庭采购",
    bookid: "b2",
    bookname: "家庭账本",
  },
]);

test("imports a Qianji export with preview and idempotency", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await app.onPick(() => [
    {
      name: "qianji-mini.json",
      type: "application/json",
      data: new TextEncoder().encode(QIANJI_MINI),
    },
  ]);

  await goSetting(app, "import");
  await pickImport(app);
  expect(app.texts().some((text) => text.includes("可导入 3 笔"))).toBe(true);

  // The source book selector re-scopes accounts and rows.
  await app.press("id:import-source-b2");
  await app.waitFor("id:import-summary");
  expect(app.texts().some((text) => text.includes("可导入 1 笔"))).toBe(true);
  await app.press("id:import-source-b1");
  await app.waitFor("id:import-summary");

  await confirmImport(app);
  expect(app.texts()).toContain("已导入 3 笔");

  await tab(app, "home");
  await app.waitFor("¥420.00");

  // Re-importing the same file finds every row already imported.
  await goSetting(app, "import");
  await app.press("id:import-again");
  await pickImport(app);
  expect(app.texts().some((text) => text.includes("重复 3"))).toBe(true);
});

// A broker statement with a trade, a symbol-less cash dividend, and an
// external deposit. The parser must map all three without treating the
// deposit as income.
const BROKER_CSV =
  "\ufeff成交日期,成交时间,证券代码,证券名称,业务类型,买卖方向,成交价格,成交数量,成交金额,币种,佣金,印花税,过户费,其他费用,发生金额,成交编号\n" +
  "2026-01-06,09:31:05,600519,贵州茅台,证券买入,买入,1680.00,100,168000.00,CNY,50.40,0.00,1.68,0.00,-168052.08,A1\n" +
  "2026-01-20,09:00:00,,,红利入账,,,,300.00,CNY,0.00,0.00,0.00,0.00,300.00,A2\n" +
  "2026-01-23,15:00:00,,,银行转证券,,,,50000.00,CNY,0.00,0.00,0.00,0.00,50000.00,A3\n";

test("imports a broker CSV into an investment account and stays idempotent", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await app.onPick(() => [
    {
      name: "broker-a.csv",
      type: "text/csv",
      data: new TextEncoder().encode(BROKER_CSV),
    },
  ]);

  await goSetting(app, "import");
  await pickImport(app);
  expect(app.texts().some((text) => text.includes("可导入 3 笔"))).toBe(true);
  expect(app.texts().some((text) => text.includes("可导入 3 笔"))).toBe(true);

  await confirmImport(app);
  expect(app.texts()).toContain("已导入 3 笔");

  await tab(app, "home");
  await app.waitFor("≈ ¥50,247.92");
  await openInvestment(app, "券商账户");
  await app.waitFor("-¥117,752.08");
  await app.press("id:position-600519");
  await app.waitFor("¥1,680.5208");
  await app.waitFor("¥168,052.08");

  // The analytics subpages derive the same investment value and net worth.
  // The imported trade has no price, so the holding is flagged rather than
  // valued at cost; the investment cash is still there.
  await tab(app, "analytics");
  await app.press("id:seg-investment");
  await app.waitFor("id:panel-investment-overview");
  await app.waitFor("id:analytics-investment-missing-prices");
  await app.waitFor("id:panel-investment-performance");
  // The broker dividend is investment income; the deposit is not.
  await app.waitFor("id:panel-investment-income");
  await app.waitFor("id:analytics-investment-income");
  await app.waitFor("text:¥300.00");
  await app.waitFor("id:panel-investment-holdings");
  await app.waitFor("id:panel-investment-exposure");
  await app.waitFor("id:analytics-exposure-missing-prices");
  await app.waitFor("text:-¥117,752.08");

  await app.press("id:seg-networth");
  await app.waitFor("id:panel-networth-trend");
  await app.waitFor("id:analytics-nw-end");
  await app.waitFor("id:analytics-nw-missing-prices");
  await app.waitFor("id:panel-networth-attribution");
  await app.waitFor("id:analytics-attribution-end");
  await app.waitFor("id:analytics-attribution-missing-prices");
  await app.waitFor("id:panel-networth-summary");
  await app.waitFor("id:analytics-networth");
  await app.waitFor("text:-¥117,752.08");

  await goSetting(app, "import");
  await app.press("id:import-again");
  await pickImport(app);
  expect(app.texts().some((text) => text.includes("重复 3"))).toBe(true);
});

test("derives analytics reports, keeps report conventions apart and persists panels", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await app.onPick(() => [
    {
      name: "qianji-excluded.json",
      type: "application/json",
      data: new TextEncoder().encode(QIANJI_EXCLUDED),
    },
  ]);

  await goSetting(app, "import");
  await pickImport(app);
  expect(app.texts().some((text) => text.includes("可导入 5 笔"))).toBe(true);
  await confirmImport(app);

  await tab(app, "analytics");
  await app.waitFor("id:panel-consumption-summary");

  // Income/expense convention: 100 - 20 + 50. The 30 kept out of income and spending and the
  // 200 transfer stay out; the refund reduces its own category.
  await app.waitFor("text:¥130.00");
  await app.waitFor("text:¥20.00");
  await app.waitFor("id:analytics-category-cat-food");
  await app.waitFor("text:¥80.00");
  expect(app.shows("id:panel-consumption-trend")).toBe(true);

  // Budget convention: 100 + 30 - 20. The 30 kept out of income and spending still counts
  // in the budget, while the 50 kept out of the budget does not. This is why the
  // budget actual (110) differs from consumption spending (130).
  await planForm(app, "budget");
  await app.waitFor("id:budget-save");
  await app.type("id:budget-name", "一月预算");
  await app.clear("id:budget-key");
  await app.type("id:budget-key", "2026-01");
  await app.type("id:budget-amount", "200");
  await app.press("id:budget-add-target");
  await app.press("id:budget-save");
  await app.waitFor("预算已保存");
  await tab(app, "analytics");
  await app.waitFor("id:panel-consumption-budgets");
  await app.waitFor("text:¥110.00 / ¥200.00");

  // Panels can be removed, added back and reordered. The order is visible in
  // the rendered text order. Hidden panels are added back from Edit panels.
  await app.press("id:analytics-more");
  await app.press("id:menu-panels");
  await app.press("id:panel-remove-consumption-top");
  expect(app.shows("id:panel-consumption-top")).toBe(false);
  expect(app.shows("id:panel-add-consumption-top")).toBe(true);
  await app.press("id:panel-add-consumption-top");
  await app.waitFor("id:panel-consumption-top");
  await app.press("id:panel-down-consumption-summary");
  expect(app.texts().indexOf("消费概览")).toBeGreaterThan(app.texts().indexOf("分类排行"));

  // The other two subpages share the same ledger-derived figures.
  await app.press("id:seg-investment");
  await app.waitFor("id:panel-investment-overview");
  await app.press("id:seg-networth");
  await app.waitFor("id:panel-networth-summary");
  await app.waitFor("text:-¥160.00");

  // A panel removed now stays removed after a relaunch on this device.
  await app.press("id:seg-consumption");
  await app.press("id:panel-remove-consumption-top");
  await app.waitUntil(() => {
    const stored = app.storage()["wealth.analytics.panels"];
    return typeof stored === "string" && !JSON.parse(stored).consumption.includes("top");
  });
  const saved = app.storage();
  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: saved, locale: "zh-CN" });
  await second.waitFor("净资产");
  await tab(second, "analytics");
  await second.waitFor("id:seg-consumption");
  await second.press("id:analytics-more");
  await second.press("id:menu-panels");
  expect(second.shows("id:panel-consumption-top")).toBe(false);
  expect(second.shows("id:panel-add-consumption-top")).toBe(true);
  expect(second.texts().indexOf("消费概览")).toBeGreaterThan(second.texts().indexOf("分类排行"));
});

test("warns about consumption rows without an FX rate", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");
  await makeMultiCurrency(app, "现金", ["USD"], "fixed");

  await openRecord(app);
  await app.type("id:record-amount", "10");
  await app.press("id:record-currency");
  await app.press("id:record-currency-USD");
  // Paid in dollars too: the cash account holds USD, without a rate.
  await app.press("id:record-paid-currency");
  await app.press("id:record-paid-currency-USD");
  expect(app.shows("id:record-settle")).toBe(false);
  await app.type("id:record-description", "美元午餐");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await tab(app, "analytics");
  await app.waitFor("id:panel-consumption-summary");
  await app.waitFor("id:analytics-missing-fx");
  await app.press("id:seg-networth");
  await app.waitFor("id:panel-networth-trend");
  await app.waitFor("id:analytics-nw-missing-fx");
  expect(app.texts().some((text) => text.includes("缺少汇率"))).toBe(true);
});

test("builds an annual report and shares all five templates from the ledger", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN", clock: DEC_18 });
  await app.waitFor("净资产");
  await postOpening(app, "1000", { date: "2026-12-10" });
  await app.waitFor("¥1,000.00");

  await openRecord(app);
  await app.press("id:record-kind-income");
  await app.type("id:record-amount", "500");
  await app.type("id:record-description", "工资");
  await pickDay(app, "record-date", "2026-12-11");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await app.press("id:record-kind-expense");
  await app.type("id:record-amount", "100");
  await app.type("id:record-description", "午餐");
  await pickDay(app, "record-date", "2026-12-11");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await tab(app, "analytics");
  await app.waitFor("id:panel-consumption-summary");
  await app.waitFor("text:¥400.00");

  // The annual report defaults to the current year and folds in net worth.
  await app.press("id:analytics-more");
  await app.press("id:menu-report");
  await app.waitFor("text:拾格年度报告 · 2026（YTD）");
  await app.waitFor("text:收入 ¥500.00 · 支出 ¥100.00 · 结余 ¥400.00");
  await app.waitFor("text:净资产 ¥0.00 → ¥1,400.00（¥1,400.00）");
  await app.waitFor("text:投资损益 ¥0.00 · FX ¥0.00 · 净流入 ¥1,000.00");

  // Each template reads the same ledger at its own period.
  await app.press("id:analytics-report-template-monthly");
  await app.waitFor("text:拾格月度总结 · 2026-12");
  await app.waitFor("text:收入 ¥500.00");
  await app.press("id:analytics-report-template-daily");
  await app.waitFor("text:拾格每日账单 · 2026-12-11");
  await app.waitFor("text:支出 ¥100.00 · 收入 ¥500.00");
  await app.press("id:analytics-report-template-networth");
  await app.waitFor("text:拾格净资产卡片 · 2026");
  await app.waitFor("text:净资产 ¥1,400.00");
  await app.waitFor("text:年内变化 ¥1,400.00");
  await app.press("id:analytics-report-template-investment");
  await app.waitFor("text:拾格投资绩效卡片 · 2026");
  await app.waitFor("text:投资收入 ¥0.00");

  // Sharing uses the platform sheet and sends the previewed text.
  await app.onShare({ action: "shared" });
  await app.press("id:analytics-report-share");
  await app.waitFor("id:analytics-report-message");
  expect(app.texts()).toContain("已打开系统分享面板");
  const shares = app.shares();
  expect(shares.length).toBe(1);
  expect(shares[0].text).toContain("拾格投资绩效卡片 · 2026");
  expect(shares[0].text).toContain("投资收入 ¥0.00");

  await app.press("id:analytics-report-copy");
  await app.waitFor("text:报告已复制到剪贴板");
  await app.press("id:analytics-report-close");
  await app.waitFor("id:seg-consumption");
});

// A small Qianji CSV with a UTF-8 BOM, an unknown column, and a transfer with
// a fee. The file has no book id, so the book column names the source book.
const QIANJI_CSV =
  "﻿ID,时间,账本名称,分类,二级分类,类型,金额,币种,账户1,账户2,备注,手续费,账单标记,神秘列\n" +
  "k1,2026-01-02 10:00:00,日常账本,餐饮,午餐,支出,100.00,CNY,现金,,午饭,,,\n" +
  "k2,2026-01-03 10:00:00,日常账本,收入,工资,收入,500.00,CNY,现金,,工资,,,\n" +
  "k3,2026-01-04 10:00:00,日常账本,,,转账,100.00,CNY,现金,支付宝,充值,2.00,,\n";

test("imports a Qianji CSV with header mapping and a saved template", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await app.onPick(() => [
    {
      name: "qianji-mini.csv",
      type: "text/csv",
      data: new TextEncoder().encode(QIANJI_CSV),
    },
  ]);

  await goSetting(app, "import");
  await pickImport(app);
  expect(app.texts().some((text) => text.includes("可导入 3 笔"))).toBe(true);
  await app.press("id:import-show-rows");
  await app.press("id:import-columns");
  expect(app.texts().some((text) => text.includes("神秘列"))).toBe(true);

  // Gross mode subtracts the fee from the transfer's amount.
  await app.press("id:import-amount-gross");
  await app.press("id:import-side-done");
  await app.press("id:import-show-rows");
  expect(app.texts().some((text) => text.includes("¥98.00"))).toBe(true);

  // The mapping can be saved and is offered for the next export.
  await app.press("id:import-columns");
  await app.type("id:import-template-name", "钱迹 CSV");
  await app.press("id:import-template-save");
  await app.waitFor("id:import-template-message");
  expect(app.texts().some((text) => text.includes("钱迹 CSV"))).toBe(true);
  await app.press("id:import-side-done");

  await confirmImport(app);
  expect(app.texts()).toContain("已导入 3 笔");

  // A second CSV export sees the saved template.
  await app.press("id:import-again");
  await pickImport(app);
  await app.press("id:import-show-rows");
  await app.press("id:import-columns");
  expect(app.texts().some((text) => text.includes("钱迹 CSV"))).toBe(true);
});

test("shows each currency's own symbol before the book has the currency", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  const rows = ["SGD", "HKD", "TWD", "BRL", "USD", "EUR"].map((code, index) => `s${index},2026-01-02 10:00:00,日常账本,餐饮,支出,12.50,${code},账户${index},`);
  const data = new TextEncoder().encode(`ID,时间,账本名称,分类,类型,金额,币种,账户1,备注\n${rows.join("\n")}\n`);
  await app.onPick(() => [{ name: "currencies.csv", type: "text/csv", data }]);
  await goSetting(app, "import");
  await pickImport(app);
  await app.press("id:import-show-rows");
  for (const amount of ["S$12.50", "HK$12.50", "NT$12.50", "R$12.50", "$12.50", "€12.50"]) {
    expect(app.texts()).toContain(amount);
  }
});

// Alipay and WeChat bills carry a prose preamble before the CSV header. The
// second import overlaps the first by date and amount, which must show up as a
// candidate, not a silent merge.
const ALIPAY_BILL =
  "支付宝交易明细（2026-01-01 至 2026-01-31）\n" +
  "账号:138****0000\n" +
  "--------------------------------------------------------------------\n" +
  "交易号,商家订单号,交易创建时间,付款时间,最近修改时间,交易来源地,类型,交易对方,商品名称,金额（元）,收/支,交易状态,服务费（元）,成功退款（元）,备注,资金状态\n" +
  "a1,T1,2026-01-02 12:29:50,2026-01-02 12:30:01,2026-01-02 12:30:01,其他,即时到账交易,示例面馆,牛肉面,32.50,支出,交易成功,0.00,0.00,午餐,已支出\n" +
  "a2,,2026-01-06 10:04:30,2026-01-06 10:05:00,2026-01-06 10:05:00,其他,转账,示例好友,转账,200.00,收入,交易成功,0.00,0.00,朋友还款,已收入\n";

const WECHAT_BILL =
  "﻿微信支付账单明细\n" +
  "微信昵称：[示例用户]\n" +
  "起始时间：[2026-01-01 00:00:00] 终止时间：[2026-01-31 23:59:59]\n" +
  "共2笔记录\n" +
  "----------------------微信支付账单明细列表--------------------\n" +
  "交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注\n" +
  "2026-01-02 12:30:00,商户消费,示例面馆,牛肉面,支出,¥32.50,零钱,支付成功,w1,M1,\n" +
  "2026-01-09 08:00:00,商户消费,示例咖啡,咖啡,支出,¥18.00,零钱,支付成功,w2,M2,\n";

test("imports Alipay and WeChat bills and flags cross-source candidates", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await app.onPick(() => [
    {
      name: "alipay.csv",
      type: "text/csv",
      data: new TextEncoder().encode(ALIPAY_BILL),
    },
  ]);

  await goSetting(app, "import");
  await pickImport(app);
  expect(app.texts().some((text) => text.includes("可导入 2 笔"))).toBe(true);
  await confirmImport(app);
  expect(app.texts()).toContain("已导入 2 笔");

  // The WeChat export repeats one Alipay bill by date and amount.
  await app.press("id:import-again");
  await app.waitFor("id:import-pick");
  await app.onPick(() => [
    {
      name: "wechat.csv",
      type: "text/csv",
      data: new TextEncoder().encode(WECHAT_BILL),
    },
  ]);
  await pickImport(app);
  expect(app.texts().some((text) => text.includes("疑似重复 1"))).toBe(true);
  await confirmImport(app);
  await app.waitFor("id:import-report-candidate");
});

/** A zip with its files stored as they are, as a workbook is built. */
function storedZip(files: [string, Uint8Array][]): Uint8Array {
  const crcOf = (data: Uint8Array) => {
    let crc = ~0;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return ~crc >>> 0;
  };
  const record = (signature: number, fields: [number, 2 | 4][]) => {
    const bytes = new Uint8Array(4 + fields.reduce((sum, [, size]) => sum + size, 0));
    const view = new DataView(bytes.buffer);
    view.setUint32(0, signature, true);
    let at = 4;
    for (const [value, size] of fields) {
      if (size === 2) view.setUint16(at, value, true);
      else view.setUint32(at, value, true);
      at += size;
    }
    return bytes;
  };
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  const sizeOf = (list: Uint8Array[]) => list.reduce((sum, part) => sum + part.length, 0);
  for (const [name, data] of files) {
    const label = new TextEncoder().encode(name);
    const common: [number, 2 | 4][] = [[20, 2], [0, 2], [0, 2], [0, 2], [33, 2], [crcOf(data), 4], [data.length, 4], [data.length, 4], [label.length, 2], [0, 2]];
    directory.push(record(0x02014b50, [[20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [sizeOf(parts), 4]]), label);
    parts.push(record(0x04034b50, common), label, data);
  }
  const at = sizeOf(parts);
  const end = record(0x06054b50, [[0, 2], [0, 2], [files.length, 2], [files.length, 2], [sizeOf(directory), 4], [at, 4], [0, 2]]);
  const all = [...parts, ...directory, end];
  const out = new Uint8Array(sizeOf(all));
  let offset = 0;
  for (const part of all) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** A workbook of one sheet, with `picture` embedded as Qianji does. */
function workbook(rows: string[][], picture: Uint8Array): Uint8Array {
  const xml = (text: string) => new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>${text}`);
  const sheet = rows
    .map((row, index) => `<row r="${index + 1}">${row.map((cell, column) => `<c r="${String.fromCharCode(65 + column)}${index + 1}" t="inlineStr"><is><t>${cell}</t></is></c>`).join("")}</row>`)
    .join("");
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const packages = "http://schemas.openxmlformats.org/package/2006";
  return storedZip([
    ["[Content_Types].xml", xml(`<Types xmlns="${packages}/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/></Types>`)],
    ["_rels/.rels", xml(`<Relationships xmlns="${packages}/relationships"><Relationship Id="r1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`)],
    ["xl/workbook.xml", xml(`<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Sheet1" sheetId="1" r:id="r1"/></sheets></workbook>`)],
    ["xl/_rels/workbook.xml.rels", xml(`<Relationships xmlns="${packages}/relationships"><Relationship Id="r1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`)],
    ["xl/media/image1.jpeg", picture],
    ["xl/worksheets/sheet1.xml", xml(`<worksheet xmlns="${main}"><sheetData>${sheet}</sheetData></worksheet>`)],
    ["xl/worksheets/_rels/sheet1.xml.rels", xml(`<Relationships xmlns="${packages}/relationships"><Relationship Id="r1" Type="${rel}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`)],
    ["xl/drawings/drawing1.xml", xml("<drawing/>")],
  ]);
}

const QIANJI_WORKBOOK = [
  ["ID", "时间", "账本", "分类", "二级分类", "类型", "金额", "币种", "账户1", "账户2", "备注"],
  ["q6", "2026-11-05 09:00:00", "日常账本", "其它", "", "转账", "100", "USD", "Tether", "零钱", "卖币"],
  ["q5", "2026-11-04 09:00:00", "日常账本", "其它", "", "转账", "800", "CNY", "零钱", "Tether", "买币"],
  ["q4", "2026-11-03 09:00:00", "日常账本", "三餐", "午餐", "支出", "30", "CNY", "CMB - 普卡(7686)", "", "午饭"],
  ["q3", "2026-10-02 09:00:00", "日常账本", "三餐", "晚餐", "支出", "40", "CNY", "招商银行 - 普卡（7686）", "", "晚饭"],
  ["q2", "2026-10-01 09:00:00", "日常账本", "美妆", "", "支出", "12", "CNY", "", "", "没写账户"],
];

test("asks where a workbook's accounts go and writes only after two confirmations", async () => {
  const asked: string[] = [];
  const days = ["2026-10-01", "2026-11-04", "2026-11-05"].map((day) => Date.parse(`${day}T00:00:00Z`) / 1000);
  const yahoo = (close: number) => (request: StubRequest): StubResponse => {
    asked.push(request.url);
    return { body: { chart: { result: [{ meta: { currency: "USD", gmtoffset: 0 }, timestamp: days, indicators: { quote: [{ close: days.map(() => close) }] } }] } } };
  };
  const app = await open("./App.tsx", {
    width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN",
    network: {
      "GET https://query1.finance.yahoo.com/v8/finance/chart/CNYUSD%3DX?range=5y&interval=1d": yahoo(0.125),
      "GET https://query1.finance.yahoo.com/v8/finance/chart/USDT-USD?range=5y&interval=1d": yahoo(1),
    },
  });
  await app.waitFor("净资产");
  await app.onPick(() => [{ name: "QianJi.xlsx", type: "application/octet-stream", data: workbook(QIANJI_WORKBOOK, new Uint8Array(3_000_000)) }]);
  await goSetting(app, "import");
  await app.press("id:import-pick");
  await app.waitFor("id:import-summary");
  await app.waitUntil(() => app.texts().some((text) => text.includes("可导入 5 笔")));

  // Each is an account of its own until the user puts two together.
  expect(app.texts().some((text) => text.includes("个账户对应到这里"))).toBe(false);
  await app.press("id:import-target-of-招商银行 - 普卡（7686）");
  await app.press("id:import-pick-CMB - 普卡(7686)");
  await app.waitFor("text:新建 · 现金 · 2 个账户对应到这里");
  // One row changes only itself: the other name goes on as the new account.
  await app.press("id:import-target-of-CMB - 普卡(7686)");
  await app.press("id:import-pick-acc-cash");
  expect(app.texts()).toContain("招商银行 - 普卡（7686）");
  // Sent to the same account, the two are one.
  await app.press("id:import-target-of-招商银行 - 普卡（7686）");
  await app.type("id:import-target-search", "现");
  await app.press("id:import-pick-acc-cash");
  await app.waitFor("text:已有账户 · 2 个账户对应到这里");
  // Put together, each can still be corrected on its own.
  await app.press("id:import-edit-CMB - 普卡(7686)");
  await app.press("id:import-currency-CMB - 普卡(7686)");
  await app.press("id:import-currency-CMB - 普卡(7686)-USD");
  await app.waitFor("text:USD · 美元");
  expect(app.texts()).toContain("CNY · 人民币");
  await app.press("id:import-currency-CMB - 普卡(7686)");
  await app.press("id:import-currency-CMB - 普卡(7686)-CNY");
  await app.press("id:import-side-done");
  // A new account is named and typed on its own page.
  await app.press("id:import-edit-Tether");
  await app.clear("id:import-account-name");
  await app.type("id:import-account-name", "币安");
  // Kept by quantity once it is an account that can hold a coin.
  await app.press("id:import-account-type");
  await app.press("id:import-type-crypto");
  await app.press("id:import-coin-Tether");
  await app.press("id:import-coin-Tether-USDT");
  await app.waitUntil(() => asked.length === 2);
  await app.press("id:import-side-done");
  // Its subcategories go under their category, a new one here.
  await app.press("id:import-next-step");
  await app.press("id:import-category-row-三餐/午餐");
  expect(app.texts()).toContain("放在「三餐」下");
  // What an account holds now is up to the user; the rest follow the entries.
  await app.press("id:import-next-step");
  expect(app.texts()).toContain("CNY · 按流水算是 -¥70.00");
  await app.type("id:import-balance-现金-CNY", "九百");
  await app.press("id:import-commit");
  await app.waitFor("text:现金 的 CNY 余额格式不对。欠款请填正数。");
  await app.clear("id:import-balance-现金-CNY");
  await app.type("id:import-balance-现金-CNY", "930");
  await app.type("id:import-balance-币安-USDT", "2.5");

  await app.press("id:import-commit");
  await app.waitFor("id:import-change-现金");
  expect(app.texts().some((text) => text.includes("来自：CMB - 普卡(7686)、招商银行 - 普卡（7686）"))).toBe(true);
  await app.waitFor("id:import-change-币安");
  expect(app.texts()).toContain("导入后余额：¥930.00");
  expect(app.texts()).toContain("导入后余额：2.5 USDT");
  await app.waitFor("text:有 1 笔没有账户，会记到「无账户」：计入收支，不计入资产。");
  await app.press("id:import-confirm-accounts");
  await app.waitFor("id:import-review-total");
  expect(app.texts()).toContain("共 5 笔，2026-10-01 至 2026-11-05");
  expect(app.texts()).toContain("三餐 · 午餐");
  // Leaving the second confirmation writes nothing.
  await app.press("id:import-review-contents-close");
  await app.press("id:import-window-close");
  await tab(app, "activity");
  expect(app.shows("id:activity-scroll >> text:午饭")).toBe(false);

  await goSetting(app, "import");
  await app.press("id:import-continue");
  await confirmImport(app);
  expect(app.texts()).toContain("已导入 5 笔");
  await tab(app, "home");
  // The balance typed, whatever was spent; what had no account is no one's.
  await app.waitFor("¥930.00");
  expect(app.shows("id:home-scroll >> text:无账户")).toBe(false);
  await tab(app, "activity");
  await app.waitFor("text:没写账户");
  expect(app.texts().some((text) => text.includes("无账户"))).toBe(true);
});

test("records an entry without an account", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await openRecord(app);
  await app.type("id:record-amount", "25");
  await app.type("id:record-description", "说不清");
  await app.press("id:record-account");
  await app.press("id:record-account-acc-none");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await closeRecord(app);
  await tab(app, "home");
  await app.waitFor("text:本月  支出 ¥25.00  |  收入 ¥0.00");
  await app.waitFor("text:¥0.00");
  await tab(app, "activity");
  await app.waitUntil(() => app.texts().some((text) => text.includes("无账户")));
});

test("creates recurring plans, reviews due occurrences and never posts twice", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await planForm(app, "plan");
  await app.waitFor("id:plan-save");

  // An auto-post plan starting today posts its first occurrence at once.
  await app.type("id:plan-name", "房租");
  await app.type("id:plan-amount", "100");
  await app.press("id:plan-save");
  await app.waitFor("计划已保存");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("已记 1 · 跳过 0")));
  expect(app.texts().some((text) => text.includes("房租 · ¥100.00"))).toBe(true);

  // A confirm-mode plan waits in review until the user posts it.
  await app.type("id:plan-name", "工资");
  await app.press("id:plan-kind-income");
  await app.type("id:plan-amount", "50");
  await app.press("id:plan-confirm");
  await app.press("id:plan-save");
  await app.waitFor("id:plan-post-all");
  expect(app.texts().some((text) => text.includes("1 笔周期记账等待确认"))).toBe(true);
  await app.press("id:plan-post-all");
  await app.waitUntil(
    () => app.texts().filter((text) => text.startsWith("已记 1 · 跳过 0")).length === 2,
  );

  // Pausing and resuming does not post the already-posted occurrence again.
  await app.press("text:暂停 >> nth=0");
  await app.waitFor("计划已暂停");
  expect(app.texts().some((text) => text.includes("暂停") && text.startsWith("已记 1"))).toBe(true);
  await app.press("text:恢复（跳过暂停期）");
  await app.waitFor("计划已恢复");
  expect(app.texts().filter((text) => text.startsWith("已记 1 · 跳过 0")).length).toBe(2);

  await tab(app, "home");
  await app.waitFor("-¥50.00");

  // A relaunch catches up again and still finds nothing new to post.
  await app.waitUntil(() => Object.keys(app.storage()).length > 0);
  const saved = app.storage();
  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: saved, locale: "zh-CN" });
  await second.waitFor("-¥50.00");
  await tab(second, "plans");
  await second.press("id:seg-plans");
  await second.waitFor("没有到期的周期记账");
  expect(second.texts().filter((text) => text.startsWith("已记 1 · 跳过 0")).length).toBe(2);
});

test("posts a merchant installment and settles the card", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "100");
  await app.waitFor("¥100.00");

  await createAccount(app, "招行信用卡", "credit");

  await planForm(app, "installment");
  await app.waitFor("id:install-save");
  await app.type("id:install-name", "空调分期");
  await app.press("id:install-category-cat-shopping");
  await app.type("id:install-principal", "30");
  await app.clear("id:install-periods");
  await app.type("id:install-periods", "3");
  await app.clear("id:install-fee");
  await app.type("id:install-fee", "3");
  await app.clear("id:install-purchase");
  await app.type("id:install-purchase", "2020-01-01");
  await app.clear("id:install-start");
  await app.type("id:install-start", "2020-02-01");
  await app.press("id:install-save");
  await app.waitFor("分期已创建");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("已记 3/3 期")));

  // The purchase is one shopping expense; the three fees settle through the
  // card, leaving cash at 67 and the card at zero.
  await tab(app, "home");
  await app.waitFor("¥67.00");
  await tab(app, "analytics");
  await app.waitFor("id:analytics-category-cat-shopping");
  expect(app.texts()).toContain("¥30.00");
  expect(app.texts()).toContain("¥3.00");
});

test("repays a bill installment without counting principal twice", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "100");
  await app.waitFor("¥100.00");

  await createAccount(app, "招行信用卡", "credit");

  // The purchase already happened; the installment plan only repays it.
  await openRecord(app);
  await app.press("id:record-dock >> text:招行信用卡");
  await app.type("id:record-amount", "30");
  await app.type("id:record-description", "空调");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await planForm(app, "installment");
  await app.waitFor("id:install-save");
  await app.press("id:install-kind-bill");
  await app.type("id:install-name", "账单分期");
  await app.type("id:install-principal", "30");
  await app.clear("id:install-periods");
  await app.type("id:install-periods", "3");
  await app.clear("id:install-fee");
  await app.type("id:install-fee", "1.8");
  await app.clear("id:install-start");
  await app.type("id:install-start", "2020-02-01");
  await app.press("id:install-save");
  await app.waitFor("分期已创建");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("已记 3/3 期")));

  // 100 cash - 31.80 repaid = 68.20 net worth; shopping is still 30, not 60.
  await tab(app, "home");
  await app.waitFor("¥68.20");
  await tab(app, "analytics");
  await app.waitFor("id:seg-consumption");
  expect(app.texts()).toContain("¥30.00");
  expect(app.texts()).toContain("¥1.80");
});

test("creates a loan plan and derives its amortization schedule", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");

  await createAccount(app, "房贷", "loan");

  await planForm(app, "loan");
  await app.waitFor("id:loan-save");
  await app.type("id:loan-name", "房贷计划");
  await app.clear("id:loan-principal");
  await app.type("id:loan-principal", "12000");
  await app.clear("id:loan-rate");
  await app.type("id:loan-rate", "12");
  await app.clear("id:loan-periods");
  await app.type("id:loan-periods", "12");
  await app.press("id:loan-method-equal");
  await app.clear("id:loan-start");
  await app.type("id:loan-start", "2020-02-01");
  await app.press("id:loan-save");
  await app.waitFor("贷款已创建");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("已记 12/12 期")));
  expect(app.texts().some((text) => text.includes("等额本金"))).toBe(true);
  expect(app.texts().some((text) => text.includes("下一期") && text.includes("本息"))).toBe(true);
});

test("creates a saving plan whose progress comes from the account balance", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");

  await createAccount(app, "应急金", "saving");

  await planForm(app, "saving");
  await app.waitFor("id:saving-save");
  await app.type("id:saving-name", "应急金计划");
  await app.type("id:saving-amount", "100");
  await app.type("id:saving-target", "1000");
  await app.clear("id:saving-start");
  await app.type("id:saving-start", "2020-01-01");
  await app.clear("id:saving-end");
  await app.type("id:saving-end", "2020-03-01");
  await app.press("id:saving-save");
  await app.waitFor("存钱计划已创建");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("已存 ¥300.00 / 目标 ¥1,000.00（30%）")),
  );
});

test("tracks a goal from linked balances and switches actual and nominal views", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN", clock: DEC_18 });
  await app.waitFor("净资产");
  await postOpening(app, "1000", { date: "2026-12-10" });
  await app.waitFor("¥1,000.00");

  await planForm(app, "goal");
  await app.waitFor("id:goal-save");
  await app.type("id:goal-name", "教育金");
  await app.press("id:goal-type-education");
  await app.type("id:goal-target", "2000");
  await app.type("id:goal-target-on", "2099-12-31");
  await app.clear("id:goal-expected");
  await app.type("id:goal-expected", "0");
  await app.press("id:goal-account-acc-cash");
  await app.press("id:goal-save");
  await app.waitFor("text:目标已保存；进度只读取关联余额，不会产生事务");

  // Progress comes from the linked cash account; the shortfall stays visible.
  await app.waitFor("text:¥1,000.00 / ¥2,000.00 · 50%");
  await app.waitFor("text:落后");
  expect(app.texts().some((text) => text.includes("月缺口"))).toBe(true);

  // Switching the view rewrites the same goal in nominal money.
  await app.press("id:goal-view-nominal");
  await app.waitFor("text:名义值");
  await app.press("id:goal-view-real");
  await app.waitFor("text:实际值");

  // Completing the goal is a signed status change, not a new transaction.
  await app.press("text:标记完成");
  await app.waitFor("text:已完成");
  await tab(app, "home");
  await app.waitFor("¥1,000.00");
  await tab(app, "activity");
  expect(app.texts().some((text) => text.includes("教育金"))).toBe(false);
});

test("embeds a FIRE plan in a retirement goal and projects coverage", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN", clock: DEC_18 });
  await app.waitFor("净资产");
  await postOpening(app, "1000", { date: "2026-12-10" });
  await app.waitFor("¥1,000.00");

  await planForm(app, "goal");
  await app.waitFor("id:goal-save");
  await app.type("id:goal-name", "退休计划");
  await app.press("id:goal-type-retirement");
  await app.type("id:goal-target", "2000");
  await app.type("id:goal-target-on", "2099-12-31");
  await app.press("id:goal-account-acc-cash");
  await app.press("id:goal-save");
  await app.waitFor("text:目标已保存；进度只读取关联余额，不会产生事务");

  // FIRE uses the goal's linked cash and the book's base currency.
  await app.press("id:plans-fire");
  await app.waitFor("id:fire-card");
  const year = DEC_18.time.getFullYear();
  await app.type("id:fire-birth-year", String(year - 30));
  await app.type("id:fire-spending", "12000");
  await app.type("id:fire-stream-amount", "3000");
  await app.press("id:fire-stream-add");
  await app.waitFor("text:收入流已加入，保存计划后生效");
  await app.press("id:fire-save");
  await app.waitFor("text:FIRE 计划已保存（CNY），输入均为今天购买力");

  // 12,000 at a 4% withdrawal rate, and the taxed pension is shown net.
  await app.waitFor("text:¥300,000.00");
  await app.waitFor("text:¥2,550.00");
  expect(app.texts()).toContain("覆盖率");
  expect(app.texts().some((text) => text.includes("22% · 落后"))).toBe(true);
  expect(app.texts().some((text) => text.includes("Coast FI"))).toBe(true);
  expect(app.texts().some((text) => text.includes("25%") && text.includes("¥75,000.00"))).toBe(true);
  expect(app.texts().some((text) => text.includes("计划月供 ¥0.00"))).toBe(true);

  // The year-by-year projection sees the same shortfall.
  expect(app.texts().some((text) => /^按预期收益，\d+ 岁起不够用$/.test(text))).toBe(true);

  // Nominal mode converts the same plan to retirement money.
  await app.press("id:fire-view-nominal");
  await app.waitUntil(() => app.texts().some((text) => text.includes("¥629")));
  await app.press("id:fire-view-real");
  await app.waitFor("text:¥300,000.00");
});

test("runs Risk Lab with reproducible seeds and local-only results", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN", clock: DEC_18 });
  await app.waitFor("净资产");
  await postOpening(app, "1000", { date: "2026-12-10" });
  await app.waitFor("¥1,000.00");

  await planForm(app, "goal");
  await app.waitFor("id:goal-save");
  await app.type("id:goal-name", "退休计划");
  await app.press("id:goal-type-retirement");
  await app.type("id:goal-target", "2000");
  await app.type("id:goal-target-on", "2099-12-31");
  await app.press("id:goal-account-acc-cash");
  await app.press("id:goal-save");
  await app.waitFor("text:目标已保存；进度只读取关联余额，不会产生事务");

  await app.press("id:plans-fire");
  const year = DEC_18.time.getFullYear();
  await app.type("id:fire-birth-year", String(year - 30));
  await app.type("id:fire-spending", "12000");
  await app.press("id:fire-save");
  await app.waitFor("text:FIRE 计划已保存（CNY），输入均为今天购买力");

  await app.press("id:risk-run");
  await app.waitFor("id:risk-summary");
  expect(app.texts().some((text) => text.includes("10000 条路径") && text.includes("成功率"))).toBe(
    true,
  );
  await app.waitFor("id:risk-stress-base");
  await app.waitFor("id:risk-sorr-early");
  await app.waitFor("id:risk-sorr-chart");
  await app.waitFor("id:risk-cell-2-2");
  await app.waitFor("id:risk-band-90");
  expect(app.texts().some((text) => text.startsWith("种子 "))).toBe(true);
  expect(app.texts().some((text) => text.includes("只缓存在本机，不写账本"))).toBe(true);
  expect(Object.keys(app.storage()).some((key) => key.startsWith("risk-lab:"))).toBe(true);

  // A new nonce reseeds the paths while every input stays fixed.
  const seedBefore = () => app.texts().find((text) => text.startsWith("种子 "));
  const firstSeed = seedBefore();
  await app.press("id:risk-rerun");
  await app.waitUntil(() => {
    const seed = seedBefore();
    return seed !== undefined && seed !== firstSeed;
  });

  // Switching the grid axes and running again changes the column labels.
  await app.press("id:risk-mode-inflation");
  await app.press("id:risk-run");
  await app.waitFor("text:3.0%");
});

test("derives budget actuals and flags spending over the threshold", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");

  await openRecord(app);
  await app.type("id:record-amount", "100");
  await app.type("id:record-description", "预算测试");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await planForm(app, "budget");
  await app.waitFor("id:budget-save");
  await app.type("id:budget-name", "本月预算");
  await app.type("id:budget-amount", "200");
  await app.press("id:budget-add-target");
  await app.press("id:budget-save");
  await app.waitFor("预算已保存");
  await app.waitUntil(() => app.texts().some((text) => text.includes("¥100.00 / ¥200.00 · 50% · 正常")));

  await openRecord(app);
  await app.type("id:record-amount", "150");
  await app.type("id:record-description", "预算超支");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await tab(app, "plans");
  await app.waitUntil(() => app.texts().some((text) => text.includes("¥250.00 / ¥200.00 · 125% · 超支")));
});

test("shows a credit card statement derived from its postings", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "100");
  await app.waitFor("¥100.00");

  await createAccount(app, "招行信用卡", "credit");

  await openAccount(app, "招行信用卡", "bills");
  await app.waitFor("id:cc-card");
  // Keep the statement date strictly before today, so today's spending is
  // unbilled and today's repayment counts as paid.
  const day = new Date().getUTCDate();
  await app.clear("id:cc-statement-day");
  await app.type("id:cc-statement-day", day > 1 ? "1" : "28");
  await app.clear("id:cc-due-day");
  await app.type("id:cc-due-day", "28");
  await app.clear("id:cc-grace");
  await app.type("id:cc-grace", "3");
  await app.press("id:cc-save");
  await app.waitFor("账单设置已保存");

  await openRecord(app);
  await app.press("id:record-dock >> text:招行信用卡");
  await app.type("id:record-amount", "20");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  // The account detail stays open behind the record panel.
  await closeRecord(app);
  await app.waitFor("id:cc-unbilled");
  expect(app.texts()).toContain("¥20.00");

  await openRecord(app);
  await app.press("id:record-kind-transfer");
  await app.press("id:transfer-from");
  await app.press("label:从 现金");
  await app.press("id:transfer-to");
  await app.press("label:到 招行信用卡");
  await app.type("id:record-amount", "5");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await closeRecord(app);
  await app.waitFor("id:cc-paid");
  expect(app.texts()).toContain("¥5.00");
});

function captureUrl(snapshot: object): string {
  const encoded = Buffer.from(JSON.stringify(snapshot), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `pennygrid://capture?payload=${encoded}`;
}

const ALIPAY_PAGE = {
  package: "com.eg.android.AlipayGphone",
  activity: "com.alipay.android.app.pay.PayResultActivity",
  title: "支付成功",
  captured_at: "2026-12-13T12:34:56+08:00",
  texts: ["支付成功", "¥ 12.34", "收款方", "好味道餐厅", "付款方式 余额宝"],
};

test("keeps a read payment page pending until the user confirms it", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");

  await app.openWithUrl(captureUrl(ALIPAY_PAGE));
  await app.waitFor("id:capture-item-0");
  expect(app.texts().join("\n")).toContain("支出 · 支付宝");
  expect(app.texts()).toContain("好味道餐厅");
  expect(app.texts()).toContain("-¥12.34");

  // The record form opens filled in. Reading a page must not write it: closed
  // without saving, the ledger still has only the opening.
  await app.waitFor("id:save-record");
  expect(app.value("id:record-amount")).toBe("12.34");
  expect(app.value("id:record-payee")).toBe("好味道餐厅");
  await closeRecord(app);
  await tab(app, "activity");
  expect(app.texts().join("\n")).not.toContain("好味道餐厅");
  expect(app.texts().join("\n")).toContain("期初余额");

  // An entry typed by hand meanwhile is not taken for the page.
  await openRecord(app);
  expect(app.value("id:record-amount")).toBe("");
  expect(app.value("id:record-payee")).toBe("");
  await closeRecord(app);

  await tab(app, "home");
  await app.press("id:home-review");
  await app.press("id:capture-record-0");
  await app.waitFor("id:save-record");
  await app.press("id:record-exclude");
  await app.press("id:record-exclude-income-expense");
  await app.press("id:record-exclude-budget");
  await app.press("id:save-record");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已确认并写入账本")));
  await app.waitFor("id:review-empty");
  expect(app.shows("id:save-record")).toBe(false);

  await tab(app, "activity");
  await app.waitFor("好味道餐厅");
  expect(app.texts().some((text) => text.includes("不计收支 · 不计预算"))).toBe(true);
  await tab(app, "home");
  await app.waitFor("¥987.66");
});

const AI_URL = "https://ai.example.com/v1/chat/completions";
const AI_ANSWER = {
  kind: "expense",
  amount: "8.00",
  currency: "CNY",
  merchant: "便利店",
  occurred_on: "2026-12-12",
  category: "购物",
  description: "便利店消费",
  confidence: 70,
};
const aiReply = (content: string): StubResponse => ({ body: { choices: [{ message: { content } }] } });
const UNKNOWN_PAGE = {
  package: "com.example.pay",
  activity: "PayActivity",
  title: "支付成功",
  captured_at: "2026-12-13T13:00:00+08:00",
  texts: ["支付成功", "¥ 8.00"],
};

test("the user's own AI reads the pages the local rules could not", async () => {
  let answer: StubResponse = { status: 500, body: "overloaded" };
  const app = await open("./App.tsx", {
    width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN",
    network: { [`POST ${AI_URL}`]: () => answer },
  });
  await app.waitFor("净资产");
  const asked = () => app.requests().filter((request) => request.url === AI_URL);

  // Without an AI nothing leaves the device.
  await app.openWithUrl(captureUrl(UNKNOWN_PAGE));
  await app.waitFor("id:capture-item-0");
  await closeRecord(app);
  expect(asked().length).toBe(0);

  await app.press("id:capture-ai-setup");
  await app.press("id:capture-ai-enabled");
  await app.type("id:capture-ai-endpoint", "ftp://ai.example.com");
  await app.type("id:capture-ai-model", "my-model");
  await app.type("id:capture-ai-apiKey", "sk-test");
  await app.press("id:capture-ai-save");
  await app.waitFor("id:capture-ai-settings-error");
  await app.clear("id:capture-ai-endpoint");
  await app.type("id:capture-ai-endpoint", "https://ai.example.com/v1/");
  await app.press("id:capture-ai-save");
  await app.waitFor("id:capture-ai-save", { state: "gone" });
  // Without the system's key store or local encryption the key is not kept.
  expect(app.texts().join("\n")).toContain("仅本次会话有效");
  expect(JSON.stringify(app.storage())).not.toContain("sk-test");
  // What waited from before is only sent when asked.
  expect(asked().length).toBe(0);

  // A page the local rules are sure of never goes there.
  await app.openWithUrl(captureUrl(ALIPAY_PAGE));
  await app.waitFor("id:save-record");
  await closeRecord(app);
  expect(asked().length).toBe(0);
  await app.press("id:capture-ignore-0");

  await app.press("id:capture-ai-0");
  await app.waitFor("id:capture-ai-error-0");
  expect(app.texts().join("\n")).toContain("HTTP 500");

  answer = aiReply(`<think>{maybe}</think>好的：\n\`\`\`json\n${JSON.stringify(AI_ANSWER)}\n\`\`\``);
  await app.press("id:capture-ai-0");
  await app.waitFor("id:save-record");
  expect(app.value("id:record-payee")).toBe("便利店");
  expect(app.texts().join("\n")).toContain("com.example.pay · AI 识别");
  const request = asked()[1]!;
  expect(request.headers.authorization ?? request.headers.Authorization).toBe("Bearer sk-test");
  const body = JSON.parse(request.body ?? "") as { model: string; messages: { content: string }[] };
  expect(body.model).toBe("my-model");
  expect(body.messages[1]!.content).toContain("¥ 8.00");

  // The AI only guesses: it writes after confirmation.
  await app.press("id:save-record");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已确认并写入账本")));

  // The next one is read without asking.
  await app.openWithUrl(captureUrl({ ...UNKNOWN_PAGE, captured_at: "2026-12-13T14:00:00+08:00" }));
  await app.waitFor("id:save-record");
  expect(asked().length).toBe(3);
});

test("keeps the keys to an AI and a broker sealed by the system, without a PIN", async () => {
  const dataDir = `/tmp/wealth-device-key-${Date.now()}`;
  const launch = (storage: Record<string, string>) =>
    open("./App.tsx", {
      width: 1280, height: 900, storage, locale: "zh-CN",
      network: { [`POST ${AI_URL}`]: () => aiReply(JSON.stringify(AI_ANSWER)) },
      modules: {
        process: { "default.dataDir": dataDir },
        "wealth-native": {
          "Wealth.hasDeviceKey": true,
          "Wealth.deviceSeal": (text: string) => `d1.${Buffer.from(text).toString("base64")}`,
          "Wealth.deviceOpen": (sealed: string) => Buffer.from(sealed.slice(3), "base64").toString(),
        },
      },
    });
  const secrets = (app: AppHandle) =>
    Object.entries(app.storage()).filter(([key]) => key === "wealth.capture.ai.key" || key.startsWith("wealth.broker.credentials."));
  try {
    const app = await launch({ ...ONBOARDED });
    await app.waitFor("净资产");
    await setupAlpaca(app);
    await app.type("id:broker-key-id", "PKTESTKEY");
    await app.type("id:broker-secret", "saved-secret");
    await app.press("id:broker-remember");
    await app.waitUntil(() => secrets(app).length === 1);

    await app.openWithUrl(captureUrl(UNKNOWN_PAGE));
    await app.waitFor("id:capture-item-0");
    await closeRecord(app);
    await app.press("id:capture-ai-setup");
    await app.press("id:capture-ai-enabled");
    await app.type("id:capture-ai-endpoint", AI_URL);
    await app.type("id:capture-ai-model", "my-model");
    await app.type("id:capture-ai-apiKey", "sk-test");
    await app.press("id:capture-ai-save");
    await app.waitFor("id:capture-ai-save", { state: "gone" });
    expect(app.texts().join("\n")).toContain("加密后只存在本机");
    expect(secrets(app).length).toBe(2);
    expect(secrets(app).every(([, value]) => String(value).startsWith("d1."))).toBe(true);
    for (const plain of ["sk-test", "PKTESTKEY", "saved-secret"]) {
      expect(JSON.stringify(app.storage())).not.toContain(plain);
    }

    // Local encryption goes around them and, turned off, leaves them sealed.
    await openSecurity(app);
    await app.type("id:security-pin", "246810");
    await app.press("id:security-enable");
    await app.waitFor("id:security-lock-state");
    await app.press("id:security-encrypt-on");
    await app.waitUntil(() => secrets(app).every(([, value]) => String(value).startsWith("l1.")));
    await app.waitFor("id:security-encrypt-pin");
    await app.type("id:security-encrypt-pin", "246810");
    await app.press("id:security-encrypt-off");
    await app.waitUntil(() => app.texts().some((text) => text.includes("本地静态加密已关闭")));
    expect(secrets(app).length).toBe(2);
    expect(secrets(app).every(([, value]) => String(value).startsWith("d1."))).toBe(true);

    const second = await launch(app.storage());
    await second.waitFor("id:lock-screen");
    await second.type("id:unlock-pin", "246810");
    await second.press("id:unlock-submit");
    await second.waitFor("净资产");
    await second.openWithUrl(captureUrl({ ...UNKNOWN_PAGE, captured_at: "2026-12-13T14:00:00+08:00" }));
    await second.waitFor("id:save-record");
    const request = second.requests().find((candidate) => candidate.url === AI_URL)!;
    expect(request.headers.authorization ?? request.headers.Authorization).toBe("Bearer sk-test");
    await closeRecord(second);
    await openAccount(second, "美股券商", "settings");
    await second.waitFor("id:broker-key-id");
    expect(second.value("id:broker-key-id")).toBe("PKTESTKEY");
  } finally {
    for (const name of Wealth.fileList(dataDir, "ledger")) Wealth.fileRemove(dataDir, `ledger/${name}`);
  }
});

test("a model that sees gets the screenshot itself, without its text", async () => {
  const app = await open("./App.tsx", {
    width: 1280, height: 900, locale: "zh-CN",
    storage: {
      ...ONBOARDED,
      "wealth.capture.ai": JSON.stringify({ enabled: true, endpoint: AI_URL, model: "eyes", apiKey: "", image: true }),
    },
    network: { [`POST ${AI_URL}`]: () => aiReply(JSON.stringify(AI_ANSWER)) },
  });
  await app.waitFor("净资产");
  await app.waitFor("待审核");
  await app.press(app.shows("id:tab-review") ? "id:tab-review" : "label:待审核");
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  app.onPick(() => [{ name: "pay.png", type: "image/png", data: png }]);
  await app.press("id:capture-pick");
  await app.waitFor("id:save-record");
  expect(app.value("id:record-amount")).toBe("8.00");

  const request = app.requests().find((candidate) => candidate.url === AI_URL)!;
  expect(Object.keys(request.headers).map((name) => name.toLowerCase())).not.toContain("authorization");
  const body = JSON.parse(request.body ?? "") as { messages: { content: { type: string; text?: string; image_url?: { url: string } }[] }[] };
  const [text, image] = body.messages[1]!.content;
  expect(text!.text).toContain("schema");
  expect(text!.text).not.toContain("texts");
  expect(image!.image_url!.url).toBe(`data:image/png;base64,${Buffer.from(png).toString("base64")}`);
});

test("repeats of one captured page are ignored after confirmation", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  // A link that starts the app comes before the ledger is open.
  await app.openWithUrl(captureUrl(ALIPAY_PAGE));
  await app.waitFor("id:save-record");
  expect(app.value("id:record-amount")).toBe("12.34");
  await app.waitFor("id:capture-item-0");
  await app.openWithUrl(captureUrl(ALIPAY_PAGE));
  await app.waitUntil(() => app.texts().some((text) => text.includes("已在待审核中")));
  expect(app.shows("id:capture-item-1")).toBe(false);

  await app.waitFor("id:save-record");
  await app.press("id:save-record");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已确认并写入账本")));
  await app.openWithUrl(captureUrl(ALIPAY_PAGE));
  await app.waitUntil(() => app.texts().some((text) => text.includes("已经确认过")));
  expect(app.shows("id:review-empty")).toBe(true);
});

const ALPACA_BASE = "https://paper-api.alpaca.markets";
const ALPACA_ACTIVITIES_URL =
  `${ALPACA_BASE}/v2/account/activities?activity_types=FILL,DIV,INT,CSD,CSW,FEE` +
  "&direction=asc&page_size=100";
const ALPACA_ACCOUNT = {
  account_number: "PA3TEST",
  currency: "USD",
  cash: "4000.75",
  status: "ACTIVE",
};
const ALPACA_TRADES = [
  { id: "act-csd", activity_type: "CSD", date: "2026-01-02", net_amount: "5000.00" },
  {
    id: "act-buy",
    activity_type: "FILL",
    transaction_time: "2026-01-03T15:30:00Z",
    symbol: "AAPL",
    side: "buy",
    qty: "10",
    price: "100.00",
    net_amount: "-1000.00",
  },
  {
    id: "act-div",
    activity_type: "DIV",
    date: "2026-01-04",
    symbol: "AAPL",
    net_amount: "2.00",
    tax: "0.30",
  },
  { id: "act-fee", activity_type: "FEE", date: "2026-01-05", net_amount: "-1.25" },
];

type AlpacaStub = StubResponse | ((request: StubRequest) => StubResponse);

function alpacaStubs(input: {
  account?: AlpacaStub;
  positions?: StubResponse;
  activities?: StubResponse;
}): Record<string, AlpacaStub> {
  return {
    [`GET ${ALPACA_BASE}/v2/account`]: input.account ?? { body: ALPACA_ACCOUNT },
    [`GET ${ALPACA_BASE}/v2/positions`]: input.positions ?? {
      body: [{ symbol: "AAPL", qty: "10", side: "long", exchange: "NASDAQ" }],
    },
    [`GET ${ALPACA_ACTIVITIES_URL}`]: input.activities ?? { body: ALPACA_TRADES },
    [`GET ${ALPACA_BASE}/v2/assets/AAPL`]: {
      body: { symbol: "AAPL", name: "Apple", exchange: "NASDAQ", class: "us_equity" },
    },
  };
}

async function openWithInvestmentAccount(network: Record<string, AlpacaStub>) {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, network, locale: "zh-CN" });
  await app.waitFor("净资产");
  await createAccount(app, "美股券商", "investment", undefined, "Alpaca");
  await openAccount(app, "美股券商", "settings");
  await app.waitFor("id:broker-card");
  await app.press("id:broker-enable");
  await app.waitFor("id:broker-key-id");
  return app;
}

async function setupAlpaca(app: AppHandle) {
  await createAccount(app, "美股券商", "investment", "USD", "Alpaca");
  await openAccount(app, "美股券商", "settings");
  await app.waitFor("id:broker-enable");
  await app.press("id:broker-enable");
  await app.waitFor("id:broker-key-id");
}

test("syncs Alpaca trades, dividends and cash idempotently", async () => {
  const app = await openWithInvestmentAccount(alpacaStubs({}));
  await app.type("id:broker-key-id", "PKTESTKEY");
  await app.type("id:broker-secret", "test-secret");

  await app.press("id:broker-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("同步完成")));
  expect(app.texts().some((text) => text.includes("新增 3 笔，重复 0 笔"))).toBe(true);
  // From where the money came is not said: it waits, and nothing is written.
  expect(app.texts().some((text) => text.includes("有 1 笔需要你在「待审核」中确认"))).toBe(true);

  expect(app.shows("id:broker-remember")).toBe(false);
  expect(JSON.stringify(app.storage()).includes("PKTESTKEY")).toBe(false);
  expect(JSON.stringify(app.storage()).includes("test-secret")).toBe(false);

  // The imported trade is a normal holding. Cash, shares and cost all derive
  // from the signed ledger, and the account remains usable through the current
  // holdings and transfer entry points.
  await openAccount(app, "美股券商", "activity");
  expect(app.texts()).toContain("-$1.25");
  await openInvestment(app, "美股券商");
  expect(app.texts()).toContain("10 股");
  expect(app.texts()).toContain("-$999.25");
  await tab(app, "home");
  await app.press("id:home-review");
  await app.press("id:movement-USD-outside");
  await app.press("id:movement-confirm-USD");
  await app.waitFor("id:review-empty");
  await openInvestment(app, "美股券商");
  expect(app.texts()).toContain("$4,000.75");

  // A second sync finds every activity already imported and does not duplicate
  // the trade or the cash flow.
  await openAccount(app, "美股券商", "settings");
  await app.waitFor("id:broker-sync");
  await app.press("id:broker-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("重复 3 笔")));
  await openInvestment(app, "美股券商");
  expect(app.texts()).toContain("10 股");
  expect(app.texts()).toContain("$4,000.75");
});

test("charts prices, returns by month, realized gains and target weights from cached closes", async () => {
  const closes: [string, number][] = [
    ["2026-01-02", 100], ["2026-01-30", 110], ["2026-02-27", 150], ["2026-03-02", 150], ["2026-03-31", 120],
  ];
  const yahoo = {
    body: {
      chart: {
        result: [{
          meta: { currency: "USD", gmtoffset: -18000, regularMarketPrice: 120 },
          timestamp: closes.map(([day]) => Date.parse(`${day}T14:30:00Z`) / 1000),
          indicators: { quote: [{ close: closes.map(([, close]) => close) }] },
        }],
      },
    },
  };
  const app = await open("./App.tsx", {
    width: 1280,
    height: 900,
    storage: { ...ONBOARDED },
    locale: "zh-CN",
    clock: DEC_18,
    network: {
      ...alpacaStubs({
        account: { body: { ...ALPACA_ACCOUNT, cash: "4600.00" } },
        positions: { body: [{ symbol: "AAPL", qty: "6", side: "long", exchange: "NASDAQ" }] },
        activities: {
          body: [
            ...ALPACA_TRADES.slice(0, 2),
            {
              id: "act-sell", activity_type: "FILL", transaction_time: "2026-03-02T15:30:00Z",
              symbol: "AAPL", side: "sell", qty: "4", price: "150.00", net_amount: "600.00",
            },
          ],
        },
      }),
      "GET https://open.er-api.com/v6/latest/USD": { body: { result: "success", rates: { USD: 1, CNY: 7 } } },
      "GET https://query1.finance.yahoo.com/v8/finance/chart/AAPL?range=5y&interval=1d": yahoo,
      "GET https://query1.finance.yahoo.com/v8/finance/chart/AAPL?range=5d&interval=1d": yahoo,
    },
  });
  await app.waitFor("净资产");
  await setupAlpaca(app);
  await app.type("id:broker-key-id", "PKTESTKEY");
  await app.type("id:broker-secret", "test-secret");
  await app.press("id:broker-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("同步完成")));
  await tab(app, "review");
  await app.press("id:movement-USD-outside");
  await app.press("id:movement-confirm-USD");
  await app.waitFor("id:review-empty");

  await openInvestment(app, "美股券商");
  await app.press("id:position-AAPL");
  await app.waitFor("id:price-chart-AAPL");
  await app.waitFor("平均成本 100.00 USD");

  await tab(app, "analytics");
  await app.press("id:seg-investment");
  await app.waitFor("id:analytics-compare-chart");
  // The account is drawn already; AAPL joins it.
  await app.press("text:AAPL >> nth=1");
  await app.waitFor("20.00%");

  // 5,000 → 5,100 → 5,500 → 5,320 US dollars at the month ends.
  expect(app.texts()).toContain("2.0%");
  expect(app.texts()).toContain("7.8%");
  expect(app.texts()).toContain("−3.3%");
  expect(app.texts()).toContain("6.40%");

  // Four shares bought at 100 and sold at 150, at 7 yuan a dollar.
  expect(app.texts()).toContain("¥1,400.00");
  expect(app.texts()).toContain("¥1,400.00");

  await app.press("id:target-edit");
  await app.type("id:target-weight-stock", "50");
  await app.type("id:target-weight-cash", "50");
  await app.press("id:target-save");
  await app.waitFor("id:target-row-stock");
  expect(app.texts()).toContain("当前 13.5% · 目标 50.0%");
  expect(app.texts()).toContain("还差 ¥13,580.00");
  expect(app.texts()).toContain("超出 ¥13,580.00");
});

test("shows Alpaca auth and rate-limit errors without writing to the ledger", async () => {
  let accountCalls = 0;
  const app = await openWithInvestmentAccount({
    [`GET ${ALPACA_BASE}/v2/account`]: () => {
      accountCalls += 1;
      return accountCalls === 1
        ? { status: 401, body: { message: "unauthorized" } }
        : { status: 429, headers: { "retry-after": "30" }, body: { message: "rate limited" } };
    },
  });
  await app.type("id:broker-key-id", "PKTESTKEY");
  await app.type("id:broker-secret", "wrong-secret");

  await app.press("id:broker-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("权限错误")));
  expect(app.texts().some((text) => text.includes("Key ID 与 Secret"))).toBe(true);

  await app.press("id:broker-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("券商限流")));
  expect(app.texts().some((text) => text.includes("30 秒后再试"))).toBe(true);

  await tab(app, "home");
  await app.waitFor("¥0.00");
});

test("syncs Alpaca positions and prices and asks about a position no activity explains", async () => {
  const app = await openWithInvestmentAccount(
    alpacaStubs({
      positions: {
        body: [
          {
            symbol: "AAPL",
            qty: "12",
            side: "long",
            exchange: "NASDAQ",
            avg_entry_price: "100",
            current_price: "150",
          },
        ],
      },
      activities: { body: ALPACA_TRADES.slice(0, 2) },
      account: { body: { ...ALPACA_ACCOUNT, cash: "4000.00" } },
    }),
  );
  await app.type("id:broker-key-id", "PKTESTKEY");
  await app.type("id:broker-secret", "test-secret");

  await app.press("id:broker-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("有 2 笔需要你在「待审核」中确认")));
  await openInvestment(app, "美股券商");
  expect(app.texts()).toContain("10 股");
  expect(app.texts()).toContain("$1,500.00");

  // The other 2 shares were there before, at the broker's average price.
  await tab(app, "review");
  await app.press("id:movement-AAPL-outside");
  await app.clear("id:movement-AAPL-cost");
  await app.type("id:movement-AAPL-cost", "1400");
  await app.press("id:movement-confirm-AAPL");
  await openInvestment(app, "美股券商");
  await app.waitFor("12 股");
  expect(app.texts()).toContain("$1,800.00");
});

test("syncs IBKR Flex trades, dividends, open positions and mark prices idempotently", async () => {
  const flexXml = `
    <FlexQueryResponse queryName="Wealth" type="AF">
      <FlexStatements count="1">
        <FlexStatement accountId="U1234567" fromDate="2026-12-01" toDate="2026-12-19">
          <Trades>
            <Trade tradeID="T100" symbol="NVDA" description="NVIDIA" assetCategory="STK" listingExchange="NASDAQ" currency="USD" buySell="BUY" quantity="5" tradePrice="120" tradeMoney="600" ibCommission="-1" taxes="0" dateTime="20261210;100000" />
          </Trades>
          <CashTransactions>
            <CashTransaction transactionID="C100" type="Dividends" symbol="NVDA" listingExchange="NASDAQ" currency="USD" amount="15" dateTime="20261215" description="NVDA Dividend" />
          </CashTransactions>
          <OpenPositions>
            <OpenPosition symbol="NVDA" description="NVIDIA" assetCategory="STK" listingExchange="NASDAQ" currency="USD" position="5" costBasisPrice="120.2" markPrice="140" side="Long" />
            <OpenPosition symbol="VOO" description="Vanguard S&amp;P 500" assetCategory="ETF" listingExchange="ARCA" currency="USD" position="3" costBasisPrice="500" markPrice="520" side="Long" />
          </OpenPositions>
        </FlexStatement>
      </FlexStatements>
    </FlexQueryResponse>`;
  const network = {
    "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/SendRequest?t=FLEXTOKEN&q=998877&v=3": {
      status: 200,
      body: `<FlexStatementResponse><Status>Success</Status><ReferenceCode>REF42</ReferenceCode><Url>https://gdcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement</Url></FlexStatementResponse>`,
    },
    "https://gdcdyn.interactivebrokers.com/AccountManagement/FlexWebService/GetStatement?t=FLEXTOKEN&q=REF42&v=3": {
      status: 200,
      body: flexXml,
    },
  };
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, network, locale: "zh-CN" });
  await app.waitFor("净资产");
  await createAccount(app, "盈透", "investment", "USD", "IBKR");
  await openAccount(app, "盈透", "settings");
  await app.waitFor("id:ibkr-enable");
  await app.press("id:ibkr-enable");
  await app.type("id:ibkr-token", "FLEXTOKEN");
  await app.type("id:ibkr-query-id", "998877");
  await app.press("id:ibkr-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("有 1 笔需要你在「待审核」中确认")));
  await openInvestment(app, "盈透");
  expect(app.texts()).toContain("5 股");
  expect(app.texts()).toContain("$700.00");
  // No trade tells of the fund.
  expect(app.shows("3 份")).toBe(false);

  // Second sync is idempotent: no duplicate trades or questions.
  await openAccount(app, "盈透", "settings");
  await app.press("id:ibkr-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("重复 2 笔")));
  expect(app.texts().some((text) => text.includes("有 1 笔需要你在「待审核」中确认"))).toBe(true);
});

test("syncs a broker on its own once a sync succeeded, until its key is refused", async () => {
  let calls = 0;
  let refuse = false;
  let activities = ALPACA_TRADES.slice(0, 2);
  const app = await open("./App.tsx", {
    width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN", clock: DEC_18,
    network: {
      ...alpacaStubs({
        account: () => {
          calls += 1;
          return refuse ? { status: 401, body: {} } : { body: ALPACA_ACCOUNT };
        },
      }),
      [`GET ${ALPACA_ACTIVITIES_URL}`]: () => ({ body: activities }),
    },
  });
  // Jumps rather than runs every frame of hours, then lets a due sync finish.
  const pass = async (minutes: number) => {
    await app.clock?.fastForward(minutes * 60_000);
    await app.clock?.runFor(1000);
  };
  await app.waitFor("净资产");
  await setupAlpaca(app);
  await app.type("id:broker-key-id", "PKTESTKEY");
  await app.type("id:broker-secret", "test-secret");
  // Typed keys alone start nothing.
  await pass(61);
  expect(calls).toBe(0);
  await app.press("id:broker-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("新增 1 笔")));

  activities = ALPACA_TRADES;
  await pass(30);
  expect(calls).toBe(1);
  await pass(32);
  await app.waitUntil(() => app.texts().some((text) => text.includes("新增 2 笔，重复 1 笔")));
  expect(calls).toBe(2);

  await app.press("id:broker-auto");
  await pass(62);
  expect(calls).toBe(2);

  refuse = true;
  await app.press("id:broker-auto");
  await pass(2);
  await app.waitUntil(() => app.texts().some((text) => text.includes("权限错误")));
  await pass(62);
  expect(calls).toBe(3);
});

test("keeps the holdings when the broker returns no positions", async () => {
  const app = await openWithInvestmentAccount(alpacaStubs({ positions: { body: [] } }));
  await app.type("id:broker-key-id", "PKTESTKEY");
  await app.type("id:broker-secret", "test-secret");
  await app.press("id:broker-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("笔需要你在「待审核」中确认")));
  await openInvestment(app, "美股券商");
  expect(app.texts()).toContain("10 股");
});

test("keeps a broker sync made right after a launch", async () => {
  const first = await openWithInvestmentAccount(alpacaStubs({}));
  await first.wait(300);
  const launch = async (storage: Record<string, string>) => {
    const app = await open("./App.tsx", { width: 1280, height: 900, storage, network: alpacaStubs({}), locale: "zh-CN" });
    await app.waitFor("净资产");
    return app;
  };
  const second = await launch(first.storage());
  await openAccount(second, "美股券商", "settings");
  // The sync is still on; its keys were for the last session only.
  await second.waitFor("id:broker-key-id");
  await second.type("id:broker-key-id", "PKTESTKEY");
  await second.type("id:broker-secret", "test-secret");
  await second.press("id:broker-sync");
  await second.waitUntil(() => second.texts().some((text) => text.includes("新增 3 笔")));
  await second.wait(300);
  const third = await launch(second.storage());
  await openInvestment(third, "美股券商");
  expect(third.texts()).toContain("10 股");
});

/** Opens an account at `institution` with its sync on and `fields` typed in. */
async function openExchange(
  institution: string,
  network: Record<string, AlpacaStub>,
  fields: Record<string, string>,
  subtype = "crypto",
  id = institution.toLowerCase(),
) {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, network, locale: "zh-CN" });
  await app.waitFor("净资产");
  await createAccount(app, "交易所", subtype, undefined, institution);
  await openAccount(app, "交易所", "settings");
  await app.waitFor(`id:${id}-enable`);
  await app.press(`id:${id}-enable`);
  for (const [field, value] of Object.entries(fields)) await app.type(`id:${id}-${field}`, value);
  return app;
}

/** What Binance says of an account that trades `coin`; a list not given is empty. */
function binanceStubs(lists: Record<string, () => unknown>, coin = "BTC"): Record<string, AlpacaStub> {
  const reply = (name: string, empty: unknown) => () => ({ body: lists[name]?.() ?? empty });
  const api = "https://api.binance.com";
  return {
    "https://open.er-api.com/v6/latest/USD": { body: { result: "success", rates: { USD: 1, CNY: 7, EUR: 0.5 } } },
    [`${api}/api/v3/ticker/price`]: reply("prices", [{ symbol: `${coin}USDT`, price: "50000" }]),
    [`${api}/api/v3/exchangeInfo`]: { body: { symbols: [{ status: "TRADING", baseAsset: coin, quoteAsset: "USDT" }] } },
    [`${api}/api/v3/account?*`]: reply("account", { balances: [] }),
    [`${api}/api/v3/myTrades?*`]: reply("trades", []),
    [`POST ${api}/sapi/v1/asset/get-funding-asset?*`]: { body: [] },
    [`${api}/sapi/v1/simple-earn/locked/position?*`]: { body: { rows: [] } },
    [`${api}/sapi/v1/capital/deposit/hisrec?*`]: reply("deposits", []),
    [`${api}/sapi/v1/capital/withdraw/history?*`]: reply("withdrawals", []),
    [`${api}/sapi/v1/asset/assetDividend?*`]: { body: { rows: [] } },
    [`${api}/sapi/v1/convert/tradeFlow?*`]: { body: { list: [] } },
    [`${api}/sapi/v1/c2c/orderMatch/listUserOrderHistory?*`]: { body: { data: [] } },
    [`${api}/sapi/v1/fiat/orders?*`]: { body: { data: [] } },
    [`${api}/sapi/v1/fiat/payments?*`]: { body: { data: [] } },
    [`${api}/sapi/v1/asset/dribblet?*`]: { body: { userAssetDribblets: [] } },
  };
}

test("writes an exchange's trades and matched transfers, and asks about the rest", async () => {
  const hour = 3_600_000;
  const now = Date.now();
  const hash = `0x${"5".repeat(64)}`;
  const utc = (at: number) => new Date(at).toISOString().slice(0, 19).replace("T", " ");
  const spot = (balances: Record<string, string>) => ({ balances: Object.entries(balances).map(([asset, free]) => ({ asset, free, locked: "0" })) });
  const asked: StubRequest[] = [];
  const stubs = binanceStubs({
    account: () => spot({ USDT: "500", BTC: "0.00499", EUR: "12.5" }),
    deposits: () => [{ id: "d1", coin: "USDT", amount: "1000", txId: "Off-chain transfer 1", insertTime: now - 5 * hour }],
    trades: () => [
      // One order in two fills, the fee in what was bought.
      { symbol: "BTCUSDT", id: 1, orderId: 9, qty: "0.004", quoteQty: "200", commission: "0.000004", commissionAsset: "BTC", time: now - 4 * hour, isBuyer: true },
      { symbol: "BTCUSDT", id: 2, orderId: 9, qty: "0.006", quoteQty: "300", commission: "0.000006", commissionAsset: "BTC", time: now - 4 * hour, isBuyer: true },
    ],
    withdrawals: () => [{ id: "w1", coin: "BTC", amount: "0.0049", transactionFee: "0.0001", address: "bc1qsomewhere", txId: hash, applyTime: utc(now - 3 * hour) }],
  });
  const account = stubs["https://api.binance.com/api/v3/account?*"] as () => StubResponse;
  const app = await openExchange("Binance", {
    ...stubs,
    "https://api.binance.com/api/v3/account?*": (request: StubRequest) => { asked.push(request); return account(); },
    "https://www.okx.com/api/v5/account/balance": { body: { code: "0", data: [{ details: [] }] } },
    "https://www.okx.com/api/v5/asset/balances": { body: { code: "0", data: [{ ccy: "BTC", bal: "0.0049" }] } },
    "https://www.okx.com/api/v5/asset/deposit-history?*": {
      body: { code: "0", data: [{ depId: "o1", ccy: "BTC", amt: "0.0049", txId: hash, state: "2", ts: String(now - 2 * hour) }] },
    },
    "https://www.okx.com/api/v5/*": { body: { code: "0", data: [] } },
  }, { key: "BINANCEKEY", secret: "binance-secret" });
  await app.press("id:binance-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("有 3 笔需要你在「待审核」中确认")));
  expect(asked[0].url).toMatch(/&timestamp=\d+&signature=[0-9a-f]{64}$/);
  expect(asked[0].url).not.toContain("binance-secret");
  // The purchase used dollars of unknown origin, so it waits with them.
  expect(app.texts().some((text) => text.includes("有 1 笔交易在等待"))).toBe(true);
  await tab(app, "activity");
  expect(app.texts().some((text) => text.includes("BTC") || text.includes("USDT"))).toBe(false);

  // The dashboard leads to them. The dollars were bought with ¥7,200 of cash.
  await tab(app, "home");
  await app.waitFor("3 条待审核");
  await app.press("id:home-review");
  await app.press("id:movement-USDT-money");
  await app.press("id:movement-USDT-other");
  await app.press("id:movement-USDT-other-acc-cash");
  await app.type("id:movement-USDT-paid", "7200");
  await app.press("id:movement-confirm-USDT");
  await app.waitFor("id:movement-USDT", { state: "gone" });
  // The euros were there before.
  await app.press("id:movement-EUR-outside");
  await app.press("id:movement-confirm-EUR");
  await app.waitFor("id:movement-EUR", { state: "gone" });
  await openInvestment(app, "交易所");
  // The purchase followed by itself. The coins sent away are still here.
  await app.waitFor("500 USDT");
  await app.waitFor("0.00999 BTC");
  expect(app.texts()).toContain("€12.50");

  // OKX got them, as the transaction on the chain says: no one has to be asked.
  await createAccount(app, "另一家", "crypto", undefined, "OKX");
  await openAccount(app, "另一家", "settings");
  await app.press("id:okx-enable");
  for (const field of ["key", "secret", "passphrase"]) await app.type(`id:okx-${field}`, "x");
  await app.press("id:okx-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已入账 1 笔")));
  await openInvestment(app, "另一家");
  await app.waitFor("0.0049 BTC");
  await openInvestment(app, "交易所");
  await app.waitFor("0.00499 BTC");
  await tab(app, "home");
  await app.waitFor("id:home-review", { state: "gone" });

  // 500 USDT had cost ¥3,600 and bought ¥3,500 worth; the transfer made no gain.
  await tab(app, "analytics");
  await app.press("id:seg-investment");
  await app.waitFor("-¥100.00");
  await tab(app, "home");
  await app.waitUntil(() => app.texts().some((text) => text.includes("支出 ¥0.00  |  收入 ¥0.00")));

  // A later sync knows all of it again.
  await openAccount(app, "交易所", "settings");
  await app.press("id:binance-sync");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("同步完成")) && !app.texts().some((text) => text.includes("同步中")));
  expect(app.texts().some((text) => text.includes("已入账") || text.includes("待审核」"))).toBe(false);
});

test("books what a swap between coins made, its fee in a third coin, and leaves out what it is told to", async () => {
  const hour = 3_600_000;
  const now = Date.now();
  // SOL is all sold again: only the dollars tell that something is missing.
  const app = await openExchange("Binance", binanceStubs({
    account: () => ({ balances: [{ asset: "USDT", free: "1400", locked: "0" }, { asset: "BNB", free: "0.99", locked: "0" }] }),
    prices: () => [{ symbol: "SOLUSDT", price: "60000" }, { symbol: "BNBUSDT", price: "500" }],
    deposits: () => [
      { id: "d1", coin: "USDT", amount: "1000", insertTime: now - 6 * hour },
      { id: "d2", coin: "BNB", amount: "1", insertTime: now - 6 * hour },
      { id: "d3", coin: "USDT", amount: "200", insertTime: now - hour },
    ],
    trades: () => [
      { symbol: "SOLUSDT", id: 1, orderId: 1, qty: "0.02", quoteQty: "1000", commission: "0", commissionAsset: "BNB", time: now - 4 * hour, isBuyer: true },
      { symbol: "SOLUSDT", id: 2, orderId: 2, qty: "0.02", quoteQty: "1200", commission: "0.01", commissionAsset: "BNB", time: now - 3 * hour, isBuyer: false },
    ],
  }, "SOL"), { key: "BINANCEKEY", secret: "binance-secret" });
  await app.press("id:binance-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("有 3 笔需要你在「待审核」中确认")));
  await tab(app, "review");
  // The latest first: the 200 are left out, the rest had been a gift.
  await app.press("id:movement-ignore-USDT >> nth=0");
  await app.press("id:movement-BNB-income");
  await app.press("id:movement-confirm-BNB");
  await app.waitFor("id:movement-BNB", { state: "gone" });
  await app.press("id:movement-USDT-income");
  await app.press("id:movement-confirm-USDT");
  await app.waitFor("id:review-empty");
  await openInvestment(app, "交易所");
  await app.waitFor("1200 USDT");
  await app.waitFor("0.99 BNB");
  // Bought for 1,000 dollars, sold for 1,200.
  await tab(app, "analytics");
  await app.press("id:seg-investment");
  await app.waitFor("¥1,400.00");

  // What was left out is not asked about again.
  await openAccount(app, "交易所", "settings");
  await app.press("id:binance-sync");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("同步完成")) && !app.texts().some((text) => text.includes("「待审核」")));
  await openInvestment(app, "交易所");
  await app.waitFor("1200 USDT");
});

test("keeps the holdings when an exchange's answer is no account", async () => {
  let down = false;
  const app = await openExchange(
    "Hyperliquid",
    {
      "https://open.er-api.com/v6/latest/USD": { body: { result: "success", rates: { USD: 1, CNY: 7 } } },
      "POST https://api.hyperliquid.xyz/info": (request: StubRequest) => {
        const { type } = JSON.parse(String(request.body)) as { type: string };
        if (type === "spotMetaAndAssetCtxs") return { body: [{ tokens: [], universe: [] }, []] };
        if (type === "userFillsByTime") {
          return { body: [{ coin: "BTC", px: "93000", sz: "0.01", side: "A", time: Date.now() - 7_200_000, tid: 1, oid: 1, fee: "0", feeToken: "USDC" }] };
        }
        if (type === "userFunding") return { body: [] };
        if (type === "userNonFundingLedgerUpdates") {
          return { body: [{ time: Date.now() - 10_800_000, hash: `0x${"6".repeat(64)}`, delta: { type: "deposit", usdc: "100" } }] };
        }
        if (type === "userAbstraction") return { body: JSON.stringify("default") };
        if (down) return { body: "null" };
        if (type === "spotClearinghouseState") return { body: { balances: [{ coin: "USDC", total: "10" }, { coin: "+10", total: "5" }] } };
        if (type === "clearinghouseState") {
          const position = { coin: "BTC", szi: "-0.01", entryPx: "93000", positionValue: "900", unrealizedPnl: "30" };
          return { body: { marginSummary: { accountValue: "130" }, assetPositions: [{ position }] } };
        }
        if (type === "delegatorSummary") return { body: { delegated: "0", undelegated: "0", totalPendingWithdrawal: "0" } };
        return { status: 500 };
      },
    },
    { address: "0xabc" },
  );
  await app.press("id:hyperliquid-sync");
  // The short is written from its fill; the 10 in the wallet and the deposit wait.
  await app.waitUntil(() => app.texts().some((text) => text.includes("已入账 1 笔")));
  expect(app.texts().some((text) => text.includes("有 2 笔需要你在「待审核」中确认"))).toBe(true);
  // An address is no secret: there is nothing to remember.
  expect(app.shows("id:hyperliquid-remember")).toBe(false);
  await openInvestment(app, "交易所");
  await app.waitFor("-0.01 张");
  // Sold at 93,000: the dollars for it are here, and owed.
  expect(app.texts()).toContain("$930.00");

  down = true;
  await openAccount(app, "交易所", "settings");
  await app.press("id:hyperliquid-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("无法解析")));
  await openInvestment(app, "交易所");
  await app.waitFor("-0.01 张");
});

test("books the bets of a prediction market and what they paid, or did not", async () => {
  let settled = false;
  const placed = Math.floor(Date.now() / 1000) - 7_200;
  const app = await openExchange(
    "Polymarket",
    {
      "https://data-api.polymarket.com/v2/positions?*": () => ({
        body: {
          data: settled
            ? []
            : [
                { slug: "rain-tomorrow", title: "Rain tomorrow?", outcome: "Yes", current_size: 100, avg_price: 0.4, current_price: 0.55 },
                { slug: "snow-tomorrow", title: "Snow tomorrow?", outcome: "Yes", current_size: 50, avg_price: 0.2, current_price: 0.1 },
              ],
          pagination: { next_cursor: null },
        },
      }),
      "https://data-api.polymarket.com/v2/trades?*": {
        body: {
          data: [
            { side: "BUY", token_id: "111111111111111", size: 100, price: 0.4, timestamp: placed, title: "Rain tomorrow?", slug: "rain-tomorrow", outcome: "Yes", transaction_hash: "0xa" },
            { side: "BUY", token_id: "222222222222222", size: 50, price: 0.2, timestamp: placed, title: "Snow tomorrow?", slug: "snow-tomorrow", outcome: "Yes", transaction_hash: "0xb" },
          ],
          pagination: { next_cursor: null },
        },
      },
      "https://gamma-api.polymarket.com/markets?*": (request: StubRequest) => {
        const slug = /slug=([a-z-]+)/.exec(request.url)?.[1] ?? "";
        const prices = !settled ? ["0.55", "0.45"] : slug.startsWith("rain") ? ["1", "0"] : ["0", "1"];
        return {
          body: request.url.includes(`closed=${settled}`)
            ? [{ slug, question: slug, closed: settled, outcomes: '["Yes","No"]', outcomePrices: JSON.stringify(prices), clobTokenIds: '["1","2"]' }]
            : [],
        };
      },
      // 20 dollars and nothing of the older one, then what the outcome paid.
      "POST https://polygon-bor-rpc.publicnode.com/": (request: StubRequest) => {
        const ours = String(request.body).includes("0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB");
        const dollars = ours ? (settled ? 120_000_000 : 20_000_000) : 0;
        return { body: [{ jsonrpc: "2.0", id: 0, result: `0x${dollars.toString(16)}` }] };
      },
    },
    { address: `0x${"ab".repeat(20)}` },
    "investment",
  );
  await app.press("id:polymarket-sync");
  // The bets are certain; where the 70 dollars for them came from is not.
  await app.waitUntil(() => app.texts().some((text) => text.includes("已入账 2 笔")));
  await tab(app, "review");
  await app.press("id:movement-USD-outside");
  await app.press("id:movement-confirm-USD");
  await app.waitFor("id:review-empty");
  await openInvestment(app, "交易所");
  await app.waitFor("100 份");
  await app.waitFor("50 份");
  expect(app.texts()).toContain("$55.00");
  expect(app.texts()).toContain("$20.00");

  // One paid a dollar each, the other nothing: +60 and -10.
  settled = true;
  await openAccount(app, "交易所", "settings");
  await app.press("id:polymarket-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已入账 2 笔")));
  expect(app.texts().some((text) => text.includes("「待审核」中确认"))).toBe(false);
  await openInvestment(app, "交易所");
  await app.waitFor("$120.00");
  expect(app.shows("100 份")).toBe(false);
  expect(app.shows("50 份")).toBe(false);
});

test("leaves alone what a wallet holds that its sync cannot see", async () => {
  const zero = (request: StubRequest) => ({
    body: (JSON.parse(String(request.body)) as { id: number; method: string }[]).map(({ id, method }) => ({
      jsonrpc: "2.0", id, result: method === "eth_getBalance" ? "0x0de0b6b3a7640000" : "0x0",
    })),
  });
  const nodes = ["ethereum", "arbitrum-one", "base", "optimism", "polygon-bor"].map((name) => [`POST https://${name}-rpc.publicnode.com/`, zero]);
  const app = await openExchange("Ledger", {
    "https://open.er-api.com/v6/latest/USD": { body: { result: "success", rates: { USD: 1, CNY: 7 } } },
    "https://api.binance.com/api/v3/ticker/price": { body: [{ symbol: "ETHUSDT", price: "2000" }, { symbol: "POLUSDT", price: "5" }] },
    ...Object.fromEntries(nodes),
  }, {}, "crypto", "blockchain");
  // Bought by hand before: bitcoin is on no chain asked here.
  await openAccount(app, "交易所", "holdings");
  await app.press("id:account-transfer");
  await app.waitFor("id:transfer-operation-summary");
  await app.press("id:transfer-from");
  await app.press("label:从 现金");
  await app.press("id:transfer-to-currency");
  await app.press("id:asset-window-item-BTC");
  await app.type("id:record-amount", "7200");
  await app.type("id:record-to-amount", "0.02");
  await app.press("id:save-record");
  await app.waitFor("id:account-transfer");
  await openAccount(app, "交易所", "settings");
  await app.type("id:blockchain-address", `0x${"ab".repeat(20)}`);
  await app.press("id:blockchain-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("有 2 笔需要你在「待审核」中确认")));
  await tab(app, "review");
  await app.press("id:movement-openings");
  await app.waitFor("id:review-empty");
  await openInvestment(app, "交易所");
  await app.waitFor("4 ETH");
  await app.waitFor("1 POL");
  await app.waitFor("0.02 BTC");
});

test("imports nothing from an IBKR report with a row it cannot read", async () => {
  const trade = (id: string, side: string, price: string, fee: string) =>
    `<Trade tradeID="${id}" symbol="NVDA" assetCategory="STK" listingExchange="NASDAQ" currency="USD" buySell="${side}" quantity="1" tradePrice="${price}" tradeMoney="${price}" ibCommission="${fee}" dateTime="20261210;100000" />`;
  const flex = "https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService";
  const network = {
    [`${flex}/SendRequest?t=FLEXTOKEN&q=998877&v=3`]: {
      status: 200,
      body: "<FlexStatementResponse><Status>Success</Status><ReferenceCode>REF42</ReferenceCode></FlexStatementResponse>",
    },
    [`${flex}/GetStatement?t=FLEXTOKEN&q=REF42&v=3`]: {
      status: 200,
      // The second one's fee is more than it sold for.
      body: `<FlexQueryResponse><Trades>${trade("T1", "BUY", "120", "-1")}${trade("T2", "SELL", "1", "-5")}</Trades></FlexQueryResponse>`,
    },
  };
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, network, locale: "zh-CN" });
  await app.waitFor("净资产");
  await createAccount(app, "盈透", "investment", "USD", "IBKR");
  await openAccount(app, "盈透", "settings");
  await app.waitFor("id:ibkr-enable");
  await app.press("id:ibkr-enable");
  await app.type("id:ibkr-token", "FLEXTOKEN");
  await app.type("id:ibkr-query-id", "998877");
  await app.press("id:ibkr-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("本次没有写入任何流水")));
  expect(app.shows("id:ibkr-warning-0")).toBe(true);
  await tab(app, "activity");
  expect(app.texts().some((text) => text.includes("NVDA"))).toBe(false);
});

test("unifies investment buy, crypto swap, holding withdrawal and Binance catalog sync in Transfer", async () => {
  const network = {
    "https://api.binance.com/api/v3/exchangeInfo?permissions=SPOT": {
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        symbols: [
          { status: "TRADING", baseAsset: "BTC", quoteAsset: "USDT" },
          { status: "TRADING", baseAsset: "TRX", quoteAsset: "USDT" },
          { status: "TRADING", baseAsset: "NEWCOIN", quoteAsset: "USDT" },
        ],
      }),
    },
    "https://www.okx.com/api/v5/market/tickers?instType=SPOT": {
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "0", data: [{ instId: "BTC-USDT", last: "80000" }] }),
    },
  };
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, network, locale: "zh-CN", clock: DEC_18 });
  await app.waitFor("净资产");
  await postOpening(app, "10000");
  await app.waitFor("¥10,000.00");

  await createAccount(app, "币安", "crypto", undefined, "Binance");
  await createAccount(app, "冷钱包", "crypto", undefined, "Ledger");

  // Open Binance and tap primary Trade / Transfer button -> buy directly, cash CNY 7200 -> Binance USDT 1000, via the catalog.
  await openAccount(app, "币安", "holdings");
  await app.press("id:account-transfer");
  await app.waitFor("id:transfer-operation-summary");
  await app.press("id:transfer-from");
  await app.press("label:从 现金");
  await app.press("id:transfer-to-currency");
  await app.waitFor("id:asset-window-sync");
  await app.press("id:asset-window-sync");
  await app.waitFor("已同步 4 个币种");
  await app.press("id:asset-window-item-USDT");
  await app.type("id:record-amount", "7200");
  await app.type("id:record-to-amount", "1000");
  await app.press("id:save-record");
  await app.waitFor("id:account-transfer");

  // Swap inside Binance: 800 USDT -> 0.01 BTC (auto pair price 80000).
  await app.press("id:account-transfer");
  await app.waitFor("id:transfer-operation-summary");
  await app.press("id:transfer-from");
  await app.press("label:从 币安");
  await app.press("id:transfer-currency");
  await app.press("id:asset-window-existing-USDT");
  await app.press("id:transfer-to-currency");
  await app.press("id:asset-window-item-BTC");
  await app.type("id:record-amount", "800");
  await app.type("id:record-to-amount", "0.01");
  await app.press("id:save-record");
  await app.waitFor("id:account-transfer");

  // Withdraw 0.01 BTC from the Binance account to the cold wallet with 0.0005 BTC fee -> 0.0095 BTC arrives with cost basis preserved.
  await app.press("id:account-transfer");
  await app.waitFor("id:transfer-operation-summary");
  await app.press("id:transfer-to");
  await app.press("label:到 冷钱包");
  await app.press("id:transfer-currency");
  await app.press("id:asset-window-existing-BTC");
  await app.type("id:record-amount", "0.01");
  await app.type("id:record-to-amount", "0.0095");
  await app.press("id:save-record");
  await app.waitFor("id:account-transfer");

  await app.waitFor("200 USDT");
  // Zero fiat cash row is hidden in crypto accounts; the cash account lost 7200 -> 2800 left.
  await openAccount(app, "冷钱包", "holdings");
  await app.waitFor("0.0095 BTC");
  await openAccount(app, "现金");
  await app.waitFor("¥2,800.00");
});

/** A crypto account holding 1000 USDT bought for ¥7,200, its swap USDT → BTC open. */
async function openSwap(btcUsdt?: string) {
  const quotes = "https://www.okx.com/api/v5/market/tickers?instType=SPOT";
  const app = await open("./App.tsx", {
    width: 1280,
    height: 1400,
    storage: { ...ONBOARDED },
    locale: "zh-CN",
    clock: DEC_18,
    network: {
      [quotes]: {
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "0", data: btcUsdt ? [{ instId: "BTC-USDT", last: btcUsdt }] : [] }),
      },
    },
  });
  await app.waitFor("净资产");
  await createAccount(app, "币安", "crypto", undefined, "Binance");
  await openAccount(app, "币安", "holdings");
  await app.press("id:account-transfer");
  await app.waitFor("id:transfer-operation-summary");
  await app.press("id:transfer-from");
  await app.press("label:从 现金");
  await app.press("id:transfer-to-currency");
  await app.press("id:asset-window-item-USDT");
  await app.type("id:record-amount", "7200");
  await app.type("id:record-to-amount", "1000");
  await app.press("id:save-record");
  await app.waitFor("id:account-transfer");
  await app.press("id:account-transfer");
  await app.waitFor("id:transfer-operation-summary");
  await app.press("id:transfer-from");
  await app.press("label:从 币安");
  await app.press("id:transfer-currency");
  await app.press("id:asset-window-existing-USDT");
  await app.press("id:transfer-to-currency");
  await app.press("id:asset-window-item-BTC");
  return app;
}

test("prices a swap in what is paid per coin received", async () => {
  // No quote is known: the two quantities make the price.
  const app = await openSwap();
  await app.type("id:record-amount", "800");
  await app.type("id:record-to-amount", "0.01");
  expect(app.value("id:record-invest-price")).toBe("80000");
  // Another price moves what comes in, which is then left to follow.
  await app.clear("id:record-invest-price");
  await app.type("id:record-invest-price", "100000");
  expect(app.value("id:record-to-amount")).toBe("");
  await app.press("id:save-record");
  await app.waitFor("id:account-transfer");
  await app.waitFor("0.008 BTC");
  await app.waitFor("200 USDT");
  // 800 of the 1000 USDT, at the ¥7.2 each cost.
  expect(app.texts().join(" ")).toContain("¥5,760.00");
});

test("books a swap at its quantities, not at the quote", async () => {
  const app = await openSwap("80000");
  await app.type("id:record-to-amount", "0.01");
  await app.type("id:record-amount", "820");
  expect(app.value("id:record-invest-price")).toBe("82000");
  await app.press("id:save-record");
  await app.waitFor("id:account-transfer");
  await app.waitFor("180 USDT");
  expect(app.texts().join(" ")).toContain("¥5,904.00");
});

test("a trade's total follows quantity, price and fee until it is typed", async () => {
  const app = await openSwap();
  await app.press("id:transfer-from");
  await app.press("label:从 现金");
  await app.press("id:transfer-to-currency");
  await app.press("id:asset-window-existing-USDT");
  await app.type("id:record-to-amount", "10");
  await app.type("id:record-invest-price", "7");
  await app.press("id:record-fee-toggle");
  await app.type("id:record-fee", "3");
  await app.clear("id:record-to-amount");
  await app.type("id:record-to-amount", "20");
  expect(app.value("id:record-amount")).toBe("");
  // A typed total stays, with the calculated one a press away.
  await app.type("id:record-amount", "150");
  await app.waitFor("使用计算值（¥143.00）");
  await app.clear("id:record-invest-price");
  await app.type("id:record-invest-price", "8");
  expect(app.value("id:record-amount")).toBe("150");
  await app.press("id:record-use-calculated");
  await app.press("id:save-record");
  await app.waitFor("id:account-transfer");
  await app.waitFor("1020 USDT");
  // Selling follows the same way, less the fee.
  await app.press("id:account-transfer");
  await app.waitFor("id:transfer-operation-summary");
  await app.press("id:transfer-from");
  await app.press("label:从 币安");
  await app.press("id:transfer-currency");
  await app.press("id:asset-window-existing-USDT");
  await app.press("id:transfer-to");
  await app.press("label:到 现金");
  await app.type("id:record-amount", "100");
  await app.type("id:record-invest-price", "8");
  await app.press("id:record-fee-toggle");
  await app.type("id:record-fee", "3");
  await app.press("id:save-record");
  await app.waitFor("id:account-transfer");
  await app.waitFor("920 USDT");
  // −7,200 − (20 × 8 + 3) + (100 × 8 − 3)
  await openAccount(app, "现金");
  await app.waitFor("-¥6,566.00");
});

test("syncs each supported public exchange directory from its investment account", async () => {
  const network = {
    "https://api.binance.com/api/v3/exchangeInfo?permissions=SPOT": {
      status: 200,
      body: JSON.stringify({ symbols: [
        { status: "TRADING", baseAsset: "BTC", quoteAsset: "USDT" },
        { status: "TRADING", baseAsset: "BNB", quoteAsset: "USDT" },
      ] }),
    },
    "https://www.okx.com/api/v5/public/instruments?instType=SPOT": {
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "0", data: [
        { state: "live", instId: "BTC-USDC", baseCcy: "BTC", quoteCcy: "USDC" },
      ] }),
    },
    "https://api.exchange.coinbase.com/products": {
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify([{ id: "ETH-USD", status: "online", base_currency: "ETH", quote_currency: "USD" }]),
    },
    "https://api.kraken.com/0/public/AssetPairs": {
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ result: {
        XXBTZUSD: { wsname: "XBT/USD", base: "XXBT", quote: "ZUSD" },
        XXDGZUSD: { wsname: "XDG/USD", base: "XXDG", quote: "ZUSD" },
      } }),
    },
    "https://api.bybit.com/v5/market/instruments-info?category=spot": {
      status: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ retCode: 0, result: { list: [
        { symbol: "TRXUSDT", baseCoin: "TRX", quoteCoin: "USDT", status: "Trading" },
      ] } }),
    },
    "https://www.okx.com/api/v5/market/tickers?instType=SPOT": {
      status: 200,
      body: JSON.stringify({ code: "0", data: [{ instId: "BTC-USDT", last: "200" }] }),
    },
    "https://api.binance.com/api/v3/ticker/price": {
      status: 200,
      body: JSON.stringify([{ symbol: "BTCUSDT", price: "100" }]),
    },
  };
  const app = await open("./App.tsx", {
    width: 1280,
    height: 900,
    storage: { ...ONBOARDED },
    network,
    locale: "zh-CN",
  });
  await app.waitFor("净资产");
  for (const [name, institution, item] of [
    ["币安目录", "Binance", "BNB"],
    ["欧易目录", "OKX", "BTC"],
    ["Coinbase目录", "Coinbase", "ETH"],
    ["Kraken目录", "Kraken", "DOGE"],
    ["Bybit目录", "Bybit", "TRX"],
  ] as const) {
    await createAccount(app, name, "crypto", undefined, institution);
    await openAccount(app, name, "holdings");
    await app.press("id:account-transfer");
    await app.waitFor("id:transfer-to-currency");
    await app.press("id:transfer-to-currency");
    await app.waitFor("id:asset-window-sync");
    expect(app.texts().some(text => text.includes(institution))).toBe(true);
    await app.press("id:asset-window-sync");
    await app.waitUntil(() => app.texts().some(text => text.includes("已同步")));
    expect(app.shows(`id:asset-window-item-${item}`) || app.shows(`id:asset-window-existing-${item}`)).toBe(true);
    await app.press("id:asset-window-close");
    await app.waitUntil(() => !app.shows("id:asset-window"));
    await closeRecord(app);
  }
});

test("shows a refused change in its form, not as a broken ledger", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await createAccount(app, "转出券商", "investment", "USD");
  await createAccount(app, "转入券商", "investment", "USD");
  await openRecord(app);
  await app.press("id:record-kind-transfer");
  await app.press("id:transfer-from");
  await app.press("label:从 转出券商");
  await app.press("id:transfer-to");
  await app.press("label:到 转入券商");
  await app.press("id:transfer-currency");
  await app.press("id:asset-window-item-AAPL");
  await app.waitUntil(() => !app.shows("id:asset-window"));
  // The account holds none to move.
  await app.type("id:record-amount", "5");
  await app.press("id:save-record");
  await app.waitUntil(() => app.texts().some((text) => text.includes("持仓不足")));
  expect(app.texts()).not.toContain("账本读取失败");
  expect(app.shows("id:save-record")).toBe(true);
  expect(app.value("id:record-amount")).toBe("5");
});

test("keeps changes that could not be stored and saves them again", async () => {
  let full = false;
  const app = await open("./App.tsx", {
    width: 1280,
    height: 900,
    storage: { ...ONBOARDED },
    locale: "zh-CN",
    modules: {
      nsh: {
        "Storage.setItem": () => {
          if (full) throw new Error("disk full");
        },
      },
    },
  });
  await app.waitFor("净资产");
  full = true;
  await createAccount(app, "旅行卡", "bank");
  await app.waitFor("id:save-failure");
  expect(app.texts()).not.toContain("账本读取失败");
  await app.press("id:save-retry");
  await app.wait(300);
  expect(app.shows("id:save-failure")).toBe(true);
  full = false;
  await app.press("id:save-retry");
  await app.waitUntil(() => !app.shows("id:save-failure"));
  expect(app.texts()).toContain("旅行卡");
});

test("keeps the first change made after a launch", async () => {
  const launch = async (storage: Record<string, string>) => {
    const app = await open("./App.tsx", { width: 1280, height: 900, storage, locale: "zh-CN" });
    await app.waitFor("净资产");
    return app;
  };
  const pickAsset = async (app: AppHandle) => {
    await openAccount(app, "券商", "holdings");
    await app.press("id:account-transfer");
    await app.press("id:transfer-to-currency");
  };
  const first = await launch({ ...ONBOARDED });
  await createAccount(first, "券商", "investment", "USD");
  // A second change, so the account is stored whatever the first one's fate.
  await createAccount(first, "其他", "bank");
  await first.wait(300);

  // The stored ledger is older than this change: saving must not bring it back.
  const second = await launch(first.storage());
  await pickAsset(second);
  await second.press("id:asset-window-item-AAPL");
  await second.waitUntil(() => !second.shows("id:asset-window"));
  await second.wait(300);

  const third = await launch(second.storage());
  await pickAsset(third);
  await third.waitFor("id:asset-window-existing-AAPL");
});

test("offers only what the account's institution trades", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  for (const [name, institution, hongKong] of [
    ["美国券商", "Charles Schwab", false],
    ["全球券商", "Charles Schwab Global Account", true],
  ] as const) {
    await createAccount(app, name, "investment", undefined, institution);
    await openAccount(app, name, "holdings");
    await app.press("id:account-transfer");
    await app.waitFor("id:transfer-to-currency");
    if (!hongKong) expect(app.shows("id:transfer-to-holds")).toBe(false);
    await app.press("id:transfer-to-currency");
    await app.waitFor("id:asset-window-item-AAPL");
    expect(app.shows("id:asset-window-item-0700")).toBe(hongKong);
    // Mainland shares and funds.
    expect(app.shows("id:asset-window-item-600519")).toBe(false);
    expect(app.shows("id:asset-window-item-110020")).toBe(false);
    await app.press("id:asset-window-close");
    await app.waitUntil(() => !app.shows("id:asset-window"));
    await closeRecord(app);
  }
});

// ---------------------------------------------------------------- widgets, reminders and links

type ShownNotification = { id: string; title: string; body?: string | null };

function notificationStubs(calls: ShownNotification[]) {
  return {
    nsh: {
      "Notifications.permission": () => "granted",
      "Notifications.requestPermission": () => "granted",
      "Notifications.show": (options: ShownNotification) => {
        calls.push(options);
        return true;
      },
      "Notifications.close": () => undefined,
      "Notifications.closeAll": () => undefined,
      "Notifications.setBadge": () => undefined,
      "Notifications.on": () => () => undefined,
    },
  };
}

async function openWidgets(app: AppHandle) {
  await goSetting(app, "widgets");
  await app.press("id:widgets-open");
  await app.waitFor("id:widget-gallery");
}

test("renders the ten widgets from an encrypted snapshot and hides amounts", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1234.56");
  await app.waitFor("¥1,234.56");

  await openWidgets(app);
  for (const id of [
    "networth",
    "daily",
    "month",
    "budget",
    "heatmap",
    "recent",
    "monthbars",
    "card",
    "invest",
    "goal",
  ]) {
    expect(app.shows(`id:widget-section-${id}`)).toBe(true);
  }

  await app.press("id:widget-add-networth");
  await app.press("id:snapshot-refresh");
  await app.waitUntil(() => app.texts().some((text) => text.includes("字节密文")));

  const sealed = Object.entries(app.storage()).find(([key]) =>
    key.startsWith("wealth.widget.snapshot."),
  );
  expect(sealed).toBeDefined();
  const envelope = sealed ? sealed[1] : "";
  expect(envelope.startsWith("w1.")).toBe(true);
  expect(envelope.includes("123456")).toBe(false);
  expect(envelope.includes("netWorthMinor")).toBe(false);
  const key = app.storage()["wealth.widget.key"] ?? "";
  expect(key.length).toBeGreaterThan(40);

  await app.press("id:widget-section-networth >> text:显示金额");
  await app.waitFor("text:金额已隐藏");
  await app.press("id:widget-section-networth >> text:锁屏形态");
  await app.waitFor("text:锁屏默认隐藏金额，只显示百分比、天数或趋势。");
});

test("defers a budget reminder in quiet hours, shows it once and mutes it", async () => {
  const calls: ShownNotification[] = [];
  const app = await open("./App.tsx", { width: 1280, height: 900,
    storage: { ...ONBOARDED },
    clock: { time: new Date(2026, 11, 13, 23, 30) },
    modules: notificationStubs(calls),
    locale: "zh-CN",
  });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");

  await openRecord(app);
  await app.type("id:record-amount", "85");
  await app.type("id:record-description", "预算提醒测试");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await planForm(app, "budget");
  await app.waitFor("id:budget-save");
  await app.type("id:budget-name", "本月预算");
  await app.type("id:budget-amount", "100");
  await app.press("id:budget-add-target");
  await app.press("id:budget-save");
  await app.waitUntil(() => app.texts().some((text) => text.includes("¥85.00 / ¥100.00 · 85%")));

  await openWidgets(app);
  await app.press("id:reminder-master");
  await app.waitUntil(() => app.texts().some((text) => text.includes("提醒已开启")));

  await app.press("id:reminder-check");
  await app.waitUntil(() => app.texts().some((text) => text.includes("免打扰中")));
  expect(calls).toHaveLength(0);

  app.clock?.setSystemTime(new Date(2026, 11, 14, 9, 30));
  await app.clock?.runFor(61_000);
  await app.waitUntil(() => calls.length > 0);
  expect(calls[0].title).toContain("接近上限");
  expect(calls[0].body ?? "").toContain("已用 85%");
  expect(calls[0].body ?? "").not.toContain("¥");

  await app.press("id:reminder-check");
  await app.waitUntil(() => app.texts().some((text) => text.includes("没有到期的提醒")));
  expect(calls).toHaveLength(1);

  await app.press("id:reminder-item-budget");
  await app.waitFor("id:reminder-action");
  await app.press("id:reminder-action-mute");
  await app.waitUntil(() => app.texts().some((text) => text.includes("本周期不再提醒这个预算")));
  await app.press("id:reminder-check");
  await app.waitUntil(() => app.texts().some((text) => text.includes("没有到期的提醒")));
  expect(calls).toHaveLength(1);
});

test("routes a pennygrid:// add link into the record form without writing", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,
    storage: { ...ONBOARDED },
    urlScheme: "pennygrid://add?kind=transfer&amount=42.5&description=%E4%BB%8E%E9%93%BE%E6%8E%A5",
    locale: "zh-CN",
  });
  await app.waitFor("id:record-amount");
  expect(app.value("id:record-amount")).toBe("42.5");
  expect(app.value("id:record-description")).toBe("从链接");
  expect(app.texts()).toContain("转账");
  expect(app.shows("id:record-saved")).toBe(false);
});

test("switches the interface language and remembers the choice", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "en-US" });
  await app.waitFor("text:Net worth");
  await openRecord(app);
  await app.waitFor("text:Record");
  // Text built by the native module is translated too.
  await tab(app, "plans");
  await app.press("id:seg-plans");
  await app.waitFor("No recurring entries are due");
  await goSetting(app, "language");
  await app.press("id:language-zh");
  await tab(app, "home");
  await app.waitFor("text:净资产");

  const saved = app.storage();
  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: saved, locale: "en-US" });
  await second.waitFor("text:净资产");
});

test("words every text in the preferred language when the region's is another", async () => {
  // Chinese picked for this app in the settings of a system in English.
  const app = await open("./App.tsx", {
    width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "en-US", localeSettings: { languages: ["zh-CN", "en-US"] },
  });
  await app.waitFor("text:净资产");
  await app.openWithUrl(captureUrl({ ...ALIPAY_PAGE, package: "com.example.pay" }));
  await app.waitFor("id:record-read-warning");
  expect(app.texts()).toContain("未知来源包名：com.example.pay");
  // A new book's account is named in it too.
  expect(app.texts()).toContain("现金");
});

async function openSecurity(app: AppHandle) {
  await goSetting(app, "security");
}

async function openBackup(app: AppHandle) {
  await goSetting(app, "backup");
}

async function openHealth(app: AppHandle) {
  await goSetting(app, "health");
}

// The join button sits below the invitation preview. Scroll the settings
// content until it is fully on screen: a clipped button takes no press.
/** An invitation code, as `K7QM-3XRD`. */
const INVITE_CODE = /^[0-9A-Z]{4}-[0-9A-Z]{4}$/;

async function openSyncJoin(app: AppHandle) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const box = app.layout("id:sync-join");
    if (box && !box.clipped) return;
    await app.scroll("id:sync-join", 500);
  }
}

test("exports and restores an encrypted .pennygrid backup", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "987654.32");
  await app.waitFor("¥987,654.32");

  await openBackup(app);
  await app.type("id:backup-pass", "correct horse");
  await app.press("id:backup-export");
  await app.waitFor("id:backup-package");

  // The package is ciphertext: no amount, no summary and no root secret.
  const packageText =
    app.texts().find((text) => text.includes('"format":"wealth-export-v1"')) ?? "";
  expect(packageText.length).toBeGreaterThan(200);
  expect(packageText).not.toContain("987654");
  expect(packageText).not.toContain("期初余额");
  expect(packageText).not.toContain("root_secret");

  // Change the ledger, then restore the backup and see the old balance.
  await openRecord(app);
  await app.type("id:record-amount", "100");
  await app.type("id:record-description", "导入前的消费");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await tab(app, "home");
  await app.waitFor("¥987,554.32");

  await openBackup(app);
  const bytes = new TextEncoder().encode(packageText);
  await app.onPick(() => [
    { name: "pennygrid-2026-12-13.pennygrid", type: "application/json", data: bytes },
  ]);

  await app.clear("id:backup-import-pass");
  await app.type("id:backup-import-pass", "wrong horse");
  await app.press("id:backup-import-file");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("备份口令不正确")),
  );

  await app.clear("id:backup-import-pass");
  await app.type("id:backup-import-pass", "correct horse");
  await app.press("id:backup-import-file");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("已从加密备份恢复")),
  );
  await tab(app, "home");
  await app.waitFor("¥987,654.32");
  expect(app.texts()).not.toContain("导入前的消费");
});

test("transfers ownership with a new epoch and demotes the old owner", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await goSetting(app, "members");
  await app.waitFor("id:permissions-card");
  await app.type("id:member-name", "接手者");
  await app.press("id:member-role-editor");
  await app.press("id:add-member");
  await app.waitFor("成员已添加");

  await app.press("id:transfer-old-viewer");
  await app.press("text:转让给 接手者");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("所有权已转让")),
  );
  await app.waitFor("当前角色 只读");
  expect(app.texts().some((text) => text.startsWith("AES-256-GCM · epoch 2"))).toBe(true);
  expect(app.shows("id:add-member")).toBe(false);
});

test("deletes a local copy and an owned book with its signed tombstone", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await goSetting(app, "books");
  await app.type("id:book-name", "第二本");
  await app.press("id:book-create");
  await app.waitFor("账本已创建");

  await openBackup(app);
  // The active second book is deleted just from this device; the first book
  // remains and becomes active again.
  await app.press("id:backup-local-第二本");
  await app.press("id:backup-confirm-action");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("已删除本设备上的「第二本」副本")),
  );

  // Owner deletion needs the exact name and returns a tombstone.
  await app.press("id:backup-delete-我的账本");
  await app.type("id:backup-confirm-name", "我的账本");
  await app.press("id:backup-confirm-action");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("签署 tombstone")),
  );
  await tab(app, "home");
  await app.waitFor("新的账本");
});

test("locks with a six-digit PIN, masks amounts and unlocks", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1234.56");
  await app.waitFor("¥1,234.56");

  await openSecurity(app);
  await app.type("id:security-pin", "123456");
  await app.press("id:security-enable");
  await app.waitFor("id:security-lock-state");

  // A lock starts with amounts masked; revealing is a deliberate tap.
  await tab(app, "home");
  expect(app.texts()).toContain("••••");
  expect(app.texts()).not.toContain("¥1,234.56");
  await openSecurity(app);
  await app.press("id:security-reveal");
  await tab(app, "home");
  await app.waitFor("¥1,234.56");

  // The default one-minute timeout masks on background but does not lock yet.
  await app.setLifecycle("background");
  expect(app.texts()).toContain("••••");
  await app.setLifecycle("active");
  expect(app.shows("id:lock-screen")).toBe(false);
  expect(app.texts()).toContain("••••");

  await openSecurity(app);
  await app.press("id:security-auto-immediate");
  await app.setLifecycle("background");
  await app.setLifecycle("active");
  await app.waitFor("id:lock-screen");

  await app.type("id:unlock-pin", "000000");
  await app.press("id:unlock-submit");
  await app.waitFor("id:unlock-error");
  await app.clear("id:unlock-pin");
  await app.type("id:unlock-pin", "123456");
  await app.press("id:unlock-submit");
  await app.waitUntil(() => !app.shows("id:lock-screen"));
  await tab(app, "home");
  await app.waitFor("净资产");
  expect(app.texts()).toContain("••••");

  // The wrong PIN is not accepted even after the right one is typed.
  await app.setLifecycle("background");
  await app.setLifecycle("active");
  await app.waitFor("id:lock-screen");
});

test("delays unlock after repeated wrong PINs", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, clock: {}, locale: "zh-CN" });
  await app.waitFor("净资产");
  await openSecurity(app);
  await app.type("id:security-pin", "135790");
  await app.press("id:security-enable");
  await app.waitFor("id:security-lock-state");
  await app.press("id:security-auto-immediate");
  await app.setLifecycle("background");
  await app.setLifecycle("active");
  await app.waitFor("id:lock-screen");

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await app.clear("id:unlock-pin");
    await app.type("id:unlock-pin", "000000");
    await app.press("id:unlock-submit");
    await app.waitUntil(() =>
      app.texts().some(
        (text) => text.includes("PIN 不正确") || text.includes("尝试次数过多"),
      ),
    );
  }
  await app.waitUntil(() => app.texts().some((text) => text.includes("尝试次数过多")));

  // Even the right PIN waits out the third failure's 30 seconds.
  await app.clear("id:unlock-pin");
  await app.type("id:unlock-pin", "135790");
  await app.press("id:unlock-submit");
  expect(app.shows("id:lock-screen")).toBe(true);
  expect(app.texts().some((text) => text.includes("尝试次数过多"))).toBe(true);

  await app.clock?.runFor(61_000);
  await app.clear("id:unlock-pin");
  await app.type("id:unlock-pin", "135790");
  await app.press("id:unlock-submit");
  await app.waitUntil(() => !app.shows("id:lock-screen"));
});

test("encrypts local files, survives a reload and verifies before disabling", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "4321.09");
  await app.waitFor("¥4,321.09");

  await openSecurity(app);
  await app.type("id:security-pin", "246810");
  await app.press("id:security-enable");
  await app.waitFor("id:security-lock-state");
  await app.press("id:security-encrypt-on");
  await app.waitFor("id:security-encryption-state");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("本地静态加密已开启，现有数据已改写为密文")),
  );
  await app.waitUntil(() =>
    String(app.storage()["wealth.ledger"] ?? "").startsWith("l1."),
  );

  await setupAlpaca(app);
  await app.waitFor("id:broker-remember");
  await app.type("id:broker-key-id", "PKTESTKEY");
  await app.type("id:broker-secret", "saved-secret");
  await app.press("id:broker-remember");
  await app.waitUntil(() => Object.entries(app.storage()).some(([key, value]) => key.startsWith("wealth.broker.credentials.") && String(value).startsWith("l1.")));
  const raw = Object.values(app.storage()).map(String).join("\n");
  expect(raw.includes("PKTESTKEY")).toBe(false);
  expect(raw.includes("saved-secret")).toBe(false);
  expect(raw.includes("4321.09")).toBe(false);
  expect(raw.includes("期初余额")).toBe(false);

  // E2EE stays on: the settings record is the only plaintext value, and it
  // holds no ledger data.
  expect(String(app.storage()["wealth.security.settings"] ?? "")).toContain('"localEncryption":true');

  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: app.storage(), locale: "zh-CN" });
  await second.waitFor("id:lock-screen");
  await second.type("id:unlock-pin", "246810");
  await second.press("id:unlock-submit");
  await second.waitUntil(() => !second.shows("id:lock-screen"));
  await second.waitFor("净资产");
  await openSecurity(second);
  await second.press("id:security-reveal");
  await tab(second, "home");
  await second.waitFor("¥4,321.09");
  await openSecurity(second);

  // Disabling needs the PIN; afterwards the local file is plaintext again and
  // still carries E2EE Book ciphertext.
  await second.type("id:security-encrypt-pin", "000000");
  await second.press("id:security-encrypt-off");
  await second.waitUntil(() => second.texts().some((text) => text.includes("PIN 不正确")));
  expect(String(second.storage()["wealth.ledger"] ?? "").startsWith("l1.")).toBe(true);

  await second.clear("id:security-encrypt-pin");
  await second.type("id:security-encrypt-pin", "246810");
  await second.press("id:security-encrypt-off");
  await second.waitUntil(() =>
    second.texts().some((text) => text.includes("本地静态加密已关闭，数据已恢复为明文")),
  );
  await second.waitUntil(() =>
    !String(second.storage()["wealth.ledger"] ?? "").startsWith("l1."),
  );
  expect(Object.keys(second.storage()).some(key => key.startsWith("wealth.broker.credentials."))).toBe(false);
  expect(Object.values(second.storage()).map(String).join("\n")).toContain("AES-256-GCM");
});

test("moves the ledger from Storage to binary files and adds to them", async () => {
  const dataDir = `/tmp/wealth-ledger-file-${Date.now()}`;
  const files = () => Wealth.fileList(dataDir, "ledger");
  const marks = () =>
    [...new Set(files().map((name) => new TextDecoder("latin1").decode((Wealth.fileRead(dataDir, `ledger/${name}`) ?? new Uint8Array()).subarray(0, 8))))].join();
  const launch = (storage: Record<string, string>) =>
    open("./App.tsx", {
      width: 1280, height: 900, storage, locale: "zh-CN", modules: { process: { "default.dataDir": dataDir } },
    });
  try {
    // A ledger from before the files.
    const old = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
    await old.waitFor("净资产");
    await postOpening(old, "4321.09");
    await old.wait(300);
    expect(Object.keys(old.storage())).toContain("wealth.ledger");

    const first = await launch(old.storage());
    await first.waitFor("¥4,321.09");
    await first.waitUntil(() => !("wealth.ledger" in first.storage()));
    expect(marks()).toBe("WEALTHL1");
    const before = files();
    await createAccount(first, "旅行卡", "bank");
    await first.waitUntil(() => files().length > before.length);
    // A change adds a file and leaves the others alone.
    expect(before.every((name) => files().includes(name))).toBe(true);

    // The files alone bring everything back, and local encryption seals them.
    const second = await launch(first.storage());
    await second.waitFor("¥4,321.09");
    await assetsList(second);
    await second.waitFor("text:旅行卡");
    await openSecurity(second);
    await second.type("id:security-pin", "246810");
    await second.press("id:security-enable");
    await second.waitFor("id:security-lock-state");
    await second.press("id:security-encrypt-on");
    await second.waitUntil(() => marks() === "WEALTHS1");
    await second.waitUntil(() =>
      second.texts().some((text) => text.includes("本地静态加密已开启，现有数据已改写为密文")),
    );

    const third = await launch(second.storage());
    await third.waitFor("id:lock-screen");
    await third.type("id:unlock-pin", "246810");
    await third.press("id:unlock-submit");
    await assetsList(third);
    await third.waitFor("text:旅行卡");
    await openSecurity(third);
    await third.type("id:security-encrypt-pin", "246810");
    await third.press("id:security-encrypt-off");
    await third.waitUntil(() => marks() === "WEALTHL1");
  } finally {
    for (const name of files()) Wealth.fileRemove(dataDir, `ledger/${name}`);
  }
});

test("runs a data health check without changing the ledger", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");

  await openHealth(app);
  await app.press("id:health-run");
  await app.waitFor("id:health-summary");
  await app.waitUntil(() => app.texts().includes("未发现问题"));
  expect(app.texts()).toContain("引用、分录平衡、汇率、价格和权限都通过检查。");

  await tab(app, "home");
  await app.waitFor("¥1,000.00");
});

test("filters the ledger by text, type and date without changing it", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");

  await openRecord(app);
  await app.type("id:record-amount", "20");
  await app.type("id:record-description", "咖啡");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await openRecord(app);
  await app.type("id:record-amount", "30");
  await app.type("id:record-description", "午餐");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await tab(app, "activity");
  await app.waitFor("咖啡");
  await app.waitUntil(() => app.texts().includes("午餐"));

  await app.type("id:filter-query", "咖啡");
  await app.waitUntil(
    () => app.texts().includes("咖啡") && !app.texts().includes("午餐"),
  );
  expect(app.texts()).toContain("已筛选 1 / 3 笔");

  await app.clear("id:filter-query");
  await app.press("id:filter-toggle");
  await app.press("id:filter-kind-income");
  await app.waitUntil(() => app.texts().includes("没有符合筛选条件的流水。"));
  await app.press("id:filter-kind-expense");
  await app.waitUntil(() => app.texts().includes("咖啡") && app.texts().includes("午餐"));

  await app.press("id:filter-period-lastMonth");
  await app.waitUntil(() => app.texts().includes("没有符合筛选条件的流水。"));
  await app.press("id:filter-pill-period");
  await app.waitUntil(() => app.texts().includes("咖啡") && app.texts().includes("午餐"));

  // A day picked for one end of a custom period closes its calendar.
  await app.press("id:filter-period-custom");
  await app.press("id:filter-to");
  await app.press("id:filter-to-dayBefore");
  await app.waitUntil(() => !app.shows("id:filter-to-popup"));
  await app.waitUntil(() => app.texts().includes("没有符合筛选条件的流水。"));
  await app.press("id:filter-pill-period");

  // A long choice opens as a list and comes back with the pick.
  await app.press("id:filter-category");
  await app.press("id:filter-category-cat-food");
  await app.waitFor("id:filter-pill-category");
  await app.press("id:filter-clear");
  await app.waitUntil(() => app.texts().includes("咖啡") && app.texts().includes("午餐"));

  // Search and filtering never wrote a command.
  await tab(app, "home");
  await app.waitFor("¥950.00");
});

test("bulk-edits and bulk-deletes selected rows", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await app.waitFor("¥1,000.00");

  await openRecord(app);
  await app.type("id:record-amount", "10");
  await app.type("id:record-description", "早餐");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await openRecord(app);
  await app.type("id:record-amount", "20");
  await app.type("id:record-description", "晚餐");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await tab(app, "home");
  await app.waitFor("¥970.00");

  await tab(app, "activity");
  await app.waitFor("早餐");
  await app.press("id:batch-toggle");
  await app.waitFor("id:batch-select-all");
  await app.press("text:早餐");
  await app.press("text:晚餐");
  await app.waitUntil(() => app.texts().includes("已选 2 笔"));

  await app.press("id:batch-edit");
  await app.press("id:batch-category-cat-shopping");
  await app.type("id:batch-desc", "批量备注");
  await app.press("id:batch-apply");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已修改 2 笔")));
  expect(app.texts().filter((text) => text === "批量备注").length).toBeGreaterThanOrEqual(2);

  await app.press("id:batch-delete");
  await app.waitFor("text:删除这 2 笔流水？");
  await app.press("id:confirm-ok");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已删除 2 笔")));
  expect(app.texts()).not.toContain("批量备注");

  await tab(app, "home");
  await app.waitFor("¥1,000.00");
});

// ---------------------------------------------------------------- entry form


test("types the amount on the keypad on phones, into a subcategory", async () => {
  const app = await open("./App.tsx", {
    width: 390,
    height: 844,
    platform: "ios",
    storage: { "wealth.onboarding": "done" },
    locale: "zh-CN",
  });
  await app.waitFor("净资产");
  await tab(app, "record");
  // The keypad is on by default on a phone and types into the amount; it
  // takes the tab bar's place.
  await app.waitFor("id:keypad");
  expect(app.shows("id:tab-home")).toBe(false);
  expect(app.shows("id:tab-record")).toBe(false);
  for (const key of ["1", "2", "dot", "5", "0", "7"]) await app.press(`id:keypad-${key}`);
  expect(app.texts()).toContain("12.50");
  await app.press("id:keypad-back");
  expect(app.texts()).toContain("12.5");
  // A top-level category opens its subcategories.
  await app.press("id:record-category-cat-food");
  await app.press("id:record-category-cat-food-snacks");
  await app.type("id:record-description", "薯片");
  expect(app.shows("id:keypad")).toBe(false);
  // The record form is a page of its own: the tab bar stays away until it closes.
  expect(app.shows("id:tab-home")).toBe(false);
  await app.press("id:record-amount");
  await app.waitFor("id:keypad");
  await app.press("id:keypad-done");
  await app.waitFor("id:record-saved");
  await app.press("id:record-close");
  await app.waitFor("id:tab-activity");
  await tab(app, "activity");
  await app.waitFor("薯片");
  expect(app.texts().some((text) => text.includes("餐饮 · 零食"))).toBe(true);
  // Turning it off brings back the text field.
  await tab(app, "record");
  await app.press("id:record-keypad-toggle");
  expect(app.shows("id:keypad")).toBe(false);
  await app.type("id:record-amount", "3");
});

test("keeps a price, a discount and the amount paid in three currencies", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await openRecord(app);
  // 1141 EGP, 2 USD off, from a yuan account that holds neither.
  await app.press("id:record-currency");
  await app.press("id:record-currency-more");
  await app.type("id:currency-window-list-search", "EGP");
  await app.press("id:currency-window-list-EGP");
  await app.type("id:record-amount", "1141");
  await app.press("id:record-discount-toggle");
  await app.press("id:record-discount-currency");
  await app.press("id:record-discount-currency-USD");
  await app.type("id:record-discount", "2");
  await app.waitFor("id:record-settle");
  expect(app.texts()).toContain("没有汇率，请填写现金实际扣款");
  await app.type("id:record-paid-amount", "160.50");
  await app.type("id:record-description", "金字塔门票");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  // The account paid in yuan; the receipt's price and discount stay with it.
  await tab(app, "home");
  await app.waitFor("¥839.50");
  await tab(app, "activity");
  await app.press("text:金字塔门票");
  await app.waitFor("流水详情");
  expect(app.texts().some((text) => text.includes("1,141.00"))).toBe(true);
  expect(app.texts().some((text) => text.includes("$2.00"))).toBe(true);
  expect(app.texts()).toContain("¥160.50");
});

test("says received, not paid, for income in another currency", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await openRecord(app);
  await app.press("id:record-kind-income");
  await app.press("id:record-currency");
  await app.press("id:record-currency-more");
  await app.type("id:currency-window-list-search", "EGP");
  await app.press("id:currency-window-list-EGP");
  await app.type("id:record-amount", "1000");
  await app.waitFor("id:record-settle");
  const says = (text: string) => app.texts().some((item) => item.includes(text));
  expect(app.texts()).toContain("没有汇率，请填写现金实际到账");
  await app.press("id:save-record");
  await app.waitFor("请填写实收金额");
  await app.type("id:record-paid-amount", "140");
  await app.waitFor("现金实际到账");
  expect(says("实付") || says("扣款")).toBe(false);
  await app.type("id:record-description", "翻译稿费");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await tab(app, "activity");
  await app.press("text:翻译稿费");
  await app.waitFor("id:tx-paid");
  expect(app.texts()).toContain("实收");
  expect(app.texts()).toContain("原币金额");
  expect(says("实付")).toBe(false);
});

/** Picks the account of the record form by its name. */
async function recordAccount(app: AppHandle, name: string) {
  if (app.shows(`id:record-account >> text:${name}`)) return;
  await app.press("id:record-account");
  await app.press(`text:${name} >> nth=1`);
}

test("adds a multi-currency credit card step by step, with one shared limit", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await assetsList(app);
  await app.press("id:assets-new-account");
  await app.press("id:account-kind-credit");
  await app.waitFor("text:选择发卡行");
  await app.type("id:account-bank-search", "招行");
  await app.press("id:account-bank-招商银行");
  expect(app.value("id:account-name")).toBe("招商银行");
  await app.press("id:account-multi");
  await app.press("id:create-account");
  await app.waitFor("text:多币种账户至少要有两种货币。");
  await app.press("id:account-held-add");
  await app.press("id:account-held-add-USD");
  await app.press("id:account-mode-spend");
  await app.type("id:account-limit", "100");
  await app.press("id:create-account");
  await app.waitFor("id:assets-new-account");
  await app.waitFor("text:招商银行");
  await app.waitFor("text:CNY · USD");

  // Past the one limit it warns, and still pays in the spend's currency.
  await openRecord(app);
  await recordAccount(app, "招商银行");
  await app.type("id:record-amount", "120");
  await app.waitFor("id:record-short");
  expect(app.texts()).toContain("超出信用额度，剩余可用 ¥100.00。");
  expect(app.shows("id:record-settle")).toBe(false);
});

test("pays in the spend's currency first and falls back when it is short", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await createAccount(app, "港币钱包", "bank");
  await makeMultiCurrency(app, "港币钱包", ["HKD"], "spend");

  // HKD 50 comes in, kept in HKD.
  await openRecord(app);
  await app.press("id:record-kind-income");
  await recordAccount(app, "港币钱包");
  await app.press("id:record-currency");
  await app.press("id:record-currency-HKD");
  await app.type("id:record-amount", "50");
  expect(app.shows("id:record-settle")).toBe(false);
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  // HKD 80 is more than it holds: paid in CNY, unless kept in HKD.
  await app.press("id:record-kind-expense");
  await recordAccount(app, "港币钱包");
  await app.press("id:record-currency");
  await app.press("id:record-currency-HKD");
  await app.type("id:record-amount", "80");
  await app.waitFor("id:record-short");
  expect(app.texts()).toContain("港币余额只有 HK$50.00，不够付，已改用 CNY 结算。");
  await app.waitFor("id:record-settle");
  await app.press("id:record-short-keep");
  await app.waitFor("text:港币余额只有 HK$50.00，记账后余额为 -HK$30.00。");
  expect(app.shows("id:record-settle")).toBe(false);
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await closeRecord(app);
  await openAccount(app, "港币钱包");
  await app.waitFor("id:account-balance-HKD");
  expect(app.texts()).toContain("-HK$30.00");
});

test("estimates what a single-currency account pays at the market rate", async () => {
  const app = await open("./App.tsx", {
    width: 1280,
    height: 900,
    storage: { ...ONBOARDED },
    locale: "zh-CN",
    network: {
      "GET https://open.er-api.com/v6/latest/USD": { body: { result: "success", rates: { USD: 1, CNY: 7.2, HKD: 7.8 } } },
    },
  });
  await app.waitFor("净资产");
  await createAccount(app, "港币卡", "bank", "HKD");
  await openRecord(app);
  await recordAccount(app, "港币卡");
  await app.press("id:record-currency");
  await app.press("id:record-currency-CNY");
  await app.type("id:record-amount", "78");
  await app.waitFor("id:record-settle");
  // The day's rate went into the book as HKD came in.
  expect(app.texts()).toContain("按汇率估算，可填写港币卡实际扣款");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await closeRecord(app);
  await openAccount(app, "港币卡");
  await app.waitFor("text:-HK$84.50");
});

test("starts each currency's balance when adding, and opens them in place in the list", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await assetsList(app);
  await app.press("id:assets-new-account");
  await app.press("id:account-kind-cash");
  await app.waitFor("id:account-step-details");
  await app.clear("id:account-name");
  await app.type("id:account-name", "旅行钱包");
  await app.press("id:account-multi");
  await app.press("id:account-held-add");
  await app.press("id:account-held-add-HKD");
  await app.type("id:account-opening-CNY", "200");
  await app.type("id:account-opening-HKD", "50");
  await app.press("id:create-account");
  await app.waitFor("id:assets-new-account");
  await app.waitFor("text:旅行钱包");

  // A press opens its balances under the row; the detail is one more press.
  await app.press("text:旅行钱包");
  await app.waitFor("text:查看账户详情");
  expect(app.texts()).toContain("¥200.00");
  expect(app.texts()).toContain("HK$50.00");

  // Income lands in its own currency, whatever the account pays in.
  await openRecord(app);
  await app.press("id:record-kind-income");
  await recordAccount(app, "旅行钱包");
  await app.press("id:record-currency");
  await app.press("id:record-currency-HKD");
  await app.type("id:record-amount", "20");
  expect(app.shows("id:record-settle")).toBe(false);
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  // CNY 100 becomes HKD 108 inside the same account, for a CNY 5 fee.
  await app.press("id:record-kind-transfer");
  await app.press("id:transfer-from");
  await app.press("label:从 旅行钱包");
  await app.press("id:transfer-to");
  await app.press("label:在 旅行钱包 内换汇");
  await app.press("id:transfer-currency");
  await app.press("id:transfer-currency-CNY");
  // An exchange takes in the account's other currency.
  await app.waitFor("id:record-to-amount");
  expect(app.texts()).toContain("HKD");
  await app.type("id:record-amount", "100");
  await app.type("id:record-to-amount", "108");
  await app.press("id:record-fee-toggle");
  await app.type("id:record-fee", "5");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await closeRecord(app);
  await openAccount(app, "旅行钱包");
  await app.waitFor("id:account-balance-HKD");
  expect(app.texts()).toContain("¥95.00");
  expect(app.texts()).toContain("HK$178.00");
});

test("corrects a balance by recording the difference as spending", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await openAccount(app, "现金");
  await app.press("id:account-edit-balance");
  await app.type("id:balance-new", "960");
  await app.waitFor("text:差额 −¥40.00");
  await app.press("id:balance-mode-entry");
  await app.press("id:balance-category-cat-food");
  await app.press("id:balance-save");
  await app.waitFor("id:balance-editor", { state: "gone" });
  expect(app.texts()).toContain("¥960.00");
  // It counts as spending on Food.
  await tab(app, "analytics");
  await app.waitFor("id:analytics-category-cat-food");
  expect(app.texts()).toContain("¥40.00");
});

test("offers many kinds of account, one currency for things and debts, debts typed as owed", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await assetsList(app);
  await app.press("id:assets-new-account");
  // Wallets have different rules. Going back must drop the second balance.
  await app.press("id:account-kind-paypal");
  await app.press("id:account-multi");
  await app.press("id:account-held-add");
  await app.press("id:account-held-add-USD");
  await app.type("id:account-opening-USD", "20");
  await app.press("id:sheet-back");
  await app.press("id:account-kind-wechat");
  expect(app.value("id:account-name")).toBe("微信");
  expect(app.shows("id:account-multi")).toBe(false);
  expect(app.shows("id:account-opening-USD")).toBe(false);
  expect(app.shows("id:account-opening-CNY")).toBe(true);
  await app.press("id:sheet-back");
  for (const type of ["yuebao", "huabei", "ecny", "property", "other"]) {
    await app.press(`id:account-kind-${type}`);
    if (app.shows("id:account-bank-skip")) await app.press("id:account-bank-skip");
    expect(app.shows("id:account-multi")).toBe(false);
    expect(app.shows("id:account-currency")).toBe(true);
    await app.press("id:sheet-back");
    if (app.shows("id:account-bank-skip")) await app.press("id:sheet-back");
  }

  // A mortgage is typed as what is owed and kept below zero.
  await app.press("id:account-kind-mortgage");
  expect(app.value("id:account-name")).toBe("房贷");
  expect(app.shows("id:account-multi")).toBe(false);
  await app.type("id:account-opening-CNY", "-500000");
  await app.press("id:create-account");
  await app.waitFor("text:欠款请填写正数，不用加负号");
  await app.clear("id:account-opening-CNY");
  await app.type("id:account-opening-CNY", "500000");
  await app.press("id:create-account");
  await app.waitFor("id:assets-new-account");
  await app.waitFor("text:房贷");
  await app.waitFor("-¥500,000.00");
  expect(app.texts()).toContain("房贷");
});

test("settles foreign prices in a single-currency wallet and keeps its settings single", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await createAccount(app, "日常钱包", "alipay");
  await openAccount(app, "日常钱包", "settings");
  expect(app.shows("id:account-multi")).toBe(false);
  expect(app.shows("id:account-currency")).toBe(true);
  await app.press("id:account-back");
  await openRecord(app);
  await recordAccount(app, "日常钱包");
  await app.press("id:record-currency");
  await app.press("id:record-currency-USD");
  await app.type("id:record-amount", "10");
  await app.type("id:record-paid-amount", "72");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await closeRecord(app);
  await openAccount(app, "日常钱包", "overview");
  expect(app.shows("id:account-balance-USD")).toBe(false);
  await app.waitFor("text:-¥72.00");
});

test("picks a bank for a credit card and checks its website", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await assetsList(app);
  await app.press("id:assets-new-account");
  await app.press("id:account-kind-credit");
  await app.type("id:account-bank-search", "招行");
  await app.press("id:account-bank-招商银行");
  await app.waitFor("id:account-bank-chosen");
  expect(app.value("id:account-name")).toBe("招商银行");
  // A bank from the list has its icon: no website to ask for.
  expect(app.shows("id:account-website")).toBe(false);
  // Back goes up a page at a time.
  await app.press("id:sheet-back");
  await app.waitFor("id:account-step-institution");
  await app.type("id:account-bank-search", "小镇信用社");
  await app.press("id:account-bank-custom");
  await app.type("id:account-website", "https://user:pw@example-bank.com");
  await app.press("id:create-account");
  expect(app.shows("id:account-created")).toBe(false);
  await app.clear("id:account-website");
  await app.type("id:account-website", "https://www.example-bank.com/personal?x=1");
  await app.press("id:create-account");
  await app.waitFor("id:assets-new-account");
  await app.waitFor("text:小镇信用社");
});

test("works out sums on the keypad and records a discounted expense to reimburse", async () => {
  const app = await open("./App.tsx", {
    width: 390,
    height: 844,
    platform: "ios",
    storage: { "wealth.onboarding": "done" },
    locale: "zh-CN",
  });
  await app.waitFor("净资产");
  await tab(app, "record");
  await app.waitFor("id:keypad");
  // The details sit above the keypad.
  expect(app.layout("id:record-description")!.y).toBeLessThan(app.layout("id:keypad")!.y);
  expect(app.layout("id:record-account")!.y).toBeLessThan(app.layout("id:keypad")!.y);
  for (const key of ["1", "2", "plus", "3", "times", "2"]) await app.press(`id:keypad-${key}`);
  expect(app.texts()).toContain("12+3×2");
  expect(app.texts()).toContain("= 18.00");
  await app.press("id:keypad-done");
  expect(app.texts()).toContain("18.00");
  // A discount takes its amount off what is paid.
  await app.press("id:record-discount-toggle");
  await app.press("id:keypad-3");
  expect(app.texts()).toContain("实付 ¥15.00");
  await app.press("id:record-reimbursable");
  await app.press("id:keypad-done");
  await app.waitFor("id:record-saved");
  await app.press("id:record-close");
  await app.waitFor("id:tab-activity");
  await tab(app, "activity");
  await app.waitFor("-¥15.00");
  expect(app.texts()).toContain("待报销");
});

test("opens subcategories under their category's row and manages categories on their own page", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await openRecord(app);
  await app.press("id:record-category-cat-food");
  const children = app.layout("id:record-category-children")!;
  const firstRow = app.layout("id:record-category-cat-food")!;
  expect(app.layout("id:record-category-cat-entertainment")!.y).toBe(firstRow.y);
  expect(children.y).toBeGreaterThan(firstRow.y);
  expect(children.y).toBeLessThan(app.layout("id:record-category-cat-health")!.y);
  // Manage opens the manager in its own window, not in the record panel.
  await app.press("id:record-category-manage");
  await app.waitFor("id:category-window");
  expect(app.shows("id:record-amount")).toBe(true);
  await app.press("id:manage-category-cat-food");
  await app.press("id:category-add-child");
  // Icons come in groups; one suggests a name, a typed name stays.
  expect(app.shows("id:category-icon-group-food")).toBe(true);
  await app.press("id:category-icon-snacks");
  expect(app.value("id:category-name")).toBe("零食");
  await app.press("id:category-icon-drinks");
  expect(app.value("id:category-name")).toBe("烟酒");
  await app.clear("id:category-name");
  await app.type("id:category-name", "下午茶");
  await app.press("id:category-icon-snacks");
  expect(app.value("id:category-name")).toBe("下午茶");
  await app.press("id:category-save");
  await app.waitFor("下午茶");
  // Renaming keeps it in place; the catch-all cannot be removed.
  await app.press("id:category-manager >> label:下午茶");
  await app.clear("id:category-name");
  await app.type("id:category-name", "茶歇");
  await app.press("id:category-save");
  await app.waitFor("茶歇");
  await app.press("id:manage-category-cat-other-expense");
  expect(app.shows("id:category-delete")).toBe(false);
  await app.press("id:category-add");
  await app.press("id:category-icon-travel");
  await app.press("id:category-save");
  await app.waitFor("旅行");
  await app.press("id:category-window-close");
  await app.waitUntil(() => !app.shows("id:category-window"));
  // Back in the form, the new subcategory is offered under Food.
  await app.press("id:record-category-cat-food");
  await app.waitFor("茶歇");
  await app.press("label:茶歇");
  await app.type("id:record-amount", "12");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  // Removing it stops offering it.
  await app.press("id:record-category-manage");
  await app.press("id:manage-category-cat-food");
  await app.press("id:category-manager >> label:茶歇");
  await app.press("id:category-delete");
  await app.press("id:category-window-close");
  await app.waitUntil(() => !app.shows("id:category-window"));
  await app.press("id:record-category-cat-food");
  // Only the saved entry still says the old name; the picker no longer offers it.
  expect(app.texts().filter((text) => text === "茶歇")).toHaveLength(1);
});

test("takes a discount off a transfer and a purchase, and attaches files to them", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await createAccount(app, "储蓄卡", "bank");
  await createAccount(app, "券商", "investment", "CNY");
  const from = async (name: string) => {
    await app.press("id:transfer-from");
    await app.press(`label:从 ${name}`);
  };

  // The source pays 95, the target gets 100.
  await openRecord(app);
  await app.press("id:record-kind-transfer");
  await from("现金");
  await app.press("id:transfer-to");
  await app.press("label:到 储蓄卡");
  await app.type("id:record-amount", "100");
  await app.press("id:record-discount-toggle");
  expect(app.shows("id:record-discount-currency")).toBe(false);
  await app.type("id:record-discount", "5");
  await app.waitFor("text:转出 ¥95.00");
  app.onPick(() => null);
  await app.press("id:record-attach");
  await app.waitUntil(() => app.picks().length === 1);
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  // A purchase: 200 less 20 is both the cash paid and the cost.
  await app.press("id:transfer-to");
  await app.press("label:到 券商");
  await app.press("id:transfer-to-currency");
  await app.type("id:asset-window-search", "600519");
  await app.press("id:asset-window-item-600519");
  await app.waitUntil(() => !app.shows("id:asset-window"));
  await app.type("id:record-amount", "200");
  await app.type("id:record-to-amount", "2");
  await app.press("id:record-discount-toggle");
  await app.type("id:record-discount", "20");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  // Units are not money: moving an asset out offers no discount.
  await from("券商");
  await app.press("id:transfer-currency");
  await app.press("id:asset-window-existing-600519");
  await app.waitUntil(() => !app.shows("id:record-discount-toggle"));
  expect(app.shows("id:record-attach")).toBe(true);
  await closeRecord(app);

  await openAccount(app, "储蓄卡");
  await app.waitFor("¥100.00");
  await openAccount(app, "现金");
  await app.waitFor("¥725.00");
  await app.press("text:转账 >> nth=0");
  await app.waitFor("id:tx-discount");
  expect(app.texts()).toContain("¥5.00");
});

test("asks the picker for files of any type to attach", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  app.onPick(() => null);
  await openRecord(app);
  await app.press("id:record-attach");
  await app.waitUntil(() => app.picks().length === 1);
  // Any file (PDF, XML, photos…): several at once, no filter, no size cap.
  const [pick] = app.picks();
  expect(pick.kind).toBe("files");
  expect(pick.multiple).toBe(true);
  expect(pick.filters).toEqual([]);
});

test("opens the demo data of development runs, apart from the kept data", async () => {
  const kept = { "wealth.onboarding": "kept" };
  const app = await open("./dev-demo.tsx", { width: 1280, height: 900, storage: kept, locale: "zh-CN" });
  await app.waitFor("美股账户", { timeout: 20000 });
  await app.waitUntil(() => Object.keys(app.storage()).length > 1);
  expect(Object.keys(app.storage()).filter((key) => !key.startsWith("dev-demo:"))).toEqual(["wealth.onboarding"]);
  expect(app.storage()["wealth.onboarding"]).toBe("kept");
});

test("shows the portfolio from every side: risk, make-up, income and assets", async () => {
  const app = await open("./dev-demo.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("美股账户", { timeout: 20000 });
  await tab(app, "analytics");
  await app.press("id:seg-investment");
  await app.waitFor("id:analytics-risk-chart");
  await app.waitFor("id:risk-point-WORLD");
  await app.waitFor("id:risk-point-美股账户");

  // A year of prices, sized by value and colored three ways.
  await app.press("id:holdings-map-byPnl");
  await app.press("id:holdings-map-byDaily");

  // All the dividends came from one fund, in dollars.
  await app.waitFor("id:analytics-income-chart");
  await app.waitFor("id:income-source-WORLD");
  expect(app.shows("id:income-currency-USD")).toBe(true);

  // A listed stock has the region of its exchange; a fund waits for the user.
  await app.press("id:explorer-lens-region");
  await app.waitFor("id:explorer-us");
  await app.press("id:explorer-us");
  await app.waitFor("id:explorer-back");
  await app.press("id:explorer-back");
  await app.press("id:explorer-__open");
  await app.waitFor("id:explorer-WORLD");
  await app.press("id:explorer-lens-asset");
  await app.press("id:explorer-WORLD");
  await app.waitFor("id:instrument-class-WORLD");
  await app.press("id:instrument-class-WORLD");
  await app.press("id:class-region-global");
  await app.press("id:class-sector-diversified");
  await app.waitFor("地区 全球 · 行业 综合");
  await app.press("id:explorer-lens-sector");
  await app.waitFor("id:explorer-diversified");
}, 60000);

test("records a payee and an event, then finds, renames and totals them", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await postOpening(app, "1000");
  await tab(app, "settings");
  await app.press("text:事件");
  await app.press("id:event-new");
  await app.type("id:event-name", "杭州周末");
  await app.press("id:event-save");
  await app.waitFor("id:event-杭州周末");

  const spend = async (amount: string, payee: string, event: boolean) => {
    await openRecord(app);
    await app.type("id:record-amount", amount);
    await app.type("id:record-payee", payee);
    if (event) {
      await app.press("id:record-event");
      await app.press("id:record-event-杭州周末");
    }
    await app.press("id:save-record");
    await app.waitFor("id:record-saved");
  };
  await spend("30", "Starbucks", true);
  await spend("12", "星巴克", false);
  await app.press("id:record-close");

  await tab(app, "settings");
  await app.press("text:商户");
  await app.press("id:payee-Starbucks");
  await app.clear("id:payee-name");
  await app.type("id:payee-name", "星巴克");
  await app.press("id:payee-rename");
  await app.waitFor("id:payee-message");
  expect(app.shows("id:payee-Starbucks")).toBe(false);

  await tab(app, "analytics");
  await app.waitFor("id:analytics-event-杭州周末");
  await app.press("id:analytics-payee-星巴克");
  await app.waitFor("已筛选 2 / 3 笔");
  await app.press("id:filter-toggle");
  await app.press("id:filter-event");
  await app.press("id:filter-event-杭州周末");
  await app.waitFor("已筛选 1 / 3 笔");
  await app.press("id:filter-export");
  await app.waitFor("id:export-message");
});

test("lists bills and subscriptions and plans a payment that keeps coming back", async () => {
  const app = await open("./dev-demo.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("美股账户", { timeout: 20000 });
  await tab(app, "plans");
  await app.press("id:seg-bills");
  await app.waitFor("id:subscription-健身房");
  await app.waitFor("text:¥3,588.00 / 年");
  // A steady monthly payment is offered; the many lunches are not.
  expect(app.shows("id:bills-plan-楼下食堂")).toBe(false);
  await app.press("id:bills-plan-网易云音乐");
  expect(app.value("id:plan-amount")).toBe("15.00");
  expect(app.value("id:plan-payee")).toBe("网易云音乐");
  await app.press("id:plan-save");
  await app.waitFor("id:subscription-网易云音乐");
  await app.waitUntil(() => !app.shows("id:bills-plan-网易云音乐"));
}, 60000);

test("opens every holding, one asset's page and a portfolio of accounts", async () => {
  const app = await open("./dev-demo.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("美股账户", { timeout: 20000 });
  await assetsList(app);
  await app.press("id:assets-holdings");
  await app.waitFor("id:position-HARBOR");
  await app.press("id:portfolio-manage");
  await app.press("id:portfolio-new");
  await app.type("id:portfolio-name", "只看美股");
  await app.press("id:portfolio-account-美股账户");
  await app.press("id:portfolio-save");
  await app.press("id:portfolio-window-close");
  await app.press("id:portfolio-只看美股");
  await app.waitUntil(() => !app.shows("id:position-HARBOR"));
  await app.waitFor("id:risk-stat-sortino");

  await app.press("id:position-NOVA");
  await app.waitFor("id:price-chart-NOVA");
  await app.waitFor("id:position-realized-NOVA");
  await app.press("id:instrument-back");
  await app.waitFor("id:position-NOVA");
  await app.press("id:holdings-back");
  await app.waitFor("id:assets-holdings");

  // The same choice narrows the investment panels, and is a line to compare.
  await tab(app, "analytics");
  await app.press("id:seg-investment");
  await app.waitFor("id:compare-portfolio:portfolio-core");
  expect(app.shows("id:explorer-fund")).toBe(false);
  await app.press("id:portfolio-all");
  await app.waitFor("id:explorer-fund");
}, 60000);

test("searches the market and shows candles without adding the asset to the book", async () => {
  const day = 86_400;
  const first = Date.UTC(2026, 9, 1, 14, 30) / 1000;
  // Forty days, then the live price as a row of its own in the last one.
  const stamps = [...Array(40).keys()].map((index) => first + index * day);
  const closes = stamps.map((_, index) => 100 + index);
  const chart = (request: StubRequest): StubResponse => {
    if (!request.url.includes("interval=1d")) return { status: 404, body: "" };
    return {
      body: JSON.stringify({ chart: { result: [{
        meta: { currency: "USD", gmtoffset: -18_000, regularMarketPrice: 141 },
        timestamp: [...stamps, stamps[39] + 3_600],
        indicators: { quote: [{
          open: [...closes.map((close) => close - 1), 139],
          high: [...closes.map((close) => close + 2), 142],
          low: [...closes.map((close) => close - 2), 138],
          close: [...closes, 141],
          volume: [...closes.map(() => 2_500_000), 0],
        }] },
      }] } }),
    };
  };
  const app = await open("./App.tsx", {
    width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN",
    network: { "https://query1.finance.yahoo.com/v8/finance/chart/*": chart },
  });
  await app.waitFor("净资产");
  await assetsList(app);
  await app.press("id:assets-market");
  await app.type("id:market-search", "AAPL");
  await app.press("id:market-item-AAPL");
  await app.waitFor("id:candles-chart");
  // The live row closed the last day instead of opening another.
  await app.waitFor("141.00");
  await app.waitFor("+3.00 (2.17%)");
  await app.waitFor("开 138.00");
  await app.waitFor("高 142.00");
  await app.waitFor("量 2.50M");

  // An interval the source lacks falls back to days.
  await app.press("id:candles-5m");
  await app.waitFor("id:candles-chart");
  await app.press("id:quote-back");
  await app.waitFor("id:market-item-AAPL");
  expect(app.shows("id:market-book-AAPL")).toBe(false);
});

test("asks for the price colors at first launch and opens with them again", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: {}, locale: "zh-CN" });
  await app.waitFor("id:onboarding");
  await app.press("id:onboarding-next");
  await app.press("id:onboarding-next");
  await app.press("id:rise-red");
  await app.press("id:onboarding-finish");
  await app.waitUntil(() => app.storage()["wealth.appearance.rise"] === "red");

  const again = await open("./App.tsx", { width: 1280, height: 900, storage: app.storage(), locale: "zh-CN" });
  await again.waitFor("净资产");
  await goSetting(again, "appearance");
  expect(again.accessibility("id:rise-red")?.selected).toBe(true);
});

test("turns rising prices red without touching what red means elsewhere", async () => {
  const app = await open("./dev-demo.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN", clock: DEC_18 });
  await app.waitFor("美股账户", { timeout: 20000 });
  const colors = async () => {
    await assetsList(app);
    await app.press("id:assets-holdings");
    const loss = app.spanStyle("id:mover-NOVA >> nth=0 >> text:−3.10%").color;
    await app.press("id:holdings-back");
    await tab(app, "activity");
    const expense = app.texts().find((text) => text.startsWith("-¥"));
    return { loss, spent: app.spanStyle(`text:${expense} >> nth=0`).color };
  };
  const before = await colors();
  await goSetting(app, "appearance");
  await app.press("id:rise-red");
  const after = await colors();
  // A fall and an expense were the same red; now only the expense is.
  expect(before.loss).toBe(before.spent);
  expect(after.loss).not.toBe(before.loss);
  expect(after.spent).toBe(before.spent);
}, 60000);

test("draws the coin that was asked for, and none rather than another", async () => {
  const day = 86_400_000;
  const start = Math.floor(Date.now() / day) * day;
  const row = (index: number, price: number) => [String(start - index * day), ...[price, price * 1.1, price * 0.9, price].map(String), "1000"];
  const none = { body: JSON.stringify({ code: "51001", data: [] }) };
  const app = await open("./App.tsx", {
    width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN",
    network: {
      "https://www.okx.com/api/v5/market/candles?*": (request: StubRequest) =>
        request.url.includes("instId=PEPE-USDT") ? { body: JSON.stringify({ code: "0", data: [row(0, 0.0000039413), row(1, 0.0000038)] }) } : none,
      "https://api.binance.com/api/v3/klines?*": (request: StubRequest) =>
        // Taken off the exchange years ago, the bars still there.
        request.url.includes("symbol=TONUSDT") ? { body: JSON.stringify([row(1, 1.5), row(0, 1.6)]) } : { body: JSON.stringify([row(900, 5)]) },
      "https://query1.finance.yahoo.com/*": { body: JSON.stringify({ chart: { result: [{
        meta: { currency: "USD", gmtoffset: 0 }, timestamp: [start / 1000],
        indicators: { quote: [{ open: [390], high: [400], low: [380], close: [392.5], volume: [1] }] },
      }] } }) },
    },
  });
  await app.waitFor("净资产");
  await assetsList(app);
  await app.press("id:assets-market");
  const look = async (ticker: string, shows: string) => {
    await app.clear("id:market-search");
    await app.type("id:market-search", ticker);
    await app.press(`id:market-item-${ticker}`);
    await app.waitFor(shows);
    await app.press("id:quote-back");
  };
  await look("PEPE", "text:0.000003941");
  await look("TON", "text:1.60");
  await look("XMR", "text:392.50");
  await look("ARB", "id:quote-empty");
});

test("keeps what an agent asks to write out of the ledger until the user approves it", async () => {
  // A call left waiting would keep the app from being quiet, so each run of the
  // server answers the calls queued before it and ends.
  const queue: { id: number; tool: string; arguments: string; client: string }[] = [];
  const answers: { status: number; body: any }[] = [];
  const ask = (tool: string, args: object) =>
    queue.push({ id: queue.length + 1, tool, arguments: JSON.stringify(args), client: "claude-code" });
  const lunch = { type: "expense", amount: "32.50", account_id: "acc-cash", category_id: "cat-food", description: "午饭" };
  ask("record_transactions", { transactions: [lunch, { ...lunch, amount: "8" }] });
  ask("list_transactions", {});

  const app = await open("./App.tsx", {
    width: 1280, height: 900, locale: "zh-CN",
    storage: { ...ONBOARDED, "wealth.agent": JSON.stringify({ enabled: true, port: 47821, token: "pg_test" }) },
    modules: {
      "wealth-native": {
        "Wealth.agentSupported": true,
        "Wealth.agentStart": { id: 1, port: 47821 },
        "Wealth.agentStop": null,
        "Wealth.agentNext": () => queue.shift() ?? null,
        "Wealth.agentAnswer": (_server: number, _call: number, status: number, body: string) => {
          answers.push({ status, body: JSON.parse(body) });
          return true;
        },
      },
    },
  });
  await app.waitUntil(() => answers.length === 2);
  expect(answers[0].status).toBe(202);
  expect(answers[1].body.total).toBe(0);

  await app.press("id:home-review");
  await app.press("id:agent-reject-0");
  await app.press("id:agent-approve-0");
  await app.waitFor("id:agent-queue", { state: "gone" });

  await app.press("id:review-settings");
  await app.press("id:agent-review");
  await app.press("id:confirm-ok");
  await app.press("id:agent-enabled");
  ask("list_transactions", {});
  ask("record_transactions", { transactions: [{ ...lunch, amount: "9" }] });
  ask("list_transactions", {});
  await app.press("id:agent-enabled");
  await app.waitUntil(() => answers.length === 5);
  expect(answers[2].body.total).toBe(1);
  expect(answers[2].body.transactions[0].amount).toBe("32.50");
  expect(answers[3].status).toBe(200);
  expect(answers[4].body.total).toBe(2);
});
