// Syncs the open book's broker accounts without being asked, while the app is
// open. What is synced, how often and with which keys is `brokerSync.tsx`'s.

import { portfolio } from "../data/state";
import { ALPACA } from "./alpaca";
import { sessionOf } from "./brokerSync";
import { IBKR } from "./ibkr";

let running = false;

/** Syncs every account that is due, one after another. */
export async function syncBrokers(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const book = portfolio();
    for (const account of book.accounts) {
      const provider = [ALPACA, IBKR].find((item) => item.institution === account.institution);
      if (!provider || account.archived || account.kind !== "investment") continue;
      await sessionOf(provider, book.bookId, account.id).syncIfDue();
    }
  } finally {
    running = false;
  }
}
