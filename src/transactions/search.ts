// Filtering for the ledger list. It runs over the snapshot already in memory:
// no index to keep in sync, and every filter combines with the others.

import type { Transaction } from "wealth-native";
import { shown } from "../data/state";
import { accountLabel } from "../accounts/noAccount";
import { categoryPath } from "../ui/pickers";
import { awaitsReimbursement } from "./reimburse";

export interface TransactionFilter {
  /** Case-insensitive text over description, payee, event, account, category, date and amount. */
  query: string;
  /** `all` or one transaction primitive. */
  kind: string;
  /** An account id on either leg, or empty for all. */
  accountId: string;
  /** A category id, or empty for all. */
  categoryId: string;
  /** A payee's name, or empty for all. */
  payee: string;
  /** An event id, or empty for all. */
  eventId: string;
  /** Only expenses waiting for reimbursement. */
  awaiting: boolean;
  /** Leaves out deleted entries. */
  hideDeleted: boolean;
  /** Inclusive first day, `YYYY-MM-DD`, or empty. */
  from: string;
  /** Inclusive last day, `YYYY-MM-DD`, or empty. */
  to: string;
  /** Smallest absolute amount in display units, or null. */
  minAmount: number | null;
  /** Largest absolute amount in display units, or null. */
  maxAmount: number | null;
}

export const EMPTY_FILTER: TransactionFilter = {
  query: "",
  kind: "all",
  accountId: "",
  categoryId: "",
  payee: "",
  eventId: "",
  awaiting: false,
  hideDeleted: false,
  from: "",
  to: "",
  minAmount: null,
  maxAmount: null,
};

/** Whether an entry was deleted, or is the reversal that deleted one. Both stay
 * in the ledger and cancel out; lists leave them out unless asked. */
export function isDeleted(transaction: Transaction): boolean {
  return transaction.reversedBy !== "" || transaction.reverses !== "";
}

/** The entries of the open book that were not deleted, newest first. */
export function keptTransactions(): Transaction[] {
  return shown().transactions.filter((transaction) => !isDeleted(transaction));
}

export function eventName(id: string): string {
  return id ? shown().events.find((event) => event.id === id)?.name ?? "" : "";
}

function amountOf(transaction: Transaction): number {
  return transaction.amountMinor / 10 ** transaction.scale;
}

/** Whether one row matches every active filter. */
export function matchesFilter(transaction: Transaction, filter: TransactionFilter): boolean {
  if (filter.hideDeleted && isDeleted(transaction)) return false;
  if (filter.kind !== "all" && transaction.primitive !== filter.kind) return false;
  if (
    filter.accountId &&
    transaction.accountId !== filter.accountId &&
    transaction.toAccountId !== filter.accountId
  ) {
    return false;
  }
  // A top-level category also matches its subcategories.
  if (
    filter.categoryId &&
    transaction.categoryId !== filter.categoryId &&
    shown().categories.find((category) => category.id === transaction.categoryId)?.parentId !== filter.categoryId
  ) {
    return false;
  }
  if (filter.payee && transaction.payee !== filter.payee) return false;
  if (filter.eventId && transaction.eventId !== filter.eventId) return false;
  if (filter.awaiting && !awaitsReimbursement(transaction)) return false;
  if (filter.from && transaction.occurredOn < filter.from) return false;
  if (filter.to && transaction.occurredOn > filter.to) return false;
  const amount = amountOf(transaction);
  if (filter.minAmount !== null && amount < filter.minAmount) return false;
  if (filter.maxAmount !== null && amount > filter.maxAmount) return false;
  const query = filter.query.trim().toLocaleLowerCase("zh-CN");
  if (!query) return true;
  const haystack = [
    transaction.description,
    transaction.payee,
    eventName(transaction.eventId),
    accountLabel(transaction.accountId, transaction.accountName),
    accountLabel(transaction.toAccountId, transaction.toAccountName),
    transaction.categoryName,
    categoryPath(transaction.categoryId),
    transaction.occurredOn,
    transaction.currency,
    String(amount),
  ]
    .join("\n")
    .toLocaleLowerCase("zh-CN");
  return haystack.includes(query);
}

/** Rows that match, newest first, preserving the snapshot's order. */
export function filterTransactions(
  rows: Transaction[],
  filter: TransactionFilter,
): Transaction[] {
  return rows.filter((transaction) => matchesFilter(transaction, filter));
}
