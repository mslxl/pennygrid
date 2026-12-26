// The rates and prices an import converts with. The file has one side of an
// exchange, or a coin's value instead of its quantity; the day's rate gives
// the other. Only currency and coin codes ever leave the device.

import type { ImportPreview } from "wealth-native";
import { importSetRates } from "../data/state";
import { dollarHistory } from "../quotes/priceHistory";
import { marketRate, refreshLiveRates } from "../quotes/rates";

/** Looks up what the preview still lacks, except the codes already `tried`.
 * Returns the preview worked out again, or null when nothing was found. */
export async function loadImportRates(preview: ImportPreview, tried: Set<string>): Promise<ImportPreview | null> {
  const wanted = preview.missingRates.filter((need) => !tried.has(need.code));
  const found: Record<string, [string, number][]> = {};
  for (const { code, firstOn } of wanted) {
    tried.add(code);
    const history = await dollarHistory(code).catch(() => null);
    if (history && history.length > 0) {
      found[code] = history;
      continue;
    }
    // Without its past, a currency's rate of today is still close. A coin's is not.
    if (!code.startsWith("fiat:")) continue;
    await refreshLiveRates();
    const perDollar = marketRate(code.slice("fiat:".length));
    if (perDollar) found[code] = [[firstOn, 1 / perDollar]];
  }
  return Object.keys(found).length > 0 ? importSetRates(preview.batchId, found) : null;
}
