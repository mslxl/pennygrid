import { effect, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { Bar, Grid, Plot, PlotAxis } from "nsh/base/plot";
import { t } from "nsh/i18n";
import type { Account, Holding, Instrument, Transaction } from "wealth-native";
import { accountTotal, convertCode } from "../accounts/accountCurrencies";
import { compactMoney, Donut, percentText, TooltipCard, type DonutSlice } from "../ui/charts";
import { defaultPairPrice } from "../quotes/cryptoQuotes";
import { anyQuotesBusy, refreshAllQuotes } from "../quotes/marketQuotes";
import { CandleChart } from "./candleChart";
import { PriceChart } from "./investmentCharts";
import { scoped } from "./portfolios";
import { openedInstrument } from "../shell/links";
import { instrumentClass, instrumentName, realizedOf, REGIONS, SECTORS } from "../analytics/reports";
import { applyPayload, canWrite, decimalText, money, parseMinor, shown, today, validDate } from "../data/state";
import { amountsMasked, secureGet, secureSet } from "../settings/security";
import { addBookCurrency, AppSwitch, CurrencyPicker } from "../ui/pickers";
import { Button, Card, Chip } from "../ui/ui";

const defaults = {
  currency: "native", metric: "unrealized", format: "both",
  sort: "value", group: "none", closed: false,
};
type Preferences = typeof defaults;
const choices = {
  currency: ["native", "account", "base"],
  metric: ["unrealized", "daily", "totalReturn"],
  format: ["both", "amount", "percent"],
  sort: ["value", "return", "weight", "name"],
  group: ["none", "type", "market", "currency"],
};

export function positionQuantity(value: number): string {
  return amountsMasked() ? "••••" : decimalText(value, 8).replace(/\.?0+$/, "");
}

function cryptoAmount(scaled: number, ticker: string): string {
  return amountsMasked() ? `•••• ${ticker}` : `${decimalText(scaled, 8).replace(/\.?0+$/, "")} ${ticker}`;
}

function unit(item: Instrument) {
  switch (item.instrumentType) {
    case "crypto": return item.ticker;
    case "metal_g": return "g";
    case "metal_oz": return "oz t";
    case "event":
    case "fund":
    case "etf": return t("overview.investment.unit.fund");
    case "perp":
    case "option": return t("overview.investment.unit.contract");
    case "bond": return t("overview.investment.unit.bond");
    default: return t("overview.investment.unit.share");
  }
}

function valueCurrency(item: Instrument): string {
  return item.instrumentType === "crypto" ? shown().baseCurrency : item.currency;
}

function price(scaled: number, item: Instrument) {
  let scale = item.priceScale;
  while (scale > item.scale && scaled % 10 === 0) {
    scaled /= 10;
    scale--;
  }
  return money(scaled, scale, valueCurrency(item));
}

function ratio(amount: number | null, basis: number) {
  return amount === null || !basis ? null : amount / Math.abs(basis);
}

function percent(value: number | null) {
  return value === null || !Number.isFinite(value) ? "—" : `${(value * 100).toFixed(2)}%`;
}

function position(item: Instrument, holdings: Holding[], trades: Transaction[]) {
  const sum = (get: (h: Holding) => number) => holdings.reduce((total, h) => total + get(h), 0);
  const units = sum(h => h.quantityScaled);
  const cost = sum(h => h.costMinor);
  const basis = sum(h => Math.abs(h.costMinor));
  const value = holdings.some(h => h.missingPrice) ? null : sum(h => h.marketValueMinor);
  const unrealized = value === null ? null : value - cost;
  const fees = trades.reduce((total, tx) => total + tx.tradeFeeMinor, 0);
  const income = trades.reduce((total, tx) => total + tx.incomeMinor, 0);
  const taxes = trades.reduce((total, tx) => total + tx.taxMinor, 0);
  const realized = trades.reduce((total, tx) => total + realizedOf(tx), 0);
  const totalReturn = unrealized === null ? null : unrealized + realized + income - taxes;
  const invested = trades.reduce((total, tx) => total + (tx.tradeSide === "buy" ? tx.amountMinor : 0), 0);

  // Reconstruct the opening position and remove intraday purchases and sales.
  // With no fresh quote or a non-trade quantity change, avoid a spurious return.
  const day = today();
  const recent = trades.filter(tx => tx.occurredOn === day);
  const opened = units - recent.reduce((total, tx) => total + tx.securityQuantity, 0);
  const opening = Math.round(opened / 1e8 * item.multiplier * item.previousPriceScaled / 10 ** (8 - item.scale));
  const flows = recent.reduce((total, tx) =>
    total + (tx.tradeSide === "buy" ? -tx.amountMinor : tx.tradeSide === "sell" ? tx.amountMinor : 0)
    + tx.incomeMinor - tx.taxMinor, 0);
  const daily = value === null || item.priceOn !== day || (opened !== 0 && !item.previousPriceScaled)
    || recent.some(tx => !tx.tradeSide && tx.securityQuantity !== 0) ? null : value - opening + flows;
  const metrics: Record<string, { amount: number | null; rate: number | null }> = {
    unrealized: { amount: unrealized, rate: ratio(unrealized, basis) },
    daily: { amount: daily, rate: ratio(daily, opening || basis) },
    totalReturn: { amount: totalReturn, rate: ratio(totalReturn, invested) },
  };
  return { item, holdings, trades, units, cost, basis, value, fees, income, taxes, realized, metrics,
    baseValue: holdings.some(h => h.missingPrice || h.missingFx) ? null : sum(h => h.marketValueBaseMinor) };
}

type Position = ReturnType<typeof position>;

// One instrument ID identifies the ticker, market and instrument type.
function positions(accountId?: string, snapshot = accountId ? shown() : scoped()) {
  const holdings = new Map<string, Holding[]>();
  const trades = new Map<string, Transaction[]>();
  for (const h of snapshot.holdings) {
    if (accountId && accountId !== h.accountId) continue;
    if (!holdings.has(h.instrumentId)) holdings.set(h.instrumentId, []);
    holdings.get(h.instrumentId)!.push(h);
  }
  for (const tx of snapshot.transactions) {
    if (!tx.instrumentId || tx.reversedBy || tx.reverses || (accountId && accountId !== tx.accountId)) continue;
    if (!trades.has(tx.instrumentId)) trades.set(tx.instrumentId, []);
    trades.get(tx.instrumentId)!.push(tx);
  }
  return snapshot.instruments
    .filter(item => holdings.has(item.id) || trades.get(item.id)?.some(tx => tx.securityQuantity))
    .map(item => position(item, holdings.get(item.id) ?? [], trades.get(item.id) ?? []));
}

function quote(amount: number | null, source: string, target: string) {
  if (amount === null) return "—";
  const converted = convertCode(amount, source, target);
  const scale = shown().currencies.find(c => c.code === target)?.scale ?? shown().baseScale;
  return converted ? money(converted.minor, scale, target) : "—";
}

function PerformanceNumber(props: { testID?: string; amount: number | null; text: string }) {
  return <Text testID={props.testID} class="text-sm font-medium" classList={{
    "text-rise": (props.amount ?? 0) > 0, "text-fall": (props.amount ?? 0) < 0,
    "text-foreground": !props.amount,
  }}>{props.text}</Text>;
}

export interface HoldingTile {
  id: string;
  name: string;
  minor: number;
  /** Unrealized return on the cost, today's change and the unrealized gain in
   * the base currency; NaN where one is not known. */
  ret: number;
  daily: number;
  pnl: number;
}

/** Every long position of the chosen portfolio, valued in the base currency. */
export function holdingTiles(): HoldingTile[] {
  return positions().flatMap((row): HoldingTile[] => {
    if (row.baseValue === null || row.baseValue <= 0) return [];
    const pnl = row.metrics.unrealized.amount;
    return [{
      id: row.item.id,
      name: row.item.ticker || row.item.name,
      minor: row.baseValue,
      ret: row.metrics.unrealized.rate ?? Number.NaN,
      daily: row.metrics.daily.rate ?? Number.NaN,
      pnl: pnl === null ? Number.NaN : convertCode(pnl, valueCurrency(row.item), shown().baseCurrency)?.minor ?? Number.NaN,
    }];
  });
}

/** What one unit cost on average, in the valuation currency. */
function averageCost(row: Position): number | null {
  return row.units ? Math.abs(row.cost / 10 ** row.item.scale / (row.units / 1e8) / row.item.multiplier) : null;
}

/** An asset's candles with the user's trades on them, or the prices the book
 * knows where no source lists it. */
export function InstrumentChart(props: { item: Instrument }) {
  const row = () => positions(undefined, shown()).find((candidate) => candidate.item.id === props.item.id);
  const trades = () => row()?.trades ?? [];
  const cost = () => {
    const held = row();
    return held ? averageCost(held) : null;
  };
  return (
    <CandleChart
      asset={props.item}
      trades={trades()}
      averageCost={props.item.instrumentType === "crypto" ? null : cost()}
      empty={() => <PriceChart item={props.item} trades={trades()} averageCost={cost()} />}
    />
  );
}

/** One asset across the chosen portfolio, wherever a chart names it; on its
 * own `page` across all accounts, with its lots. */
export function AssetDetails(props: { instrumentId: string; page?: boolean }) {
  const all = () => positions(undefined, props.page ? shown() : scoped());
  const row = () => all().find((candidate) => candidate.item.id === props.instrumentId) ?? null;
  const weight = () => {
    const rows = all();
    const value = row()?.baseValue ?? null;
    if (value === null || rows.some((other) => other.baseValue === null)) return null;
    return ratio(Math.abs(value), rows.reduce((sum, other) => sum + Math.abs(other.baseValue ?? 0), 0));
  };
  return <If when={row()}>{(found) => <PositionDetails row={found()} weight={weight()} merged page={props.page} />}</If>;
}

/** The region and industry an asset is counted in. */
function InstrumentClass(props: { item: Instrument }) {
  const editing = signal(false);
  const now = () => instrumentClass(shown(), props.item);
  const choose = (kind: "region" | "sector", id: string) => {
    applyPayload({
      type: "set_instrument_class",
      instrument_id: props.item.id,
      sector: props.item.sector,
      region: props.item.region,
      [kind]: id,
    });
  };
  const text = (kind: "region" | "sector") => {
    const id = now()[kind];
    return `${t(`charts.class.${kind}`)} ${id ? t(`charts.${kind}.${id}`) : t("charts.class.none")}`;
  };
  return (
    <View class="gap-2">
      <View
        role="button"
        testID={`instrument-class-${props.item.ticker}`}
        disabled={!canWrite()}
        accessibilityState={{ expanded: editing() }}
        onPress={() => editing.set(!editing())}
        class="flex-row items-center justify-between gap-2 py-1 active:opacity-70"
      >
        <Text class="flex-1 text-xs text-foreground">{`${text("region")} · ${text("sector")}`}</Text>
        <Text class="text-sm text-muted-foreground">{canWrite() ? "›" : ""}</Text>
      </View>
      <If when={editing()}>
        <Each of={["region", "sector"] as const} key={(kind) => kind}>
          {(kind) => (
            <View class="gap-1.5">
              <Text class="text-xs text-muted-foreground">{t(`charts.class.${kind()}`)}</Text>
              <View class="flex-row flex-wrap gap-1.5">
                <Each of={["", ...(kind() === "region" ? REGIONS : SECTORS)]} key={(id) => id}>
                  {(id) => (
                    <Chip
                      label={id() ? t(`charts.${kind()}.${id()}`) : t("charts.class.none")}
                      selected={props.item[kind()] === id()}
                      testID={`class-${kind()}-${id() || "none"}`}
                      onPress={() => choose(kind(), id())}
                    />
                  )}
                </Each>
              </View>
            </View>
          )}
        </Each>
      </If>
    </View>
  );
}

export function PortfolioSummary(props: { account: Account }) {
  const metrics = () => {
    const account = props.account;
    const total = accountTotal(account);
    const rows = positions(account.id);
    let cash = 0;
    let value = 0;
    let unrealized = 0;
    let basis = 0;
    let daily = 0;
    let missingDay = false;
    for (const balance of account.balances) {
      cash += convertCode(balance.amountMinor, balance.currency, total.currency)?.minor ?? 0;
    }
    for (const row of rows) {
      const convert = (amount: number) => convertCode(amount, valueCurrency(row.item), total.currency)?.minor ?? 0;
      value += convert(row.value ?? 0);
      basis += convert(row.basis);
      unrealized += convert(row.metrics.unrealized.amount ?? 0);
      if (row.metrics.daily.amount !== null) daily += convert(row.metrics.daily.amount);
      else if (row.holdings.length || row.trades.some(tx => tx.occurredOn === today())) missingDay = true;
    }
    const fmt = (minor: number) => money(minor, total.scale, total.currency);
    const gain = (amount: number, denominator: number) =>
      total.partial ? "—" : [fmt(amount), denominator ? percent(ratio(amount, denominator)) : ""].join(" ").trim();
    const list = [
      ...(account.subtype === "crypto" && cash === 0
        ? []
        : [{ id: "cash", label: t("portfolio.cash"), text: fmt(cash), color: null as number | null }]),
      { id: "value", label: t("portfolio.value"), text: total.partial ? "—" : fmt(value), color: null as number | null },
      { id: "daily", label: t("portfolio.daily"), text: missingDay || !rows.length ? "—" : gain(daily, total.minor - daily), color: missingDay || !rows.length || total.partial ? null : daily },
      { id: "unrealized", label: t("portfolio.unrealized"), text: gain(unrealized, basis), color: total.partial ? null : unrealized },
    ];
    if (account.displayCrypto) {
      const cryptoHoldings = shown().holdings.filter(
        h => h.accountId === account.id && h.instrumentType === "crypto" && h.quoteCrypto === account.displayCrypto && h.quotePriceScaled > 0,
      );
      if (cryptoHoldings.length > 0) {
        const totalScaled = cryptoHoldings.reduce((sum, h) => sum + h.quoteValueScaled, 0);
        list.push({
          id: "cryptoTotal",
          label: t("portfolio.cryptoTotal", { ticker: account.displayCrypto }),
          text: cryptoAmount(totalScaled, account.displayCrypto),
          color: null,
        });
      }
    }
    return list;
  };
  return (
    <View class="flex-row flex-wrap">
      <Each of={metrics()} key={row => row.id}>
        {row => <View class="gap-1 pb-3" style={{ width: "49.9%" }}>
          <Text class="text-xs text-muted-foreground">{row().label}</Text>
          <PerformanceNumber testID={`portfolio-${row().id}`} amount={row().color} text={row().text} />
        </View>}
      </Each>
    </View>
  );
}

function cryptoTickersFor(account?: Account): string[] {
  const snap = shown();
  const set = new Set<string>();
  if (account?.displayCrypto) set.add(account.displayCrypto.toUpperCase());
  for (const h of snap.holdings) {
    if ((!account || h.accountId === account.id) && h.instrumentType === "crypto") set.add(h.ticker.toUpperCase());
  }
  for (const inst of snap.instruments) {
    if (inst.instrumentType === "crypto") set.add(inst.ticker.toUpperCase());
  }
  for (const r of snap.cryptoFiatRates) set.add(r.ticker.toUpperCase());
  return [...set].sort();
}

function CryptoRatioEditor(props: { ticker: string; defaultCurrency: string }) {
  const existing = () => shown().cryptoFiatRates.find(r => r.ticker === props.ticker);
  const initialRate = () => {
    const item = existing();
    return item ? decimalText(item.rateScaled, 8).replace(/\.?0+$/, "") : "";
  };
  const rateText = signal(initialRate());
  const currency = signal(existing()?.currency ?? props.defaultCurrency);
  const lastTicker = signal(props.ticker);
  const status = signal("");
  effect(() => {
    const next = props.ticker;
    if (lastTicker() !== next) {
      lastTicker.set(next);
      rateText.set(initialRate());
      currency.set(existing()?.currency ?? props.defaultCurrency);
      status.set("");
    }
  });
  const save = () => {
    const scaled = parseMinor(rateText(), 8);
    if (scaled === null || scaled <= 0) {
      status.set(t("overview.investment.error.invalidPrice"));
      return;
    }
    const ok = addBookCurrency(currency()) && applyPayload({
      type: "set_crypto_fiat_rate",
      ticker: props.ticker,
      currency: currency(),
      rate_scaled: scaled,
      occurred_on: today(),
    });
    status.set(ok ? t("portfolio.saved") : "");
  };
  return (
    <View class="gap-2 rounded-(--radius) bg-muted p-3">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-xs font-medium text-muted-foreground">{t("portfolio.cryptoFiatRatio", { ticker: props.ticker })}</Text>
        <If when={status() !== ""}>
          <Text class="text-xs text-primary">{status()}</Text>
        </If>
      </View>
      <View class="flex-row flex-wrap items-center gap-2">
        <Input
          testID={`crypto-ratio-input-${props.ticker}`}
          value={rateText()}
          placeholder="1"
          keyboardType="decimal-pad"
          onChange={event => { rateText.set(event.value); status.set(""); }}
          class="h-9 min-w-24 flex-1 rounded-(--radius) border border-input bg-background px-2.5 text-sm text-foreground"
        />
        <CurrencyPicker testID={`crypto-ratio-currency-${props.ticker}`} value={currency()} onPick={code => { currency.set(code); status.set(""); }} />
        <View role="button" testID={`crypto-ratio-save-${props.ticker}`} onPress={save} class="h-9 items-center justify-center rounded-(--radius) bg-primary px-3.5 active:opacity-80">
          <Text class="text-xs font-medium text-primary-foreground">{t("portfolio.save")}</Text>
        </View>
      </View>
    </View>
  );
}

/** Account-level display cryptocurrency selector + its book-wide fiat ratio editor. */
export function CryptoDisplayControls(props: { account: Account; fiatOverridden?: boolean; onPickCrypto?: (ticker: string) => void }) {
  const account = () => shown().accounts.find(a => a.id === props.account.id) ?? props.account;
  const tickers = () => cryptoTickersFor(account());
  const pick = (ticker: string) => {
    applyPayload({ type: "update_account", account_id: account().id, display_crypto: ticker });
    props.onPickCrypto?.(ticker);
  };
  return (
    <View class="gap-2.5">
      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">{t("portfolio.displayCrypto")}</Text>
        <View class="flex-row flex-wrap gap-1.5">
          <Chip testID="display-crypto-none" label={t("portfolio.fiatOnly")} selected={!account().displayCrypto} onPress={() => pick("")} />
          <Each of={tickers()} key={code => code}>
            {code => <Chip testID={`display-crypto-${code()}`} label={code()} selected={account().displayCrypto === code()} onPress={() => pick(code())} />}
          </Each>
        </View>
      </View>
      <If when={account().displayCrypto !== "" && props.fiatOverridden}>
        <Text testID="display-crypto-override-hint" class="text-xs text-muted-foreground">
          {t("portfolio.displayCryptoFiatOverrideHint", { ticker: account().displayCrypto })}
        </Text>
      </If>
      <If when={account().displayCrypto !== ""}>
        <CryptoRatioEditor ticker={account().displayCrypto} defaultCurrency={account().primaryCurrency} />
      </If>
    </View>
  );
}

/** Book-wide shared cryptocurrency-to-fiat ratios manager. */
export function BookCryptoRates() {
  const ticker = signal("");
  const rate = signal("");
  const currency = signal(shown().baseCurrency);
  const message = signal("");
  const add = () => {
    const code = ticker().trim().toUpperCase();
    const scaled = parseMinor(rate(), 8);
    if (!code || scaled === null || scaled <= 0) {
      message.set(t("overview.investment.error.invalidPrice"));
      return;
    }
    const ok = addBookCurrency(currency()) && applyPayload({
      type: "set_crypto_fiat_rate",
      ticker: code,
      currency: currency(),
      rate_scaled: scaled,
      occurred_on: today(),
    });
    if (ok) {
      ticker.set("");
      rate.set("");
      message.set(t("portfolio.saved"));
    }
  };
  return (
    <View class="gap-3" testID="book-crypto-rates">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-xs font-medium text-muted-foreground">{t("portfolio.cryptoFiatRates")}</Text>
        <If when={message() !== ""}>
          <Text class="text-xs text-primary">{message()}</Text>
        </If>
      </View>
      <If
        when={shown().cryptoFiatRates.length > 0}
        else={<Text class="text-xs text-muted-foreground">{t("portfolio.bookCryptoEmpty")}</Text>}
      >
        <View class="rounded-(--radius) border border-border bg-background px-3">
          <Each of={shown().cryptoFiatRates} key={item => item.ticker}>
            {item => (
              <View testID={`crypto-rate-row-${item().ticker}`} class="flex-row items-center justify-between gap-2 border-b border-border py-2 last:border-b-0">
                <Text class="text-sm font-medium text-foreground">
                  1 {item().ticker} = {decimalText(item().rateScaled, 8).replace(/\.?0+$/, "")} {item().currency}
                </Text>
                <View
                  role="button"
                  testID={`crypto-rate-remove-${item().ticker}`}
                  onPress={() => applyPayload({ type: "set_crypto_fiat_rate", ticker: item().ticker, currency: item().currency, rate_scaled: 0, occurred_on: today() })}
                  class="rounded-(--radius) px-2 py-1 active:bg-muted"
                >
                  <Text class="text-xs text-down">{t("portfolio.remove")}</Text>
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
      <View class="flex-row flex-wrap items-center gap-2">
        <Text class="text-xs font-medium text-muted-foreground">1</Text>
        <Input
          testID="book-crypto-ticker"
          value={ticker()}
          placeholder="USDT / BTC"
          onChange={event => {
            ticker.set(event.value);
            message.set("");
          }}
          class="h-9 w-24 rounded-(--radius) border border-input bg-background px-2.5 text-sm text-foreground"
        />
        <Text class="text-xs font-medium text-muted-foreground">=</Text>
        <Input
          testID="book-crypto-rate"
          value={rate()}
          placeholder="1"
          keyboardType="decimal-pad"
          onChange={event => { rate.set(event.value); message.set(""); }}
          class="h-9 min-w-20 flex-1 rounded-(--radius) border border-input bg-background px-2.5 text-sm text-foreground"
        />
        <CurrencyPicker testID="book-crypto-currency" value={currency()} onPick={code => currency.set(code)} />
        <View
          role="button"
          testID="book-crypto-save"
          onPress={add}
          class="h-9 items-center justify-center rounded-(--radius) bg-primary px-3.5 active:opacity-80"
        >
          <Text class="text-xs font-medium text-primary-foreground">{t("portfolio.addCryptoRate")}</Text>
        </View>
      </View>
    </View>
  );
}

/** Card shown in a crypto account's Settings tab. */
export function CryptoValuationCard(props: { account: Account }) {
  return (
    <Card class="gap-4" testID="crypto-valuation-card">
      <CryptoDisplayControls account={props.account} />
      <View class="h-px bg-border" />
      <BookCryptoRates />
    </Card>
  );
}

function fields(row: Position, weight: number | null): [string, string, number | null][] {
  const { item, holdings } = row;
  const fmt = (amount: number | null) => amount === null ? "—" : money(amount, item.scale, valueCurrency(item));
  let average = "—";
  if (holdings.length === 1) average = price(holdings[0].wacScaled, item);
  else if (row.units && Math.abs(row.cost) === row.basis) {
    average = price(Math.round(Math.abs(row.cost / row.units) * 1e8 * 10 ** (8 - item.scale)), item);
  }
  const change = ratio(item.priceScaled - item.previousPriceScaled, item.previousPriceScaled);
  return [
    ["average", average, null], ["cost", fmt(row.cost), null], ["weight", percent(weight), null], ["change", percent(change), change],
    ["unrealized", fmt(row.metrics.unrealized.amount), row.metrics.unrealized.amount], ["realized", fmt(row.realized), row.realized],
    ["fees", fmt(row.fees), null], ["income", fmt(row.income), null], ["taxes", fmt(row.taxes), null],
    ["totalReturn", fmt(row.metrics.totalReturn.amount), row.metrics.totalReturn.amount],
  ];
}

function PositionDetails(props: { row: Position; weight: number | null; merged: boolean; account?: Account; page?: boolean }) {
  const row = () => props.row;
  const item = () => row().item;
  const lots = () => shown().lots.filter(lot => lot.instrumentId === item().id &&
    row().holdings.some(h => lot.accountId === h.accountId));
  const quoteTarget = () => {
    if (props.merged || item().instrumentType !== "crypto") return "";
    const preferred = props.account?.displayCrypto?.toUpperCase() ?? "";
    if (preferred && preferred !== item().ticker.toUpperCase()) return preferred;
    return "";
  };
  const pairInput = signal("");
  const pairNotice = signal("");
  const savePair = () => {
    const target = quoteTarget();
    const scaled = parseMinor(pairInput(), 8);
    if (!target || scaled === null || scaled <= 0) {
      pairNotice.set(t("overview.investment.error.invalidPrice"));
      return;
    }
    const ok = applyPayload({
      type: "set_pair_price",
      base_ticker: item().ticker,
      quote_ticker: target,
      price_scaled: scaled,
      occurred_on: today(),
    });
    if (ok) {
      pairInput.set("");
      pairNotice.set(t("portfolio.saved"));
    }
  };
  return (
    <View class="gap-2 rounded-(--radius)" classList={{ "bg-muted px-3 py-3": !props.page, "border border-border bg-card p-4": props.page === true }}>
      <View class="flex-row items-center justify-between gap-2">
        <Text class="flex-1 text-sm font-medium text-foreground">{[item().name, item().mic, instrumentName(item().instrumentType)].filter(Boolean).join(" · ")}</Text>
        <If when={!props.page}>
          <View role="button" testID={`instrument-open-${item().ticker}`} hitSlop={8} onPress={() => openedInstrument.set(item().id)} class="active:opacity-70">
            <Text class="text-xs font-medium text-primary">{t("holdings.open")}</Text>
          </View>
        </If>
      </View>
      <Text class="text-xs text-muted-foreground">
        {[item().priceCurrency || valueCurrency(item()), row().holdings[0]?.priceOn || item().priceOn,
          (row().holdings[0]?.priceSource || item().priceSource) ? t(`portfolio.${row().holdings[0]?.priceSource || item().priceSource}`) : "",
          item().multiplier > 1 ? `× ${item().multiplier}` : ""].filter(Boolean).join(" · ")}
      </Text>
      <If when={["stock", "etf", "fund", "bond"].includes(item().instrumentType)}><InstrumentClass item={item()} /></If>
      {/* On its own page the market's candles are above. */}
      <If when={!props.page}><PriceChart item={item()} trades={row().trades} averageCost={averageCost(row())} /></If>
      <If when={quoteTarget() !== ""}>
        <View class="gap-1 py-1">
          <View class="flex-row items-center gap-2">
            <Text class="text-xs font-medium text-muted-foreground">{item().ticker}/{quoteTarget()}</Text>
            <Input
              testID={`pair-price-input-${item().ticker}`}
              value={pairInput()}
              placeholder={(() => {
                const live = defaultPairPrice(item().ticker, quoteTarget());
                return live !== null ? decimalText(Math.round(live * 1e8), 8).replace(/\.?0+$/, "") : "0";
              })()}
              keyboardType="decimal-pad"
              onChange={event => { pairInput.set(event.value); pairNotice.set(""); }}
              class="min-w-20 flex-1 rounded-(--radius) border border-input bg-background px-2.5 py-1 text-sm text-foreground"
            />
            <View role="button" testID={`pair-price-save-${item().ticker}`} onPress={savePair} class="rounded-(--radius) bg-primary px-3 py-1 active:opacity-80">
              <Text class="text-xs font-medium text-primary-foreground">{t("portfolio.updatePairPrice")}</Text>
            </View>
          </View>
          <If when={pairNotice() !== ""}>
            <Text class="text-xs text-muted-foreground">{pairNotice()}</Text>
          </If>
        </View>
      </If>
      <If when={props.merged}>
        <Each of={row().holdings} key={h => h.accountId}>
          {h => <View testID={`position-account-${h().accountId}`} class="flex-row items-center justify-between gap-2 border-b border-border py-2">
            <View class="flex-1">
              <Text class="text-sm text-foreground">{h().accountName}</Text>
              <Text class="text-xs" classList={{ "text-down": h().quantityScaled < 0, "text-muted-foreground": h().quantityScaled >= 0 }}>
                {positionQuantity(h().quantityScaled)} {unit(item())} · {price(h().wacScaled, item())}
              </Text>
              <If when={h().instrumentType === "crypto" && h().costCurrency}>
                <Text class="text-[10px] text-muted-foreground">
                  {t("portfolio.costSettlement", {
                    cost: h().costCurrency,
                    settlement: h().settlementCurrency || h().costCurrency,
                  })}
                </Text>
              </If>
            </View>
            <View class="items-end">
              <Text
                class="text-sm"
                classList={{ "text-down": !h().missingPrice && h().marketValueMinor < 0, "text-foreground": h().missingPrice || h().marketValueMinor >= 0 }}
              >
                {h().missingPrice ? "—" : money(h().marketValueMinor, h().scale, h().currency)}
              </Text>
              <PerformanceNumber amount={h().unrealizedMinor} text={h().missingPrice ? "—" : money(h().unrealizedMinor, h().scale, h().currency)} />
            </View>
          </View>}
        </Each>
      </If>
      <View class="flex-row flex-wrap">
        <Each of={fields(row(), props.weight)} key={field => field[0]}>
          {field => <View class="pb-2" style={{ width: "49.9%" }}>
            <Text class="text-xs text-muted-foreground">{t(`portfolio.${field()[0]}`)}</Text>
            <PerformanceNumber testID={`position-${field()[0]}-${item().ticker}`} amount={field()[2]} text={field()[1]} />
          </View>}
        </Each>
      </View>
      <If when={(!props.merged || props.page) && lots().length > 0}>
        <Text class="text-sm font-medium text-foreground">{t("portfolio.lots")}</Text>
        <Each of={lots()} key={lot => lot.transactionId}>
          {lot => <View class="flex-row justify-between gap-1">
            <Text class="text-xs text-muted-foreground">
              {[lot().acquiredOn, props.merged ? shown().accounts.find((account) => account.id === lot().accountId)?.name : ""].filter(Boolean).join(" · ")}
            </Text>
            <Text class="text-xs" classList={{ "text-down": lot().remainingScaled < 0, "text-foreground": lot().remainingScaled >= 0 }}>
              {positionQuantity(lot().remainingScaled) + " " + unit(item())}
            </Text>
            <Text class="text-xs text-foreground">{
              money(
                lot().remainingCostMinor,
                shown().currencies.find(currency => currency.code === (lot().costCurrency || lot().currency || valueCurrency(item())))?.scale ?? item().scale,
                lot().costCurrency || lot().currency || valueCurrency(item()),
              )
            }</Text>
          </View>}
        </Each>
      </If>
      <If when={!props.page}><Text class="text-sm font-medium text-foreground">{t("portfolio.activity")}</Text></If>
      <Each of={props.page ? [] : row().trades} key={tx => tx.id}>
        {tx => <View class="flex-row items-center justify-between gap-2 py-1">
          <View class="flex-1">
            <Text class="text-xs text-foreground">{tx().description}</Text>
            <Text class="text-xs text-muted-foreground">{tx().occurredOn} {props.merged ? tx().accountName : ""}</Text>
          </View>
          <View class="items-end">
            <Text class="text-xs" classList={{ "text-down": tx().amountMinor < 0, "text-foreground": tx().amountMinor >= 0 }}>
              {money(tx().amountMinor, tx().scale, tx().currency)}
            </Text>
            <If when={tx().tradeFeeMinor > 0}>
              <Text class="text-xs text-muted-foreground">{t("portfolio.fees")} {money(tx().tradeFeeMinor, tx().scale, tx().currency)}</Text>
            </If>
            <If when={tx().settlementId}>
              <Text class="text-xs text-muted-foreground">{positionQuantity(tx().settlementQuantity)} {shown().instruments.find(i => i.id === tx().settlementId)?.ticker}</Text>
            </If>
          </View>
        </View>}
      </Each>
    </View>
  );
}

/** `onOpen` takes a pressed row; without it the row opens in place. */
export function Positions(props: { account?: Account; onOpen?: (instrumentId: string) => void }) {
  const key = `wealth.positions.${JSON.stringify([shown().bookId, props.account?.id ?? "overview"])}`;
  const preference = signal<Preferences>({ ...defaults, currency: props.account ? "native" : "base" });
  const settings = signal(false);
  const expanded = signal("");
  let edited = false;
  void secureGet(key).then(raw => {
    if (raw && !edited) preference.set(JSON.parse(raw));
  }).catch(() => undefined);
  function change(patch: Partial<Preferences>) {
    edited = true;
    preference.set({ ...preference(), ...patch });
    void secureSet(key, JSON.stringify(preference()));
  }
  const groups = () => {
    const options = preference();
    const rows = positions(props.account?.id).filter(row => row.holdings.length || options.closed);
    const sameCurrency = rows.every(row => valueCurrency(row.item) === valueCurrency(rows[0].item));
    const value = (row: Position) => sameCurrency ? row.value : row.baseValue;
    const total = rows.reduce((n, row) => n + Math.abs(value(row) ?? 0), 0);
    const complete = rows.every(row => value(row) !== null);
    rows.sort((a, b) => {
      if (options.sort === "name") return a.item.ticker.localeCompare(b.item.ticker);
      if (options.sort === "return") return (b.metrics[options.metric].rate ?? -Infinity) - (a.metrics[options.metric].rate ?? -Infinity);
      if (options.sort === "weight") return Math.abs(value(b) ?? 0) - Math.abs(value(a) ?? 0);
      return (value(b) ?? -Infinity) - (value(a) ?? -Infinity);
    });
    const sections = new Map<string, { row: Position; weight: number | null }[]>();
    for (const row of rows) {
      const group = options.group === "type" ? instrumentName(row.item.instrumentType)
        : options.group === "market" ? row.item.mic || "—" : options.group === "currency" ? valueCurrency(row.item) : "";
      if (!sections.has(group)) sections.set(group, []);
      sections.get(group)!.push({ row, weight: complete ? ratio(Math.abs(value(row) ?? 0), total) : null });
    }
    return Array.from(sections, ([name, entries]) => ({ name, entries }));
  };
  const currency = (item: Instrument) => {
    if (preference().currency === "account" && props.account) return accountTotal(props.account).currency;
    return preference().currency === "base" ? shown().baseCurrency : valueCurrency(item);
  };
  const fmt = (row: Position, amount: number | null) => quote(amount, valueCurrency(row.item), currency(row.item));
  const metric = (row: Position) => row.metrics[preference().metric];
  const result = (row: Position) => {
    const value = metric(row);
    const amount = fmt(row, value.amount);
    const rate = percent(value.rate);
    if (preference().format === "amount") return amount;
    if (preference().format === "percent") return rate;
    return amount + "\n" + rate;
  };
  const currentAccount = () => props.account ? (shown().accounts.find(a => a.id === props.account!.id) ?? props.account) : undefined;
  const hasCrypto = () => {
    const acc = currentAccount();
    if (acc?.subtype === "crypto") return true;
    return shown().holdings.some(h => (!acc || h.accountId === acc.id) && h.instrumentType === "crypto");
  };
  const displayQuoteFor = (row: Position) => {
    const acc = currentAccount();
    if (!acc?.displayCrypto || preference().currency !== "native" || row.holdings.length !== 1) return null;
    const h = row.holdings[0];
    return h.instrumentType === "crypto" && h.quoteCrypto === acc.displayCrypto && h.quotePriceScaled > 0 ? h : null;
  };
  return (
    <View class="gap-1" testID={props.account ? "investment-holdings" : "merged-positions"}>
      <If when={currentAccount()}>
        {account => <Each of={account().subtype === "crypto" ? account().balances.filter(b => b.amountMinor !== 0) : account().balances} key={balance => balance.currency}>
          {balance => <View class="flex-row justify-between gap-2">
            <Text class="text-xs text-muted-foreground">{t("portfolio.cash")} · {balance().currency}</Text>
            <Text class="text-xs" classList={{ "text-down": balance().amountMinor < 0, "text-foreground": balance().amountMinor >= 0 }}>
              {money(balance().amountMinor, balance().scale, balance().currency)}
            </Text>
          </View>}
        </Each>}
      </If>
      <View class="flex-row items-center justify-between gap-2 py-1.5">
        <Text class="flex-1 text-xs font-medium text-muted-foreground">{t("portfolio.value")} · {t(`portfolio.${preference().metric}`)}</Text>
        <View class="flex-row items-center gap-1.5">
          <If when={hasCrypto() || groups().length > 0}>
            <View
              testID="crypto-refresh-quotes"
              role="button"
              onPress={() => void refreshAllQuotes(true)}
              class="rounded-full border border-border bg-card px-2.5 py-1 active:opacity-70"
            >
              <Text class="text-xs font-medium text-foreground">{t(anyQuotesBusy() ? "portfolio.refreshingQuotes" : "portfolio.refreshQuotes")}</Text>
            </View>
          </If>
          <View
            testID="position-display"
            role="button"
            accessibilityState={{ expanded: settings() }}
            onPress={() => settings.set(!settings())}
            class="rounded-full border px-2.5 py-1 active:opacity-70"
            classList={{
              "border-primary bg-muted": settings(),
              "border-border bg-card": !settings(),
            }}
          >
            <Text class="text-xs font-medium" classList={{ "text-primary": settings(), "text-foreground": !settings() }}>
              {t("portfolio.display")}
            </Text>
          </View>
        </View>
      </View>
      <If when={settings()}>
        <View testID="position-display-panel" class="my-1.5 gap-3.5 rounded-(--radius) border border-border bg-card p-4">
          <View class="flex-row items-center justify-between gap-2">
            <Text class="text-sm font-semibold text-foreground">{t("portfolio.display")}</Text>
            <View class="flex-row items-center gap-3">
              <View
                role="button"
                testID="position-display-reset"
                onPress={() => change({ ...defaults, currency: props.account ? "native" : "base" })}
                class="active:opacity-70"
              >
                <Text class="text-xs text-muted-foreground">{t("portfolio.displayReset")}</Text>
              </View>
              <View
                role="button"
                testID="position-display-done"
                onPress={() => settings.set(false)}
                class="active:opacity-70"
              >
                <Text class="text-xs font-medium text-primary">{t("portfolio.displayDone")}</Text>
              </View>
            </View>
          </View>
          <If when={currentAccount() && hasCrypto()}>
            <CryptoDisplayControls
              account={currentAccount()!}
              fiatOverridden={preference().currency !== "native"}
              onPickCrypto={(ticker) => {
                if (ticker && preference().currency !== "native") change({ currency: "native" });
              }}
            />
            <View class="h-px bg-border" />
          </If>
          <View class="gap-3">
            <Each of={Object.keys(choices) as (keyof typeof choices)[]} key={id => id}>
              {id => <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">{t(`portfolio.${id()}`)}</Text>
                <View class="flex-row flex-wrap gap-1.5">
                  <Each of={choices[id()].filter(value => value !== "account" || !!props.account)} key={value => value}>
                    {value => <Chip label={t(`portfolio.${value()}`)} testID={`position-${id()}-${value()}`}
                      selected={preference()[id()] === value()} onPress={() => change({ [id()]: value() })} />}
                  </Each>
                </View>
              </View>}
            </Each>
          </View>
          <View class="h-px bg-border" />
          <View class="flex-row items-center justify-between gap-3">
            <Text class="text-sm text-foreground">{t("portfolio.closed")}</Text>
            <AppSwitch testID="positions-closed" label={t("portfolio.closed")} checked={preference().closed} onChange={closed => change({ closed })} />
          </View>
        </View>
      </If>
      <If when={!groups().length}><Text class="text-sm text-muted-foreground">{t("overview.investment.empty")}</Text></If>
      <Each of={groups()} key={group => group.name}>
        {group => <View>
          <If when={group().name}><Text class="pt-3 text-xs text-muted-foreground">{group().name}</Text></If>
          <Each of={group().entries} key={entry => entry.row.item.id}>
            {entry => {
              const row = () => entry().row;
              const item = () => row().item;
              const open = () => expanded() === item().id;
              const quoteHolding = () => displayQuoteFor(row());
              const value = () => row().value;
              return (
                <View class="border-b border-border">
                  <View role="button" testID={`position-${item().ticker}`} accessibilityState={{ expanded: open() }}
                    onPress={() => props.onOpen ? props.onOpen(item().id) : expanded.set(open() ? "" : item().id)} class="flex-row items-center gap-2 py-3 active:bg-muted">
                    <View class="flex-1 gap-1">
                      <Text class="text-sm font-semibold text-foreground">{item().ticker}</Text>
                      <Text class="text-xs" classList={{ "text-down": row().units < 0, "text-muted-foreground": row().units >= 0 }}>
                        {positionQuantity(row().units) + " " + unit(item())}
                      </Text>
                    </View>
                    <View class="items-end gap-1">
                      <Text testID={`holding-value-${item().id}`} class="text-sm font-medium" classList={{ "text-down": value() !== null && value()! < 0, "text-foreground": value() === null || value()! >= 0 }}>
                        {quoteHolding()
                          ? cryptoAmount(quoteHolding()!.quoteValueScaled, quoteHolding()!.quoteCrypto)
                          : fmt(row(), row().value)}
                      </Text>
                      <Text class="text-xs text-muted-foreground">
                        {quoteHolding()
                          ? cryptoAmount(quoteHolding()!.quotePriceScaled, quoteHolding()!.quoteCrypto)
                          : item().missingPrice
                            ? "—"
                            : price(row().holdings[0]?.priceScaled ?? item().priceScaled, item())}
                      </Text>
                    </View>
                    <View class="flex-1 items-end">
                      <PerformanceNumber amount={metric(row()).amount} text={result(row())} />
                    </View>
                  </View>
                  <If when={row().value === null || fmt(row(), row().value) === "—"}>
                    <Text class="text-xs text-down">{t(row().value === null ? "portfolio.noPrice" : "portfolio.noRate")}</Text>
                  </If>
                  <If when={open()}><PositionDetails row={row()} weight={entry().weight} merged={!props.account} account={currentAccount()} /></If>
                </View>
              );
            }}
          </Each>
        </View>}
      </Each>
    </View>
  );
}

// ---------- holdings snapshot calibration (HoldingsEditMode pattern) ----------

interface CalibrateRow {
  instrumentId: string;
  ticker: string;
  currency: string;
  scale: number;
  priceScale: number;
  multiplier: number;
  quantity: string;
  avgCost: string;
  totalCost: string;
  anchor: "avg" | "total";
  origQuantity: string;
  origAvgCost: string;
  origTotalCost: string;
  isNew: boolean;
}

function trimNumber(value: number, maxDecimals = 8): string {
  if (!Number.isFinite(value)) return "";
  return value.toFixed(maxDecimals).replace(/\.?0+$/, "");
}

function buildCalibrateRows(accountId: string): CalibrateRow[] {
  const snap = shown();
  return snap.holdings
    .filter((h) => h.accountId === accountId && h.quantityScaled !== 0)
    .map((h) => {
      const inst = snap.instruments.find((i) => i.id === h.instrumentId);
      const scale = inst?.scale ?? h.scale;
      const priceScale = inst?.priceScale ?? 8;
      const multiplier = Math.max(1, inst?.multiplier ?? 1);
      const qtyNum = h.quantityScaled / 1e8;
      const totalNum = h.costMinor / 10 ** scale;
      const avgNum = qtyNum > 0 ? totalNum / (qtyNum * multiplier) : 0;
      const quantity = decimalText(h.quantityScaled, 8).replace(/\.?0+$/, "");
      const avgCost = qtyNum > 0 && h.costMinor > 0 ? trimNumber(avgNum, priceScale) : "";
      const totalCost = h.costMinor > 0 ? decimalText(h.costMinor, scale) : "";
      return {
        instrumentId: h.instrumentId,
        ticker: h.ticker,
        currency: h.currency,
        scale,
        priceScale,
        multiplier,
        quantity,
        avgCost,
        totalCost,
        anchor: "avg" as const,
        origQuantity: quantity,
        origAvgCost: avgCost,
        origTotalCost: totalCost,
        isNew: false,
      };
    });
}

/** Snapshot calibration editor for an investment account's holdings: edits
 * quantity, average cost, and total cost (with 3-way anchor reconciliation),
 * then commits changed rows through idempotent `sync_position`. */
export function HoldingsCalibrator(props: { account: Account; onDone: () => void }) {
  const snapshotDate = signal(today());
  const rows = signal<CalibrateRow[]>(buildCalibrateRows(props.account.id));
  const adding = signal(false);
  const notice = signal<string | null>(null);

  const updateRow = (id: string, fn: (row: CalibrateRow) => CalibrateRow) => {
    rows.set(rows().map((row) => (row.instrumentId === id ? fn(row) : row)));
    notice.set(null);
  };

  const onQuantityChange = (id: string, raw: string) => {
    updateRow(id, (row) => {
      const next = { ...row, quantity: raw };
      const qty = Number(raw);
      if (!raw.trim() || !Number.isFinite(qty) || qty <= 0) return next;
      if (row.anchor === "total") {
        const total = Number(row.totalCost);
        if (row.totalCost.trim() && Number.isFinite(total) && total >= 0) {
          next.avgCost = trimNumber(total / (qty * row.multiplier), row.priceScale);
        }
      } else {
        const avg = Number(row.avgCost);
        if (row.avgCost.trim() && Number.isFinite(avg) && avg >= 0) {
          next.totalCost = (qty * avg * row.multiplier).toFixed(row.scale);
        }
      }
      return next;
    });
  };

  const onAvgCostChange = (id: string, raw: string) => {
    updateRow(id, (row) => {
      const next: CalibrateRow = { ...row, avgCost: raw, anchor: "avg" };
      if (!raw.trim()) {
        next.totalCost = "";
        return next;
      }
      const qty = Number(row.quantity);
      const avg = Number(raw);
      if (Number.isFinite(qty) && qty > 0 && Number.isFinite(avg) && avg >= 0) {
        next.totalCost = (qty * avg * row.multiplier).toFixed(row.scale);
      }
      return next;
    });
  };

  const onTotalCostChange = (id: string, raw: string) => {
    updateRow(id, (row) => {
      const next: CalibrateRow = { ...row, totalCost: raw, anchor: "total" };
      if (!raw.trim()) {
        next.avgCost = "";
        return next;
      }
      const qty = Number(row.quantity);
      const total = Number(raw);
      if (Number.isFinite(qty) && qty > 0 && Number.isFinite(total) && total >= 0) {
        next.avgCost = trimNumber(total / (qty * row.multiplier), row.priceScale);
      }
      return next;
    });
  };

  const addableInstruments = () => {
    const present = new Set(rows().map((r) => r.instrumentId));
    return shown().instruments.filter((inst) => !present.has(inst.id));
  };

  const addInstrumentRow = (inst: Instrument) => {
    const defaultPrice = !inst.missingPrice && inst.priceScaled > 0
      ? decimalText(inst.priceScaled, inst.priceScale).replace(/\.?0+$/, "")
      : "";
    rows.set([
      ...rows(),
      {
        instrumentId: inst.id,
        ticker: inst.ticker,
        currency: inst.instrumentType === "crypto" ? shown().baseCurrency : inst.currency,
        scale: inst.scale,
        priceScale: inst.priceScale,
        multiplier: Math.max(1, inst.multiplier),
        quantity: "",
        avgCost: defaultPrice,
        totalCost: "",
        anchor: "avg",
        origQuantity: "0",
        origAvgCost: "",
        origTotalCost: "",
        isNew: true,
      },
    ]);
    adding.set(false);
    notice.set(null);
  };

  const dirtyRows = () =>
    rows().filter((row) => {
      if (row.isNew) return row.quantity.trim() !== "" && Number(row.quantity) > 0;
      return (
        row.quantity !== row.origQuantity ||
        row.avgCost !== row.origAvgCost ||
        row.totalCost !== row.origTotalCost
      );
    });

  const save = () => {
    if (!validDate(snapshotDate())) {
      notice.set(t("overview.common.error.invalidDate"));
      return;
    }
    const changed = dirtyRows();
    if (changed.length === 0) {
      notice.set(t("portfolio.calibrateNoChanges"));
      return;
    }
    let updated = 0;
    for (const row of changed) {
      const targetQty = row.quantity.trim() === "" ? 0 : parseMinor(row.quantity, 8);
      if (targetQty === null || targetQty < 0) {
        notice.set(`${row.ticker}: ${t("overview.investment.error.invalidQuantity")}`);
        return;
      }
      let costPriceScaled = 0;
      if (targetQty > 0) {
        if (row.avgCost.trim() !== "") {
          const parsed = parseMinor(row.avgCost, row.priceScale);
          if (parsed === null || parsed < 0) {
            notice.set(`${row.ticker}: ${t("overview.investment.error.invalidPrice")}`);
            return;
          }
          costPriceScaled = parsed;
        } else if (row.totalCost.trim() !== "") {
          const totalMinor = parseMinor(row.totalCost, row.scale);
          if (totalMinor === null || totalMinor < 0) {
            notice.set(`${row.ticker}: ${t("overview.investment.error.invalidPrice")}`);
            return;
          }
          const avg = (totalMinor / 10 ** row.scale) / ((targetQty / 1e8) * row.multiplier);
          costPriceScaled = Math.round(avg * 10 ** row.priceScale);
        }
      }
      const ok = applyPayload({
        type: "sync_position",
        account_id: props.account.id,
        instrument_id: row.instrumentId,
        target_quantity_scaled: targetQty,
        cost_price_scaled: costPriceScaled,
        occurred_on: snapshotDate(),
        description: t("portfolio.calibrateTitle"),
      });
      if (!ok) {
        notice.set(t("overview.investment.error.tradeSaveFailed"));
        return;
      }
      updated += 1;
    }
    notice.set(t("portfolio.calibrateSaved", { count: updated }));
    props.onDone();
  };

  return (
    <View testID="holdings-calibrator" class="gap-4">
      <Text class="text-xs text-muted-foreground">{t("portfolio.calibrateHint")}</Text>
      <View class="flex-row items-center justify-between gap-3">
        <Text class="text-xs font-medium text-muted-foreground">{t("portfolio.calibrateDate")}</Text>
        <Input
          testID="calibrate-date"
          value={snapshotDate()}
          placeholder="YYYY-MM-DD"
          onChange={(event) => { snapshotDate.set(event.value); notice.set(null); }}
          class="w-36 rounded-(--radius) border border-input bg-background px-3 py-1.5 text-right text-sm text-foreground"
        />
      </View>
      <If when={rows().length === 0}>
        <Text class="text-sm text-muted-foreground">{t("overview.investment.empty")}</Text>
      </If>
      <View class="gap-2.5">
        <Each of={rows()} key={(row) => row.instrumentId}>
          {(row) => (
            <Card testID={`calibrate-row-${row().ticker}`} class="gap-2 p-3">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-sm font-semibold text-foreground">
                  {row().ticker} · {row().currency}
                </Text>
                <View
                  role="button"
                  testID={`calibrate-clear-${row().ticker}`}
                  onPress={() => onQuantityChange(row().instrumentId, "0")}
                  class="px-2 py-0.5 active:opacity-70"
                >
                  <Text class="text-xs text-down">{t("portfolio.remove")}</Text>
                </View>
              </View>
              <View class="flex-col gap-2 sm:flex-row">
                <View class="flex-1 gap-1">
                  <Text class="text-[11px] text-muted-foreground">{t("portfolio.calibrateShares")}</Text>
                  <Input
                    testID={`calibrate-qty-${row().ticker}`}
                    value={row().quantity}
                    placeholder="0"
                    keyboardType="decimal-pad"
                    onChange={(event) => onQuantityChange(row().instrumentId, event.value)}
                    class="rounded-(--radius) border border-input bg-background px-2 py-1.5 text-right text-sm text-foreground"
                  />
                </View>
                <View class="flex-1 gap-1">
                  <Text class="text-[11px] text-muted-foreground">{t("portfolio.calibrateAvgCost")}</Text>
                  <Input
                    testID={`calibrate-avg-${row().ticker}`}
                    value={row().avgCost}
                    placeholder="0"
                    keyboardType="decimal-pad"
                    onChange={(event) => onAvgCostChange(row().instrumentId, event.value)}
                    class="rounded-(--radius) border border-input bg-background px-2 py-1.5 text-right text-sm text-foreground"
                  />
                </View>
                <View class="flex-1 gap-1">
                  <Text class="text-[11px] text-muted-foreground">{t("portfolio.calibrateTotalCost")}</Text>
                  <Input
                    testID={`calibrate-total-${row().ticker}`}
                    value={row().totalCost}
                    placeholder="0"
                    keyboardType="decimal-pad"
                    onChange={(event) => onTotalCostChange(row().instrumentId, event.value)}
                    class="rounded-(--radius) border border-input bg-background px-2 py-1.5 text-right text-sm text-foreground"
                  />
                </View>
              </View>
            </Card>
          )}
        </Each>
      </View>
      <If when={addableInstruments().length > 0}>
        <If when={!adding()} else={
          <View class="gap-2 rounded-(--radius) border border-dashed border-border p-3">
            <Text class="text-xs text-muted-foreground">{t("portfolio.calibrateAdd")}</Text>
            <View class="flex-row flex-wrap gap-1.5">
              <Each of={addableInstruments()} key={(inst) => inst.id}>
                {(inst) => (
                  <Chip
                    testID={`calibrate-pick-${inst().ticker}`}
                    label={`${inst().ticker} · ${inst().currency}`}
                    selected={false}
                    onPress={() => addInstrumentRow(inst())}
                  />
                )}
              </Each>
            </View>
          </View>
        }>
          <View
            role="button"
            testID="calibrate-add-open"
            onPress={() => adding.set(true)}
            class="items-center rounded-(--radius) border border-dashed border-input py-2.5 active:bg-muted"
          >
            <Text class="text-xs font-medium text-primary">+ {t("portfolio.calibrateAdd")}</Text>
          </View>
        </If>
      </If>
      <Text class="text-xs text-muted-foreground">{t("portfolio.calibrateZeroHint")}</Text>
      <If when={notice() !== null}>
        <Text testID="calibrate-notice" class="text-xs text-down">{notice() ?? ""}</Text>
      </If>
      <Button
        testID="calibrate-save"
        label={t("portfolio.calibrateSave")}
        disabled={dirtyRows().length === 0}
        onPress={save}
      />
    </View>
  );
}

// ---------- investment account & portfolio charts ----------

/** Allocation donut for a single investment account (each holding + cash). */
export function AccountAllocationCard(props: { account: Account }) {
  const data = () => {
    const account = shown().accounts.find((a) => a.id === props.account.id) ?? props.account;
    const total = accountTotal(account);
    const slices: DonutSlice[] = [];
    for (const h of shown().holdings) {
      if (h.accountId !== account.id || h.missingPrice || h.marketValueMinor <= 0) continue;
      const converted = convertCode(h.marketValueMinor, h.currency, total.currency);
      if (converted && converted.minor > 0) {
        slices.push({ id: h.instrumentId, name: h.ticker, minor: converted.minor });
      }
    }
    let cashMinor = 0;
    for (const b of account.balances) {
      if (b.amountMinor <= 0) continue;
      const converted = convertCode(b.amountMinor, b.currency, total.currency);
      if (converted) cashMinor += converted.minor;
    }
    if (cashMinor > 0) {
      slices.push({ id: "__cash", name: t("portfolio.cash"), minor: cashMinor });
    }
    return { slices, currency: total.currency, scale: total.scale };
  };

  return (
    <If when={data().slices.length > 0}>
      <Card testID="account-allocation-card" class="gap-3">
        <Text class="text-sm font-semibold text-foreground">{t("portfolio.allocation")}</Text>
        <Donut
          testID="account-allocation-donut"
          label={t("portfolio.allocation")}
          slices={data().slices}
          scale={data().scale}
          currency={data().currency}
        />
      </Card>
    </If>
  );
}

interface PnlBarRow {
  id: string;
  ticker: string;
  pnl: number;
  rate: number;
  sign: "up" | "down";
}

/** Signed bar chart showing top unrealized gains & losses across holdings. */
export function HoldingsPnlChart(props: { account?: Account; testID?: string }) {
  const hover = signal<number | null>(null);
  const info = () => {
    const targetCurrency = props.account ? accountTotal(props.account).currency : shown().baseCurrency;
    const targetScale =
      shown().currencies.find((c) => c.code === targetCurrency)?.scale ?? shown().baseScale;
    const list = positions(props.account?.id);
    const bars: PnlBarRow[] = [];
    for (const row of list) {
      const amount = row.metrics.unrealized.amount;
      if (amount === null || amount === 0) continue;
      const converted = convertCode(amount, valueCurrency(row.item), targetCurrency);
      if (!converted) continue;
      bars.push({
        id: row.item.id,
        ticker: row.item.ticker,
        pnl: converted.minor,
        rate: row.metrics.unrealized.rate ?? Number.NaN,
        sign: converted.minor >= 0 ? "up" : "down",
      });
    }
    bars.sort((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl));
    return { rows: bars.slice(0, 8), currency: targetCurrency, scale: targetScale };
  };
  const hovered = () => {
    const index = hover();
    return index === null ? null : info().rows[index] ?? null;
  };
  return (
    <If when={info().rows.length >= 2}>
      <Card testID={props.testID ?? "holdings-pnl-chart"} class="gap-2">
        <Text class="text-sm font-semibold text-foreground">{t("portfolio.pnlByHolding")}</Text>
        <Plot
          data={info().rows}
          xScale={{ type: "band", paddingInner: 0.3, maxBandWidth: 32 }}
          class="h-36 mb-6 ml-11 text-muted-foreground"
          accessibilityLabel={t("charts.performance.pnlLabel")}
          colorScale={{ type: "ordinal", domain: ["up", "down"], range: [token("rise"), token("fall")] }}
          crossLineClass="w-full bg-muted/60"
          onHoverChange={(event) => hover.set(event.index)}
          tooltipContent={
            <TooltipCard
              title={hovered()?.ticker ?? ""}
              rows={[
                {
                  label: t("charts.performance.pnlAmount"),
                  value: money(hovered()?.pnl ?? 0, info().scale, info().currency),
                },
                {
                  label: t("charts.holdings.return"),
                  value: percentText(hovered()?.rate ?? Number.NaN, 2),
                },
              ]}
            />
          }
        >
          <Grid ticks={3} class="stroke-border" />
          <Bar value="pnl" color="sign" cornerRadii={2} inactiveOpacity={0.45} />
          <PlotAxis
            placement="left"
            ticks={3}
            format={(value) => compactMoney(value, info().scale, info().currency)}
            labelClass="pr-1.5 text-[10px] text-muted-foreground"
          />
          <PlotAxis
            placement="bottom"
            ticks={info().rows.length}
            format={(value) => info().rows[value]?.ticker ?? ""}
            labelClass="pt-1 text-[10px] text-muted-foreground"
          />
        </Plot>
      </Card>
    </If>
  );
}
