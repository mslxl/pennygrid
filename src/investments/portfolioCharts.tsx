// The charts of the portfolio as a whole: holdings by size, what it is made of
// from any side, its income, and risk against return.
//
// Marks whose rows change read them by field name: a plot reads a function's
// values once and keeps drawing them after the rows change.

import { computed, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { Bar, Dot, Grid, Line, Plot, PlotAxis, PlotLabel, Treemap } from "nsh/base/plot";
import { t } from "nsh/i18n";
import { compactMoney, Donut, LegendChip, percentText, SERIES, seriesColor, sliceColorOf, tickIndices, TooltipCard } from "../ui/charts";
import { compareOptions, growthOf, RangeChips, rangeStart } from "./investmentCharts";
import { scoped } from "./portfolios";
import { AssetDetails, holdingTiles, type HoldingTile } from "./positions";
import {
  EXPOSURE_LENSES,
  exposureBy,
  riskMetrics,
  type ExposureLens,
  type ExposureSlice,
  type IncomeMonth,
  type InvestmentIncomeReport,
} from "../analytics/reports";
import { money, shown } from "../data/state";
import { historyBusy, loadPriceHistory } from "../quotes/priceHistory";
import { secureGet, secureSet } from "../settings/security";
import { Button, Chip } from "../ui/ui";

const AXIS_CLASS = "text-[10px] text-muted-foreground";
const baseMoney = (minor: number) => money(minor, shown().baseScale, shown().baseCurrency);
const baseAxis = (minor: number) => compactMoney(minor, shown().baseScale, shown().baseCurrency);

// ---------- holdings by size ----------

const TILE_COLORS = { byReturn: "ret", byDaily: "daily", byPnl: "pnl" } as const;
type TileColor = keyof typeof TILE_COLORS;

/** Holdings sized by base-currency value and colored red to green around zero.
 * Short positions have no area. */
export function HoldingsMap() {
  const hover = signal<number | null>(null);
  const by = signal<TileColor>("byReturn");
  // The last tile pointed at or touched: a plot reports no presses, so a
  // button under it opens that one.
  const picked = signal("");
  const opened = signal("");
  const rows = computed(() => holdingTiles().map((tile) => ({ ...tile, color: tile[TILE_COLORS[by()]] })));
  const limit = () => {
    if (by() === "byReturn") return 0.25;
    if (by() === "byDaily") return 0.05;
    return Math.max(1, ...rows().map((row) => Math.abs(row.pnl) || 0));
  };
  const text = (tile: HoldingTile & { color: number }) => {
    if (by() === "byPnl") return Number.isNaN(tile.pnl) ? "—" : baseAxis(tile.pnl);
    return percentText(by() === "byDaily" ? tile.daily : tile.ret);
  };
  const hovered = () => rows()[hover() ?? -1] ?? null;
  const target = () => rows().find((row) => row.id === (opened() || picked())) ?? null;
  return (
    <If when={rows().length > 0}>
      <View class="gap-2">
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={Object.keys(TILE_COLORS) as TileColor[]} key={(id) => id}>
            {(id) => (
              <Chip label={t(`charts.holdings.${id()}`)} selected={by() === id()} testID={`holdings-map-${id()}`} onPress={() => by.set(id())} />
            )}
          </Each>
        </View>
        <Plot
          testID="analytics-holdings-map"
          data={rows()}
          class="h-44"
          colorScale={{
            type: "diverging",
            domain: [-limit(), limit()],
            pivot: 0,
            range: [token("fall"), token("muted"), token("rise")],
            unknown: token("muted"),
          }}
          accessibilityLabel={t("charts.holdings.label")}
          tooltipPlacement="pointer"
          tooltipOffset={8}
          onHoverChange={(event) => {
            hover.set(event.index);
            const row = rows()[event.index ?? -1];
            if (row) picked.set(row.id);
          }}
          tooltipContent={
            <TooltipCard
              title={hovered()?.name ?? ""}
              rows={[
                { label: t("charts.holdings.value"), value: baseMoney(hovered()?.minor ?? 0) },
                { label: t("charts.holdings.return"), value: percentText(hovered()?.ret ?? Number.NaN) },
                { label: t("charts.holdings.daily"), value: percentText(hovered()?.daily ?? Number.NaN) },
                { label: t("charts.holdings.pnl"), value: Number.isNaN(hovered()?.pnl ?? Number.NaN) ? "—" : baseMoney(hovered()?.pnl ?? 0) },
              ]}
            />
          }
        >
          <Treemap
            id="id"
            value="minor"
            colorValue="color"
            label="name"
            valueLabel={text}
            paddingInner={2}
            cornerRadii={4}
            inactiveOpacity={0.55}
            labelClass="p-1.5 text-xs font-medium text-foreground"
            valueLabelClass="text-[10px]"
            hoverClass="rounded outline-2 outline-foreground"
          />
        </Plot>
        <If when={target()}>
          {(row) => (
            <View class="gap-2">
              <View class="flex-row">
                <Button
                  testID="holdings-map-open"
                  variant="ghost"
                  label={t(opened() ? "charts.holdings.close" : "charts.holdings.open", { name: row().name })}
                  onPress={() => opened.set(opened() ? "" : row().id)}
                />
              </View>
              <If when={opened() !== ""}><AssetDetails instrumentId={opened()} /></If>
            </View>
          )}
        </If>
      </View>
    </If>
  );
}

// ---------- what the portfolio is made of ----------

const lens = signal<ExposureLens>("type");

/** The portfolio grouped by one property at a time, as one bar and as a donut.
 * A group opens into its assets, and an asset into its details. */
export function PortfolioExplorer() {
  const groupId = signal("");
  const assetId = signal("");
  const groups = computed(() => exposureBy(scoped(), lens()));
  const group = () => groups().find((item) => item.id === groupId()) ?? null;
  const slices = (): ExposureSlice[] => group()?.parts ?? groups();
  const total = () => slices().reduce((sum, slice) => sum + slice.minor, 0);
  const isAsset = (id: string) => shown().instruments.some((item) => item.id === id);
  const press = (id: string) => {
    if (isAsset(id)) assetId.set(assetId() === id ? "" : id);
    else if (group() === null) groupId.set(id);
  };
  return (
    <View class="gap-3">
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={[...EXPOSURE_LENSES]} key={(id) => id}>
          {(id) => (
            <Chip
              label={t(`charts.explorer.${id()}`)}
              selected={lens() === id()}
              testID={`explorer-lens-${id()}`}
              onPress={() => {
                lens.set(id());
                groupId.set("");
                assetId.set("");
              }}
            />
          )}
        </Each>
      </View>
      <If when={group()}>
        {(open) => (
          <View class="flex-row items-center gap-3">
            <Button
              testID="explorer-back"
              variant="ghost"
              label={t("charts.explorer.back")}
              onPress={() => {
                groupId.set("");
                assetId.set("");
              }}
            />
            <Text class="flex-1 text-sm font-semibold text-foreground">{open().name}</Text>
          </View>
        )}
      </If>
      <If when={total() > 0}>
        <View testID="explorer-strip" class="h-3 flex-row gap-0.5 overflow-hidden rounded-full">
          <Each of={slices()} key={(slice) => slice.id}>
            {(slice, index) => (
              <View style={{ flexGrow: slice().minor / total(), flexBasis: 0, backgroundColor: sliceColorOf(index(), slices().length) }} />
            )}
          </Each>
        </View>
        <View class="items-center">
          <Donut
            label={t(`charts.explorer.${lens()}`)}
            slices={slices()}
            scale={shown().baseScale}
            currency={shown().baseCurrency}
            legend={false}
          />
        </View>
      </If>
      <View>
        <Each of={slices()} key={(slice) => slice.id}>
          {(slice, index) => {
            const opens = () => isAsset(slice().id) || group() === null;
            return (
              <View class="border-b border-border">
                <View
                  role="button"
                  testID={`explorer-${isAsset(slice().id) ? slice().name : slice().id}`}
                  disabled={!opens()}
                  onPress={() => press(slice().id)}
                  class="flex-row items-center gap-2 py-2 active:opacity-70"
                >
                  <View class="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: sliceColorOf(index(), slices().length) }} />
                  <Text class="line-clamp-1 flex-1 text-sm text-foreground">
                    {slice().missing ? t("charts.explorer.incomplete", { name: slice().name }) : slice().name}
                  </Text>
                  <Text class="text-sm text-foreground">{baseMoney(slice().minor)}</Text>
                  <Text testID={`explorer-share-${slice().id}`} class="w-14 text-right text-xs text-muted-foreground">
                    {total() > 0 ? percentText(slice().minor / total()) : "—"}
                  </Text>
                  <Text class="w-3 text-sm text-muted-foreground">{opens() ? "›" : ""}</Text>
                </View>
                <If when={assetId() === slice().id}><AssetDetails instrumentId={slice().id} /></If>
              </View>
            );
          }}
        </Each>
      </View>
      <If when={lens() === "region" || lens() === "sector"}>
        <Text class="text-xs text-muted-foreground">{t("charts.explorer.hint")}</Text>
      </If>
    </View>
  );
}

// ---------- income ----------

interface IncomeRow extends IncomeMonth {
  a0: number;
  a1: number;
  a2: number;
  a3: number;
  a4: number;
}

/** Income by month beside the same month a year before, with its running
 * total; or by the account it came to. */
export function IncomeHistoryChart(props: { report: InvestmentIncomeReport }) {
  const hover = signal<number | null>(null);
  const split = signal(false);
  // Beyond the palette the smallest accounts go together.
  const folds = () => props.report.accounts.length > SERIES.length;
  const names = () =>
    folds()
      ? [...props.report.accounts.slice(0, SERIES.length - 1).map((account) => account.name), t("charts.other")]
      : props.report.accounts.map((account) => account.name);
  const rows = computed(() =>
    props.report.months.slice(-24).map((month): IncomeRow => {
      const at = (index: number) => month.byAccount[index] ?? 0;
      return {
        ...month,
        a0: at(0), a1: at(1), a2: at(2), a3: at(3),
        a4: month.byAccount.slice(4).reduce((sum, value) => sum + value, 0),
      };
    }),
  );
  const hasPrevious = () => rows().some((row) => row.previous !== 0);
  const hovered = () => rows()[hover() ?? -1] ?? null;
  const tooltipRows = () => {
    const row = hovered();
    if (!row) return [];
    if (split()) {
      const values = [row.a0, row.a1, row.a2, row.a3, row.a4];
      return names().map((name, index) => ({ label: name, value: baseMoney(values[index]), color: seriesColor(index) }));
    }
    return [
      { label: t("charts.income.thisYear"), value: baseMoney(row.minor), color: token("chart-2") },
      { label: t("charts.income.previous"), value: baseMoney(row.previous), color: token("muted-foreground") },
      { label: t("charts.income.cumulative"), value: baseMoney(row.cumulative), color: token("chart-1") },
    ];
  };
  const bottomAxis = () => (
    <PlotAxis
      placement="bottom"
      tickValues={tickIndices(rows().length)}
      format={(value) => rows()[value]?.month.slice(2) ?? ""}
      labelClass={`pt-1 ${AXIS_CLASS}`}
    />
  );
  const tooltip = () => <TooltipCard title={hovered()?.month ?? ""} rows={tooltipRows()} />;
  return (
    <If when={rows().length > 0}>
      <View class="gap-2">
        <If when={props.report.accounts.length > 1}>
          <View class="flex-row gap-1.5">
            <Chip label={t("charts.income.byYear")} selected={!split()} testID="income-by-year" onPress={() => split.set(false)} />
            <Chip label={t("charts.income.byAccount")} selected={split()} testID="income-by-account" onPress={() => split.set(true)} />
          </View>
        </If>
        <If
          when={split() && props.report.accounts.length > 1}
          else={
            <Plot
              testID="analytics-income-chart"
              data={rows()}
              xScale={{ type: "band", paddingInner: 0.3, maxBandWidth: 28 }}
              class="h-36 mb-6 ml-11 mr-11 text-muted-foreground"
              accessibilityLabel={t("charts.income.label")}
              crossLineClass="w-full bg-muted/60"
              onHoverChange={(event) => hover.set(event.index)}
              tooltipContent={tooltip()}
            >
              <Grid ticks={3} class="stroke-border" />
              <If when={hasPrevious()}>
                <Bar value="previous" class="fill-muted-foreground/40" cornerRadii={{ topLeft: 2, topRight: 2 }} />
              </If>
              <Bar value="minor" class="fill-chart-2" cornerRadii={{ topLeft: 2, topRight: 2 }} />
              <Line y="cumulative" scale="y2" curve="linear" class="stroke-chart-1" style={{ strokeWidth: 2 }}
                hoverDotClass="h-2 w-2 rounded-full bg-chart-1 border border-card" />
              <PlotAxis placement="left" ticks={3} format={baseAxis} labelClass={`pr-1.5 ${AXIS_CLASS}`} />
              <PlotAxis placement="right" scale="y2" ticks={3} format={baseAxis} labelClass={`pl-1.5 ${AXIS_CLASS}`} />
              {bottomAxis()}
            </Plot>
          }
        >
          <Plot
            testID="analytics-income-accounts-chart"
            data={rows()}
            xScale={{ type: "band", paddingInner: 0.3, maxBandWidth: 28 }}
            class="h-36 mb-6 ml-11 text-muted-foreground"
            accessibilityLabel={t("charts.income.label")}
            crossLineClass="w-full bg-muted/60"
            onHoverChange={(event) => hover.set(event.index)}
            tooltipContent={tooltip()}
          >
            <Grid ticks={3} class="stroke-border" />
            <Bar value="a0" stack="account" class="fill-chart-1" />
            <Bar value="a1" stack="account" class="fill-chart-2" />
            <Bar value="a2" stack="account" class="fill-chart-3" />
            <Bar value="a3" stack="account" class="fill-chart-4" />
            <Bar value="a4" stack="account" class="fill-chart-5" />
            <PlotAxis placement="left" ticks={3} format={baseAxis} labelClass={`pr-1.5 ${AXIS_CLASS}`} />
            {bottomAxis()}
          </Plot>
        </If>
        <View class="flex-row flex-wrap gap-3">
          <If
            when={split() && props.report.accounts.length > 1}
            else={
              <>
                <LegendChip color={token("chart-2")} label={t("charts.income.thisYear")} />
                <If when={hasPrevious()}>
                  <LegendChip color={token("muted-foreground")} label={t("charts.income.previous")} />
                </If>
                <LegendChip color={token("chart-1")} label={t("charts.income.cumulative")} />
              </>
            }
          >
            <Each of={names()} key={(name) => name}>
              {(name, index) => <LegendChip color={seriesColor(index())} label={name()} />}
            </Each>
          </If>
        </View>
      </View>
    </If>
  );
}

const TOP_SOURCES = 10;

/** The assets that paid the most, each as a share of all income. */
export function IncomeSources(props: { report: InvestmentIncomeReport }) {
  const rows = () => {
    const sources = props.report.sources.filter((source) => source.minor > 0);
    const rest = sources.slice(TOP_SOURCES).reduce((sum, source) => sum + source.minor, 0);
    return [
      ...sources.slice(0, TOP_SOURCES),
      ...(rest > 0 ? [{ id: "__other", name: t("charts.income.otherSources"), minor: rest, missingFx: false }] : []),
    ];
  };
  const total = () => rows().reduce((sum, row) => sum + row.minor, 0);
  const width = (minor: number): `${number}%` => `${(minor / total()) * 100}%`;
  return (
    <If when={rows().length > 0}>
      <View class="gap-2">
        <Text class="text-xs font-medium text-muted-foreground">{t("charts.income.sources")}</Text>
        <Each of={rows()} key={(row) => row.id}>
          {(row) => (
            <View class="gap-1">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="line-clamp-1 flex-1 text-xs text-foreground">{row().name}</Text>
                <Text testID={`income-source-${row().name}`} class="text-xs text-foreground">
                  {`${baseMoney(row().minor)} · ${percentText(row().minor / total())}`}
                </Text>
              </View>
              <View class="h-1.5 overflow-hidden rounded-full bg-muted">
                <View class="h-full rounded-full bg-chart-2" style={{ width: width(row().minor) }} />
              </View>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

export function IncomeCurrencies(props: { report: InvestmentIncomeReport }) {
  return (
    <If when={props.report.currencies.some((slice) => slice.minor > 0)}>
      <View class="gap-2">
        <Text class="text-xs font-medium text-muted-foreground">{t("charts.income.currencies")}</Text>
        <Donut
          testID="income-currency"
          label={t("charts.income.currencies")}
          slices={props.report.currencies}
          scale={props.report.scale}
          currency={props.report.currency}
        />
      </View>
    </If>
  );
}

// ---------- risk against return ----------

const RATIOS = [0.5, 1, 2];
const RISK_FREE_KEY = "wealth.analytics.riskFree";
const riskRange = signal("1y");
/** The yearly risk-free rate in percent, as typed. */
const riskFreeText = signal("");
let riskFreeLoaded = false;

function loadRiskFree() {
  if (riskFreeLoaded) return;
  riskFreeLoaded = true;
  void secureGet(RISK_FREE_KEY).then((raw) => {
    if (raw && !riskFreeText()) riskFreeText.set(raw);
  }).catch(() => undefined);
}

function riskFree(): number {
  const percent = Number(riskFreeText());
  return Number.isFinite(percent) && Math.abs(percent) < 100 ? percent / 100 : 0;
}

function RiskFreeField() {
  return (
    <View class="flex-row items-center gap-2">
      <Text class="text-xs text-muted-foreground">{t("charts.scatter.riskFree")}</Text>
      <Input
        testID="risk-free"
        value={riskFreeText()}
        placeholder="0"
        keyboardType="decimal-pad"
        accessibilityLabel={t("charts.scatter.riskFree")}
        onChange={(event) => {
          riskFreeText.set(event.value);
          void secureSet(RISK_FREE_KEY, event.value);
        }}
        class="w-16 rounded-(--radius) border border-input bg-background px-2 py-1 text-xs text-foreground"
      />
      <Text class="text-xs text-muted-foreground">%</Text>
    </View>
  );
}

const ratioText = (value: number) => (Number.isFinite(value) ? value.toFixed(2) : "—");

/** The risk figures of one line of the return comparison (`compareOptions`),
 * with a range and risk-free rate every such card shares. */
export function RiskStats(props: { id: string }) {
  loadRiskFree();
  const item = shown().instruments.find((candidate) => props.id === `instrument:${candidate.id}`);
  if (item) void loadPriceHistory([item]);
  const metrics = computed(() => {
    void shown();
    const start = rangeStart(riskRange());
    return riskMetrics(growthOf(props.id).filter((point) => point.day >= start), riskFree());
  });
  return (
    <View testID="risk-stats" class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <RangeChips value={riskRange()} onChange={(next) => riskRange.set(next)} testPrefix="risk-stats-range" />
        <RiskFreeField />
      </View>
      <If when={metrics()} else={<Text class="text-sm text-muted-foreground">{t(historyBusy() ? "charts.price.loading" : "charts.scatter.empty")}</Text>}>
        {(found) => (
          <View class="gap-2">
            <View class="flex-row flex-wrap">
              <Each
                of={[
                  ["return", percentText(found().annual)],
                  ["volatility", percentText(found().volatility)],
                  ["drawdown", percentText(-found().drawdown)],
                  ["ratio", ratioText(found().sharpe)],
                  ["sortino", ratioText(found().sortino)],
                  ["calmar", ratioText(found().calmar)],
                ]}
                key={(row) => row[0]}
              >
                {(row) => (
                  <View class="gap-0.5 pb-2" style={{ width: "33.3%" }}>
                    <Text class="text-xs text-muted-foreground">{t(`charts.scatter.${row()[0]}`)}</Text>
                    <Text testID={`risk-stat-${row()[0]}`} class="text-sm font-medium text-foreground">{row()[1]}</Text>
                  </View>
                )}
              </Each>
            </View>
            <If when={found().troughOn !== ""}>
              <Text testID="risk-recovery" class="text-xs text-muted-foreground">
                {t(found().recoveredOn ? "charts.scatter.recovered" : "charts.scatter.unrecovered", {
                  peak: found().peakOn,
                  trough: found().troughOn,
                  day: found().recoveredOn,
                })}
              </Text>
            </If>
          </View>
        )}
      </If>
    </View>
  );
}

export function RiskReturnPanel() {
  loadRiskFree();
  // The line whose figures show under the list.
  const picked = signal("");
  const hover = signal<number | null>(null);
  const rows = computed(() => {
    const start = rangeStart(riskRange());
    const used = new Set(shown().holdings.map((holding) => `instrument:${holding.instrumentId}`));
    if (shown().benchmarkInstrumentId) used.add(`instrument:${shown().benchmarkInstrumentId}`);
    return compareOptions().flatMap((option) => {
      const account = !option.id.startsWith("instrument:");
      if (!account && !used.has(option.id)) return [];
      const point = riskMetrics(growthOf(option.id).filter((entry) => entry.day >= start), riskFree());
      return point ? [{ ...option, ...point, account, kind: account ? "account" : "asset" }] : [];
    });
  });
  const right = () => Math.max(0.05, ...rows().map((row) => row.volatility)) * 1.15;
  const top = () => Math.max(0.05, ...rows().map((row) => row.annual)) * 1.15;
  // With room for a name under the lowest dot.
  const bottom = () => Math.min(-0.12 * top(), Math.min(...rows().map((row) => row.annual)) - 0.12 * top());
  /** From the risk-free rate to where the line of this ratio leaves the plot. */
  const slope = (value: number) => {
    const end = Math.max(0, Math.min(right(), (top() - riskFree()) / value));
    return [{ x: 0, y: riskFree() }, { x: end, y: riskFree() + end * value }];
  };
  /** The names that fit: one that would cover another is left to the tooltip
   * and the list below. */
  const labels = () => {
    const placed: { x: number; y: number }[] = [];
    return rows().flatMap((row) => {
      const at = { x: row.volatility / right(), y: (row.annual - bottom()) / (top() - bottom()) };
      if (placed.some((other) => Math.abs(other.x - at.x) < 0.25 && Math.abs(other.y - at.y) < 0.09)) return [];
      placed.push(at);
      const align = at.x < 0.12 ? ("left" as const) : at.x > 0.8 ? ("right" as const) : ("center" as const);
      return [{ text: row.name, x: row.volatility, y: row.annual, align, class: "pt-1.5 text-[10px] text-foreground" }];
    });
  };
  const hovered = () => rows()[hover() ?? -1] ?? null;
  return (
    <View class="gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <RangeChips value={riskRange()} onChange={(next) => { hover.set(null); riskRange.set(next); }} testPrefix="risk-range" />
        <RiskFreeField />
      </View>
      <If when={rows().length > 0} else={<Text class="text-sm text-muted-foreground">{t("charts.scatter.empty")}</Text>}>
        <Plot
          testID="analytics-risk-chart"
          data={rows()}
          x="volatility"
          xScale={{ type: "linear", domain: [0, right()] }}
          yScale={{ type: "linear", domain: [bottom(), top()] }}
          class="h-56 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.scatter.label")}
          colorScale={{ type: "ordinal", domain: ["account", "asset"], range: [token("chart-1"), token("chart-2")] }}
          tooltipPlacement="pointer"
          tooltipOffset={8}
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={hovered()?.name ?? ""}
              rows={[
                { label: t("charts.scatter.return"), value: percentText(hovered()?.annual ?? Number.NaN) },
                { label: t("charts.scatter.volatility"), value: percentText(hovered()?.volatility ?? Number.NaN) },
              ]}
            />
          }
        >
          <Grid ticks={4} class="stroke-border" />
          <Each of={RATIOS} key={(value) => value}>
            {(value) => (
              <Line data={slope(value())} x="x" y="y" curve="linear" hoverDotClass="hidden"
                class="stroke-muted-foreground/50" style={{ strokeDasharray: "4 4" }} />
            )}
          </Each>
          <Dot value="annual" r={5} color="kind" inactiveOpacity={0.4} hoverDotClass="rounded-full outline-2 outline-foreground" />
          <PlotLabel texts={labels()} />
          <PlotAxis placement="left" ticks={4} format={(value) => percentText(value, 0)} labelClass={`pr-1.5 ${AXIS_CLASS}`} />
          <PlotAxis placement="bottom" ticks={4} format={(value) => percentText(value, 0)} labelClass={`pt-1 ${AXIS_CLASS}`} />
        </Plot>
        <View class="flex-row flex-wrap gap-3">
          <LegendChip color={token("chart-1")} label={t("charts.scatter.accounts")} />
          <LegendChip color={token("chart-2")} label={t("charts.scatter.assets")} />
        </View>
        <Text class="text-xs text-muted-foreground">{t("charts.scatter.lines")}</Text>
        <View class="gap-1.5">
          <View class="flex-row gap-2">
            <Text class="flex-1 text-xs text-muted-foreground" />
            <Each of={["return", "volatility", "ratio"]} key={(id) => id}>
              {(id) => <Text class="w-20 text-right text-xs text-muted-foreground">{t(`charts.scatter.${id()}`)}</Text>}
            </Each>
          </View>
          <Each of={rows()} key={(row) => row.id}>
            {(row) => (
              <View
                role="button"
                testID={`risk-point-${row().name}`}
                accessibilityState={{ expanded: picked() === row().id }}
                onPress={() => picked.set(picked() === row().id ? "" : row().id)}
                class="flex-row items-center gap-2 rounded-md py-0.5 active:opacity-70"
                classList={{ "bg-muted": picked() === row().id }}
              >
                <Text class="line-clamp-1 flex-1 text-xs text-foreground">{row().name}</Text>
                <Text class="w-20 text-right text-xs text-foreground">{percentText(row().annual)}</Text>
                <Text class="w-20 text-right text-xs text-foreground">{percentText(row().volatility)}</Text>
                <Text class="w-20 text-right text-xs text-foreground">{ratioText(row().sharpe)}</Text>
              </View>
            )}
          </Each>
        </View>
        <If when={rows().some((row) => row.id === picked())} else={<Text class="text-xs text-muted-foreground">{t("charts.scatter.pick")}</Text>}>
          <Each of={[picked()]} key={(id) => id}>{(id) => <RiskStats id={id()} />}</Each>
        </If>
      </If>
    </View>
  );
}
