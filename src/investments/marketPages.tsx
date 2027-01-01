// The market: search any listed asset and look at its candles. An asset of
// the book opens its own page; looking at another one adds nothing to the book.

import { effect, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Instrument } from "wealth-native";
import { shown } from "../data/state";
import { marketOpen, openedInstrument, quotedAsset } from "../shell/links";
import { percentText } from "../ui/charts";
import { Card, pad, PushedPage } from "../ui/ui";
import { AssetRow, AssetSection, catalogDetail, catalogKey } from "./assetPicker";
import { loadExchangeCatalog, queryLocalCatalog, searchOnlineCatalog, type CatalogAsset } from "./assetCatalog";
import { CandleChart } from "./candleChart";

const TYPES = ["stock", "etf", "fund", "crypto", "metal_oz", "event"];
const SEARCH_DELAY_MS = 400;

export function MarketPage() {
  void loadExchangeCatalog();
  const query = signal("");
  const online = signal<CatalogAsset[]>([]);
  const searching = signal(false);
  const text = () => query().trim();

  // Asks online once the typing pauses.
  effect(() => {
    const asked = text();
    online.set([]);
    searching.set(asked.length >= 2);
    if (asked.length < 2) return;
    let current = true;
    const timer = setTimeout(() => {
      void searchOnlineCatalog(asked, TYPES).then((found) => {
        if (!current) return;
        online.set(found);
        searching.set(false);
      });
    }, SEARCH_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  });

  const held = () => new Set(shown().holdings.map((holding) => holding.instrumentId));
  const inBook = () =>
    shown().instruments
      .filter((item) => item.instrumentType !== "option" && [item.ticker, item.name].some((name) => name.toLowerCase().includes(text().toLowerCase())))
      .sort((left, right) => left.ticker.localeCompare(right.ticker));
  const directory = () => {
    const seen = new Set(shown().instruments.map(catalogKey));
    return [...online(), ...queryLocalCatalog(query(), TYPES, "", text() ? 40 : 20)].filter((item) => {
      const key = catalogKey(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const change = (item: Instrument) =>
    item.previousPriceScaled > 0 && item.priceScaled > 0 ? item.priceScaled / item.previousPriceScaled - 1 : null;
  const bookRow = (item: () => Instrument) => (
    <AssetRow
      testID={`market-book-${item().ticker}`}
      title={item().ticker}
      detail={item().name}
      trailing={change(item()) === null ? item().currency : percentText(change(item()) ?? 0, 2)}
      change={change(item()) ?? 0}
      onPress={() => openedInstrument.set(item().id)}
    />
  );
  const mine = () => inBook().filter((item) => held().has(item.id));
  const others = () => inBook().filter((item) => !held().has(item.id));
  return (
    <PushedPage title={t("market.title")} backTestID="market-back" onBack={() => marketOpen.set(false)}>
      <View class="border-b border-border px-5 py-3">
        <Input
          testID="market-search"
          value={query()}
          placeholder={t("market.search")}
          onChange={(event) => query.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground"
        />
      </View>
      <Scroll testID="market-page" class="flex-1">
        <View class={`gap-5 ${pad()}`}>
          <AssetSection title={t("portfolio.holdingTag")} shown={mine().length > 0}>
            <Each of={mine()} key={(item) => item.id}>{bookRow}</Each>
          </AssetSection>
          <AssetSection title={t("portfolio.addedAssets")} shown={others().length > 0}>
            <Each of={others()} key={(item) => item.id}>{bookRow}</Each>
          </AssetSection>
          <AssetSection title={t("portfolio.assetDirectory")} shown={directory().length > 0}>
            <Each of={directory()} key={catalogKey}>
              {(item) => (
                <AssetRow testID={`market-item-${item().ticker}`} title={item().ticker} detail={catalogDetail(item())} trailing={item().currency} onPress={() => quotedAsset.set(item())} />
              )}
            </Each>
          </AssetSection>
          <If when={searching()}>
            <Text class="px-3 text-sm text-muted-foreground">{t("portfolio.searchingOnline")}</Text>
          </If>
          <If when={!searching() && text() !== "" && inBook().length + directory().length === 0}>
            <Text testID="market-empty" class="px-3 text-sm text-muted-foreground">{t("portfolio.noAssetMatches")}</Text>
          </If>
        </View>
      </Scroll>
    </PushedPage>
  );
}

/** An asset that is not in the book. */
export function QuotePage(props: { asset: CatalogAsset }) {
  return (
    <PushedPage title={props.asset.ticker} backTestID="quote-back" onBack={() => quotedAsset.set(null)}>
      <Scroll testID="quote-page" class="flex-1">
        <View class={`gap-5 ${pad()}`}>
          <Card class="gap-3">
            <Text class="text-sm font-medium text-foreground">{[props.asset.name, props.asset.mic].filter(Boolean).join(" · ")}</Text>
            <CandleChart asset={props.asset} empty={() => <Text testID="quote-empty" class="py-8 text-center text-sm text-muted-foreground">{t("market.empty")}</Text>} />
          </Card>
        </View>
      </Scroll>
    </PushedPage>
  );
}
