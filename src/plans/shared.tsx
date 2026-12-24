// What the kinds of plan have in common.

import { signal } from "nsh";
import { t } from "nsh/i18n";
import type { Plan } from "wealth-native";
import { shown } from "../data/state";

export const FREQUENCIES: { id: string; label: string }[] = [
  { id: "daily", label: "plans.frequency.daily" },
  { id: "weekly", label: "plans.frequency.weekly" },
  { id: "monthly", label: "plans.frequency.monthly" },
  { id: "yearly", label: "plans.frequency.yearly" },
];

export const message = signal<string | null>(null);

export function frequencyLabel(plan: Plan): string {
  const key = FREQUENCIES.find((item) => item.id === plan.frequency)?.label;
  const unit = key ? t(key) : plan.frequency;
  return plan.interval > 1
    ? t("plans.frequency.everyInterval", { interval: plan.interval, unit })
    : unit;
}

export function accounts() {
  return shown().accounts.filter((account) => !account.archived && account.id !== "acc-clearing");
}

export function cards() {
  return accounts().filter((account) => account.kind === "credit");
}

export function fundingAccounts() {
  return accounts().filter(
    (account) => !["credit", "loan", "saving"].includes(account.kind),
  );
}

export function parseBps(text: string, fallback: number): number {
  const value = Number.parseFloat(text);
  return Number.isFinite(value) ? Math.round(value * 100) : fallback;
}

export function ratePercent(bps: number): string {
  return (bps / 100).toFixed(2).replace(/\.00$/, "");
}
