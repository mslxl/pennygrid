// Perpetual futures are on credit in the ledger; the charts must not take that
// credit for coins sold or money owed.

import { expect, test } from "nsh/test";
import type { Snapshot } from "wealth-native";
import { allowedAssetTypes, defaultAccountCurrency } from "./src/accounts/institutions";
import { allocationReport, exposureBy, investmentExposure, investmentSummary } from "./src/analytics/reports";

/** An account worth 5,000 in all, its contract worth `perp`. */
function book(perp: number, dollarsAs: "coin" | "cash"): Snapshot {
  const holding = (instrumentType: string, ticker: string, marketValueBaseMinor: number) => ({
    accountId: "acc", instrumentId: ticker, ticker, instrumentType, currency: "USD", marketValueBaseMinor,
  });
  const dollars = 5_000 - perp;
  const holdings = [holding("perp", "BTC-PERP", perp), ...(dollarsAs === "coin" ? [holding("crypto", "USDC", dollars)] : [])];
  return {
    baseCurrency: "USD", baseScale: 0, fxRates: [], allocationTargets: { dimension: "type", targets: [], toleranceBps: 0 },
    accounts: [{ id: "acc", name: "Venue", kind: "investment", balances: dollarsAs === "cash" ? [{ currency: "USD", amountMinor: dollars }] : [] }],
    instruments: holdings.map((item) => ({ id: item.ticker, ticker: item.ticker, instrumentType: item.instrumentType, sector: "", region: "", mic: "", currency: "USD" })),
    holdings,
  } as unknown as Snapshot;
}

test("shows a perpetual future at its size and the margin that is there", () => {
  for (const perp of [20_000, -20_000]) {
    for (const as of ["coin", "cash"] as const) {
      const snapshot = book(perp, as);
      const margin = as === "coin" ? "crypto" : "__cash";
      const groups = (lens: "type" | "region") => Object.fromEntries(exposureBy(snapshot, lens).map(({ id, minor }) => [id, minor]));
      expect(groups("type")).toEqual({ perp: 20_000, [margin]: 5_000 });
      expect(groups("region")).toEqual({ perp: 20_000, [margin]: 5_000 });
      const exposure = investmentExposure(snapshot);
      expect([exposure.grossMinor, exposure.netMinor, exposure.topOneMinor]).toEqual([25_000, 5_000, 20_000]);
      const allocation = allocationReport(snapshot, "type");
      expect(allocation.totalMinor).toBe(5_000);
      expect(allocation.rows.map(({ id, weight }) => [id, weight])).toEqual([[as === "coin" ? "crypto" : "cash", 1]]);
    }
  }
});

test("offers perpetual futures where they are traded", () => {
  expect(allowedAssetTypes("crypto", "Hyperliquid")).toEqual(["crypto", "perp"]);
  expect(allowedAssetTypes("crypto", "Binance")).toEqual(["crypto"]);
  expect(allowedAssetTypes("futures", "AX Exchange")).toEqual(["perp"]);
  expect(defaultAccountCurrency("futures", "AX Exchange", "CNY")).toEqual({ primary: "USD" });
  expect(defaultAccountCurrency("crypto", "Hyperliquid", "CNY")).toEqual({ primary: "CNY" });
});

test("asks for no exchange rate where there is no money", () => {
  const snapshot = book(0, "cash");
  const balances = (amountMinor: number) => [{ currency: "GBP", amountMinor }] as Snapshot["accounts"][number]["balances"];
  snapshot.accounts[0].balances = balances(0);
  expect(investmentSummary(snapshot).missingFx).toBe(false);
  snapshot.accounts[0].balances = balances(1);
  expect(investmentSummary(snapshot).missingFx).toBe(true);
});
