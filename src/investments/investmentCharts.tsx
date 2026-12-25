// The investment charts over time: one instrument's price with its trades,
// accounts and instruments against each other, returns by month, realized
// gains, and the portfolio against its target weights.
//
// Marks whose rows change read them by field name: a plot reads a function's
// values once and keeps drawing them after the rows change.

import { computed, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { Bar, Dot, Grid, Line, Plot, PlotAxis } from "nsh/base/plot";
import { t } from "nsh/i18n";
import type { Instrument, Transaction } from "wealth-native";
import { compactMoney, dayLabel, LegendChip, percentText, sample, seriesColor, SERIES, tickIndices, TooltipCard } from "../ui/charts";
import { historyBusy, loadPriceHistory } from "../quotes/priceHistory";
import {
  allocationName,
  allocationReport,
  INSTRUMENT_TYPES,
  monthlyReturns,
  periodBounds,
  realizedReport,
  type AllocationRow,
  type ConsumptionPeriod,
} from "../analytics/reports";
import { amountsMasked, secureGet, secureSet } from "../settings/security";
import { applyPayload, decimalText, money, parseMinor, priceHistory, returnHistory, shown, today } from "../data/state";
import { Button, Chip } from "../ui/ui";
import { scoped } from "./portfolios";

const PRICE_SCALE = 1e8;
const AXIS_CLASS = "text-[10px] text-muted-foreground";

// ---------- ranges ----------

const RANGES: Record<string, number | null> = { "3m": 3, "6m": 6, "1y": 12, "3y": 36, all: null };

/** The first day of a range ending today; empty for all of it. */
export function rangeStart(range: string): string {
  const months = RANGES[range];
  return months ? periodBounds(`last-${months}-month`, today()).start : "";
}

export function RangeChips(props: { value: string; onChange: (range: string) => void; testPrefix: string }) {
  return (
    <View class="flex-row flex-wrap gap-1.5">
      <Each of={Object.keys(RANGES)} key={(id) => id}>
        {(id) => (
          <Chip
            label={t(`charts.range.${id()}`)}
            selected={props.value === id()}
            testID={`${props.testPrefix}-${id()}`}
            onPress={() => props.onChange(id())}
          />
        )}
      </Each>
    </View>
  );
}

function signColor(value: number): string {
  return value > 0 ? "text-rise" : value < 0 ? "text-fall" : "text-foreground";
}

function baseMoney(minor: number): string {
  return money(minor, shown().baseScale, shown().baseCurrency);
}

// ---------- one instrument's price ----------

interface PriceRow {
  day: string;
  price: number;
  /** Units bought and sold up to this row since the one before it. */
  bought: number;
  sold: number;
  /** Where the marks go: the price, or NaN without a trade. */
  buyAt: number;
  sellAt: number;
  cost: number;
}

/** The price of one instrument with its average cost and the days it was
 * bought and sold. `averageCost` is per unit, in the valuation currency. */
export function PriceChart(props: { item: Instrument; trades: Transaction[]; averageCost: number | null }) {
  void loadPriceHistory([props.item]);
  const range = signal("1y");
  const hover = signal<number | null>(null);
  const cost = () => (amountsMasked() ? null : props.averageCost);
  const history = computed(() => {
    void shown();
    return priceHistory(props.item.id);
  });
  const rows = computed((): PriceRow[] => {
    const start = rangeStart(range());
    const points = history().points.filter((point) => point.day >= start);
    const picked = sample(points, 240).map((point): PriceRow => ({
      day: point.day,
      price: point.priceScaled / PRICE_SCALE,
      bought: 0,
      sold: 0,
      buyAt: Number.NaN,
      sellAt: Number.NaN,
      cost: cost() ?? Number.NaN,
    }));
    const first = points[0]?.day ?? "";
    for (const tx of props.trades) {
      if (tx.occurredOn < first || (tx.tradeSide !== "buy" && tx.tradeSide !== "sell")) continue;
      // A trade on a day without a drawn price marks the next one drawn.
      const row = picked.find((candidate) => candidate.day >= tx.occurredOn) ?? picked[picked.length - 1];
      const units = Math.abs(tx.securityQuantity) / 1e8;
      if (tx.tradeSide === "buy") {
        row.bought += units;
        row.buyAt = row.price;
      } else {
        row.sold += units;
        row.sellAt = row.price;
      }
    }
    return picked;
  });
  const scaleOf = () => shown().currencies.find((currency) => currency.code === history().currency)?.scale ?? props.item.scale;
  // Unit prices are market facts, so amount masking leaves them readable;
  // what the user paid and how much is theirs is masked.
  const priceText = (value: number) => {
    const scale = value < 1 ? Math.max(scaleOf(), 6) : scaleOf();
    return `${value.toFixed(scale)} ${history().currency}`;
  };
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  const tooltipRows = () => {
    const row = hovered();
    if (!row) return [];
    const lines: { label: string; value: string; color?: string }[] = [
      { label: t("charts.price.price"), value: priceText(row.price), color: token("chart-1") },
    ];
    const units = (value: number) => (amountsMasked() ? "••••" : String(Number(value.toFixed(8))));
    if (row.bought > 0) lines.push({ label: t("charts.price.buy"), value: units(row.bought), color: token("chart-2") });
    if (row.sold > 0) lines.push({ label: t("charts.price.sell"), value: units(row.sold), color: token("chart-4") });
    return lines;
  };
  return (
    <View testID={`price-history-${props.item.ticker}`} class="gap-2 py-1">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Text class="text-sm font-medium text-foreground">{t("charts.price.title")}</Text>
        <RangeChips value={range()} onChange={(next) => { hover.set(null); range.set(next); }} testPrefix="price-range" />
      </View>
      <If
        when={rows().length >= 2}
        else={
          <Text class="text-xs text-muted-foreground">
            {t(historyBusy() ? "charts.price.loading" : "charts.price.empty")}
          </Text>
        }
      >
        <Plot
          testID={`price-chart-${props.item.ticker}`}
          data={rows()}
          y="price"
          class="h-40 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.price.label", { name: props.item.ticker })}
          crossLineClass="w-px bg-border"
          dotClass="h-2 w-2 rounded-full bg-chart-1 border border-card"
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={<TooltipCard title={hovered()?.day ?? ""} rows={tooltipRows()} />}
        >
          <Grid ticks={4} class="stroke-border" />
          <Line y="price" curve="linear" class="stroke-chart-1" style={{ strokeWidth: 2 }} />
          <Line
            y="cost"
            curve="linear"
            hoverDotClass="hidden"
            class="stroke-chart-3"
            style={{ strokeDasharray: "4 4", strokeWidth: 1.5 }}
          />
          <Dot value="buyAt" r={4} class="fill-chart-2" />
          <Dot value="sellAt" r={4} class="fill-chart-4" />
          <PlotAxis
            placement="left"
            ticks={4}
            format={(value) => Number(value.toPrecision(4)).toLocaleString()}
            labelClass={`pr-1.5 ${AXIS_CLASS}`}
          />
          <PlotAxis
            placement="bottom"
            tickValues={tickIndices(rows().length)}
            format={(value) => dayLabel(rows()[value]?.day ?? "", rows()[0]?.day ?? "", rows()[rows().length - 1]?.day ?? "")}
            labelClass={`pt-1 ${AXIS_CLASS}`}
          />
        </Plot>
        <View class="flex-row flex-wrap gap-3">
          <LegendChip color={token("chart-1")} label={t("charts.price.price")} />
          <If when={cost() !== null}>
            <View testID="price-average-cost">
              <LegendChip color={token("chart-3")} label={`${t("charts.price.cost")} ${priceText(cost() ?? 0)}`} dashed />
            </View>
          </If>
          <If when={rows().some((row) => row.bought > 0)}>
            <LegendChip color={token("chart-2")} label={t("charts.price.buy")} />
          </If>
          <If when={rows().some((row) => row.sold > 0)}>
            <LegendChip color={token("chart-4")} label={t("charts.price.sell")} />
          </If>
        </View>
      </If>
    </View>
  );
}

// ---------- accounts and instruments against each other ----------

const COMPARE_KEY = "wealth.analytics.compare";
const MAX_SERIES = SERIES.length;
const ALL_ACCOUNTS = "account:";

const compared = signal<string[] | null>(null);
const compareRange = signal("1y");
let compareLoaded = false;

/** What can be compared: `account:<id>` (empty id: all as one),
 * `portfolio:<id>` and `instrument:<id>`. */
export function compareOptions(): { id: string; name: string }[] {
  const accounts = shown().performance.map((row) => ({ id: `account:${row.accountId}`, name: row.accountName }));
  const instruments = shown().instruments
    .filter((item) => item.instrumentType !== "option")
    .map((item) => ({ id: `instrument:${item.id}`, name: item.ticker }));
  return [
    ...(accounts.length > 1 ? [{ id: ALL_ACCOUNTS, name: t("charts.returns.all") }] : []),
    ...shown().portfolios.map((item) => ({ id: `portfolio:${item.id}`, name: item.name })),
    ...accounts,
    ...instruments,
  ];
}

function compareSelection(): string[] {
  const options = compareOptions().map((option) => option.id);
  const saved = compared()?.filter((id) => options.includes(id));
  if (saved) return saved;
  const benchmark = `instrument:${shown().benchmarkInstrumentId}`;
  return options.filter((id) => id.startsWith("account:")).slice(0, MAX_SERIES - 1)
    .concat(options.includes(benchmark) ? [benchmark] : []);
}

/** One line's growth index by day. */
export function growthOf(id: string): { day: string; value: number }[] {
  const [kind, key] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
  if (kind !== "instrument") {
    return returnHistory(key).filter((point) => point.priced).map((point) => ({ day: point.day, value: 1 + point.twr }));
  }
  // The user's own trade price is no market price to measure a return from.
  return priceHistory(key).points.filter((point) => point.source !== "trade")
    .map((point) => ({ day: point.day, value: point.priceScaled }));
}

/** The returns of the up to five lines on one day; NaN without one. */
interface CompareRow {
  day: string;
  s0: number;
  s1: number;
  s2: number;
  s3: number;
  s4: number;
}

const returnAt = (row: CompareRow | null | undefined, index: number): number =>
  row ? [row.s0, row.s1, row.s2, row.s3, row.s4][index] : Number.NaN;

/** Every line's return since the range began, on the days any of them has. A
 * line that begins later starts from zero on its own first day. */
function compareRows(lines: { day: string; value: number }[][], start: string): CompareRow[] {
  const days = [...new Set(lines.flatMap((line) => line.map((point) => point.day)))].filter((day) => day >= start).sort();
  const cursors = lines.map(() => 0);
  const bases = lines.map(() => Number.NaN);
  const returnOn = (day: string, index: number): number => {
    const line = lines[index];
    if (!line) return Number.NaN;
    while (cursors[index] < line.length && line[cursors[index]].day <= day) cursors[index] += 1;
    const value = line[cursors[index] - 1]?.value ?? Number.NaN;
    if (Number.isNaN(bases[index]) && value > 0) bases[index] = value;
    return value / bases[index] - 1;
  };
  return days.map((day) => ({
    day,
    s0: returnOn(day, 0),
    s1: returnOn(day, 1),
    s2: returnOn(day, 2),
    s3: returnOn(day, 3),
    s4: returnOn(day, 4),
  }));
}

export function ComparePanel() {
  if (!compareLoaded) {
    compareLoaded = true;
    void secureGet(COMPARE_KEY).then((raw) => {
      if (raw && compared() === null) compared.set(JSON.parse(raw) as string[]);
    }).catch(() => undefined);
  }
  const hover = signal<number | null>(null);
  const selection = computed(() => compareSelection());
  const lines = computed(() => {
    void shown();
    return selection().map(growthOf);
  });
  const rows = computed(() => sample(compareRows(lines(), rangeStart(compareRange())), 240));
  const name = (id: string) => compareOptions().find((option) => option.id === id)?.name ?? id;
  const toggle = (id: string) => {
    const next = selection().includes(id) ? selection().filter((item) => item !== id) : [...selection(), id];
    if (next.length > MAX_SERIES) return;
    hover.set(null);
    compared.set(next);
    void secureSet(COMPARE_KEY, JSON.stringify(next));
    const item = shown().instruments.find((candidate) => id === `instrument:${candidate.id}`);
    if (item) void loadPriceHistory([item]);
  };
  const hovered = () => {
    const index = hover();
    return index === null ? null : rows()[index] ?? null;
  };
  const final = (index: number) => returnAt(rows()[rows().length - 1], index);
  return (
    <View class="gap-3">
      <RangeChips value={compareRange()} onChange={(next) => { hover.set(null); compareRange.set(next); }} testPrefix="compare-range" />
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={compareOptions()} key={(option) => option.id}>
          {(option) => (
            <Chip
              label={option().name}
              selected={selection().includes(option().id)}
              disabled={!selection().includes(option().id) && selection().length >= MAX_SERIES}
              testID={`compare-${option().id}`}
              onPress={() => toggle(option().id)}
            />
          )}
        </Each>
      </View>
      <If when={selection().length >= MAX_SERIES}>
        <Text class="text-xs text-muted-foreground">{t("charts.returns.limit", { count: MAX_SERIES })}</Text>
      </If>
      <If
        when={rows().length >= 2 && selection().length > 0}
        else={<Text class="text-sm text-muted-foreground">{t(historyBusy() ? "charts.price.loading" : "charts.returns.empty")}</Text>}
      >
        <Plot
          testID="analytics-compare-chart"
          data={rows()}
          class="h-48 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.returns.label")}
          crossLineClass="w-px bg-border"
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={hovered()?.day ?? ""}
              rows={selection().map((id, index) => ({
                label: name(id),
                value: percentText(returnAt(hovered(), index), 2),
                color: seriesColor(index),
              }))}
            />
          }
        >
          <Line y={() => 0} curve="linear" hoverDotClass="hidden" class="stroke-muted-foreground/50" style={{ strokeDasharray: "4 4" }} />
          <Line y="s0" curve="linear" class="stroke-chart-1" style={{ strokeWidth: 2 }} />
          <Line y="s1" curve="linear" class="stroke-chart-2" style={{ strokeWidth: 2 }} />
          <Line y="s2" curve="linear" class="stroke-chart-3" style={{ strokeWidth: 2 }} />
          <Line y="s3" curve="linear" class="stroke-chart-4" style={{ strokeWidth: 2 }} />
          <Line y="s4" curve="linear" class="stroke-chart-5" style={{ strokeWidth: 2 }} />
          <PlotAxis placement="left" ticks={4} format={(value) => percentText(value, 0)} labelClass={`pr-1.5 ${AXIS_CLASS}`} />
          <PlotAxis
            placement="bottom"
            tickValues={tickIndices(rows().length)}
            format={(value) => dayLabel(rows()[value]?.day ?? "", rows()[0]?.day ?? "", rows()[rows().length - 1]?.day ?? "")}
            labelClass={`pt-1 ${AXIS_CLASS}`}
          />
        </Plot>
        <View class="gap-1.5">
          <Each of={selection()} key={(id) => id}>
            {(id, index) => (
              <View class="flex-row items-center justify-between gap-2">
                <LegendChip color={seriesColor(index())} label={name(id())} />
                <Text testID={`compare-return-${id()}`} class={`text-xs font-medium ${signColor(final(index()))}`}>
                  {percentText(final(index()), 2)}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

// ---------- returns by month ----------

const monthlyAccount = signal("");

export function MonthlyReturnsPanel() {
  const accounts = () => [
    ...shown().portfolios.map((item) => ({ accountId: item.id, accountName: item.name })),
    ...shown().performance,
  ];
  const account = () => (accounts().some((row) => row.accountId === monthlyAccount()) ? monthlyAccount() : "");
  const members = () => shown().portfolios.find((item) => item.id === account())?.accountIds ?? [];
  const years = computed(() => {
    void shown();
    return monthlyReturns(returnHistory(account()));
  });
  // The color is full at ±10%.
  const tint = (value: number | null) => (value === null ? 0 : Math.min(1, Math.abs(value) / 0.1) * 0.45);
  return (
    <View class="gap-3">
      <If when={accounts().length > 1}>
        <View class="flex-row flex-wrap gap-1.5">
          <Each
            of={[{ accountId: "", accountName: t("charts.returns.all") }, ...accounts()]}
            key={(row) => row.accountId}
          >
            {(row) => (
              <Chip
                label={row().accountName}
                selected={account() === row().accountId}
                testID={`monthly-account-${row().accountId || "all"}`}
                onPress={() => monthlyAccount.set(row().accountId)}
              />
            )}
          </Each>
        </View>
      </If>
      <If when={years().length > 0} else={<Text class="text-sm text-muted-foreground">{t("charts.monthly.empty")}</Text>}>
        <Each of={years()} key={(row) => row.year}>
          {(row) => (
            <View testID={`monthly-${row().year}`} class="gap-1">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-xs font-medium text-muted-foreground">{t("charts.monthly.year", { year: row().year })}</Text>
                <Text testID={`monthly-total-${row().year}`} class={`text-sm font-medium ${signColor(row().total)}`}>
                  {percentText(row().total, 2)}
                </Text>
              </View>
              <View class="flex-row flex-wrap">
                <Each of={row().months.map((value, index) => ({ value, month: index + 1 }))} key={(cell) => cell.month}>
                  {(cell) => (
                    <View class="p-0.5" style={{ width: "16.66%" }}>
                      <View class="items-center overflow-hidden rounded-md bg-muted/40 py-1.5">
                        <View
                          class="absolute inset-0"
                          style={{ backgroundColor: token((cell().value ?? 0) >= 0 ? "rise" : "fall"), opacity: tint(cell().value) }}
                        />
                        <Text class={AXIS_CLASS}>{t("charts.monthly.month", { month: cell().month })}</Text>
                        <Text testID={`monthly-${row().year}-${cell().month}`} class="text-xs text-foreground">
                          {cell().value === null ? "—" : percentText(cell().value ?? 0)}
                        </Text>
                      </View>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          )}
        </Each>
        <If when={shown().performance.some((row) => (account() === "" || members().includes(row.accountId) || row.accountId === account()) && (row.missingPrices || row.missingFx || row.estimatedFx))}>
          <Text testID="monthly-partial" class="text-xs text-down">{t("charts.monthly.partial")}</Text>
        </If>
      </If>
    </View>
  );
}

// ---------- realized gains ----------

export function RealizedPanel(props: { period: ConsumptionPeriod }) {
  const hover = signal<number | null>(null);
  const report = computed(() => {
    const bounds = periodBounds(props.period, today());
    return realizedReport(scoped(), bounds.start, bounds.end);
  });
  const months = () => report().months.slice(-24).map((row) => ({ ...row, sign: row.minor >= 0 ? "up" : "down" }));
  const hovered = () => {
    const index = hover();
    return index === null ? null : months()[index] ?? null;
  };
  const stats = () => [
    { id: "total", minor: report().totalMinor },
    { id: "gains", minor: report().gainMinor },
    { id: "losses", minor: report().lossMinor },
  ];
  return (
    <View class="gap-3">
      <If when={report().instruments.length > 0} else={<Text class="text-sm text-muted-foreground">{t("charts.realized.empty")}</Text>}>
        <View class="flex-row flex-wrap gap-4">
          <Each of={stats()} key={(stat) => stat.id}>
            {(stat) => (
              <View class="min-w-28 flex-1 gap-1">
                <Text class="text-xs text-muted-foreground">{t(`charts.realized.${stat().id}`)}</Text>
                <Text testID={`realized-${stat().id}`} class={`text-lg font-semibold ${signColor(stat().minor)}`}>
                  {baseMoney(stat().minor)}
                </Text>
              </View>
            )}
          </Each>
        </View>
        <Plot
          testID="analytics-realized-chart"
          data={months()}
          xScale={{ type: "band", paddingInner: 0.3, maxBandWidth: 28 }}
          class="h-36 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.realized.label")}
          crossLineClass="w-full bg-muted/60"
          onHoverChange={(event) => hover.set(event.index)}
          colorScale={{ type: "ordinal", domain: ["up", "down"], range: [token("rise"), token("fall")] }}
          tooltipContent={
            <TooltipCard
              title={hovered()?.month ?? ""}
              rows={[{ label: t("charts.realized.total"), value: baseMoney(hovered()?.minor ?? 0) }]}
            />
          }
        >
          <Grid ticks={3} class="stroke-border" />
          <Bar value="minor" color="sign" cornerRadii={2} inactiveOpacity={0.45} />
          <PlotAxis
            placement="left"
            ticks={3}
            format={(value) => compactMoney(value, shown().baseScale, shown().baseCurrency)}
            labelClass={`pr-1.5 ${AXIS_CLASS}`}
          />
          <PlotAxis
            placement="bottom"
            ticks={Math.min(6, months().length)}
            format={(value) => months()[value]?.month.slice(2) ?? ""}
            labelClass={`pt-1 ${AXIS_CLASS}`}
          />
        </Plot>
        <Each of={report().instruments.slice(0, 10)} key={(row) => row.id}>
          {(row) => (
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-sm text-foreground">{row().name}</Text>
              <Text testID={`realized-instrument-${row().name}`} class={`text-sm font-medium ${signColor(row().minor)}`}>
                {baseMoney(row().minor)}
              </Text>
            </View>
          )}
        </Each>
      </If>
      <If when={report().missingFx}>
        <Text class="text-xs text-down">{t("charts.realized.missingFx")}</Text>
      </If>
    </View>
  );
}

// ---------- target weights ----------

/** Shares of the total in basis points that add up to exactly 10000. */
function currentWeights(rows: AllocationRow[]): Map<string, number> {
  const positive = rows.filter((row) => row.minor > 0).sort((left, right) => right.minor - left.minor);
  const total = positive.reduce((sum, row) => sum + row.minor, 0);
  const weights = new Map(positive.map((row) => [row.id, Math.round((row.minor / total) * 10_000)]));
  const rest = 10_000 - [...weights.values()].reduce((sum, weight) => sum + weight, 0);
  if (positive.length > 0) weights.set(positive[0].id, (weights.get(positive[0].id) ?? 0) + rest);
  return weights;
}

const weightText = (bps: number) => decimalText(bps, 2).replace(/\.?0+$/, "");

function TargetEditor(props: { onDone: () => void }) {
  const saved = shown().allocationTargets;
  const dimension = signal(saved.dimension);
  const tolerance = signal(weightText(saved.toleranceBps));
  const drafts = signal<Record<string, string>>(
    Object.fromEntries(saved.targets.map((target) => [target.id, weightText(target.weightBps)])),
  );
  const message = signal<string | null>(null);
  const ids = () => {
    const present = allocationReport(shown(), dimension()).rows.map((row) => row.id);
    return [...new Set([...(dimension() === "type" ? INSTRUMENT_TYPES : present.filter((id) => id !== "cash")), "cash"])];
  };
  const weights = () =>
    ids().map((id) => ({ id, bps: drafts()[id]?.trim() ? parseMinor(drafts()[id], 2) : 0 }));
  const sum = () => weights().reduce((total, weight) => total + (weight.bps ?? 0), 0);
  const save = (targets: { id: string; weight_bps: number }[]) => {
    const toleranceBps = parseMinor(tolerance(), 2);
    if (toleranceBps === null) {
      message.set(t("charts.targets.invalid"));
      return;
    }
    const ok = applyPayload({
      type: "set_allocation_targets",
      dimension: dimension(),
      tolerance_bps: toleranceBps,
      targets,
    });
    if (ok) props.onDone();
    else message.set(t("charts.targets.failed"));
  };
  const submit = () => {
    if (weights().some((weight) => weight.bps === null || weight.bps < 0)) {
      message.set(t("charts.targets.invalid"));
      return;
    }
    save(weights().flatMap((weight) => (weight.bps ? [{ id: weight.id, weight_bps: weight.bps }] : [])));
  };
  const field = "w-24 rounded-(--radius) border border-input bg-background px-2.5 py-1.5 text-right text-sm text-foreground";
  return (
    <View testID="target-editor" class="gap-3">
      <View class="flex-row gap-1.5">
        <Each of={["type", "instrument"]} key={(id) => id}>
          {(id) => (
            <Chip
              label={t(`charts.targets.${id()}`)}
              selected={dimension() === id()}
              testID={`target-dimension-${id()}`}
              onPress={() => {
                if (dimension() === id()) return;
                dimension.set(id());
                drafts.set({});
                message.set(null);
              }}
            />
          )}
        </Each>
      </View>
      <Each of={ids()} key={(id) => id}>
        {(id) => (
          <View class="flex-row items-center justify-between gap-3">
            <Text class="flex-1 text-sm text-foreground">{allocationName(shown(), dimension(), id())}</Text>
            <Input
              testID={`target-weight-${id()}`}
              accessibilityLabel={allocationName(shown(), dimension(), id())}
              value={drafts()[id()] ?? ""}
              placeholder="0"
              keyboardType="decimal-pad"
              onChange={(event) => {
                drafts.set({ ...drafts(), [id()]: event.value });
                message.set(null);
              }}
              class={field}
            />
          </View>
        )}
      </Each>
      <View class="h-px bg-border" />
      <View class="flex-row items-center justify-between gap-3">
        <Text class="flex-1 text-sm text-foreground">{t("charts.targets.tolerance")}</Text>
        <Input
          testID="target-tolerance"
          accessibilityLabel={t("charts.targets.tolerance")}
          value={tolerance()}
          keyboardType="decimal-pad"
          onChange={(event) => tolerance.set(event.value)}
          class={field}
        />
      </View>
      <Text testID="target-sum" class={`text-xs ${sum() === 10_000 ? "text-muted-foreground" : "text-down"}`}>
        {t("charts.targets.sum", { sum: weightText(sum()) || "0" })}
      </Text>
      <If when={message() !== null}>
        <Text testID="target-message" class="text-xs text-down">{message() ?? ""}</Text>
      </If>
      <View class="flex-row flex-wrap gap-2">
        <Button testID="target-save" label={t("charts.targets.save")} disabled={sum() !== 10_000} onPress={submit} />
        <Button
          testID="target-fill"
          label={t("charts.targets.fill")}
          variant="ghost"
          onPress={() => {
            const current = currentWeights(allocationReport(shown(), dimension()).rows);
            drafts.set(Object.fromEntries([...current].map(([id, bps]) => [id, weightText(bps)])));
            message.set(null);
          }}
        />
        <Button testID="target-cancel" label={t("charts.targets.cancel")} variant="ghost" onPress={props.onDone} />
        <If when={saved.targets.length > 0}>
          <Button testID="target-clear" label={t("charts.targets.clear")} variant="ghost" onPress={() => save([])} />
        </If>
      </View>
    </View>
  );
}

export function TargetsPanel() {
  const editing = signal(false);
  const targets = () => shown().allocationTargets;
  const report = computed(() => allocationReport(shown(), targets().dimension));
  const percent = (share: number): `${number}%` => `${Math.min(100, Math.max(0, share * 100))}%`;
  const band = () => targets().toleranceBps / 10_000;
  return (
    <If when={!editing()} else={<TargetEditor onDone={() => editing.set(false)} />}>
      <View class="gap-3">
        <If
          when={targets().targets.length > 0}
          else={<Text class="text-sm text-muted-foreground">{t("charts.targets.empty")}</Text>}
        >
          <Each of={report().rows} key={(row) => row.id}>
            {(row) => (
              <View testID={`target-row-${row().id}`} class="gap-1.5">
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="flex-1 text-sm font-medium text-foreground">{row().name}</Text>
                  <Text testID={`target-trade-${row().id}`} class={`text-xs ${row().outOfRange ? "text-down" : "text-muted-foreground"}`}>
                    {row().outOfRange
                      ? t(row().tradeMinor > 0 ? "charts.targets.under" : "charts.targets.over", { amount: baseMoney(Math.abs(row().tradeMinor)) })
                      : t("charts.targets.inRange")}
                  </Text>
                </View>
                {/* The current weight as a bar, the allowed range behind it
                    and the target as a line across. */}
                <View class="h-3 overflow-hidden rounded-sm bg-muted">
                  <View
                    class="absolute top-0 bottom-0 bg-chart-3/30"
                    style={{
                      left: percent(row().target - band()),
                      width: percent(Math.min(1, row().target + band()) - Math.max(0, row().target - band())),
                    }}
                  />
                  <View class="absolute left-0 rounded-sm bg-chart-1" style={{ top: 3, bottom: 3, width: percent(row().weight) }} />
                  <View class="absolute top-0 bottom-0 bg-foreground" style={{ left: percent(Math.min(0.995, row().target)), width: 2 }} />
                </View>
                <Text testID={`target-weights-${row().id}`} class="text-xs text-muted-foreground">
                  {t("charts.targets.weights", { weight: percentText(row().weight), target: percentText(row().target) })}
                </Text>
              </View>
            )}
          </Each>
          <If when={report().missing}>
            <Text class="text-xs text-down">{t("charts.targets.missing")}</Text>
          </If>
        </If>
        <View class="flex-row">
          <Button
            testID="target-edit"
            label={t(targets().targets.length > 0 ? "charts.targets.edit" : "charts.targets.set")}
            variant="ghost"
            onPress={() => editing.set(true)}
          />
        </View>
      </View>
    </If>
  );
}
