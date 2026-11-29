// `nsh test` opens the app headless, on a fresh engine per test, and takes
// the steps a user would. The portfolio lives in the Rust/Loro module
// (`ext/wealth-native`), so these tests exercise the real document and its
// history, not a mock.

import { expect, open, test } from "nsh/test";

test("shows the seeded portfolio", async () => {
  const app = await open("./App.tsx", { storage: {} });
  await app.waitFor("Net worth");
  expect(app.texts()).toContain("Brokerage");
  expect(app.texts()).toContain("Retirement");
});

test("opens each tab", async () => {
  const app = await open("./App.tsx", { storage: {} });
  await app.press("id:tab-accounts");
  await app.waitFor("Accounts");
  expect(app.texts()).toContain("Total Stock Market ETF");
  await app.press("id:tab-activity");
  await app.waitFor("Record a transaction");
  await app.press("id:tab-history");
  await app.waitFor("History");
  expect(app.texts()).toContain("Create the portfolio");
});

test("adds an account from the accounts screen", async () => {
  const app = await open("./App.tsx", { storage: {} });
  await app.press("id:tab-accounts");
  await app.scroll("id:accounts-scroll", 6000);
  await app.press("id:add-account");
  await app.type("id:account-name", "Travel fund");
  await app.press("id:create-account");
  await app.waitFor("Travel fund");
});

test("records a transaction into the Loro document", async () => {
  const app = await open("./App.tsx", { storage: {} });
  await app.press("id:tab-activity");
  await app.type("id:tx-symbol", "VTI");
  await app.type("id:tx-price", "270");
  await app.press("id:record-transaction");
  // The Activity list gains the new trade, and History gains its change.
  await app.press("id:tab-history");
  await app.waitFor("Record a buy");
});

test("previews and restores a version", async () => {
  const app = await open("./App.tsx", { storage: {} });
  await app.press("id:tab-accounts");
  await app.scroll("id:accounts-scroll", 6000);
  await app.press("id:add-account");
  await app.type("id:account-name", "Rainy day");
  await app.press("id:create-account");
  await app.waitFor("Rainy day");

  await app.press("id:tab-history");
  // The oldest version predates the account.
  await app.press("id:preview-1");
  await app.waitFor("Showing an earlier version");
  await app.press("id:back-to-latest");
  await app.waitFor("Showing an earlier version", { state: "gone" });

  // Restoring records a new change instead of rewriting history.
  await app.press("id:restore-1");
  await app.waitFor("text:/^Restore to /");
});
