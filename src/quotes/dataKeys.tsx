// The user's own keys to data providers, and what is asked of those: only
// what no public source answered. Without a key a provider is never contacted.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Closes, MarketMetric, MarketQuote, NewsItem, PairPrices } from "../adapters/adapter";
import { KEYED } from "../adapters/registry";
import { Storage } from "../data/storage";
import { errorText } from "../i18n/runtime";
import { BROKER_CREDENTIALS, keepsSecrets, secretGet, secretSet } from "../settings/security";
import { Button, Card, SectionLabel } from "../ui/ui";

/** The providers that want a key. */
const LOCKED = KEYED.filter(({ keyed }) => !keyed.free);

/** By the provider's id; empty without one. */
const keys = signal<Record<string, string>>({});

const keptAs = (id: string) => `${BROKER_CREDENTIALS}.data.${id}`;

/** Reads the keys kept on this device, once the app is unlocked. */
export async function loadDataKeys(): Promise<void> {
  const entries = await Promise.all(LOCKED.map(async ({ id }) => [id, (await secretGet(keptAs(id))) ?? ""] as const));
  // One typed for this session only stays.
  keys.set({ ...Object.fromEntries(entries.filter(([, key]) => key !== "")), ...keys() });
}

export function clearDataKeys(): void {
  keys.set({});
}

async function saveDataKey(id: string, key: string): Promise<void> {
  if (key !== "" && keepsSecrets()) await secretSet(keptAs(id), key);
  else await Storage.removeItem(keptAs(id));
  keys.set({ ...keys(), [id]: key });
}

const withKeys = () =>
  KEYED.flatMap((item) => (item.keyed.free || keys()[item.id] ? [{ ...item, key: keys()[item.id] ?? "" }] : []));

/** Whether a provider of `part` can be asked. */
export const provides = (part: "news" | "metrics") => withKeys().some(({ keyed }) => keyed[part] !== undefined);

/** These two throw when the provider does, so that the page can say why. */
export async function keyedNews(ticker: string): Promise<NewsItem[]> {
  const provider = withKeys().find(({ keyed }) => keyed.news);
  return (await provider?.keyed.news?.(provider.key, ticker)) ?? [];
}

export async function keyedMetrics(coin: string): Promise<MarketMetric[]> {
  const provider = withKeys().find(({ keyed }) => keyed.metrics);
  return (await provider?.keyed.metrics?.(provider.key, coin)) ?? [];
}

export async function keyedQuote(source: string): Promise<MarketQuote | null> {
  for (const { keyed, key } of withKeys()) {
    const quote = await keyed.quote?.(key, source).catch(() => null);
    if (quote) return quote;
  }
  return null;
}

export async function keyedHistory(source: string, years: number): Promise<Closes | null> {
  for (const { keyed, key } of withKeys()) {
    const closes = await keyed.history?.(key, source, years).catch(() => null);
    if (closes) return closes;
  }
  return null;
}

/** The prices of `wanted` by provider, as the exchanges' are kept. */
export async function keyedPrices(wanted: string[]): Promise<Record<string, PairPrices>> {
  const found: Record<string, PairPrices> = {};
  if (wanted.length === 0) return found;
  for (const { id, keyed, key } of withKeys()) {
    const prices = await keyed.prices?.(key, wanted).catch(() => null);
    if (prices) found[id] = prices;
  }
  return found;
}

function DataKeyCard(props: { provider: (typeof KEYED)[number] }) {
  const { id, name, keyed } = props.provider;
  const draft = signal<string | null>(null);
  const failure = signal("");
  const save = async () => {
    try {
      await saveDataKey(id, (draft() ?? "").trim());
      draft.set(null);
      failure.set("");
    } catch (reason) {
      failure.set(errorText(reason));
    }
  };
  return (
    <Card class="gap-3" testID={`data-key-${id}`}>
      <SectionLabel>{name}</SectionLabel>
      <Text class="text-xs text-muted-foreground">{keyed.detail()}</Text>
      <Input
        testID={`data-key-${id}-input`}
        value={draft() ?? keys()[id] ?? ""}
        placeholder="API Key"
        masked
        autoCapitalize="none"
        autoCorrect={false}
        onChange={(event) => draft.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Text class="text-xs text-muted-foreground">{t(keepsSecrets() ? "market.keys.sealed" : "market.keys.session")}</Text>
      <If when={draft() !== null}>
        <View class="flex-row">
          <Button label={t("market.keys.save")} testID={`data-key-${id}-save`} onPress={() => void save()} />
        </View>
      </If>
      <If when={failure() !== ""}>
        <Text class="text-sm text-destructive">{failure()}</Text>
      </If>
    </Card>
  );
}

/** The settings page of the data providers. */
export function DataKeySettings() {
  return (
    <View class="gap-4">
      <Text class="text-sm text-muted-foreground">{t("market.keys.summary")}</Text>
      <Each of={LOCKED} key={(item) => item.id}>{(item) => <DataKeyCard provider={item()} />}</Each>
    </View>
  );
}
