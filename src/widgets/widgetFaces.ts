// What each widget says, ready to draw. The app writes these localized faces
// into the sealed snapshot; the in-app preview, the Android widgets and the
// WidgetKit extension only lay them out, so no renderer repeats the wording,
// the arithmetic or the choice of what a hidden widget may still show.
//
// A widget can stay on screen for days without the app running, so a face
// names calendar days ("12-28") and never a count that goes stale ("3 days").

import { t } from "nsh/i18n";
import { lt } from "../i18n/runtime";
import { money } from "../data/state";
import type { WidgetId, WidgetSnapshot } from "./widgets";

export type WidgetChart = "none" | "bars" | "heatmap" | "progress";

export interface WidgetFace {
  widgetId: WidgetId;
  /** The budget, card, portfolio or goal id, or the day/month count; "" when
   * the widget covers the whole book. */
  scopeId: string;
  /** Names the scope where the user picks one. */
  scopeName: string;
  title: string;
  headline: string;
  detail: string;
  /** What shows instead while amounts are hidden. */
  hiddenHeadline: string;
  hiddenDetail: string;
  chart: WidgetChart;
  /** 0–100. A progress chart has one value, which may pass 100. */
  values: number[];
  /** Colors the progress as a warning: a budget is used up. A goal past 100
   * is good news. */
  alert: boolean;
  /** Where a tap goes; "" just opens the app. */
  link: string;
}

export const RECENT_DAYS = [7, 15, 30];
export const HEATMAP_MONTHS = [3, 6, 12];
const HIDDEN = "••••";

function percentages(values: number[]): number[] {
  const max = Math.max(1, ...values.map(Math.abs));
  return values.map((value) => Math.round((Math.abs(value) / max) * 100));
}

/** `12-28` out of `2026-12-28`. */
function monthDay(day: string): string {
  return day.slice(5);
}

export function buildWidgetFaces(data: Omit<WidgetSnapshot, "faces">, day: string): WidgetFace[] {
  const { netWorth, month } = data;
  const inMonth = (minor: number) => money(minor, month.scale, month.currency);
  const change = netWorth.monthDeltaPct === null ? "—" : `${(netWorth.monthDeltaPct * 100).toFixed(1)}%`;
  const networthDetail = t("widgets.preview.networth.change", { change });

  return [
    {
      widgetId: "widget.networth",
      scopeId: "",
      scopeName: "",
      title: t("widgets.catalog.networth.name"),
      headline: money(netWorth.totalMinor, netWorth.scale, netWorth.currency),
      detail: networthDetail,
      hiddenHeadline: HIDDEN,
      hiddenDetail: networthDetail,
      chart: "bars",
      // Every third day of the 90 keeps the bars legible at phone sizes.
      values: percentages(netWorth.sparkline.filter((_, index, all) => (all.length - 1 - index) % 3 === 0)),
      alert: false,
      link: "",
    },
    {
      widgetId: "widget.daily",
      scopeId: "",
      scopeName: "",
      title: t("widgets.catalog.daily.name"),
      headline: money(data.today.expenseMinor, data.today.scale, data.today.currency),
      detail: t("widgets.preview.daily.detail", {
        day: monthDay(day),
        expense: inMonth(month.expenseMinor),
        income: inMonth(month.incomeMinor),
      }),
      hiddenHeadline: HIDDEN,
      hiddenDetail: t("widgets.preview.daily.hidden", { day: monthDay(day) }),
      chart: "none",
      values: [],
      alert: false,
      link: "pennygrid://search",
    },
    {
      widgetId: "widget.month",
      scopeId: "",
      scopeName: "",
      title: t("widgets.catalog.month.name"),
      headline: inMonth(month.balanceMinor),
      detail: t("widgets.preview.month.detail", {
        month: month.key,
        income: inMonth(month.incomeMinor),
        expense: inMonth(month.expenseMinor),
      }),
      hiddenHeadline: HIDDEN,
      hiddenDetail: t("widgets.preview.month.hidden", { month: month.key }),
      chart: "none",
      values: [],
      alert: false,
      link: "pennygrid://search",
    },
    ...data.budgets.map((budget): WidgetFace => {
      const until = t("widgets.preview.budget.until", { day: monthDay(budget.periodEnd) });
      return {
        widgetId: "widget.budget",
        scopeId: budget.id,
        scopeName: budget.name,
        title: budget.name,
        headline: `${budget.usedPercent}%`,
        detail: t("widgets.preview.budget.detail", {
          used: money(budget.actualMinor, budget.scale, budget.currency),
          limit: money(budget.budgetMinor, budget.scale, budget.currency),
          until,
        }),
        hiddenHeadline: `${budget.usedPercent}%`,
        hiddenDetail: until,
        chart: "progress",
        values: [budget.usedPercent],
        alert: budget.usedPercent >= 100,
        link: `pennygrid://budget/${encodeURIComponent(budget.id)}`,
      };
    }),
    ...HEATMAP_MONTHS.map((months): WidgetFace => {
      const label = t("widgets.preview.heatmap.detail", { months });
      const days = data.heatmap.slice(-(months * 31)).map((row) => row.expenseMinor);
      return {
        widgetId: "widget.heatmap",
        scopeId: String(months),
        scopeName: t("widgets.scope.months", { count: months }),
        title: t("widgets.catalog.heatmap.name"),
        headline: "",
        detail: label,
        hiddenHeadline: "",
        hiddenDetail: label,
        chart: "heatmap",
        values: percentages(days),
        alert: false,
        link: "pennygrid://search",
      };
    }),
    ...RECENT_DAYS.map((count): WidgetFace => {
      const rows = data.recentDays.slice(-count).map((row) => row.expenseMinor);
      const detail = t("widgets.preview.recent.detail", { days: count, day: monthDay(day) });
      return {
        widgetId: "widget.recent",
        scopeId: String(count),
        scopeName: t("widgets.scope.days", { count }),
        title: t("widgets.preview.recent.title", { days: count }),
        headline: inMonth(rows.reduce((sum, minor) => sum + minor, 0)),
        detail,
        hiddenHeadline: HIDDEN,
        hiddenDetail: detail,
        chart: "bars",
        values: percentages(rows),
        alert: false,
        link: "pennygrid://search",
      };
    }),
    {
      widgetId: "widget.monthbars",
      scopeId: "",
      scopeName: "",
      title: t("widgets.catalog.monthbars.name"),
      headline: inMonth(month.expenseMinor),
      detail: t("widgets.preview.monthbars.title", { month: month.key }),
      hiddenHeadline: HIDDEN,
      hiddenDetail: t("widgets.preview.monthbars.title", { month: month.key }),
      chart: "bars",
      values: percentages(data.monthDaily.map((row) => row.expenseMinor)),
      alert: false,
      link: "pennygrid://search",
    },
    ...data.cards.map((card): WidgetFace => {
      const headline = t("widgets.preview.card.due", { day: monthDay(card.dueOn) });
      const status = lt(card.status);
      return {
        widgetId: "widget.card",
        scopeId: card.accountId,
        scopeName: card.name,
        title: card.name,
        headline,
        detail: t("widgets.preview.card.detail", {
          status,
          amount: money(card.remainingMinor, card.scale, card.currency),
          date: card.graceUntil,
        }),
        hiddenHeadline: headline,
        hiddenDetail: t("widgets.preview.card.hidden", { status, date: card.graceUntil }),
        chart: "none",
        values: [],
        alert: false,
        link: `pennygrid://card/${encodeURIComponent(card.accountId)}`,
      };
    }),
    ...data.portfolios.map((portfolio): WidgetFace => {
      const holdings = portfolio.top.map((holding) => holding.ticker).join(" / ") || t("widgets.preview.noHoldings");
      const hiddenDetail = t("widgets.preview.invest.hidden", { holdings, date: data.priceAsOf || "—" });
      return {
        widgetId: "widget.invest",
        scopeId: portfolio.accountId,
        scopeName: portfolio.name,
        title: portfolio.name,
        headline: money(portfolio.marketValueMinor, portfolio.scale, portfolio.currency),
        detail: t("widgets.preview.invest.detail", {
          amount: money(portfolio.unrealizedMinor, portfolio.scale, portfolio.currency),
          rest: hiddenDetail,
        }),
        hiddenHeadline: HIDDEN,
        hiddenDetail,
        chart: "none",
        values: [],
        alert: false,
        link: `pennygrid://portfolio/${encodeURIComponent(portfolio.accountId)}`,
      };
    }),
    ...data.goals.map((goal): WidgetFace => {
      const months = t("widgets.preview.goal.months", { months: goal.monthsLeft });
      return {
        widgetId: "widget.goal",
        scopeId: goal.id,
        scopeName: goal.name,
        title: goal.name,
        headline: `${goal.progressPercent}%`,
        detail: t("widgets.preview.goal.detail", {
          current: money(goal.currentMinor, goal.scale, goal.currency),
          target: money(goal.targetMinor, goal.scale, goal.currency),
          months,
        }),
        hiddenHeadline: `${goal.progressPercent}%`,
        hiddenDetail: months,
        chart: "progress",
        values: [goal.progressPercent],
        alert: false,
        link: `pennygrid://goal/${encodeURIComponent(goal.id)}`,
      };
    }),
  ];
}
