// The candle chart: price with moving averages, volume, and the user's own
// trades and cost on an asset they hold.

import { computed, effect, signal, Text, token, View } from "nsh";
import type { JSX } from "nsh";
import { Bar, Dot, Grid, Line, Plot, PlotAxis, Rule } from "nsh/base/plot";
import { t } from "nsh/i18n";
import type { Transaction } from "wealth-native";
import { CANDLE_INTERVALS, loadCandles, type Candle, type CandleInterval, type CandleSeries, type MarketAsset } from "../quotes/candles";
import { amountsMasked } from "../settings/security";
import { LegendChip, percentText, tickIndices } from "../ui/charts";
import { Button, Chip, layout } from "../ui/ui";

const REFRESH_MS = 60_000;
const ZOOMS = [30, 60, 120, 240];
const AVERAGES = [5, 10, 20] as const;
const AXIS_CLASS = "text-[10px] text-muted-foreground";

/** The interval every chart opens with: the last one chosen. */
const interval = signal<CandleInterval>("1d");

interface CandleRow extends Candle {
  direction: "up" | "down";
  /** The body, never thinner than a hair so a day that ends where it began
   * still shows. */
  bodyLow: number;
  bodyHigh: number;
  ma5: number;
  ma10: number;
  ma20: number;
  /** Where the user's trades are marked, or NaN. */
  bought: number;
  sold: number;
  cost: number;
}

function average(candles: Candle[], end: number, count: number): number {
  if (end + 1 < count) return Number.NaN;
  let sum = 0;
  for (let index = end + 1 - count; index <= end; index += 1) sum += candles[index].close;
  return sum / count;
}

/** `like`: the price whose decimals to use, for a difference between two. */
function priceText(value: number, like = value): string {
  if (!Number.isFinite(value)) return "—";
  // A coin may cost millionths: four digits past the zeros.
  const places = like >= 10 ? 2 : like >= 1 ? 4 : like > 0 ? Math.min(12, 3 - Math.floor(Math.log10(like))) : 2;
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: places });
}

/** A price on the axis, which has no room for a row of zeros. */
const axisPrice = (value: number) => (value > 0 && value < 0.001 ? value.toExponential(2) : priceText(value));

function volumeText(value: number): string {
  for (const [size, unit] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]] as const) {
    if (value >= size) return `${(value / size).toFixed(2)}${unit}`;
  }
  return String(Math.round(value));
}

export function CandleChart(props: {
  asset: MarketAsset;
  trades?: Transaction[];
  /** Per unit, in the asset's own currency. */
  averageCost?: number | null;
  /** Shown instead when no source has the asset's prices. */
  empty: () => JSX.Element;
}) {
  const series = signal<CandleSeries | null>(null);
  const daily = signal<CandleSeries | null>(null);
  const busy = signal(true);
  const hover = signal<number | null>(null);
  const zoom = signal(layout() === "compact" ? 1 : 2);
  /** Candles hidden after the last one shown. */
  const back = signal(0);

  // Loads what is chosen, then keeps it current while the chart is open.
  effect(() => {
    const asset = props.asset;
    const wanted = interval();
    let open = true;
    busy.set(true);
    const load = async () => {
      const [next, days] = await Promise.all([loadCandles(asset, wanted), loadCandles(asset, "1d")]);
      if (!open) return;
      // Not every listing has every interval; the days are the most common.
      if (!next && days) interval.set("1d");
      series.set(next ?? days);
      daily.set(days);
      busy.set(false);
    };
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => {
      open = false;
      clearInterval(timer);
    };
  });

  const candles = () => series()?.candles ?? [];
  const flat = () => series()?.flat === true;
  const end = () => Math.max(0, candles().length - back());
  const start = () => Math.max(0, end() - ZOOMS[zoom()]);
  const bounds = computed((): [number, number] => {
    const shown = candles().slice(start(), end());
    if (shown.length === 0) return [0, 1];
    const low = Math.min(...shown.map((candle) => candle.low));
    const high = Math.max(...shown.map((candle) => candle.high));
    const room = (high - low || high * 0.02) * 0.06;
    return [low - room, high + room];
  });
  const rows = computed((): CandleRow[] => {
    const all = candles();
    const [bottom, top] = bounds();
    const hair = (top - bottom) * 0.003;
    // A cost far from the prices in view would only flatten them.
    const cost = amountsMasked() || !props.averageCost || series()?.currency !== props.asset.currency
      || props.averageCost < bottom || props.averageCost > top ? Number.NaN : props.averageCost;
    const picked = all.slice(start(), end()).map((candle, index): CandleRow => {
      const middle = (candle.open + candle.close) / 2;
      const half = Math.max(Math.abs(candle.close - candle.open) / 2, hair);
      const place = start() + index;
      return {
        ...candle,
        direction: candle.close >= candle.open ? "up" : "down",
        bodyLow: middle - half,
        bodyHigh: middle + half,
        ma5: average(all, place, 5),
        ma10: average(all, place, 10),
        ma20: average(all, place, 20),
        bought: Number.NaN,
        sold: Number.NaN,
        cost,
      };
    });
    // The book knows a trade's day, not its minute.
    if (interval() === "5m" || interval() === "60m") return picked;
    const next = all[end()]?.at ?? "9999";
    for (const trade of props.trades ?? []) {
      if (trade.reversedBy || trade.reverses || trade.occurredOn >= next) continue;
      const row = picked.findLast((candle) => candle.at <= trade.occurredOn);
      if (!row) continue;
      if (trade.tradeSide === "buy") row.bought = row.low;
      if (trade.tradeSide === "sell") row.sold = row.high;
    }
    return picked;
  });
  const focus = () => rows()[hover() ?? rows().length - 1] ?? null;
  const focusChange = () => {
    const place = start() + (hover() ?? rows().length - 1);
    const before = candles()[place - 1];
    return before ? candles()[place].close / before.close - 1 : Number.NaN;
  };
  /** The latest price against the close of the day before. */
  const latest = () => {
    const days = daily()?.candles ?? [];
    const [before, last] = [days[days.length - 2], days[days.length - 1]];
    return last ? { price: last.close, at: last.at, change: before ? last.close - before.close : Number.NaN, rate: before ? last.close / before.close - 1 : Number.NaN } : null;
  };
  const tone = (value: number) => (value > 0 ? "text-rise" : value < 0 ? "text-fall" : "text-foreground");
  const move = (change: () => void) => {
    hover.set(null);
    change();
  };
  const step = () => Math.ceil(ZOOMS[zoom()] / 2);
  const axisLabel = (place: number) => {
    const at = rows()[place]?.at ?? "";
    if (interval() === "5m" || interval() === "60m") return at.slice(5);
    return interval() === "1d" ? at.slice(2) : at.slice(0, 7);
  };

  return (
    <If
      when={series() !== null}
      else={busy() ? <Text testID="candles-loading" class="py-8 text-center text-sm text-muted-foreground">{t("market.loading")}</Text> : props.empty()}
    >
      <View testID="candles" class="gap-3">
        <If when={latest()}>
          {(quote) => (
            <View class="gap-0.5">
              <View class="flex-row flex-wrap items-baseline gap-2">
                <Text testID="candles-price" class={`text-2xl font-semibold ${tone(quote().change)}`}>{priceText(quote().price)}</Text>
                <Text class="text-xs text-muted-foreground">{series()?.currency ?? ""}</Text>
                <Text testID="candles-change" class={`text-sm font-medium ${tone(quote().change)}`}>
                  {Number.isFinite(quote().change) ? `${quote().change > 0 ? "+" : quote().change < 0 ? "-" : ""}${priceText(Math.abs(quote().change), quote().price)} (${percentText(quote().rate, 2)})` : ""}
                </Text>
              </View>
              <Text class="text-xs text-muted-foreground">{t("market.asOf", { day: quote().at })}</Text>
            </View>
          )}
        </If>
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row flex-wrap gap-1.5">
            <Each of={flat() ? [] : CANDLE_INTERVALS} key={(id) => id}>
              {(id) => (
                <Chip label={t(`market.interval.${id()}`)} selected={interval() === id()} testID={`candles-${id()}`} onPress={() => move(() => { back.set(0); interval.set(id()); })} />
              )}
            </Each>
          </View>
          <View class="flex-row">
            <Button testID="candles-earlier" variant="quiet" label="‹" disabled={start() === 0} onPress={() => move(() => back.set(Math.min(back() + step(), candles().length - ZOOMS[zoom()])))} />
            <Button testID="candles-later" variant="quiet" label="›" disabled={back() === 0} onPress={() => move(() => back.set(Math.max(0, back() - step())))} />
            <Button testID="candles-out" variant="quiet" label="−" disabled={zoom() === ZOOMS.length - 1} onPress={() => move(() => zoom.set(Math.min(ZOOMS.length - 1, zoom() + 1)))} />
            <Button testID="candles-in" variant="quiet" label="＋" disabled={zoom() === 0} onPress={() => move(() => zoom.set(Math.max(0, zoom() - 1)))} />
          </View>
        </View>
        <If when={focus()}>
          {(row) => (
            <View testID="candles-readout" class="flex-row flex-wrap gap-x-3 gap-y-0.5">
              <Text class="text-xs font-medium text-foreground">{row().at}</Text>
              <Each
                of={flat() ? [["close", priceText(row().close)]] : [
                  ["open", priceText(row().open)],
                  ["high", priceText(row().high)],
                  ["low", priceText(row().low)],
                  ["close", priceText(row().close)],
                  ["volume", volumeText(row().volume)],
                ]}
                key={(part) => part[0]}
              >
                {(part) => <Text class="text-xs text-muted-foreground">{`${t(`market.${part()[0]}`)} ${part()[1]}`}</Text>}
              </Each>
              <Text class={`text-xs font-medium ${tone(focusChange())}`}>{Number.isFinite(focusChange()) ? percentText(focusChange(), 2) : ""}</Text>
            </View>
          )}
        </If>
        <View>
          <Plot
            testID="candles-chart"
            data={rows()}
            y="close"
            xScale={{ type: "band", paddingInner: 0.3 }}
            yScale={{ type: "linear", domain: bounds() }}
            colorScale={{ type: "ordinal", domain: ["up", "down"], range: [token("rise"), token("fall")] }}
            class="ml-12 h-64 text-muted-foreground"
            accessibilityLabel={t("market.chart", { name: props.asset.ticker })}
            crossLineClass="w-px bg-border"
            onHoverChange={(event) => hover.set(event.index)}
          >
            <Grid ticks={4} class="stroke-border" />
            <If when={!flat()} else={<Line y="close" curve="linear" hoverDotClass="hidden" class="stroke-chart-1" style={{ strokeWidth: 2 }} />}>
              <Rule base="low" value="high" color="direction" style={{ strokeWidth: 1 }} />
              <Bar base="bodyLow" value="bodyHigh" color="direction" />
            </If>
            <Line y="ma5" curve="linear" hoverDotClass="hidden" class="stroke-chart-1" style={{ strokeWidth: 1 }} />
            <Line y="ma10" curve="linear" hoverDotClass="hidden" class="stroke-chart-3" style={{ strokeWidth: 1 }} />
            <Line y="ma20" curve="linear" hoverDotClass="hidden" class="stroke-chart-5" style={{ strokeWidth: 1 }} />
            <Line y="cost" curve="linear" hoverDotClass="hidden" class="stroke-foreground" style={{ strokeDasharray: "4 4", strokeWidth: 1 }} />
            <Dot value="bought" r={4} class="fill-chart-2" />
            <Dot value="sold" r={4} class="fill-chart-4" />
            <PlotAxis placement="left" ticks={4} format={axisPrice} labelClass={`pr-1.5 ${AXIS_CLASS}`} />
          </Plot>
          <Plot
            data={rows()}
            y="volume"
            interactive={false}
            xScale={{ type: "band", paddingInner: 0.3 }}
            colorScale={{ type: "ordinal", domain: ["up", "down"], range: [token("rise"), token("fall")] }}
            class="mb-5 ml-12 mt-2 text-muted-foreground"
            classList={{ "h-14": !flat(), "h-px": flat() }}
            accessibilityLabel={t("market.volume")}
          >
            <Bar value="volume" color="direction" style={{ opacity: 0.6 }} />
            {/* An axis keeps its texts while its ticks stay in place, so each
              * window of candles gets one of its own. */}
            <Each of={[`${rows()[0]?.at} ${rows()[rows().length - 1]?.at}`]} key={(shown) => shown}>
              {() => <PlotAxis placement="bottom" tickValues={tickIndices(rows().length)} format={axisLabel} labelClass={`pt-1 ${AXIS_CLASS}`} />}
            </Each>
          </Plot>
        </View>
        <View class="flex-row flex-wrap gap-3">
          <Each of={[...AVERAGES]} key={(count) => count}>
            {(count, index) => (
              <LegendChip color={token((["chart-1", "chart-3", "chart-5"] as const)[index()])} label={`MA${count()} ${priceText(focus()?.[`ma${count()}`] ?? Number.NaN)}`} />
            )}
          </Each>
          <If when={rows().some((row) => row.bought > 0)}><LegendChip color={token("chart-2")} label={t("charts.price.buy")} /></If>
          <If when={rows().some((row) => row.sold > 0)}><LegendChip color={token("chart-4")} label={t("charts.price.sell")} /></If>
          <If when={rows().some((row) => row.cost > 0)}><LegendChip color={token("foreground")} label={t("charts.price.cost")} dashed /></If>
        </View>
        <Text class="text-xs text-muted-foreground">{t(flat() ? "market.fundHint" : "market.hint")}</Text>
      </View>
    </If>
  );
}
