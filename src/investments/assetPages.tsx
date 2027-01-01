// Every holding on one page, and one asset's own page. Both open over
// whichever screen the user is on and go back to it.

import { Scroll, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { investmentSummary } from "../analytics/reports";
import { money, shown } from "../data/state";
import { holdingsOpen, openedInstrument } from "../shell/links";
import { TransactionDays } from "../transactions/activity";
import { keptTransactions } from "../transactions/search";
import { percentText } from "../ui/charts";
import { Card, Hero, pad, PushedPage, SectionTitle } from "../ui/ui";
import { Insight } from "./insight";
import { PortfolioChooser, portfolioId, scoped } from "./portfolios";
import { RiskStats } from "./portfolioCharts";
import { AssetDetails, holdingTiles, InstrumentChart, Positions, type HoldingTile } from "./positions";

const MOVERS = 3;

/** The largest rises and falls of the day. */
function Movers() {
  const moved = () => holdingTiles().filter((tile) => Number.isFinite(tile.daily) && tile.daily !== 0)
    .sort((left, right) => right.daily - left.daily);
  const column = (title: string, tiles: HoldingTile[]) => (
    <View class="min-w-36 flex-1 gap-1">
      <Text class="text-xs text-muted-foreground">{title}</Text>
      <Each of={tiles} key={(tile) => tile.id}>
        {(tile) => (
          <View role="button" testID={`mover-${tile().name}`} onPress={() => openedInstrument.set(tile().id)} class="flex-row items-center justify-between gap-2 py-1 active:opacity-70">
            <Text class="line-clamp-1 flex-1 text-sm text-foreground">{tile().name}</Text>
            <Text class="text-sm font-medium" classList={{ "text-rise": tile().daily > 0, "text-fall": tile().daily < 0 }}>{percentText(tile().daily, 2)}</Text>
          </View>
        )}
      </Each>
    </View>
  );
  const up = () => moved().filter((tile) => tile.daily > 0).slice(0, MOVERS);
  const down = () => moved().filter((tile) => tile.daily < 0).slice(-MOVERS).reverse();
  return (
    <If when={moved().length > 0}>
      <Card testID="movers" class="gap-2">
        <Text class="text-sm font-semibold text-foreground">{t("holdings.movers")}</Text>
        <View class="flex-row flex-wrap gap-4">
          <If when={up().length > 0}>{column(t("holdings.up"), up())}</If>
          <If when={down().length > 0}>{column(t("holdings.down"), down())}</If>
        </View>
      </Card>
    </If>
  );
}

export function HoldingsPage() {
  const summary = () => investmentSummary(scoped());
  const amount = (minor: number) => money(minor, summary().scale, summary().currency);
  return (
    <PushedPage title={t("holdings.title")} backTestID="holdings-back" onBack={() => holdingsOpen.set(false)}>
      <Scroll testID="holdings-page" class="flex-1">
        <View class={`gap-5 ${pad()}`}>
          <PortfolioChooser />
          <Hero
            small
            label={t("analytics.investment.total")}
            value={amount(summary().totalMinor)}
            sub={t("holdings.totals", { holdings: amount(summary().holdingsMinor), cash: amount(summary().cashMinor) })}
          />
          <If when={summary().missingPrices || summary().missingFx}>
            <Text class="text-xs text-down">{t(summary().missingPrices ? "analytics.investment.missingPrices" : "analytics.investment.missingFx")}</Text>
          </If>
          <Movers />
          <Card class="gap-3">
            <Positions onOpen={(id) => openedInstrument.set(id)} />
          </Card>
          <Card class="gap-3">
            <Text class="text-sm font-semibold text-foreground">{t("holdings.risk")}</Text>
            <RiskStats id={`${portfolioId() ? "portfolio" : "account"}:${portfolioId()}`} />
          </Card>
        </View>
      </Scroll>
    </PushedPage>
  );
}

export function InstrumentPage(props: { instrumentId: string }) {
  const item = () => shown().instruments.find((candidate) => candidate.id === props.instrumentId);
  const entries = () => keptTransactions().filter((entry) => entry.instrumentId === props.instrumentId);
  return (
    <PushedPage title={item()?.ticker ?? ""} backTestID="instrument-back" onBack={() => openedInstrument.set(null)}>
      <Scroll testID="instrument-page" class="flex-1">
        <View class={`gap-5 ${pad()}`}>
          {/* Made anew for another asset, not when a quote changes this one. */}
          <Each of={item() ? [props.instrumentId] : []} key={(id) => id}>
            {() => (
              <View class="gap-5">
                <Card class="gap-3"><InstrumentChart item={item()!} /></Card>
                <Insight item={item()!} />
              </View>
            )}
          </Each>
          <AssetDetails instrumentId={props.instrumentId} page />
          <Card class="gap-3">
            <Text class="text-sm font-semibold text-foreground">{t("holdings.risk")}</Text>
            <RiskStats id={`instrument:${props.instrumentId}`} />
          </Card>
          <View class="gap-3">
            <SectionTitle>{t("portfolio.activity")}</SectionTitle>
            <TransactionDays transactions={entries()} />
          </View>
        </View>
      </Scroll>
    </PushedPage>
  );
}
