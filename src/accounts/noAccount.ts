// The account of entries that name none. The book keeps it for itself: it
// takes entries in every currency, and no list, balance or total shows it.

import { t } from "nsh/i18n";
import type { Account } from "wealth-native";
import { shown } from "../data/state";

export const NO_ACCOUNT = "acc-none";

/** An account's name, the built-in one's in the app's language. */
export function accountLabel(id: string, name: string): string {
  return id === NO_ACCOUNT ? t("accounts.none") : name;
}

/** It as a choice where an entry's account is picked. */
export function noAccount(): Account {
  const { baseCurrency, baseScale, currencies } = shown();
  return {
    id: NO_ACCOUNT,
    name: t("accounts.none"),
    kind: "none",
    subtype: "",
    taxTreatment: "",
    multiCurrency: true,
    currencies: [baseCurrency, ...currencies.map((item) => item.code).filter((code) => code !== baseCurrency)],
    settleMode: "spend",
    displayCurrency: "",
    displayCrypto: "",
    creditLimitMinor: 0,
    primaryCurrency: baseCurrency,
    primaryScale: baseScale,
    balances: [],
    groupId: "",
    institution: "",
    website: "",
    archived: false,
    hidden: true,
    outsideNetWorth: true,
    statementDay: 0,
    dueDay: 0,
    graceDays: 0,
    costBasis: "",
  };
}
