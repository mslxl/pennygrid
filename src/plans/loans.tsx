// Loans: the form, the schedule, rate changes and early settlement.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Area, Line, Plot, PlotAxis } from "nsh/base/plot";
import { t } from "nsh/i18n";
import type { Plan } from "wealth-native";
import {
  apply,
  canWrite,
  catchUpPlans,
  money,
  nextCommandId,
  parseMinor,
  shown,
  today,
  validDate,
} from "../data/state";
import { Button, Card, Chip, SectionLabel } from "../ui/ui";
import { compactMoney, dayLabel, tickIndices, TooltipCard } from "../ui/charts";
import { CategoryPicker } from "../ui/pickers";
import { accounts, fundingAccounts, ratePercent } from "./shared";

const loanName = signal("");
const loanAccountId = signal("");
const loanFromId = signal("");
const loanCategoryId = signal("");
const loanPrincipal = signal("");
const loanRate = signal("4.9");
const loanPeriods = signal("12");
const loanMethod = signal<"annuity" | "equal_principal">("annuity");
const loanStart = signal(today());
const loanMessage = signal<string | null>(null);
export const reviseRate = signal("4.9");
export const reviseFrom = signal("1");
export const settleOn = signal(today());

function loanAccounts() {
  return accounts().filter((account) => account.kind === "loan");
}

export function loanMethodLabel(method: string): string {
  return method === "equal_principal"
    ? t("plans.loan.method.equalPrincipal")
    : t("plans.loan.method.annuity");
}

export function loanRateLabel(plan: Plan): string {
  const revision = plan.rateRevisions[plan.rateRevisions.length - 1];
  return ratePercent(revision?.annualRateBps ?? plan.annualRateBps);
}

export function nextLoanPayment(plan: Plan): string {
  const row =
    plan.loanSchedule.find((payment) => payment.status !== "posted") ??
    plan.loanSchedule[plan.loanSchedule.length - 1];
  if (!row) return "";
  return t("plans.loan.nextPayment", {
    date: row.scheduledOn,
    payment: money(row.paymentMinor, plan.scale, plan.currency),
    principal: money(row.principalMinor, plan.scale, plan.currency),
    interest: money(row.interestMinor, plan.scale, plan.currency),
    balance: money(row.balanceMinor, plan.scale, plan.currency),
    rate: ratePercent(row.annualRateBps),
  });
}

function createLoan() {
  loanMessage.set(null);
  if (!canWrite()) {
    loanMessage.set(t("plans.loan.error.readOnly"));
    return;
  }
  const loan = loanAccounts().find((account) => account.id === loanAccountId()) ?? loanAccounts()[0];
  if (!loan) {
    loanMessage.set(t("plans.loan.error.account"));
    return;
  }
  const from = fundingAccounts().find((account) => account.id === loanFromId()) ?? fundingAccounts()[0];
  if (!from) {
    loanMessage.set(t("plans.loan.error.from"));
    return;
  }
  const principal = parseMinor(loanPrincipal(), loan.primaryScale);
  if (principal === null || principal <= 0) {
    loanMessage.set(t("plans.error.principalPositive"));
    return;
  }
  const percent = Number.parseFloat(loanRate());
  if (!Number.isFinite(percent) || percent < 0 || percent > 1000) {
    loanMessage.set(t("plans.error.rateRange"));
    return;
  }
  const periods = Number.parseInt(loanPeriods(), 10);
  if (!Number.isInteger(periods) || periods < 1 || periods > 600) {
    loanMessage.set(t("plans.loan.error.periods"));
    return;
  }
  if (!validDate(loanStart())) {
    loanMessage.set(t("plans.error.firstPeriodDate"));
    return;
  }
  const category =
    shown().categories.find((item) => item.id === loanCategoryId() && item.kind === "expense") ??
    shown().categories.find((item) => item.kind === "expense");
  if (!category) {
    loanMessage.set(t("plans.error.noExpenseCategories"));
    return;
  }
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "create_loan",
        name: loanName().trim() || t("plans.loan.defaultName"),
        account_id: loan.id,
        from_account_id: from.id,
        category_id: category.id,
        principal_minor: principal,
        currency: loan.primaryCurrency,
        annual_rate_bps: Math.round(percent * 100),
        periods,
        method: loanMethod(),
        start_on: loanStart().trim(),
        auto_post: true,
      },
    }),
  );
  if (!ok) {
    loanMessage.set(t("plans.loan.error.save"));
    return;
  }
  loanName.set("");
  loanPrincipal.set("");
  loanMessage.set(catchUpPlans() ?? t("plans.loan.created"));
}

export function reviseLoan(plan: Plan) {
  const percent = Number.parseFloat(reviseRate());
  const fromPeriod = Number.parseInt(reviseFrom(), 10);
  if (!Number.isFinite(percent) || percent < 0 || percent > 1000) {
    loanMessage.set(t("plans.error.rateRange"));
    return;
  }
  if (!Number.isInteger(fromPeriod) || fromPeriod < 1 || fromPeriod > plan.periods) {
    loanMessage.set(t("plans.loan.error.revisePeriod", { periods: plan.periods }));
    return;
  }
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "revise_loan_rate",
        plan_id: plan.id,
        from_period: fromPeriod,
        annual_rate_bps: Math.round(percent * 100),
      },
    }),
  );
  loanMessage.set(ok ? t("plans.loan.rateRevised") : t("plans.loan.rateReviseFailed"));
}

export function settleLoan(plan: Plan) {
  if (!validDate(settleOn())) {
    loanMessage.set(t("plans.loan.error.settleDate"));
    return;
  }
  const ok = apply(
    JSON.stringify({
      command_id: nextCommandId(),
      book_id: shown().bookId,
      device_id: shown().deviceId,
      acl_rev: shown().acl.rev,
      issued_at: new Date().toISOString(),
      payload: {
        type: "settle_loan",
        plan_id: plan.id,
        occurred_on: settleOn().trim(),
      },
    }),
  );
  loanMessage.set(ok ? t("plans.loan.settled") : t("plans.loan.settleFailed"));
}

export function LoanForm() {
  const categories = () => shown().categories.filter((item) => item.kind === "expense");
  return (
    <Card testID="loan-form" class="gap-3">
      <SectionLabel>{t("plans.loan.title")}</SectionLabel>
      <Input
        testID="loan-name"
        value={loanName()}
        placeholder={t("plans.loan.namePlaceholder")}
        onChange={(event) => loanName.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Text class="text-xs text-muted-foreground">{t("plans.loan.label.account")}</Text>
      <If
        when={loanAccounts().length > 0}
        else={<Text class="text-xs text-down">{t("plans.loan.empty.account")}</Text>}
      >
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={loanAccounts()} key={(account) => account.id}>
            {(account) => (
              <Chip
                label={account().name}
                selected={(loanAccountId() || loanAccounts()[0]?.id) === account().id}
                testID={`loan-account-${account().id}`}
                onPress={() => loanAccountId.set(account().id)}
              />
            )}
          </Each>
        </View>
      </If>
      <Text class="text-xs text-muted-foreground">{t("plans.installment.label.repayFrom")}</Text>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={fundingAccounts()} key={(account) => account.id}>
          {(account) => (
            <Chip
              label={account().name}
              selected={(loanFromId() || fundingAccounts()[0]?.id) === account().id}
              testID={`loan-from-${account().id}`}
              onPress={() => loanFromId.set(account().id)}
            />
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">{t("plans.loan.label.interestCategory")}</Text>
      <CategoryPicker
        testID="loan-category"
        categories={categories()}
        selected={loanCategoryId() || categories()[0]?.id || ""}
        onPick={(id) => loanCategoryId.set(id)}
      />
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="loan-principal"
          value={loanPrincipal()}
          placeholder={t("plans.placeholder.principal")}
          keyboardType="decimal-pad"
          onChange={(event) => loanPrincipal.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="loan-rate"
          value={loanRate()}
          placeholder={t("plans.loan.ratePlaceholder")}
          keyboardType="decimal-pad"
          onChange={(event) => loanRate.set(event.value)}
          class="w-24 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="loan-periods"
          value={loanPeriods()}
          placeholder={t("plans.placeholder.periods")}
          keyboardType="number-pad"
          onChange={(event) => loanPeriods.set(event.value)}
          class="w-16 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label={t("plans.loan.method.annuity")}
          selected={loanMethod() === "annuity"}
          testID="loan-method-annuity"
          onPress={() => loanMethod.set("annuity")}
        />
        <Chip
          label={t("plans.loan.method.equalPrincipal")}
          selected={loanMethod() === "equal_principal"}
          testID="loan-method-equal"
          onPress={() => loanMethod.set("equal_principal")}
        />
      </View>
      <Input
        testID="loan-start"
        value={loanStart()}
        placeholder={t("plans.placeholder.startDate")}
        onChange={(event) => loanStart.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Button
        label={t("plans.loan.save")}
        testID="loan-save"
        disabled={!canWrite() || loanAccounts().length === 0}
        onPress={createLoan}
      />
      <If when={loanMessage() !== null}>
        <Text testID="loan-message" class="text-sm text-muted-foreground">
          {loanMessage() ?? ""}
        </Text>
      </If>
    </Card>
  );
}

interface LoanRow {
  day: string;
  balance: number;
  posted: number;
  planned: number;
}

/** Paid periods solid, scheduled ones dashed; the last paid period starts
 * the dashed line so the two meet. */
function loanRows(plan: Plan): LoanRow[] {
  const schedule = plan.loanSchedule;
  const lastPosted = schedule.map((payment) => payment.status).lastIndexOf("posted");
  return schedule.map((payment, index) => ({
    day: payment.scheduledOn,
    balance: payment.balanceMinor,
    posted: index <= lastPosted ? payment.balanceMinor : Number.NaN,
    planned: index >= lastPosted ? payment.balanceMinor : Number.NaN,
  }));
}

export function LoanChart(props: { plan: Plan }) {
  const hover = signal<number | null>(null);
  const rows = () => loanRows(props.plan);
  const amount = (minor: number) => money(minor, props.plan.scale, props.plan.currency);
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  const ticks = () => tickIndices(rows().length);
  const first = () => rows()[0]?.day ?? "";
  const last = () => rows()[rows().length - 1]?.day ?? "";
  return (
    <If when={rows().length >= 2}>
      <Plot
        testID={`loan-chart-${props.plan.id}`}
        data={rows()}
        y="balance"
        class="h-28 mb-6 ml-11 text-muted-foreground"
        accessibilityLabel={t("charts.loan.label")}
        crossLineClass="w-px bg-border"
        onHoverChange={(event) => hover.set(event.index)}
        tooltipContent={
          <TooltipCard
            title={hovered()?.day ?? ""}
            rows={[
              {
                label: Number.isNaN(hovered()?.posted ?? Number.NaN) ? t("charts.loan.planned") : t("charts.loan.posted"),
                value: amount(hovered()?.balance ?? 0),
              },
            ]}
          />
        }
      >
        <Area
          y1="posted"
          y0={0}
          curve="linear"
          class="stroke-chart-4"
          style={{ strokeWidth: 2 }}
          backgroundClass="bg-linear-to-b from-chart-4/25 to-chart-4/0"
          hoverDotClass="h-2 w-2 rounded-full bg-chart-4 border border-card"
        />
        <Line
          y="planned"
          curve="linear"
          class="stroke-chart-4/60"
          style={{ strokeWidth: 1.5, strokeDasharray: "4 4" }}
          hoverDotClass="h-2 w-2 rounded-full bg-chart-4 border border-card"
        />
        <PlotAxis
          placement="left"
          ticks={3}
          format={(value) => compactMoney(value, props.plan.scale, props.plan.currency)}
          labelClass="pr-1.5 text-[10px] text-muted-foreground"
        />
        <PlotAxis
          placement="bottom"
          tickValues={ticks()}
          format={(value) => dayLabel(rows()[value]?.day ?? "", first(), last())}
          labelClass="pt-1 text-[10px] text-muted-foreground"
        />
      </Plot>
    </If>
  );
}
