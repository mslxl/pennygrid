// What data providers tell of an asset beside its price: news of a company,
// figures of a coin's derivatives. Shown only when the user has a key for it.

import { openUrl, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import type { Instrument } from "wealth-native";
import type { MarketMetric, NewsItem } from "../adapters/adapter";
import { errorText } from "../i18n/runtime";
import { keyedMetrics, keyedNews, provides } from "../quotes/dataKeys";
import { percentText } from "../ui/charts";
import { Card } from "../ui/ui";

/** What `load` gives, once; null while it runs. */
function loaded<T>(load: () => Promise<T[]>) {
  const items = signal<T[] | null>(null);
  const failure = signal("");
  void load()
    .then((found) => items.set(found))
    .catch((reason) => {
      failure.set(errorText(reason));
      items.set([]);
    });
  return { items, failure };
}

/** Loading, a failure or nothing to show. */
function Status(props: { items: unknown[] | null; failure: string }) {
  const text = () => (props.items === null ? t("market.insight.loading") : props.failure || t("market.insight.none"));
  return (
    <If when={!props.items?.length}>
      <Text class="text-sm text-muted-foreground">{text()}</Text>
    </If>
  );
}

function News(props: { ticker: string }) {
  const { items, failure } = loaded<NewsItem>(() => keyedNews(props.ticker));
  return (
    <Card class="gap-3" testID="instrument-news">
      <Text class="text-sm font-semibold text-foreground">{t("market.insight.news")}</Text>
      <Status items={items()} failure={failure()} />
      <Each of={items() ?? []} key={(item) => item.id}>
        {(item) => (
          <View role="link" testID={`news-${item().id}`} onPress={() => void (item().url && openUrl(item().url))} class="gap-0.5 active:opacity-70">
            <Text class="text-sm text-foreground">{item().title}</Text>
            <Text class="text-xs text-muted-foreground">{[item().source, item().at.slice(0, 10)].filter(Boolean).join(" · ")}</Text>
          </View>
        )}
      </Each>
    </Card>
  );
}

const metricText = ({ id, value }: MarketMetric) =>
  id === "fundingRate" ? percentText(value, 4) : `$${(value / 1_000_000).toFixed(1)}M`;

function Metrics(props: { coin: string }) {
  const { items, failure } = loaded<MarketMetric>(() => keyedMetrics(props.coin));
  return (
    <Card class="gap-3" testID="instrument-metrics">
      <Text class="text-sm font-semibold text-foreground">{t("market.insight.metrics")}</Text>
      <Status items={items()} failure={failure()} />
      <Each of={items() ?? []} key={(item) => item.id}>
        {(item) => (
          <View class="flex-row items-center justify-between">
            <Text class="text-sm text-muted-foreground">{t(`market.insight.${item().id}`)}</Text>
            <Text class="text-sm text-foreground">{metricText(item())}</Text>
          </View>
        )}
      </Each>
    </Card>
  );
}

export function Insight(props: { item: Instrument }) {
  const { instrumentType: type, ticker } = props.item;
  return (
    <>
      <If when={type === "stock" && provides("news")}><News ticker={ticker} /></If>
      <If when={type === "crypto" && provides("metrics")}><Metrics coin={ticker} /></If>
    </>
  );
}
