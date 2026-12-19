// `nsh test` opens the app headless, on a fresh engine per test, and takes the
// steps a user would. The ledger lives in the Rust/Loro module
// (`ext/wealth-native`), so these tests exercise the real documents and their
// derived balances, not a mock.

import { expect, open, test } from "nsh/test";
import type { StubRequest, StubResponse } from "nsh/test";

/** Storage of an app whose first-run guide is already finished. */
// Amounts are typed into text fields; the keypad has its own tests.
const ONBOARDED = { "wealth.onboarding": "done", "wealth.entry.keypad": "off" };

type AppHandle = Awaited<ReturnType<typeof open>>;

// ---------------------------------------------------------------- navigation
// The shell keeps account actions in 资产 (forms in a side sheet, rare ones
// behind ⋮), settings as rows of 设置, and the record form as a panel.

/** Presses a sidebar item, `tab-<id>`. The desktop sidebar drops its testIDs
 * (shell.tsx `SideItem`), so fall back to its accessibility label. */
const TAB_LABELS: Record<string, string> = {
  home: "概览",
  activity: "流水",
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

/** The 资产 account list, leaving any open account detail. */
async function assetsList(app: AppHandle) {
  await tab(app, "assets");
  if (app.shows("id:account-back")) await app.press("id:account-back");
}

/** Opens a sheet from the 资产 ⋮ menu. */
async function assetsMenu(app: AppHandle, item: "cross") {
  await assetsList(app);
  await app.press("id:assets-more");
  await app.press(`id:menu-${item}`);
}

/** Sets 现金's balance from its detail (编辑余额, set directly: its opening
 * balance on a new account), then goes back to 资产. */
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

/** Creates an account from 资产 › 新建账户 (kind, no bank, name, and a
 * currency when given), then closes the sheet. */
async function createAccount(app: AppHandle, name: string, kind: string, currency?: string) {
  await assetsList(app);
  await app.press("id:assets-new-account");
  await app.press(`id:account-kind-${kind}`);
  if (app.shows("id:account-bank-skip")) await app.press("id:account-bank-skip");
  await app.clear("id:account-name");
  await app.type("id:account-name", name);
  if (currency) {
    await app.press("id:account-currency");
    await app.press(`id:account-currency-${currency}`);
  }
  await app.press("id:create-account");
  await app.waitFor("id:account-created");
  await closeSheet(app);
}

/** Opens an account's detail in 资产, on one of its segments when given. */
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
 * says, from its 设置. */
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

/** Opens an investment account's record sheet (trades, instruments, prices…). */
async function openInvestment(app: AppHandle, name: string) {
  await openAccount(app, name);
  await app.press("id:account-record");
  await app.press("id:record-trade");
  await app.waitFor("id:trade-save");
}

/** Opens one row of 设置. */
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

/** Opens a 规划 form (`plan`, `installment`, `loan`, `saving`, `budget`,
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

/** Opens an expense's detail in 流水 and starts a linked refund or
 * reimbursement from it in the record panel. */
async function startRecovery(app: AppHandle, description: string, kind: "refund" | "reimbursement") {
  await tab(app, "activity");
  await app.press(`id:activity-scroll >> text:${description}`);
  await app.waitFor("id:tx-detail");
  await app.press(`id:start-${kind}`);
  await app.waitFor("id:recovery-target");
}

/** Scrolls the scroll view around `selector` until it is fully on screen. */
async function reveal(app: AppHandle, selector: string) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const box = app.layout(selector);
    if (!box || !box.clipped) return;
    await app.scroll(selector, box.y > 450 ? 400 : -400);
  }
}

test("shows the empty ledger and its net worth", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  expect(app.texts()).toContain("现金");
  expect(app.texts()).toContain("¥0.00");
});

test("opens the overview menu without resizing the header or shifting the content", async () => {
  const app = await open("./App.tsx", {
    width: 1080,
    height: 760,
    locale: "zh-CN",
    storage: { ...ONBOARDED, "wealth.appearance.theme": "glass" },
  });
  await app.waitFor("id:home-more");
  for (const width of [1080, 390]) {
    await app.setViewport(width, 760);
    const header = app.layout("id:home-book");
    const range = app.layout("text:1M");
    await app.press("id:home-more");
    await app.waitFor("id:menu-import");
    expect(app.layout("id:home-book")).toEqual(header);
    expect(app.layout("text:1M")).toEqual(range);
    await app.press("id:home-more");
    expect(app.shows("id:menu-import")).toBe(false);
  }
});

test("keeps Settings aligned at the bottom after switching between the sidebar and bottom bar", async () => {
  const app = await open("./App.tsx", {
    width: 1080,
    height: 760,
    locale: "zh-CN",
    storage: { ...ONBOARDED, "wealth.appearance.theme": "glass" },
  });
  await app.waitFor("id:tab-settings");
  await app.press("id:tab-settings");
  for (const width of [1080, 600, 599, 369, 600, 1024, 1080]) {
    await app.setViewport(width, 760);
    if (width < 600) {
      expect(app.shows("id:tab-settings")).toBe(false);
      for (const id of ["home", "activity", "analytics", "more"]) {
        expect(app.shows(`id:tab-${id} >> text:${TAB_LABELS[id]}`)).toBe(true);
      }
    } else {
      expect(app.shows("id:tab-more")).toBe(false);
      const home = app.layout("id:tab-home");
      const settings = app.layout("id:tab-settings");
      expect(settings?.x).toBe(home?.x);
      expect(settings?.width).toBe(home?.width);
      expect(settings?.height).toBe(home?.height);
      expect(settings?.y ?? 0).toBeGreaterThan(640);
      expect(app.shows("id:tab-settings >> text:设置")).toBe(true);
    }
  }
});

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

test("opens the date and every currency as sheets on phones, closable under the status bar", async () => {
  const app = await open("./App.tsx", {
    width: 390,
    height: 844,
    safeArea: { top: 59, bottom: 34 },
    storage: { ...ONBOARDED },
    locale: "zh-CN",
    clock: DEC_18,
  });
  await app.waitFor("净资产");
  await openRecord(app);
  await app.press("id:record-date");
  await app.waitFor("id:record-date-sheet");
  await app.press("id:record-date-day-2026-12-11");
  await app.press("id:record-date-close");
  await app.waitFor("12-11 12:00");
  await app.press("id:record-currency");
  await app.press("id:record-currency-more");
  await app.waitFor("id:currency-window");
  await app.press("id:currency-window-close");
  await app.waitFor("id:currency-window", { state: "gone" });
});

test("picks the day and the minute on a calendar, yesterday in one press", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN", clock: DEC_18 });
  await app.waitFor("净资产");
  await postOpening(app, "1000", { date: "2026-12-01" });
  await openRecord(app);
  // It starts at this minute; yesterday is one press.
  await app.waitFor("今天 12:00");
  await app.press("id:record-date");
  await app.press("id:record-date-yesterday");
  expect(app.shows("id:record-date-popup")).toBe(false);
  await app.waitFor("昨天 12:00");
  // A day on the calendar, then the hour and the minute on their wheels.
  await app.press("id:record-date");
  await app.press("id:record-date-day-2026-12-11");
  await app.press("id:record-date-hour-08");
  await app.press("id:record-date-minute-06");
  await app.press("id:record-date-done");
  await app.waitFor("12-11 08:06");
  await app.type("id:record-amount", "9");
  await app.type("id:record-description", "早餐");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await tab(app, "activity");
  await app.waitFor("早餐");
  expect(app.texts().some((text) => text.includes("2026-12-11 08:06"))).toBe(true);
  await app.press("text:早餐");
  await app.waitFor("流水详情");
  await app.press("id:edit-date");
  await app.press("id:edit-date-dayBefore");
  await app.waitFor("前天 08:06");
  await app.press("id:save-edit");
  await app.waitFor("id:activity-scroll");
  expect(app.texts().some((text) => text.includes("2026-12-16 08:06"))).toBe(true);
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
  await app.clear("id:record-amount");
  await app.type("id:record-amount", "120");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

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
  expect(app.texts()).toContain("¥120.00");
  expect(app.texts()).toContain("¥80.00");
  await closeSheet(app);
  await app.waitFor("id:activity-scroll");
});

test("reverses a mistaken transaction and keeps the original", async () => {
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
  await app.press("id:reverse-tx");
  await app.waitFor("id:activity-scroll");

  await tab(app, "home");
  await app.waitFor("¥1,000.00");
  await tab(app, "analytics");
  await app.waitFor("id:seg-consumption");
  expect(app.shows("id:analytics-category-cat-transport")).toBe(false);

  await tab(app, "activity");
  await app.press("text:打车");
  await app.waitFor("id:tx-detail");
  expect(app.texts()).toContain("已冲正");
  await closeSheet(app);
  await app.waitFor("id:activity-scroll");
  await app.waitFor("text:冲正 · 打车");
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
  // 美元账户 holds only USD: what it takes in is USD.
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

test("pairs two devices over the LAN and converges their edits", async () => {
  const first = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await first.waitFor("净资产");
  await postOpening(first, "100");
  await first.waitFor("¥100.00");

  // The owner makes a one-time invitation carrying this machine's LAN address.
  await goSetting(first, "sync");
  await first.waitFor("id:sync-card");
  await first.press("id:sync-start");
  await first.waitUntil(() => first.texts().some((text) => text.includes("\"book_id\"")));
  const invite = first.texts().find((text) => text.includes("\"book_id\""));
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
  await second.waitFor("id:sync-preview-sas");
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
  await owner.waitFor("id:sync-sas");
  await owner.waitUntil(() => owner.texts().some((text) => text.includes("\"book_id\"")));
  const memberInvite = owner.texts().find((text) => text.includes("\"book_id\""));
  expect(memberInvite !== undefined).toBe(true);
  if (!memberInvite) return;

  // The member joins with its own UserID and device key, then shares the book.
  const member = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await member.waitFor("净资产");
  await goSetting(member, "sync");
  await member.waitFor("id:sync-card");
  await member.type("id:sync-invite-input", memberInvite);
  await member.press("id:sync-preview");
  await member.waitFor("id:sync-preview-sas");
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
    member.texts().some((text) => text.includes("\"kind\":\"member-device\"")),
  );
  const deviceInvite = member.texts().find((text) => text.includes("\"book_id\""));
  expect(deviceInvite !== undefined).toBe(true);
  if (!deviceInvite) return;

  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await second.waitFor("净资产");
  await goSetting(second, "sync");
  await second.waitFor("id:sync-card");
  await second.type("id:sync-invite-input", deviceInvite);
  await second.press("id:sync-preview");
  await second.waitFor("id:sync-preview-sas");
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
  await owner.waitUntil(() => owner.texts().some((text) => text.includes("\"book_id\"")));
  const firstInvite = owner.texts().find((text) => text.includes("\"book_id\""));
  expect(firstInvite !== undefined).toBe(true);
  if (!firstInvite) return;

  const member = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await member.waitFor("净资产");
  await goSetting(member, "sync");
  await member.waitFor("id:sync-card");
  await member.type("id:sync-invite-input", firstInvite);
  await member.press("id:sync-preview");
  await member.waitFor("id:sync-preview-sas");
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
  await outsider.waitFor("id:sync-preview-sas");
  await openSyncJoin(outsider);
  await outsider.press("id:sync-join");
  await outsider.waitFor("邀请码已被另一台设备使用");

  // A revoked invitation is refused even though its JSON is still valid.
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
      (text) => text.includes("\"book_id\"") && text !== firstInvite,
    ),
  );
  const viewerInvite = owner.texts().find(
    (text) => text.includes("\"book_id\"") && text !== firstInvite,
  );
  expect(viewerInvite !== undefined).toBe(true);
  if (!viewerInvite) return;
  await outsider.clear("id:sync-invite-input");
  await outsider.type("id:sync-invite-input", viewerInvite);
  await outsider.press("id:sync-preview");
  await outsider.waitFor("id:sync-preview-sas");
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

  // An expired invitation is rejected before any connection is made.
  await owner.press("id:sync-invite-role-editor");
  await owner.press("id:sync-invite-member");
  await owner.waitUntil(() =>
    owner.texts().some(
      (text) =>
        text.includes("\"book_id\"") &&
        text !== firstInvite &&
        text !== viewerInvite,
    ),
  );
  const expiring = owner.texts().find(
    (text) =>
      text.includes("\"book_id\"") &&
      text !== firstInvite &&
      text !== viewerInvite,
  );
  expect(expiring !== undefined).toBe(true);
  if (!expiring) return;
  const expired = JSON.parse(expiring) as { expires_at: number };
  expired.expires_at = 1;
  await goSetting(outsider, "sync");
  await outsider.clear("id:sync-invite-input");
  await outsider.type("id:sync-invite-input", JSON.stringify(expired));
  await outsider.press("id:sync-preview");
  await outsider.waitFor("邀请码已过期");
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

test("configures a relay, shows ciphertext limits and surfaces transport errors", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await goSetting(app, "relay");
  await app.waitFor("id:relay-card");
  expect(app.texts()).toContain("个人账本 · relay 只存随机邮箱里的密文");

  await app.press("id:relay-provider-self-hosted");
  await app.type("id:relay-url", "127.0.0.1:1");
  await app.press("id:relay-enable");
  await app.waitFor("id:relay-sync");
  expect(app.texts().some((text) => text.includes("匿名令牌"))).toBe(true);
  expect(app.texts().some((text) => text.includes("密文额度"))).toBe(true);

  // A dead endpoint must be visible, not silently ignored.
  await app.press("id:relay-sync");
  await app.waitFor("id:relay-message");
  expect(
    app
      .texts()
      .some(
        (text) =>
          text.includes("无法连接 relay") ||
          text.includes("relay 连接失败") ||
          text.includes("Connection refused"),
      ),
  ).toBe(true);

  await app.press("id:relay-disable");
  await app.waitFor("id:relay-message");
  expect(app.texts().some((text) => text.includes("relay 已关闭"))).toBe(true);

  // The provider, address and anonymous token survive a relaunch.
  await app.waitUntil(() => Object.keys(app.storage()).length > 0);
  const saved = app.storage();
  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: saved, locale: "zh-CN" });
  await second.waitFor("净资产");
  await goSetting(second, "relay");
  await second.waitFor("id:relay-card");
  expect(second.texts().some((text) => text.includes("匿名令牌 ••••"))).toBe(true);
  expect(second.texts().some((text) => text.includes("relay 已关闭"))).toBe(true);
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

test("imports a Qianji export with preview, reconciliation and idempotency", async () => {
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
  await app.waitFor("id:import-pick");
  await app.press("id:import-pick");
  await app.waitFor("id:import-file");
  await app.waitFor("id:import-summary");
  expect(app.texts().some((text) => text.includes("共 3 行：可导入 3"))).toBe(true);

  // The source book selector re-scopes accounts and rows.
  await app.press("id:import-source-b2");
  await app.waitFor("id:import-summary");
  expect(app.texts().some((text) => text.includes("共 1 行：可导入 1"))).toBe(true);
  await app.press("id:import-source-b1");
  await app.waitFor("id:import-summary");

  // The entered source ending balance back-derives the opening balance, so the
  // imported flow reconciles exactly.
  await app.type("id:import-balance-a1-CNY", "1000");
  await app.press("id:import-commit");
  await app.waitFor("id:import-report");
  expect(app.texts()).toContain("3");
  expect(app.texts().some((text) => text.includes("已对平"))).toBe(true);

  // Net worth lands on the source ending balance.
  await tab(app, "home");
  await app.waitFor("¥1,000.00");

  // Re-importing the same file finds every row already imported.
  await goSetting(app, "import");
  await app.press("id:import-again");
  await app.waitFor("id:import-pick");
  await app.press("id:import-pick");
  await app.waitFor("id:import-summary");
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
  await app.waitFor("id:import-pick");
  await app.press("id:import-pick");
  await app.waitFor("id:import-file");
  await app.waitFor("id:import-summary");
  expect(app.texts().some((text) => text.includes("共 3 行：可导入 3"))).toBe(true);
  expect(app.texts().some((text) => text.includes("BROKER"))).toBe(true);

  await app.type("id:import-balance-券商账户-CNY", "200000");
  await app.press("id:import-commit");
  await app.waitFor("id:import-report");
  expect(app.texts()).toContain("3");
  expect(app.texts().some((text) => text.includes("已对平"))).toBe(true);

  await tab(app, "home");
  await app.waitFor("¥200,000.00");
  await openInvestment(app, "券商账户");
  await app.waitFor("100 股 · 平均成本 ¥1,680.00 · 成本合计 ¥168,000.00");

  // The analytics subpages derive the same investment value and net worth.
  // The imported trade has no price, so the holding is flagged rather than
  // valued at cost; the investment cash is still the reconciled 200,000.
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
  await app.waitFor("text:¥200,000.00");

  await app.press("id:seg-networth");
  await app.waitFor("id:panel-networth-trend");
  await app.waitFor("id:analytics-nw-end");
  await app.waitFor("id:analytics-nw-missing-prices");
  await app.waitFor("id:panel-networth-attribution");
  await app.waitFor("id:analytics-attribution-end");
  await app.waitFor("id:analytics-attribution-missing-prices");
  await app.waitFor("id:panel-networth-summary");
  await app.waitFor("id:analytics-networth");
  await app.waitFor("text:¥200,000.00");

  await goSetting(app, "import");
  await app.press("id:import-again");
  await app.waitFor("id:import-pick");
  await app.press("id:import-pick");
  await app.waitFor("id:import-summary");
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
  await app.waitFor("id:import-pick");
  await app.press("id:import-pick");
  await app.waitFor("id:import-file");
  await app.waitFor("id:import-summary");
  expect(app.texts().some((text) => text.includes("共 5 行：可导入 5"))).toBe(true);
  // a1 starts at 1000: 100 + 30 + 50 out, 20 refund in, 200 transferred out.
  await app.type("id:import-balance-a1-CNY", "640");
  await app.press("id:import-commit");
  await app.waitFor("id:import-report");
  expect(app.texts().some((text) => text.includes("已对平"))).toBe(true);

  await tab(app, "analytics");
  await app.waitFor("id:panel-consumption-summary");

  // Income/expense convention: 100 - 20 + 50. The 30 flagged 不计收支 and the
  // 200 transfer stay out; the refund reduces its own category.
  await app.waitFor("text:¥130.00");
  await app.waitFor("text:¥20.00");
  await app.waitFor("id:analytics-category-cat-food");
  await app.waitFor("text:¥80.00");
  expect(app.shows("id:panel-consumption-trend")).toBe(true);

  // Budget convention: 100 + 30 - 20. The 30 flagged 不计收支 still counts
  // in the budget, while the 50 flagged 不计预算 stays out. This is why the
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
  // the rendered text order. Hidden panels are added back from 编辑面板.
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
  await app.waitFor("text:¥840.00");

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
  await app.waitFor("text:Wealth 年度报告 · 2026（YTD）");
  await app.waitFor("text:收入 ¥500.00 · 支出 ¥100.00 · 结余 ¥400.00");
  await app.waitFor("text:净资产 ¥0.00 → ¥1,400.00（¥1,400.00）");
  await app.waitFor("text:投资损益 ¥0.00 · FX ¥0.00 · 净流入 ¥1,000.00");

  // Each template reads the same ledger at its own period.
  await app.press("id:analytics-report-template-monthly");
  await app.waitFor("text:Wealth 月度总结 · 2026-12");
  await app.waitFor("text:收入 ¥500.00");
  await app.press("id:analytics-report-template-daily");
  await app.waitFor("text:Wealth 每日账单 · 2026-12-11");
  await app.waitFor("text:支出 ¥100.00 · 收入 ¥500.00");
  await app.press("id:analytics-report-template-networth");
  await app.waitFor("text:Wealth 净资产卡片 · 2026");
  await app.waitFor("text:净资产 ¥1,400.00");
  await app.waitFor("text:年内变化 ¥1,400.00");
  await app.press("id:analytics-report-template-investment");
  await app.waitFor("text:Wealth 投资绩效卡片 · 2026");
  await app.waitFor("text:投资收入 ¥0.00");

  // Sharing uses the platform sheet and sends the previewed text.
  await app.onShare({ action: "shared" });
  await app.press("id:analytics-report-share");
  await app.waitFor("id:analytics-report-message");
  expect(app.texts()).toContain("已打开系统分享面板");
  const shares = app.shares();
  expect(shares.length).toBe(1);
  expect(shares[0].text).toContain("Wealth 投资绩效卡片 · 2026");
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
  await app.waitFor("id:import-pick");
  await app.press("id:import-pick");
  await app.waitFor("id:import-file");
  await app.waitFor("id:import-summary");
  expect(app.texts().some((text) => text.includes("共 3 行：可导入 3"))).toBe(true);
  expect(app.texts().some((text) => text.includes("CSV"))).toBe(true);
  expect(app.texts().some((text) => text.includes("神秘列"))).toBe(true);

  // Gross mode subtracts the fee from the transfer's amount.
  await app.press("id:import-amount-gross");
  await app.waitFor("id:import-summary");
  expect(app.texts().some((text) => text.includes("¥98.00"))).toBe(true);

  // The mapping can be saved and is offered for the next export.
  await app.type("id:import-template-name", "钱迹 CSV");
  await app.press("id:import-template-save");
  await app.waitFor("id:import-template-message");
  expect(app.texts().some((text) => text.includes("钱迹 CSV"))).toBe(true);

  // The source ending balance reconciles through the CSV path too.
  await app.type("id:import-balance-现金-CNY", "1000");
  await app.press("id:import-commit");
  await app.waitFor("id:import-report");
  expect(app.texts()).toContain("3");
  expect(app.texts().some((text) => text.includes("已对平"))).toBe(true);

  // A second CSV export sees the saved template.
  await app.press("id:import-again");
  await app.waitFor("id:import-pick");
  await app.press("id:import-pick");
  await app.waitFor("id:import-summary");
  expect(app.texts().some((text) => text.includes("钱迹 CSV"))).toBe(true);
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
  await app.waitFor("id:import-pick");
  await app.press("id:import-pick");
  await app.waitFor("id:import-file");
  await app.waitFor("id:import-summary");
  expect(app.texts().some((text) => text.includes("共 2 行：可导入 2"))).toBe(true);
  expect(app.texts().some((text) => text.includes("ALIPAY"))).toBe(true);
  await app.press("id:import-commit");
  await app.waitFor("id:import-report");
  expect(app.texts()).toContain("2");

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
  await app.press("id:import-pick");
  await app.waitFor("id:import-file");
  await app.waitFor("id:import-summary");
  expect(app.texts().some((text) => text.includes("WECHAT"))).toBe(true);
  expect(app.texts().some((text) => text.includes("候选重复 1"))).toBe(true);
  await app.press("id:import-commit");
  await app.waitFor("id:import-report");
  await app.waitFor("id:import-report-candidates");
  expect(app.texts()).toContain("1");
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
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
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
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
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
  const year = new Date().getUTCFullYear();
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

  // Nominal mode converts the same plan to retirement money.
  await app.press("id:fire-view-nominal");
  await app.waitUntil(() => app.texts().some((text) => text.includes("¥629")));
  await app.press("id:fire-view-real");
  await app.waitFor("text:¥300,000.00");
});

test("runs Risk Lab with reproducible seeds and local-only results", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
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
  const year = new Date().getUTCFullYear();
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

test("records a buy and values the holding with a manual price", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");

  await createAccount(app, "券商账户", "investment");

  await openInvestment(app, "券商账户");

  await app.press("id:record-instrument");
  await app.press("id:instrument-type-fund");
  await app.type("id:instrument-ticker", "000001");
  await app.type("id:instrument-name", "测试基金");
  await app.press("id:instrument-create");
  await app.waitFor("证券已添加。");

  await app.press("id:record-trade");
  await app.type("id:trade-quantity", "100");
  await app.type("id:trade-price", "1.2345");
  await app.type("id:trade-fee", "5");
  await app.clear("id:trade-date");
  await app.type("id:trade-date", "2026-12-01");
  await app.press("id:trade-save");
  await app.waitFor("买入已记录。");
  expect(app.texts()).toContain("100 份 · 平均成本 ¥1.2345 · 成本合计 ¥123.45");
  // Until a market price exists the buy's own price values it.
  expect(app.texts()).toContain("按 2026-12-01 成交价估值 · 浮动盈亏 ¥0.00 · 请设置手工价格或刷新行情");

  await app.press("id:record-price");
  await app.type("id:price-amount", "1.4376");
  await app.clear("id:price-date");
  await app.type("id:price-date", "2026-12-02");
  await app.press("id:price-save");
  await app.waitFor("手工价格已保存。");
  await app.waitUntil(() => app.texts().includes("¥143.76"));
  expect(app.texts().some((text) => text.includes("成交价估值"))).toBe(false);

  await tab(app, "home");
  await app.waitFor("¥15.31");
  await tab(app, "analytics");
  await app.press("id:seg-investment");
  await app.waitFor("id:analytics-holdings-value");
  expect(app.texts()).toContain("¥143.76");
});

test("records dividends, withholding tax, fees and reinvestment without losing the holding", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");

  await createAccount(app, "券商账户", "investment");

  await openInvestment(app, "券商账户");

  await app.press("id:record-instrument");
  await app.type("id:instrument-ticker", "AAPL");
  await app.type("id:instrument-mic", "XNAS");
  await app.press("id:instrument-create");
  await app.waitFor("证券已添加。");
  await app.press("id:record-trade");
  await app.type("id:trade-quantity", "10");
  await app.type("id:trade-price", "100");
  await app.clear("id:trade-date");
  await app.type("id:trade-date", "2026-12-01");
  await app.press("id:trade-save");
  await app.waitFor("买入已记录。");
  await app.waitUntil(() => app.texts().includes("-¥1,000.00"));

  await app.press("id:record-income");
  await reveal(app, "id:income-gross");
  await app.type("id:income-gross", "50");
  await app.type("id:income-tax", "5");
  await app.press("id:income-save");
  await app.waitFor("收入已记录。");
  await app.waitUntil(() => app.texts().includes("-¥955.00"));
  expect(app.texts()).toContain("10 股 · 平均成本 ¥100.00 · 成本合计 ¥1,000.00");

  await app.press("id:income-kind-fee");
  await app.type("id:income-gross", "10");
  await app.press("id:income-save");
  await app.waitFor("费用已记录。");
  await app.waitUntil(() => app.texts().includes("-¥965.00"));

  await app.press("id:income-kind-reinvest");
  await app.type("id:income-gross", "100");
  await app.type("id:income-price", "100");
  await app.press("id:income-save");
  await app.waitFor("收入已记录。");
  await app.waitUntil(() => app.texts().includes("11 股 · 平均成本 ¥100.00 · 成本合计 ¥1,100.00"));
  await app.waitUntil(() => app.texts().includes("-¥965.00"));

  await tab(app, "analytics");
  await app.waitFor("id:category-total-cat-dividend-income");
  await reveal(app, "id:category-totals");
  expect(app.texts()).toContain("投资税");
  expect(app.texts()).toContain("投资费用");
  // 股息收入 sums the cash dividend (50) and the reinvested one (100).
  expect(app.texts()).toContain("¥150.00");
  expect(app.texts()).toContain("¥5.00");
  expect(app.texts()).toContain("¥10.00");
});

test("shows time-weighted performance for an investment account", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN", clock: DEC_18 });
  await app.waitFor("净资产");
  await postOpening(app, "2000");
  await app.waitFor("¥2,000.00");

  await createAccount(app, "券商账户", "investment");

  await openRecord(app);
  await app.press("id:record-kind-transfer");
  await app.press("id:transfer-from");
  await app.press("label:从 现金");
  await app.press("id:transfer-to");
  await app.press("label:到 券商账户");
  await app.type("id:record-amount", "1000");
  await pickDay(app, "record-date", "2026-12-01");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");

  await tab(app, "home");
  await openInvestment(app, "券商账户");
  await app.press("id:record-instrument");
  await app.type("id:instrument-ticker", "AAPL");
  await app.type("id:instrument-mic", "XNAS");
  await app.press("id:instrument-create");
  await app.waitFor("证券已添加。");
  await app.press("id:record-trade");
  await app.type("id:trade-quantity", "10");
  await app.type("id:trade-price", "100");
  await app.clear("id:trade-date");
  await app.type("id:trade-date", "2026-12-01");
  await app.press("id:trade-save");
  await app.waitFor("买入已记录。");

  await app.press("id:record-price");
  await app.type("id:price-amount", "100");
  await app.clear("id:price-date");
  await app.type("id:price-date", "2026-12-01");
  await app.press("id:price-save");
  await app.waitFor("手工价格已保存。");
  await app.type("id:price-amount", "110");
  await app.clear("id:price-date");
  await app.type("id:price-date", "2026-12-02");
  await app.press("id:price-save");
  await app.waitFor("手工价格已保存。");
  await app.type("id:price-amount", "120");
  await app.clear("id:price-date");
  await app.type("id:price-date", "2026-12-03");
  await app.press("id:price-save");
  await app.waitFor("手工价格已保存。");

  await app.press("id:seg-overview");
  await reveal(app, "id:performance-twr");
  await app.waitFor("id:performance-twr");
  await app.waitUntil(() => app.texts().includes("20.00%"));
  expect(app.texts()).toContain("¥1,200.00");
  expect(app.texts()).not.toContain("部分估值缺少价格或汇率，绩效仅基于可用数据；未按 1:1 折算。");
});

test("switches cost basis with confirmation and records a stock split", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");

  await createAccount(app, "券商账户", "investment");

  await openInvestment(app, "券商账户");
  await app.press("id:record-instrument");
  await app.type("id:instrument-ticker", "AAPL");
  await app.type("id:instrument-mic", "XNAS");
  await app.press("id:instrument-create");
  await app.waitFor("证券已添加。");

  for (const [quantity, price, date] of [
    ["10", "100", "2026-12-01"],
    ["10", "200", "2026-12-02"],
  ]) {
    await app.press("id:record-trade");
    await app.type("id:trade-quantity", quantity);
    await app.type("id:trade-price", price);
    await app.clear("id:trade-date");
    await app.type("id:trade-date", date);
    await app.press("id:trade-save");
    await app.waitFor("买入已记录。");
  }
  await app.press("id:trade-side-sell");
  await app.type("id:trade-quantity", "5");
  await app.type("id:trade-price", "300");
  await app.clear("id:trade-date");
  await app.type("id:trade-date", "2026-12-03");
  await app.press("id:trade-save");
  await app.waitFor("卖出已记录。");

  // The cost-basis method is a setting of the account, not a record.
  await closeSheet(app);
  await app.press("id:seg-settings");
  expect(app.texts().some((text) => text.includes("当前方法：WAC 移动平均"))).toBe(true);
  await reveal(app, "id:cost-basis-fifo");
  await app.press("id:cost-basis-fifo");
  await app.waitFor("id:cost-basis-warning");
  await app.press("id:cost-basis-confirm");
  await app.waitFor("成本基础已切换，历史已实现盈亏已重算。");
  expect(app.texts().some((text) => text.includes("当前方法：FIFO 先进先出"))).toBe(true);
  await app.press("id:seg-holdings");
  expect(app.texts()).toContain("15 股 · 平均成本 ¥166.66666667 · 成本合计 ¥2,500.00");
  expect(app.texts().some((text) => text.includes("剩余 5 股"))).toBe(true);
  expect(app.texts().some((text) => text.includes("剩余 10 股"))).toBe(true);

  await app.press("id:account-record");
  await app.press("id:record-action");
  await reveal(app, "id:action-kind-split");
  await app.press("id:action-kind-split");
  await app.clear("id:action-date");
  await app.type("id:action-date", "2026-12-04");
  await app.press("id:action-save");
  await app.waitFor("公司行动已记录。");
  await app.waitUntil(() => app.texts().includes("30 股 · 平均成本 ¥83.33333333 · 成本合计 ¥2,500.00"));
  expect(app.texts().some((text) => text.includes("剩余 10 股"))).toBe(true);
  expect(app.texts().some((text) => text.includes("剩余 20 股"))).toBe(true);
});

test("opens a short position and covers it back to zero", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");

  await createAccount(app, "券商账户", "investment");

  await openInvestment(app, "券商账户");
  await app.press("id:record-instrument");
  await app.type("id:instrument-ticker", "AAPL");
  await app.type("id:instrument-mic", "XNAS");
  await app.press("id:instrument-create");
  await app.waitFor("证券已添加。");

  await app.press("id:record-trade");
  await app.press("id:trade-side-sell");
  await app.type("id:trade-quantity", "10");
  await app.type("id:trade-price", "100");
  await app.clear("id:trade-date");
  await app.type("id:trade-date", "2026-12-01");
  await app.press("id:trade-save");
  await app.waitFor("卖出已记录。");
  expect(app.texts().some((text) => text.includes("空头 10 股"))).toBe(true);
  expect(app.texts().some((text) => text.includes("卖空收入 ¥1,000.00"))).toBe(true);

  await app.press("id:trade-side-buy");
  await app.type("id:trade-quantity", "10");
  await app.type("id:trade-price", "80");
  await app.clear("id:trade-date");
  await app.type("id:trade-date", "2026-12-02");
  await app.press("id:trade-save");
  await app.waitFor("买入已记录。");
  await app.waitFor("还没有持仓；先添加证券，再记录买入。");
  expect(app.texts().some((text) => text.includes("空头 10 股"))).toBe(false);
});

test("creates an option with a multiplier and expires it", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");

  await createAccount(app, "券商账户", "investment");

  await openInvestment(app, "券商账户");
  await app.press("id:record-instrument");
  await app.type("id:instrument-ticker", "AAPL");
  await app.type("id:instrument-mic", "XNAS");
  await app.press("id:instrument-create");
  await app.waitFor("证券已添加。");

  await app.press("id:instrument-type-option");
  await app.type("id:instrument-ticker", "AAPL-C100");
  await app.type("id:instrument-mic", "OPRA");
  await app.type("id:instrument-strike", "100");
  await app.type("id:instrument-expiry", "2026-12-31");
  await app.press("id:instrument-create");
  await app.waitFor("证券已添加。");

  await app.press("id:record-trade");
  await app.type("id:trade-quantity", "1");
  await app.type("id:trade-price", "5");
  await app.clear("id:trade-date");
  await app.type("id:trade-date", "2026-12-01");
  await app.press("id:trade-save");
  await app.waitFor("买入已记录。");
  expect(
    app
      .texts()
      .some((text) =>
        text.includes("1 张 · 平均成本 ¥500.00 · 成本合计 ¥500.00 · 乘数 100"),
      ),
  ).toBe(true);

  await app.press("id:record-option");
  await reveal(app, "id:option-action-expire");
  await app.press("id:option-action-expire");
  await app.clear("id:option-action-date");
  await app.type("id:option-action-date", "2026-12-02");
  await app.press("id:option-action-save");
  await app.waitFor("期权动作已记录。");
  await app.waitFor("还没有持仓；先添加证券，再记录买入。");
});

function captureUrl(snapshot: object): string {
  const encoded = Buffer.from(JSON.stringify(snapshot), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `wealth://capture?payload=${encoded}`;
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
  await app.waitFor("待确认记录（1）");
  expect(app.texts()).toContain("支付宝");
  expect(app.texts()).toContain("好味道餐厅");
  expect(app.texts()).toContain("¥12.34");

  // Reading a page must not write it: the ledger still has only the opening.
  await tab(app, "activity");
  expect(app.texts().join("\n")).not.toContain("好味道餐厅");
  expect(app.texts().join("\n")).toContain("期初余额");

  await goSetting(app, "capture");
  await app.press("id:capture-confirm-0");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已确认并写入账本")));
  await app.waitFor("待确认记录（0）");

  await tab(app, "activity");
  await app.waitFor("好味道餐厅");
  await tab(app, "home");
  await app.waitFor("¥987.66");
});

test("applies an iOS App Intent cloud answer only to the OCR screenshot", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  const page = {
    package: "ios.shortcut",
    activity: "",
    title: "",
    captured_at: "2026-12-13T12:34:56+08:00",
    texts: ["支付成功", "¥ 12.34", "收款方", "好味道餐厅"],
  };
  await app.openWithUrl(
    captureUrl({
      kind: "ios.ocr",
      snapshot: page,
      cloud: {
        kind: "expense",
        amount: "12.34",
        currency: "CNY",
        merchant: "好味道餐厅",
        occurred_on: "2026-12-13",
        category: "餐饮",
        description: "好味道餐厅",
        confidence: 95,
      },
    }),
  );
  await app.waitFor("待确认记录（1）");
  expect(app.texts()).toContain("iOS 截图");
  expect(app.texts()).toContain("好味道餐厅");
  expect(app.texts().join("\n")).toContain("云端兜底结果");

  await app.press("id:capture-confirm-0");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已确认并写入账本")));
  await tab(app, "activity");
  await app.waitFor("好味道餐厅");
});

test("repeats of one captured page are ignored after confirmation", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await app.openWithUrl(captureUrl(ALIPAY_PAGE));
  await app.waitFor("待确认记录（1）");
  await app.openWithUrl(captureUrl(ALIPAY_PAGE));
  await app.waitUntil(() => app.texts().some((text) => text.includes("已在待确认列表中")));
  expect(app.texts()).toContain("待确认记录（1）");

  await app.press("id:capture-confirm-0");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已确认并写入账本")));
  await app.openWithUrl(captureUrl(ALIPAY_PAGE));
  await app.waitUntil(() => app.texts().some((text) => text.includes("已经确认过")));
  expect(app.texts()).toContain("待确认记录（0）");
});

test("cloud fallback is off by default and only handles a low-confidence page", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");

  await app.openWithUrl(
    captureUrl({
      package: "com.example.pay",
      activity: "PayActivity",
      title: "支付成功",
      captured_at: "2026-12-13T13:00:00+08:00",
      texts: ["支付成功", "¥ 8.00"],
    }),
  );
  await app.waitFor("待确认记录（1）");
  expect(app.texts()).toContain("云端兜底：关闭");
  expect(app.texts()).not.toContain("复制云端识别请求");

  await app.press("id:capture-cloud-toggle");
  await app.waitFor("云端兜底：开启");
  await app.press("id:capture-cloud-copy");
  await app.waitUntil(() => app.texts().some((text) => text.includes("云端识别请求已复制")));
  expect(app.clipboard()).toContain("com.example.pay");

  await app.type(
    "id:capture-cloud-result",
    JSON.stringify({
      kind: "expense",
      amount: "8.00",
      currency: "CNY",
      merchant: "便利店",
      occurred_on: "2026-12-12",
      category: "购物",
      description: "便利店消费",
      confidence: 70,
    }),
  );
  await app.press("id:capture-cloud-apply");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已解析云端结果")));
  expect(app.texts()).toContain("便利店");
  expect(app.texts()).toContain("云端兜底");

  // A cloud result is still only a candidate: it writes after confirmation.
  await app.press("id:capture-confirm-0");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已确认并写入账本")));
  await tab(app, "activity");
  await app.waitFor("便利店消费");
});

test("creates a bond, pays a coupon and matures it", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");

  await createAccount(app, "券商账户", "investment");

  await openInvestment(app, "券商账户");
  await app.press("id:record-instrument");
  await app.press("id:instrument-type-bond");
  await app.type("id:instrument-ticker", "BOND-5");
  await app.type("id:instrument-mic", "SSE");
  await app.type("id:instrument-face-value", "100");
  await app.type("id:instrument-coupon-rate", "5");
  await app.type("id:instrument-maturity", "2028-01-01");
  await app.press("id:instrument-create");
  await app.waitFor("证券已添加。");

  await app.press("id:record-trade");
  await app.type("id:trade-quantity", "10");
  await app.type("id:trade-price", "95");
  await app.clear("id:trade-date");
  await app.type("id:trade-date", "2026-12-01");
  await app.press("id:trade-save");
  await app.waitFor("买入已记录。");
  await app.waitFor("10 张 · 平均成本 ¥95.00 · 成本合计 ¥950.00");

  await app.press("id:record-bond");
  await reveal(app, "id:bond-action-coupon");
  await app.press("id:bond-action-coupon");
  await app.clear("id:bond-action-date");
  await app.type("id:bond-action-date", "2026-12-02");
  await app.press("id:bond-action-save");
  await app.waitFor("债券动作已记录。");
  await app.waitUntil(() => app.texts().includes("-¥925.00"));

  await app.press("id:bond-action-maturity");
  await app.clear("id:bond-action-date");
  await app.type("id:bond-action-date", "2026-12-03");
  await app.press("id:bond-action-save");
  await app.waitFor("债券动作已记录。");
  await app.waitFor("还没有持仓；先添加证券，再记录买入。");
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
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, network, locale: "zh-CN" });
  await app.waitFor("净资产");
  await createAccount(app, "美股券商", "investment");
  await goSetting(app, "broker");
  await app.waitFor("id:broker-card");
  return app;
}

test("syncs Alpaca trades, dividends and cash without overwriting manual edits", async () => {
  const app = await openWithInvestmentAccount(alpacaStubs({}));
  await app.type("id:broker-key-id", "PKTESTKEY");
  await app.type("id:broker-secret", "test-secret");

  await app.press("id:broker-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("同步完成")));
  expect(app.texts().some((text) => text.includes("新增 4 笔，重复 0 笔"))).toBe(true);
  expect(app.texts().some((text) => text.includes("券商现金 $4,000.75"))).toBe(true);
  expect(app.texts().some((text) => text.includes("持仓差异"))).toBe(false);

  expect(app.shows("id:broker-remember")).toBe(false);
  expect(JSON.stringify(app.storage()).includes("PKTESTKEY")).toBe(false);
  expect(JSON.stringify(app.storage()).includes("test-secret")).toBe(false);

  // The imported trade is a normal holding: cash, shares and cost all derive
  // from the signed ledger, and the user can still set a manual price.
  // The account's rows include the fee; the record sheet keeps the holdings in
  // view behind it while a manual price is set.
  await openAccount(app, "美股券商", "activity");
  expect(app.texts()).toContain("-$1.25");
  await openInvestment(app, "美股券商");
  expect(app.texts()).toContain("10 股 · 平均成本 $100.00 · 成本合计 $1,000.00");
  expect(app.texts()).toContain("$4,000.75");
  await app.press("id:record-price");
  await app.type("id:price-amount", "120");
  await app.clear("id:price-date");
  await app.type("id:price-date", "2026-01-06");
  await app.press("id:price-save");
  await app.waitFor("手工价格已保存。");
  await app.waitUntil(() => app.texts().includes("$1,200.00"));

  // A second sync finds every activity already imported; it neither duplicates
  // the trade nor rewrites the manual price.
  await goSetting(app, "broker");
  await app.waitFor("id:broker-sync");
  await app.press("id:broker-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("重复 4 笔")));
  await openInvestment(app, "美股券商");
  expect(app.texts()).toContain("10 股 · 平均成本 $100.00 · 成本合计 $1,000.00");
  expect(app.texts()).toContain("$1,200.00");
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

test("compares Alpaca positions with the ledger without changing the holding", async () => {
  const app = await openWithInvestmentAccount(
    alpacaStubs({
      positions: { body: [{ symbol: "AAPL", qty: "12", side: "long", exchange: "NASDAQ" }] },
      activities: { body: ALPACA_TRADES.slice(0, 2) },
      account: { body: { ...ALPACA_ACCOUNT, cash: "4000.00" } },
    }),
  );
  await app.type("id:broker-key-id", "PKTESTKEY");
  await app.type("id:broker-secret", "test-secret");

  await app.press("id:broker-sync");
  await app.waitUntil(() => app.texts().some((text) => text.includes("持仓差异")));
  expect(
    app.texts().some((text) => text.includes("持仓差异：AAPL 券商 12，账本 10")),
  ).toBe(true);

  // Positions are informational: the ledger keeps the imported 10 shares.
  await openInvestment(app, "美股券商");
  expect(app.texts()).toContain("10 股 · 平均成本 $100.00 · 成本合计 $1,000.00");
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

test("routes a wealth:// add link into the record form without writing", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,
    storage: { ...ONBOARDED },
    urlScheme: "wealth://add?kind=transfer&amount=42.5&description=%E4%BB%8E%E9%93%BE%E6%8E%A5",
    locale: "zh-CN",
  });
  await app.waitFor("id:record-amount");
  expect(app.value("id:record-amount")).toBe("42.5");
  expect(app.value("id:record-description")).toBe("从链接");
  expect(app.texts()).toContain("转账");
  expect(app.shows("id:record-saved")).toBe(false);
});

test("routes the screenshot shortcut to the import screen", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,
    storage: { ...ONBOARDED },
    urlScheme: "wealth://screenshot",
    locale: "zh-CN",
  });
  await app.waitFor("id:capture-inbox");
});

test("routes the search shortcut to the ledger list", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,
    storage: { ...ONBOARDED },
    urlScheme: "wealth://search",
    locale: "zh-CN",
  });
  await app.waitFor("id:activity-scroll");
});

test("switches the interface language and remembers the choice", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900,  storage: { ...ONBOARDED }, locale: "en-US" });
  await app.waitFor("text:Net worth");
  await openRecord(app);
  await app.waitFor("text:Record");
  await goSetting(app, "language");
  await app.press("id:language-zh");
  await tab(app, "home");
  await app.waitFor("text:净资产");

  const saved = app.storage();
  const second = await open("./App.tsx", { width: 1280, height: 900,  storage: saved, locale: "en-US" });
  await second.waitFor("text:净资产");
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
async function openSyncJoin(app: AppHandle) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const box = app.layout("id:sync-join");
    if (box && !box.clipped) return;
    await app.scroll("id:sync-join", 500);
  }
}

test("exports and restores an encrypted .wealth backup", async () => {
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
    { name: "wealth-2026-12-13.wealth", type: "application/json", data: bytes },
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

  await goSetting(app, "broker");
  await app.waitFor("id:broker-remember");
  await app.type("id:broker-key-id", "PKTESTKEY");
  await app.type("id:broker-secret", "saved-secret");
  await app.press("id:broker-remember");
  await app.waitUntil(() => String(app.storage()["wealth.broker.credentials"]).startsWith("l1."));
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
  expect("wealth.broker.credentials" in second.storage()).toBe(false);
  expect(Object.values(second.storage()).map(String).join("\n")).toContain("AES-256-GCM");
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

  await app.type("id:filter-from", "2099-01-01");
  await app.waitUntil(() => app.texts().includes("没有符合筛选条件的流水。"));
  await app.clear("id:filter-from");
  await app.waitUntil(() => app.texts().includes("咖啡") && app.texts().includes("午餐"));

  // Search and filtering never wrote a command.
  await tab(app, "home");
  await app.waitFor("¥950.00");
});

test("bulk-edits and bulk-reverses selected rows while keeping the originals", async () => {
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

  await app.press("id:batch-reverse");
  await app.waitUntil(() => app.texts().some((text) => text.includes("将冲正 2 笔")));
  await app.press("id:batch-reverse-confirm");
  await app.waitUntil(() => app.texts().some((text) => text.includes("已冲正 2 笔")));

  await tab(app, "home");
  await app.waitFor("¥1,000.00");
});

test("walks a fresh install through the first-run guide", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: {}, locale: "zh-CN" });
  await app.waitFor("id:onboarding");
  await app.press("id:onboarding-start-import");
  await app.press("id:onboarding-next");
  await app.waitFor("id:language-zh");
  await app.press("id:onboarding-next");
  await app.press("id:theme-glass");
  await app.press("id:scheme-dark");
  await app.press("id:onboarding-finish");
  // Importing was the chosen start, so the guide ends on the import screen.
  await app.waitFor("id:setting-import");
  expect(app.shows("id:onboarding")).toBe(false);
  expect(app.storage()["wealth.appearance.theme"]).toBe("glass");
  expect(app.storage()["wealth.onboarding"]).toBe("done");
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

test("leaves the keypad off on wide screens", async () => {
  const app = await open("./App.tsx", {
    width: 1280,
    height: 900,
    platform: "ios",
    storage: { "wealth.onboarding": "done" },
    locale: "zh-CN",
  });
  await app.waitFor("净资产");
  await openRecord(app);
  await app.type("id:record-amount", "8");
  expect(app.shows("id:keypad")).toBe(false);
  // The currency opens as a list beside its button.
  await app.press("id:record-currency");
  await app.waitFor("id:record-currency-USD");
  expect(app.texts()).toContain("美元");
  await app.press("id:record-currency-USD");
  expect(app.shows("id:record-currency-CNY")).toBe(false);
});

test("offers the common currencies first and any other under more", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await openRecord(app);
  await app.press("id:record-currency");
  // The common ones, for Chinese: CNY, USD, HKD, JPY, EUR.
  await app.waitFor("id:record-currency-HKD");
  expect(app.shows("id:record-currency-THB")).toBe(false);
  // The others are in a window of their own, with a search.
  await app.press("id:record-currency-more");
  await app.waitFor("id:currency-window");
  await app.type("id:currency-window-list-search", "泰");
  await app.waitFor("id:currency-window-list-THB");
  expect(app.shows("id:currency-window-list-GBP")).toBe(false);
  // Its switch makes it common; a press on the row picks it.
  await app.press("id:currency-window-list-THB-common");
  expect(JSON.parse(app.storage()["wealth.currencies.common"])).toContain("THB");
  await app.press("id:currency-window-list-THB");
  expect(app.shows("id:currency-window")).toBe(false);
  await app.waitFor("THB");
  await app.type("id:record-amount", "120");
  await app.type("id:record-description", "芒果饭");
  // The cash account holds no baht: it pays in yuan, what it was charged.
  await app.waitFor("id:record-settle");
  await app.press("id:save-record");
  await app.waitFor("请填写实付金额");
  await app.type("id:record-paid-amount", "25");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  // Common now, it is one press away.
  await app.press("id:record-currency");
  await app.waitFor("id:record-currency-THB");
  await app.back();

  // Settings choose them too.
  await goSetting(app, "currencies");
  await app.press("id:common-currencies-JPY-common");
  expect(JSON.parse(app.storage()["wealth.currencies.common"])).not.toContain("JPY");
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
  await app.waitFor("id:account-created");
  await closeSheet(app);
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
  await app.waitFor("id:account-created");
  await closeSheet(app);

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

test("keeps desktop sheets as wide as the account type picker across steps and resizes", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await assetsList(app);
  await app.press("id:assets-new-account");
  await app.waitFor("id:account-step-kind");
  const picker = app.layout("id:sheet-frame")!;
  expect(picker.width).toBe(440);
  await app.press("id:account-kind-bank");
  await app.waitFor("id:account-step-institution");
  expect(app.layout("id:sheet-frame")).toEqual(picker);
  await app.press("id:account-bank-skip");
  await app.waitFor("id:account-step-details");
  expect(app.layout("id:sheet-frame")).toEqual(picker);
  await closeSheet(app);
  await openRecord(app);
  expect(app.layout("id:sheet-frame")).toEqual(picker);
  for (const width of [900, 600, 390, 1280]) {
    await app.setViewport(width, 900);
    const sheet = app.layout("id:sheet-frame")!;
    expect(sheet.width).toBe(width < 600 ? width : picker.width);
    expect(sheet.x + sheet.width).toBe(width);
  }
});

test("goes back a page at a time, with the tab bar away on phones", async () => {
  const app = await open("./App.tsx", { width: 390, height: 844, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await app.press("label:更多 >> nth=1");
  await app.press("text:资产");
  await app.press("id:assets-new-account");
  await app.press("id:account-kind-bank");
  await app.waitFor("id:account-step-institution");
  // A page over the tab's own: no tab bar; its ‹ goes up one step.
  expect(app.shows("id:tab-home")).toBe(false);
  await app.press("id:sheet-back");
  await app.waitFor("id:account-step-kind");
  await app.press("id:sheet-close");
  await app.waitFor("id:tab-home");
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
  // It counts as spending on 餐饮.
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
  for (const type of ["yuebao", "huabei", "ecny", "gold", "saving", "property", "other"]) {
    await app.press(`id:account-kind-${type}`);
    expect(app.shows("id:account-multi")).toBe(false);
    expect(app.shows("id:account-currency")).toBe(true);
    await app.press("id:sheet-back");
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
  await app.waitFor("id:account-created");
  await closeSheet(app);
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
  await app.waitFor("id:account-created");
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

test("takes a sum in the amount field on computers", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await openRecord(app);
  await app.type("id:record-amount", "10+5*2");
  expect(app.texts()).toContain("= 20.00");
  await app.press("id:record-discount-toggle");
  await app.type("id:record-discount", "2");
  expect(app.texts()).toContain("实付 ¥18.00");
  await app.press("id:save-record");
  await app.waitFor("id:record-saved");
  await tab(app, "activity");
  await app.waitFor("-¥18.00");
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
  // 管理 opens the manager in its own window, not in the record panel.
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
  // Back in the form, the new subcategory is offered under 餐饮.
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
  // Only the saved entry still says 茶歇; the picker no longer offers it.
  expect(app.texts().filter((text) => text === "茶歇")).toHaveLength(1);
});

test("manages categories from settings", async () => {
  const app = await open("./App.tsx", { width: 1280, height: 900, storage: { ...ONBOARDED }, locale: "zh-CN" });
  await app.waitFor("净资产");
  await goSetting(app, "categories");
  await app.waitFor("id:category-manager");
  await app.press("id:seg-income");
  await app.press("id:category-add");
  await app.press("id:category-icon-side");
  expect(app.value("id:category-name")).toBe("外快");
  await app.press("id:category-save");
  await app.waitFor("外快");
  // A color chosen for a category is kept with it.
  await app.press("id:seg-expense");
  await app.press("id:manage-category-cat-food");
  await app.press("id:category-color-3b82f6");
  await app.press("id:category-save");
  await app.press("id:manage-category-cat-transport");
  await app.press("id:manage-category-cat-food");
  expect(app.viewStyle("id:category-preview")?.backgroundColor).toBe("#3b82f6ff");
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
