// The risk lab: simulated outcomes of a retirement plan.

import { effect, signal, Text, token, View } from "nsh";
import { Area, Bar, Line, Plot, PlotAxis } from "nsh/base/plot";
import { t } from "nsh/i18n";
import { secureGet, secureSet } from "../settings/security";
import { Wealth } from "wealth-native";
import type { FirePlan, RiskLabReport } from "wealth-native";
import { money, shown } from "../data/state";
import { lt } from "../i18n/runtime";
import { Button, Card, Chip, Columns, SectionLabel } from "../ui/ui";
import { compactMoney, LegendChip, MarkerRule, tickIndices, TooltipCard } from "../ui/charts";
import { firePlanForSelectedGoal } from "./fire";
import { successTint } from "./goals";

type RiskMode = "return_spending" | "inflation_withdrawal";

const riskMode = signal<RiskMode>("return_spending");
const riskNonce = signal(0);
const riskReport = signal<RiskLabReport | null>(null);
const riskMessage = signal<string | null>(null);

function textHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function riskRequestJson(plan: FirePlan, nonce: number): string {
  return JSON.stringify({
    current_liquid_minor: plan.currentLiquidMinor,
    planned_monthly_minor: plan.plannedMonthlyMinor,
    current_age: plan.currentAge,
    retirement_age: plan.retirementAge,
    end_age: plan.endAge,
    retirement_spending_minor: plan.retirementSpendingMinor,
    expected_return_bps: plan.expectedReturnBps,
    volatility_bps: plan.volatilityBps,
    inflation_bps: plan.inflationBps,
    fee_bps: plan.feeBps,
    effective_tax_bps: plan.effectiveTaxBps,
    withdrawal_bps: plan.withdrawalBps,
    income_streams: plan.incomeStreams.map((stream) => ({
      annual_amount_minor: stream.annualAmountMinor,
      start_age: stream.startAge,
      end_age: stream.endAge,
      inflation_adjusted: stream.inflationAdjusted,
      taxable: stream.taxable,
    })),
    missing_fx: plan.missingFx,
    missing_prices: plan.missingPrices,
    nonce,
    sensitivity_mode: riskMode(),
  });
}

function riskCacheKey(): string {
  const plan = firePlanForSelectedGoal();
  if (plan === null) return "";
  return `risk-lab:${plan.goalId}:${textHash(riskRequestJson(plan, riskNonce()))}:${riskNonce()}`;
}

let riskLoadedKey = "";

function runRiskWith(nonce: number) {
  riskMessage.set(null);
  const plan = firePlanForSelectedGoal();
  if (plan === null) {
    riskMessage.set(t("plans.risk.needFirePlan"));
    return;
  }
  const request = riskRequestJson(plan, nonce);
  const key = `risk-lab:${plan.goalId}:${textHash(request)}:${nonce}`;
  try {
    const report = Wealth.riskLab(request);
    riskLoadedKey = key;
    riskReport.set(report);
    riskMessage.set(
      t("plans.risk.done", {
        paths: report.paths,
        elapsed: report.elapsedMs,
      }),
    );
    void secureSet(key, JSON.stringify(report));
  } catch (reason) {
    riskReport.set(null);
    riskMessage.set(String(reason).replace(/^Error: /, ""));
  }
}

function runRisk() {
  runRiskWith(riskNonce());
}

function rerunRisk() {
  const next = riskNonce() + 1;
  riskNonce.set(next);
  runRiskWith(next);
}

function RiskFanChart(props: { report: RiskLabReport }) {
  const hover = signal<number | null>(null);
  const rows = () => props.report.bands;
  const amount = (minor: number) => money(minor, shown().baseScale, shown().baseCurrency);
  const retirementIndex = () => rows().findIndex((band) => band.age === props.report.retirementAge);
  const top = () => Math.max(props.report.fiTargetMinor, ...rows().map((band) => band.p90));
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  return (
    <If when={rows().length >= 2}>
      <View class="gap-1">
        <Plot
          testID="risk-fan-chart"
          data={rows()}
          class="h-48 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.risk.label")}
          crossLineClass="w-px bg-border"
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={t("charts.risk.age", { age: hovered()?.age ?? 0 })}
              rows={[
                { label: "P90", value: amount(hovered()?.p90 ?? 0) },
                { label: "P75", value: amount(hovered()?.p75 ?? 0) },
                { label: t("charts.risk.median"), value: amount(hovered()?.p50 ?? 0), color: token("chart-1") },
                { label: "P25", value: amount(hovered()?.p25 ?? 0) },
                { label: "P10", value: amount(hovered()?.p10 ?? 0) },
              ]}
            />
          }
        >
          <Area y1="p90" y0="p10" curve="linear" class="fill-chart-1/12" hoverDotClass="hidden" />
          <Area y1="p75" y0="p25" curve="linear" class="fill-chart-1/25" hoverDotClass="hidden" />
          <Line
            y="p50"
            curve="linear"
            class="stroke-chart-1"
            style={{ strokeWidth: 2 }}
            hoverDotClass="h-2 w-2 rounded-full bg-chart-1 border border-card"
          />
          <Line
            y={() => props.report.fiTargetMinor}
            curve="linear"
            class="stroke-foreground/60"
            style={{ strokeDasharray: "6 4" }}
            hoverDotClass="hidden"
          />
          <If when={retirementIndex() >= 0}>
            <MarkerRule at={retirementIndex()} top={top()} />
          </If>
          <PlotAxis
            placement="left"
            ticks={4}
            format={(value) => compactMoney(value, shown().baseScale, shown().baseCurrency)}
            labelClass="pr-1.5 text-[10px] text-muted-foreground"
          />
          <PlotAxis
            placement="bottom"
            tickValues={tickIndices(rows().length, 5)}
            format={(value) => String(rows()[value]?.age ?? "")}
            labelClass="pt-1 text-[10px] text-muted-foreground"
          />
        </Plot>
        <View class="flex-row flex-wrap gap-3">
          <LegendChip color={token("chart-1")} label={t("charts.risk.median")} />
          <LegendChip color={token("chart-1")} label={t("charts.risk.band50")} dashed />
          <LegendChip color={token("foreground")} label={t("charts.risk.target")} dashed />
        </View>
      </View>
    </If>
  );
}

function RiskStressChart(props: { report: RiskLabReport }) {
  const rows = () => props.report.stress.map((item) => ({ ...item, outcome: item.success ? "survived" : "depleted" }));
  return (
    <If when={rows().length > 0}>
      <Plot
        testID="risk-stress-chart"
        data={rows()}
        interactive={false}
        yScale={{ type: "band", paddingInner: 0.3 }}
        colorScale={{ type: "ordinal", domain: ["survived", "depleted"], range: [token("up"), token("down")] }}
        class="h-36 ml-36 mr-14 text-muted-foreground"
        accessibilityLabel={t("charts.risk.stressLabel")}
      >
        <Bar
          value="terminalMinor"
          color="outcome"
          cornerRadii={2}
          label={(item) => compactMoney(item.terminalMinor, shown().baseScale, shown().baseCurrency)}
          labelClass="pl-1 text-[10px] text-muted-foreground"
        />
        <PlotAxis
          placement="left"
          format={(value) => lt(rows()[value]?.name ?? "")}
          labelClass="pr-1.5 text-[10px] text-muted-foreground"
        />
      </Plot>
    </If>
  );
}

/** The median portfolio when the crash comes right at retirement and when it
 * comes four years later. */
function SorrChart(props: { report: RiskLabReport }) {
  const hover = signal<number | null>(null);
  const rows = () => {
    // A report cached by an earlier version has no paths.
    const early = props.report.sorr.early.path ?? [];
    const late = props.report.sorr.late.path ?? [];
    return props.report.bands.slice(0, early.length).map((band, index) => ({
      age: band.age, early: early[index], late: late[index],
    }));
  };
  const amount = (minor: number) => money(minor, shown().baseScale, shown().baseCurrency);
  const hovered = () => rows()[hover() ?? -1] ?? null;
  const retirementIndex = () => rows().findIndex((row) => row.age === props.report.retirementAge);
  return (
    <If when={rows().length >= 2}>
      <View class="gap-1">
        <Plot
          testID="risk-sorr-chart"
          data={rows()}
          class="h-40 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("plans.risk.sorrTitle")}
          crossLineClass="w-px bg-border"
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={t("charts.risk.age", { age: hovered()?.age ?? 0 })}
              rows={[
                { label: t("plans.risk.sorrEarly"), value: amount(hovered()?.early ?? 0), color: token("chart-4") },
                { label: t("plans.risk.sorrLate"), value: amount(hovered()?.late ?? 0), color: token("chart-1") },
              ]}
            />
          }
        >
          <Line y="late" curve="linear" class="stroke-chart-1" style={{ strokeWidth: 2 }}
            hoverDotClass="h-2 w-2 rounded-full bg-chart-1 border border-card" />
          <Line y="early" curve="linear" class="stroke-chart-4" style={{ strokeWidth: 2 }}
            hoverDotClass="h-2 w-2 rounded-full bg-chart-4 border border-card" />
          <If when={retirementIndex() >= 0}>
            <MarkerRule at={retirementIndex()} top={Math.max(...rows().map((row) => Math.max(row.early, row.late)))} />
          </If>
          <PlotAxis placement="left" ticks={4}
            format={(value) => compactMoney(value, shown().baseScale, shown().baseCurrency)}
            labelClass="pr-1.5 text-[10px] text-muted-foreground" />
          <PlotAxis placement="bottom" tickValues={tickIndices(rows().length, 5)}
            format={(value) => String(rows()[value]?.age ?? "")}
            labelClass="pt-1 text-[10px] text-muted-foreground" />
        </Plot>
        <View class="flex-row flex-wrap gap-3">
          <LegendChip color={token("chart-4")} label={t("plans.risk.sorrEarly")} />
          <LegendChip color={token("chart-1")} label={t("plans.risk.sorrLate")} />
        </View>
      </View>
    </If>
  );
}

function riskBands(report: RiskLabReport) {
  return report.bands.filter(
    (band) =>
      band.age === report.retirementAge ||
      band.age === report.endAge ||
      band.age % 5 === 0,
  );
}

function signed(value: number): string {
  return `${value >= 0 ? "+" : ""}${value}`;
}

function RiskReportView(props: { report: RiskLabReport }) {
  const report = () => props.report;
  const amount = (value: number) => money(value, shown().baseScale, shown().baseCurrency);
  return (
    <View class="gap-2">
      <View class="gap-1 rounded-(--radius) bg-muted/40 p-3">
        <Text testID="risk-summary" class="text-sm text-foreground">
          {t("plans.risk.summary", {
            success: report().successPercent,
            paths: report().paths,
            median: amount(report().terminal.p50),
          })}
        </Text>
        <Text testID="risk-seed" class="text-xs text-muted-foreground">
          {t("plans.risk.seed", {
            seed: report().seed,
            hash: report().inputHash,
            elapsed: report().elapsedMs,
          })}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {`P10 ${amount(report().terminal.p10)} · P25 ${amount(report().terminal.p25)} · P50 ${amount(
            report().terminal.p50,
          )} · P75 ${amount(report().terminal.p75)} · P90 ${amount(report().terminal.p90)}`}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {t("plans.risk.lines", {
            age: report().retirementAge,
            target: amount(report().fiTargetMinor),
          })}
        </Text>
      </View>
      <RiskFanChart report={report()} />
      <Text class="text-xs text-muted-foreground">{t("plans.risk.bandsTitle")}</Text>
      <View class="gap-0.5">
        <Each of={riskBands(report())} key={(band) => band.age}>
          {(band) => (
            <Text testID={`risk-band-${band().age}`} class="text-xs text-foreground">
              {t("plans.risk.bandLine", {
                age: band().age,
                p10: amount(band().p10),
                median: amount(band().p50),
                p90: amount(band().p90),
                retired: band().retirement ? t("plans.risk.retiredSuffix") : "",
              })}
            </Text>
          )}
        </Each>
      </View>
      <Columns
        left={
          <>
            <Text class="text-xs text-muted-foreground">{t("plans.risk.stressTitle")}</Text>
            <RiskStressChart report={report()} />
            <View class="gap-0.5">
              <Each of={report().stress} key={(item) => item.id}>
                {(item) => (
                  <View
                    testID={`risk-stress-${item().id}`}
                    class="flex-row items-center justify-between gap-2"
                  >
                    <Text class="text-xs text-foreground">{lt(item().name)}</Text>
                    <Text class="text-xs text-muted-foreground">
                      {t("plans.risk.stressLine", {
                        status: item().success
                          ? t("plans.risk.survived")
                          : t("plans.risk.depleted", { age: item().depletionAge }),
                        amount: amount(item().terminalMinor),
                      })}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </>
        }
        right={
          <>
            <Text class="text-xs text-muted-foreground">{t("plans.risk.sorrTitle")}</Text>
            <SorrChart report={report()} />
            <View class="gap-0.5">
              <View testID="risk-sorr-early" class="flex-row items-center justify-between gap-2">
                <Text class="text-xs text-foreground">{t("plans.risk.sorrEarly")}</Text>
                <Text class="text-xs text-muted-foreground">
                  {t("plans.risk.sorrValue", {
                    success: report().sorr.early.successPercent,
                    median: amount(report().sorr.early.medianTerminalMinor),
                  })}
                </Text>
              </View>
              <View testID="risk-sorr-late" class="flex-row items-center justify-between gap-2">
                <Text class="text-xs text-foreground">{t("plans.risk.sorrLate")}</Text>
                <Text class="text-xs text-muted-foreground">
                  {t("plans.risk.sorrValue", {
                    success: report().sorr.late.successPercent,
                    median: amount(report().sorr.late.medianTerminalMinor),
                  })}
                </Text>
              </View>
              <Text testID="risk-sorr-delta" class="text-xs text-muted-foreground">
                {t("plans.risk.sorrDelta", {
                  delta: signed(report().sorr.deltaSuccess),
                  median: amount(report().sorr.deltaMedianMinor),
                })}
              </Text>
            </View>
          </>
        }
      />
      <Text class="text-xs text-muted-foreground">
        {report().sensitivity.mode === "return_spending"
          ? t("plans.risk.sensitivityMode.return")
          : t("plans.risk.sensitivityMode.inflation")}
      </Text>
      <View class="flex-row gap-2">
        <Text class="w-16 text-xs text-muted-foreground" />
        <Each of={report().sensitivity.columnLabels} key={(label) => label}>
          {(label) => (
            <Text class="flex-1 text-center text-xs text-muted-foreground">{label()}</Text>
          )}
        </Each>
      </View>
      <View class="gap-0.5">
        <Each of={report().sensitivity.rows} key={(row) => row.index}>
          {(row) => (
            <View testID={`risk-row-${row().index}`} class="flex-row items-center gap-2">
              <Text class="w-16 text-xs text-muted-foreground">{row().label}</Text>
              <Each of={row().cells} key={(cell) => cell.column}>
                {(cell) => (
                  <Text
                    testID={`risk-cell-${row().index}-${cell().column}`}
                    class="flex-1 rounded-sm py-1 text-center text-xs"
                    style={{
                      backgroundColor: successTint(cell().successPercent),
                      borderWidth: cell().baseline ? 1 : 0,
                      borderColor: token("foreground"),
                    }}
                    classList={{
                      "text-foreground": cell().baseline,
                      "text-muted-foreground": !cell().baseline,
                    }}
                  >
                    {`${cell().successPercent}%`}
                  </Text>
                )}
              </Each>
            </View>
          )}
        </Each>
      </View>
      <If when={report().warnings.length > 0}>
        <View testID="risk-warnings" class="gap-0.5">
          <Each of={report().warnings} key={(line) => line}>
            {(line) => <Text class="text-xs text-down">{lt(line())}</Text>}
          </Each>
        </View>
      </If>
    </View>
  );
}

export function RiskLabSection() {
  const plan = () => firePlanForSelectedGoal();
  effect(() => {
    const key = riskCacheKey();
    if (key === "" || key === riskLoadedKey) return;
    riskLoadedKey = key;
    riskReport.set(null);
    riskMessage.set(null);
    void secureGet(key)
      .then((raw) => {
        if (raw === null || riskCacheKey() !== key) return;
        try {
          const parsed = JSON.parse(raw) as RiskLabReport;
          if (parsed && parsed.inputHash) {
            riskReport.set(parsed);
            riskMessage.set(t("plans.risk.cacheRestored"));
          }
        } catch {
          // A corrupt cache entry is ignored; the next run rewrites it.
        }
      })
      .catch(() => {});
  });
  return (
    <Card testID="risk-card" class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <SectionLabel>Risk Lab</SectionLabel>
        <View class="flex-row gap-1.5">
          <Chip
            label={t("plans.risk.mode.return")}
            selected={riskMode() === "return_spending"}
            testID="risk-mode-return"
            onPress={() => riskMode.set("return_spending")}
          />
          <Chip
            label={t("plans.risk.mode.inflation")}
            selected={riskMode() === "inflation_withdrawal"}
            testID="risk-mode-inflation"
            onPress={() => riskMode.set("inflation_withdrawal")}
          />
        </View>
      </View>
      <If
        when={plan() !== null}
        else={
          <Text class="text-sm text-muted-foreground">
            {t("plans.risk.empty")}
          </Text>
        }
      >
        <View class="flex-row flex-wrap gap-2">
          <Button label={t("plans.risk.run")} testID="risk-run" onPress={runRisk} />
          <Button
            label={t("plans.risk.rerun")}
            variant="ghost"
            testID="risk-rerun"
            onPress={rerunRisk}
          />
        </View>
        <If when={riskMessage() !== null}>
          <Text testID="risk-message" class="text-sm text-muted-foreground">
            {riskMessage() ?? ""}
          </Text>
        </If>
        <If when={riskReport() !== null}>
          <RiskReportView report={riskReport() as RiskLabReport} />
        </If>
      </If>
    </Card>
  );
}
