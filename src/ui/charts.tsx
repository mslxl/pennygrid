// The pieces every chart shares, over nsh's `Plot`: one categorical palette,
// one tooltip card, compact axis amounts that honor amount masking, date
// ticks, and the donut and net-worth charts that several screens show.

import { computed, signal, Text, token, View } from "nsh";
import { Area, Dot, Line, Pie, Plot, PlotAxis, Rule } from "nsh/base/plot";
import { t } from "nsh/i18n";
import { language } from "../i18n";
import type { AccountPerformance, NetWorthPoint } from "wealth-native";
import { amountsMasked } from "../settings/security";
import { money, shown } from "../data/state";

export const SERIES = ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"] as const;
/** The same palette as fill classes, spelled out so the class scanner sees them. */
export const SERIES_FILLS = ["fill-chart-1", "fill-chart-2", "fill-chart-3", "fill-chart-4", "fill-chart-5"] as const;

/** The categorical color of the `index`-th series; the palette repeats. */
export function seriesColor(index: number): string {
  return token(SERIES[index % SERIES.length]);
}

/** Compact amount for axis ticks; exact amounts stay in tooltips. */
export function compactMoney(minor: number, scale: number, currency: string): string {
  if (amountsMasked()) return "••";
  try {
    return new Intl.NumberFormat(language(), {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(minor / 10 ** scale);
  } catch {
    return money(minor, scale, currency);
  }
}

export function percentText(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return "—";
  return `${value >= 0 ? "" : "−"}${Math.abs(value * 100).toFixed(digits)}%`;
}

/** At most `max` rows, evenly strided, always keeping the last one. */
export function sample<T>(rows: T[], max: number): T[] {
  if (rows.length <= max) return rows;
  const step = Math.ceil(rows.length / max);
  const picked = rows.filter((_, index) => index % step === 0);
  if (picked[picked.length - 1] !== rows[rows.length - 1]) picked.push(rows[rows.length - 1]);
  return picked;
}

/** Up to `count` evenly spread row indices, the first and last included. */
export function tickIndices(length: number, count = 4): number[] {
  if (length <= 0) return [];
  if (length <= count) return [...Array(length).keys()];
  const last = length - 1;
  const ticks = new Set<number>();
  for (let index = 0; index < count; index += 1) {
    ticks.add(Math.round((last * index) / (count - 1)));
  }
  return [...ticks];
}

/** A day label sized to the span: `MM-DD` inside a year, `YYYY-MM` beyond. */
export function dayLabel(day: string, first: string, last: string): string {
  if (!day) return "";
  const span = (Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000;
  return span > 366 ? day.slice(0, 7) : day.slice(5);
}

export function TooltipCard(props: {
  title: string;
  rows: { label: string; value: string; color?: string }[];
}) {
  return (
    <View class="min-w-32 gap-0.5 rounded-md border border-border bg-popover px-2 py-1.5">
      <Text class="text-xs font-medium text-foreground">{props.title}</Text>
      <Each of={props.rows} key={(row) => row.label}>
        {(row) => (
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-row items-center gap-1">
              <If when={row().color !== undefined}>
                <View class="h-2 w-2 rounded-full" style={{ backgroundColor: row().color }} />
              </If>
              <Text class="text-xs text-muted-foreground">{row().label}</Text>
            </View>
            <Text class="text-xs font-medium text-foreground">{row().value}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}

export interface DonutSlice {
  id: string;
  name: string;
  minor: number;
}

/** The largest `keep` slices and the rest folded into one, so the long tail
 * reads as "the rest" instead of competing with the leaders. */
function foldSlices(slices: DonutSlice[], keep: number): DonutSlice[] {
  const positive = slices.filter((slice) => slice.minor > 0).sort((a, b) => b.minor - a.minor);
  if (positive.length <= keep + 1) return positive;
  const rest = positive.slice(keep).reduce((sum, slice) => sum + slice.minor, 0);
  return [...positive.slice(0, keep), { id: "__other", name: t("charts.other"), minor: rest }];
}

/** The color of a slice in a list of all of them, sorted like the donut's:
 * those the donut folds into the rest share its color. */
export function sliceColorOf(index: number, count: number): string {
  return count <= SERIES.length || index < SERIES.length - 1 ? seriesColor(index) : token("muted-foreground");
}

function sliceColor(slice: DonutSlice, index: number): string {
  return slice.id === "__other" ? token("muted-foreground") : seriesColor(index);
}

/** A donut of positive slices with its center naming the hovered slice (the
 * total otherwise) and, unless `legend` is off, a legend of every slice. */
export function Donut(props: {
  slices: DonutSlice[];
  scale: number;
  currency: string;
  label: string;
  testID?: string;
  legend?: boolean;
}) {
  const hover = signal<number | null>(null);
  const rows = () => foldSlices(props.slices, SERIES.length - 1);
  const total = () => rows().reduce((sum, slice) => sum + slice.minor, 0);
  const share = (minor: number) => (total() > 0 ? percentText(minor / total()) : "—");
  const focused = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  return (
    <If when={rows().length > 0}>
      <View testID={props.testID} class="flex-row flex-wrap items-center gap-4">
        <View class="h-36 w-36">
          <Plot
            data={rows()}
            class="h-36 w-36"
            accessibilityLabel={props.label}
            onHoverChange={(event) => hover.set(event.index)}
          >
            <Pie
              value="minor"
              innerRadius="64%"
              padAngle={0.015}
              cornerRadius={2}
              hoverLift={4}
              hoverDim={0.5}
              sliceClass={(slice: DonutSlice, index: number) =>
                slice.id === "__other" ? "fill-muted-foreground" : SERIES_FILLS[index % SERIES_FILLS.length]
              }
            />
          </Plot>
          <View class="pointer-events-none absolute inset-0 items-center justify-center px-6">
            <Text class="line-clamp-1 text-center text-xs text-muted-foreground">
              {focused()?.name ?? t("charts.total")}
            </Text>
            <Text class="line-clamp-1 text-center text-sm font-semibold text-foreground">
              {compactMoney(focused()?.minor ?? total(), props.scale, props.currency)}
            </Text>
            <If when={focused() !== null}>
              <Text class="text-center text-xs text-muted-foreground">
                {share(focused()?.minor ?? 0)}
              </Text>
            </If>
          </View>
        </View>
        <If when={props.legend !== false}>
          <View class="min-w-40 flex-1 gap-1.5">
            <Each of={rows()} key={(slice) => slice.id}>
              {(slice, index) => (
                <View
                  testID={props.testID ? `${props.testID}-${slice().id}` : undefined}
                  class="flex-row items-center justify-between gap-2"
                >
                  <View class="flex-1 flex-row items-center gap-1.5">
                    <View
                      class="h-2.5 w-2.5 rounded-sm"
                      style={{ backgroundColor: sliceColor(slice(), index()) }}
                    />
                    <Text class="line-clamp-1 flex-1 text-xs text-foreground">
                      {slice().name}
                    </Text>
                  </View>
                  <Text class="text-xs text-foreground">
                    {`${money(slice().minor, props.scale, props.currency)} · ${share(slice().minor)}`}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>
    </If>
  );
}

/** The net-worth history as an area with a dashed zero line when it crosses
 * zero; the tooltip breaks the hovered day into assets and liabilities. */
export function NetWorthChart(props: {
  points: NetWorthPoint[];
  scale: number;
  currency: string;
  class?: string;
  testID?: string;
}) {
  const hover = signal<number | null>(null);
  const rows = () => sample(props.points, 240);
  const amount = (minor: number) => money(minor, props.scale, props.currency);
  const crossesZero = () => rows().some((point) => point.netWorthMinor < 0);
  const ticks = () => tickIndices(rows().length);
  const first = () => rows()[0]?.day ?? "";
  const last = () => rows()[rows().length - 1]?.day ?? "";
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  return (
    <If when={rows().length >= 2}>
      <Plot
        testID={props.testID}
        data={rows()}
        y="netWorthMinor"
        class={`${props.class ?? "h-44"} mb-6 text-muted-foreground`}
        accessibilityLabel={t("charts.netWorth.label")}
        crossLineClass="w-px bg-border"
        dotClass="h-2 w-2 rounded-full bg-chart-1 border border-card"
        onHoverChange={(event) => hover.set(event.index)}
        tooltipContent={
          <TooltipCard
            title={hovered()?.day ?? ""}
            rows={[
              { label: t("charts.netWorth.netWorth"), value: amount(hovered()?.netWorthMinor ?? 0), color: token("chart-1") },
              { label: t("charts.netWorth.assets"), value: amount(hovered()?.assetsMinor ?? 0) },
              { label: t("charts.netWorth.liabilities"), value: amount(hovered()?.liabilitiesMinor ?? 0) },
            ]}
          />
        }
      >
        <Area
          y1="netWorthMinor"
          y0={crossesZero() ? 0 : undefined}
          curve="linear"
          class="stroke-chart-1"
          style={{ strokeWidth: 2 }}
          backgroundClass="bg-linear-to-b from-chart-1/25 to-chart-1/0"
        />
        <If when={crossesZero()}>
          <Line y={() => 0} curve="linear" hoverDotClass="hidden" class="stroke-muted-foreground/50" style={{ strokeDasharray: "4 4" }} />
        </If>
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

interface ReturnRow {
  day: string;
  twr: number;
  benchmark: number;
  value: number;
  invested: number;
  buys: number;
  sells: number;
  /** Where the marks go: the value, or NaN without a trade. */
  buyAt: number;
  sellAt: number;
}

/** The sampled days with the trades since the day drawn before each. */
function returnRows(performance: AccountPerformance): ReturnRow[] {
  const rows = performance.series.map((point): ReturnRow => ({
    day: point.day,
    twr: point.priced ? point.twr : Number.NaN,
    benchmark: point.hasBenchmark ? point.benchmarkReturn : Number.NaN,
    value: point.priced ? point.valueMinor : Number.NaN,
    invested: point.netInvestedMinor,
    buys: 0,
    sells: 0,
    buyAt: Number.NaN,
    sellAt: Number.NaN,
  }));
  for (const tx of shown().transactions) {
    if (tx.accountId !== performance.accountId || tx.status !== "posted" || tx.reversedBy !== "") continue;
    if (tx.tradeSide !== "buy" && tx.tradeSide !== "sell") continue;
    if (tx.occurredOn < performance.startOn) continue;
    const row = rows.find((candidate) => candidate.day >= tx.occurredOn);
    if (!row) continue;
    if (tx.tradeSide === "buy") {
      row.buys += 1;
      row.buyAt = row.value;
    } else {
      row.sells += 1;
      row.sellAt = row.value;
    }
  }
  return rows;
}

/** The cumulative time-weighted return as an area from zero, with a toggle to
 * view the account's value over the same dates, against what was paid in and
 * with the days it traded. */
export function ReturnChart(props: { performance: AccountPerformance; testID?: string }) {
  const hover = signal<number | null>(null);
  const mode = signal<"return" | "value">("return");
  const rows = computed(() => returnRows(props.performance));
  const hasBenchmark = () => rows().some((point) => !Number.isNaN(point.benchmark));
  const ticks = () => tickIndices(rows().length);
  const first = () => rows()[0]?.day ?? "";
  const last = () => rows()[rows().length - 1]?.day ?? "";
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  const amount = (minor: number) =>
    Number.isNaN(minor) ? "—" : money(minor, props.performance.scale, props.performance.currency);
  const tooltipRows = () => {
    const point = hovered();
    if (!point) return [];
    const lines: { label: string; value: string; color?: string }[] = [];
    if (mode() === "value") {
      lines.push({
        label: t("charts.performance.value"),
        value: amount(point.value),
        color: token("chart-1"),
      });
      lines.push({ label: t("charts.performance.invested"), value: amount(point.invested), color: token("chart-3") });
      lines.push({ label: t("charts.performance.gain"), value: amount(point.value - point.invested) });
      if (point.buys > 0) lines.push({ label: t("charts.price.buy"), value: String(point.buys), color: token("chart-2") });
      if (point.sells > 0) lines.push({ label: t("charts.price.sell"), value: String(point.sells), color: token("chart-4") });
    } else {
      lines.push({
        label: props.performance.accountName,
        value: percentText(point.twr, 2),
        color: token("chart-1"),
      });
      if (!Number.isNaN(point.benchmark)) {
        lines.push({
          label: props.performance.benchmarkName || t("charts.performance.benchmark"),
          value: percentText(point.benchmark, 2),
          color: token("chart-3"),
        });
      }
      lines.push({
        label: t("charts.performance.value"),
        value: amount(point.value),
      });
    }
    return lines;
  };
  return (
    <If when={rows().length >= 2}>
      <View class="gap-1.5">
        <View class="flex-row gap-1.5">
          <View
            role="button"
            testID={`${props.testID ?? "return-chart"}-mode-return`}
            onPress={() => { mode.set("return"); hover.set(null); }}
            class="rounded-full border px-2.5 py-0.5 active:opacity-70"
            classList={{ "border-primary bg-muted": mode() === "return", "border-input": mode() !== "return" }}
          >
            <Text class="text-xs text-foreground">{t("charts.performance.modeReturn")}</Text>
          </View>
          <View
            role="button"
            testID={`${props.testID ?? "return-chart"}-mode-value`}
            onPress={() => { mode.set("value"); hover.set(null); }}
            class="rounded-full border px-2.5 py-0.5 active:opacity-70"
            classList={{ "border-primary bg-muted": mode() === "value", "border-input": mode() !== "value" }}
          >
            <Text class="text-xs text-foreground">{t("charts.performance.modeValue")}</Text>
          </View>
        </View>
        <If when={mode() === "return"} else={
          <Plot
            testID={props.testID ? `${props.testID}-value` : undefined}
            data={rows()}
            y="value"
            class="h-40 mb-6 ml-11 text-muted-foreground"
            accessibilityLabel={t("charts.performance.valueLabel", { account: props.performance.accountName })}
            crossLineClass="w-px bg-border"
            dotClass="h-2 w-2 rounded-full bg-chart-1 border border-card"
            onHoverChange={(event) => hover.set(event.index)}
            tooltipContent={<TooltipCard title={hovered()?.day ?? ""} rows={tooltipRows()} />}
          >
            <Area
              y1="value"
              curve="linear"
              class="stroke-chart-1"
              style={{ strokeWidth: 2 }}
              backgroundClass="bg-linear-to-b from-chart-1/20 to-chart-1/0"
            />
            <Line
              y="invested"
              curve="stepAfter"
              class="stroke-chart-3"
              style={{ strokeWidth: 1.5, strokeDasharray: "4 4" }}
              hoverDotClass="h-2 w-2 rounded-full bg-chart-3 border border-card"
            />
            <Dot value="buyAt" r={3.5} class="fill-chart-2" />
            <Dot value="sellAt" r={3.5} class="fill-chart-4" />
            <PlotAxis
              placement="left"
              ticks={4}
              format={(value) => compactMoney(value, props.performance.scale, props.performance.currency)}
              labelClass="pr-1.5 text-[10px] text-muted-foreground"
            />
            <PlotAxis
              placement="bottom"
              tickValues={ticks()}
              format={(value) => dayLabel(rows()[value]?.day ?? "", first(), last())}
              labelClass="pt-1 text-[10px] text-muted-foreground"
            />
          </Plot>
        }>
          <Plot
            testID={props.testID}
            data={rows()}
            y="twr"
            class="h-40 mb-6 ml-11 text-muted-foreground"
            accessibilityLabel={t("charts.performance.label", { account: props.performance.accountName })}
            crossLineClass="w-px bg-border"
            dotClass="h-2 w-2 rounded-full bg-chart-1 border border-card"
            onHoverChange={(event) => hover.set(event.index)}
            tooltipContent={<TooltipCard title={hovered()?.day ?? ""} rows={tooltipRows()} />}
          >
            <Line y={() => 0} curve="linear" hoverDotClass="hidden" class="stroke-muted-foreground/50" style={{ strokeDasharray: "4 4" }} />
            <Area
              y1="twr"
              y0={0}
              curve="linear"
              class="stroke-chart-1"
              style={{ strokeWidth: 2 }}
              backgroundClass="bg-linear-to-b from-chart-1/20 to-chart-1/0"
            />
            <If when={hasBenchmark()}>
              <Line
                y="benchmark"
                curve="linear"
                class="stroke-chart-3"
                style={{ strokeWidth: 1.5 }}
                hoverDotClass="h-2 w-2 rounded-full bg-chart-3 border border-card"
              />
            </If>
            <PlotAxis
              placement="left"
              ticks={4}
              format={(value) => percentText(value, 0)}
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
        <View class="flex-row flex-wrap gap-3">
          <LegendChip
            color={token("chart-1")}
            label={t(mode() === "value" ? "charts.performance.value" : "charts.performance.twr")}
          />
          <If when={mode() === "value"}>
            <LegendChip color={token("chart-3")} label={t("charts.performance.invested")} dashed />
          </If>
          <If when={mode() === "value" && rows().some((row) => row.buys > 0)}>
            <LegendChip color={token("chart-2")} label={t("charts.price.buy")} />
          </If>
          <If when={mode() === "value" && rows().some((row) => row.sells > 0)}>
            <LegendChip color={token("chart-4")} label={t("charts.price.sell")} />
          </If>
          <If when={mode() === "return" && hasBenchmark()}>
            <LegendChip color={token("chart-3")} label={props.performance.benchmarkName || t("charts.performance.benchmark")} />
          </If>
        </View>
      </View>
    </If>
  );
}

export function LegendChip(props: { color: string; label: string; dashed?: boolean }) {
  return (
    <View class="flex-row items-center gap-1.5">
      <View
        class="h-0.5 w-3 rounded-full"
        style={{ backgroundColor: props.color, opacity: props.dashed ? 0.6 : 1 }}
      />
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
    </View>
  );
}

/** A dashed vertical marker at row `at` of a plot, spanning `[base, top]`. */
export function MarkerRule<T>(props: { at: number; top: number; base?: number; class?: string }) {
  return (
    <Rule
      value={(_: T, index: number) => (index === props.at ? props.top : Number.NaN)}
      base={props.base ?? 0}
      class={props.class ?? "stroke-muted-foreground/60"}
      style={{ strokeDasharray: "4 3" }}
    />
  );
}
