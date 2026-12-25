// How an account performed.

import { signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import type { Account, AccountPerformance } from "wealth-native";
import { ReturnChart } from "../ui/charts";
import { apply, money, nextCommandId, shown } from "../data/state";
import { Card } from "../ui/ui";

/** Formats a return ratio as a percentage without inventing precision. */
function percent(value: number): string {
  if (!Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 10) return `${(value * 100).toFixed(0)}%`;
  return `${(value * 100).toFixed(2)}%`;
}

function Label(props: { children: string }) {
  return <Text class="text-xs font-medium tracking-wider text-muted-foreground">{props.children}</Text>;
}

function Stat(props: { label: string; value: string; accent?: string; testID?: string }) {
  return (
    <View class="flex-1 gap-1.5">
      <Label>{props.label}</Label>
      <Text
        testID={props.testID}
        class="text-2xl font-semibold text-foreground"
        style={{ color: props.accent }}
      >
        {props.value}
      </Text>
    </View>
  );
}

export function PerformanceCard(props: { account: Account }) {
  const perf = () =>
    shown().performance.find((row) => row.accountId === props.account.id) ?? null;
  const benchmarkMessage = signal<string | null>(null);
  const metric = (pick: (row: AccountPerformance) => number) => {
    const row = perf();
    return row === null ? "—" : percent(pick(row));
  };
  const amount = (pick: (row: AccountPerformance) => number) => {
    const row = perf();
    return row === null ? "—" : money(pick(row), row.scale, row.currency);
  };
  const setBenchmark = (instrumentId: string) => {
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: { type: "set_benchmark", instrument_id: instrumentId },
      }),
    );
    benchmarkMessage.set(ok ? null : t("overview.performance.error.benchmarkSaveFailed"));
  };

  return (
    <Card class="gap-3">
      <Text class="text-base font-semibold text-foreground">{t("overview.performance.title")}</Text>
      <If when={perf() === null}>
        <Text class="text-xs text-muted-foreground">
          {t("overview.performance.empty")}
        </Text>
      </If>
      <If when={perf() !== null}>
        <Text class="text-xs text-muted-foreground">
          {t("overview.performance.range", {
            start: perf()?.startOn ?? "",
            end: perf()?.endOn ?? "",
            observations: perf()?.observations ?? 0,
          })}
        </Text>
        <If when={perf()}>{(row) => <ReturnChart performance={row()} testID="performance-chart" />}</If>
        <View class="flex-row gap-4">
          <Stat label="TWR" value={metric((row) => row.twr)} testID="performance-twr" />
          <Stat
            label={t("overview.performance.annualized")}
            value={metric((row) => row.annualizedReturn)}
            testID="performance-annualized"
          />
          <Stat
            label="IRR"
            value={perf()?.hasIrr ? metric((row) => row.irr) : "—"}
            testID="performance-irr"
          />
        </View>
        <View class="flex-row gap-4">
          <Stat
            label={t("overview.performance.maxDrawdown")}
            value={metric((row) => row.maxDrawdown)}
            testID="performance-max-drawdown"
          />
          <Stat
            label={t("overview.performance.volatility")}
            value={metric((row) => row.volatility)}
            testID="performance-volatility"
          />
          <Stat
            label={t("overview.performance.endValue")}
            value={amount((row) => row.endValueMinor)}
            testID="performance-end-value"
          />
        </View>
        <View class="flex-row gap-4">
          <Stat
            label={t("overview.performance.assetReturn")}
            value={metric((row) => row.assetReturn)}
            testID="performance-asset-return"
          />
          <Stat
            label={t("overview.performance.fxContribution")}
            value={metric((row) => row.fxReturn)}
            testID="performance-fx-return"
          />
          <Stat
            label={t("overview.performance.netFlow")}
            value={amount((row) => row.netFlowMinor)}
            testID="performance-net-flow"
          />
        </View>
        <View class="flex-row gap-4">
          <Stat
            label={t("overview.performance.benchmarkReturn")}
            value={perf()?.hasBenchmark ? metric((row) => row.benchmarkReturn) : "—"}
            testID="performance-benchmark"
          />
          <Stat
            label={t("overview.performance.excessReturn")}
            value={perf()?.hasBenchmark ? metric((row) => row.excessReturn) : "—"}
            testID="performance-excess"
          />
        </View>
        <If when={(perf()?.benchmarkName ?? "") !== ""}>
          <Text class="text-xs text-muted-foreground">{perf()?.benchmarkName ?? ""}</Text>
        </If>
        <If when={perf()?.partial && !perf()?.missingPrices && !perf()?.missingFx}>
          <Text testID="performance-warning" class="text-xs text-down">
            {t("overview.performance.warningPartial")}
          </Text>
        </If>
        <If when={perf()?.missingPrices ?? false}>
          <Text class="text-xs text-down">{t("overview.performance.warningMissingPrices")}</Text>
        </If>
        <If when={perf()?.missingFx ?? false}>
          <Text class="text-xs text-down">{t("overview.performance.warningMissingFx")}</Text>
        </If>
        <If when={perf()?.estimatedFx ?? false}>
          <Text class="text-xs text-muted-foreground">
            {t("overview.performance.warningEstimatedFx")}
          </Text>
        </If>
        <If when={(perf()?.benchmarkInstrumentId ?? "") !== "" && !(perf()?.hasBenchmark ?? false)}>
          <Text class="text-xs text-down">{t("overview.performance.warningNoBenchmark")}</Text>
        </If>
      </If>
      <View class="h-px w-full bg-border" />
      <View class="gap-2">
        <Text class="text-xs font-medium text-muted-foreground">{t("overview.performance.benchmarkLabel")}</Text>
        <View class="flex-row flex-wrap gap-2">
          <View
            role="button"
            testID="benchmark-none"
            onPress={() => setBenchmark("")}
            class="rounded-full border px-3 py-1.5 active:opacity-70"
            classList={{
              "border-primary bg-muted": shown().benchmarkInstrumentId === "",
              "border-input": shown().benchmarkInstrumentId !== "",
            }}
          >
            <Text class="text-sm text-foreground">{t("overview.performance.noBenchmark")}</Text>
          </View>
          <Each of={shown().instruments} key={(instrument) => instrument.id}>
            {(instrument) => (
              <View
                role="button"
                testID={`benchmark-${instrument().id}`}
                onPress={() => setBenchmark(instrument().id)}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": shown().benchmarkInstrumentId === instrument().id,
                  "border-input": shown().benchmarkInstrumentId !== instrument().id,
                }}
              >
                <Text class="text-sm text-foreground">{instrument().ticker}</Text>
              </View>
            )}
          </Each>
        </View>
        <If when={benchmarkMessage() !== null}>
          <Text testID="benchmark-message" class="text-xs text-down">
            {benchmarkMessage() ?? ""}
          </Text>
        </If>
      </View>
    </Card>
  );
}
