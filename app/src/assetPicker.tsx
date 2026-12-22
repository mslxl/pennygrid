// Searchable investment asset picker backed by local curated directories +
// public exchange, Yahoo and Tiantian sync. Picking any item ensures the asset
// exists in the book automatically with zero manual boilerplate.

import { signal, Text, View } from "nsh";
import { Input, Popover } from "nsh/base";
import { t } from "nsh/i18n";
import type { Account, Instrument } from "wealth-native";
import { GlassLayer, glassOn } from "./appearance";
import {
  allowedAssetTypes,
  catalogSyncBusy,
  ensureCatalogInstrument,
  exchangeCatalog,
  loadExchangeCatalog,
  queryLocalCatalog,
  searchOnlineCatalog,
  syncExchangeCatalog,
  type CatalogAsset,
} from "./assetCatalog";
import { inferInstrumentCurrency } from "./institutions";
import { CurrencyBadge } from "./pickers";
import { instrumentName } from "./reports";
import { decimalText, shown } from "./state";

function exchangeLabel(id: string): string {
  switch (id) {
    case "binance": return "Binance";
    case "okx": return "OKX";
    case "coinbase": return "Coinbase";
    case "kraken": return "Kraken";
    case "bybit": return "Bybit";
    default: return id;
  }
}

/** Context-aware noun for assets in an investment account (币种/证券/基金/贵金属/合约). */
export function accountAssetNoun(subtype: string): string {
  switch (subtype) {
    case "crypto":
      return t("portfolio.nounCrypto");
    case "fund":
      return t("portfolio.nounFund");
    case "gold":
      return t("portfolio.nounGold");
    case "futures":
      return t("portfolio.nounFutures");
    case "investment":
    case "retirement":
      return t("portfolio.nounSecurity");
    default:
      return t("portfolio.nounAsset");
  }
}

export function CatalogAssetPicker(props: {
  account: Account;
  onSelect: (instrument: Instrument) => void;
  testPrefix?: string;
}) {
  void loadExchangeCatalog();
  const prefix = () => props.testPrefix ?? "catalog";
  const query = signal("");
  const online = signal<CatalogAsset[]>([]);
  const onlineBusy = signal(false);
  const syncStatus = signal("");

  const allowed = () => allowedAssetTypes(props.account.subtype, props.account.institution);
  const isCryptoOnly = () => allowed().length === 1 && allowed()[0] === "crypto";
  const canOnlineSearch = () => allowed().some((type) => type === "stock" || type === "etf" || type === "fund");
  const syncLabel = () => {
    const exchange = props.account.institution.trim().toLowerCase();
    return ["binance", "okx", "coinbase", "kraken", "bybit"].includes(exchange)
      ? t("portfolio.syncExchangeCatalog", { exchange: exchangeLabel(exchange) })
      : t("portfolio.syncCatalog");
  };

  const bookMatches = () => {
    const q = query().trim().toLowerCase();
    const types = new Set(allowed());
    return shown()
      .instruments.filter((item) => types.has(item.instrumentType))
      .filter(
        (item) =>
          !q ||
          item.ticker.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q),
      );
  };

  const catalogMatches = () => {
    // Re-read exchangeCatalog() so list updates immediately after sync.
    exchangeCatalog();
    const existingKeys = new Set(
      bookMatches().map((item) =>
        item.instrumentType === "crypto"
          ? `crypto:${item.ticker.toUpperCase()}`
          : `${item.instrumentType}:${item.ticker.toUpperCase()}:${item.mic.toUpperCase()}`,
      ),
    );
    const merged: CatalogAsset[] = [];
    const seen = new Set<string>(existingKeys);
    for (const list of [
      online(),
      queryLocalCatalog(query(), allowed(), props.account.institution, 30),
    ]) {
      for (const item of list) {
        const key =
          item.instrumentType === "crypto"
            ? `crypto:${item.ticker.toUpperCase()}`
            : `${item.instrumentType}:${item.ticker.toUpperCase()}:${item.mic.toUpperCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
      }
    }
    return merged.slice(0, 24);
  };

  const pickCatalog = (item: CatalogAsset) => {
    const inst = ensureCatalogInstrument(item, props.account);
    if (inst) props.onSelect(inst);
  };

  const addCustom = () => {
    const code = query().trim().toUpperCase();
    if (!code) return;
    const type = allowed()[0] ?? "stock";
    const currency =
      type === "crypto"
        ? ""
        : inferInstrumentCurrency("", type, props.account.primaryCurrency);
    const inst = ensureCatalogInstrument(
      { ticker: code, name: code, instrumentType: type, mic: "", currency },
      props.account,
    );
    if (inst) {
      query.set("");
      props.onSelect(inst);
    }
  };

  const doSync = async () => {
    syncStatus.set("");
    const count = await syncExchangeCatalog(props.account.institution);
    syncStatus.set(count > 0
      ? t("portfolio.syncedCount", { count })
      : t("portfolio.syncFailed"));
  };

  const doOnlineSearch = async () => {
    const q = query().trim();
    if (q.length < 2) return;
    onlineBusy.set(true);
    try {
      online.set(await searchOnlineCatalog(q, allowed()));
    } finally {
      onlineBusy.set(false);
    }
  };

  return (
    <View class="gap-2.5" testID={`${prefix()}-picker`}>
      <View class="flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          testID={`${prefix()}-search`}
          value={query()}
          placeholder={t("portfolio.catalogSearch")}
          onChange={(event) => {
            query.set(event.value);
            if (!event.value.trim()) online.set([]);
          }}
          class="h-9 w-full rounded-(--radius) border border-input bg-background px-3 text-sm text-foreground sm:flex-1"
        />
        <If when={isCryptoOnly()}>
          <View
            role="button"
            testID={`${prefix()}-sync`}
            onPress={() => void doSync()}
            class="h-9 w-full min-w-0 items-center justify-center rounded-(--radius) border border-border bg-card px-3 active:opacity-70 sm:w-auto sm:self-start"
          >
            <Text class="text-xs font-medium text-primary">
              {catalogSyncBusy() ? t("portfolio.syncingCatalog") : syncLabel()}
            </Text>
          </View>
        </If>
        <If when={canOnlineSearch() && query().trim().length >= 2}>
          <View
            role="button"
            testID={`${prefix()}-online-search`}
            onPress={() => void doOnlineSearch()}
            class="h-9 w-full min-w-0 items-center justify-center rounded-(--radius) border border-border bg-card px-3 active:opacity-70 sm:w-auto sm:self-start"
          >
            <Text class="text-xs font-medium text-primary">
              {t(onlineBusy() ? "portfolio.searchingOnline" : "portfolio.onlineSearch")}
            </Text>
          </View>
        </If>
      </View>
      <If when={syncStatus() !== ""}>
        <Text class="text-xs text-muted-foreground">{syncStatus()}</Text>
      </If>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={bookMatches()} key={(item) => item.id}>
          {(item) => (
            <View
              role="button"
              testID={`${prefix()}-existing-${item().ticker}`}
              onPress={() => props.onSelect(item())}
              class="max-w-full rounded-full border border-primary/40 bg-muted px-3 py-1.5 active:opacity-70"
            >
              <Text class="text-xs font-medium text-foreground">
                {item().instrumentType === "crypto"
                  ? item().ticker
                  : `${item().ticker}${item().name && item().name !== item().ticker ? ` · ${item().name}` : ""}`}
              </Text>
            </View>
          )}
        </Each>
        <Each of={catalogMatches()} key={(item) => `${item.instrumentType}:${item.ticker}:${item.mic}`}>
          {(item) => (
            <View
              role="button"
              testID={`${prefix()}-item-${item().ticker}`}
              onPress={() => pickCatalog(item())}
              class="max-w-full rounded-(--radius) border border-input bg-card px-3 py-1.5 active:opacity-70"
            >
              <Text class="max-w-full text-xs text-foreground">
                {item().instrumentType === "crypto"
                  ? `${item().ticker}${item().name && item().name !== item().ticker ? ` · ${item().name}` : ""}${item().exchanges?.length ? ` · ${(item().exchanges ?? []).map(exchangeLabel).join(" / ")}` : ""}`
                  : `${item().ticker} · ${item().name}${item().currency ? ` (${item().currency})` : ""}`}
              </Text>
              <If when={item().instrumentType === "crypto" && (item().markets?.length ?? 0) > 0}>
                <Text class="pt-0.5 text-[10px] text-muted-foreground">
                  {item().markets!.slice(0, 3).join(" · ")}
                </Text>
              </If>
            </View>
          )}
        </Each>
      </View>
      <If when={query().trim() !== "" && !bookMatches().some((i) => i.ticker.toUpperCase() === query().trim().toUpperCase())}>
        <View
          role="button"
          testID={`${prefix()}-custom-add`}
          onPress={addCustom}
          class="self-start rounded-full border border-dashed border-primary/60 px-3 py-1.5 active:opacity-70"
        >
          <Text class="text-xs font-medium text-primary">
            {`${t("portfolio.addCustomAsset", { code: query().trim().toUpperCase() })} (${instrumentName(allowed()[0] ?? "stock")})`}
          </Text>
        </View>
      </If>
    </View>
  );
}

/** Unified unit picker for an investment account in Transfer: selects either
 * a held/book investment asset (BTC, USDT, AAPL, 000300…) or a cash currency,
 * plus a button to open the searchable catalog. */
export function TransferUnitPicker(props: {
  account: Account;
  cashCurrency: string;
  instrumentId: string;
  cashChoices: string[];
  excludeInstrumentId?: string;
  onPickCash: (currency: string) => void;
  onPickInstrument: (instrumentId: string) => void;
  onRequestCatalog: () => void;
  testID: string;
}) {
  const open = signal(false);
  const selectedInst = () =>
    props.instrumentId ? shown().instruments.find((i) => i.id === props.instrumentId) : undefined;
  const holdingsMap = () => {
    const map = new Map<string, number>();
    for (const h of shown().holdings) {
      if (h.accountId === props.account.id && h.quantityScaled !== 0) {
        map.set(h.instrumentId, h.quantityScaled);
      }
    }
    return map;
  };
  const matchingAssets = () => {
    const allowed = new Set(allowedAssetTypes(props.account.subtype, props.account.institution));
    const held = holdingsMap();
    return shown()
      .instruments.filter(
        (item) =>
          item.id !== props.excludeInstrumentId &&
          (allowed.has(item.instrumentType) || held.has(item.id)),
      )
      .sort((a, b) => {
        const ah = held.has(a.id) ? 0 : 1;
        const bh = held.has(b.id) ? 0 : 1;
        if (ah !== bh) return ah - bh;
        return a.ticker.localeCompare(b.ticker);
      });
  };
  const cashRow = (code: () => string) => (
    <View
      role="button"
      testID={`${props.testID}-cash-${code()}`}
      onPress={() => {
        open.set(false);
        props.onPickCash(code());
      }}
      class="flex-row items-center gap-2 rounded-(--radius) px-2.5 py-2 active:bg-muted"
      classList={{ "bg-muted": !props.instrumentId && props.cashCurrency === code() }}
    >
      <CurrencyBadge size="sm" code={code()} />
      <Text class="flex-1 text-sm font-medium text-foreground">{code()}</Text>
      <Text class="text-xs text-muted-foreground">{t("portfolio.cashTag")}</Text>
    </View>
  );
  const assetRow = (item: () => Instrument) => {
    const qty = () => holdingsMap().get(item().id) ?? 0;
    return (
      <View
        role="button"
        testID={`${props.testID}-asset-${item().ticker}`}
        onPress={() => {
          open.set(false);
          props.onPickInstrument(item().id);
        }}
        class="flex-row items-center justify-between gap-2 rounded-(--radius) px-2.5 py-2 active:bg-muted"
        classList={{ "bg-muted": props.instrumentId === item().id }}
      >
        <View class="flex-1">
          <Text class="text-sm font-semibold text-foreground">{item().ticker}</Text>
          <If when={item().name && item().name !== item().ticker}>
            <Text class="text-xs text-muted-foreground">{item().name}</Text>
          </If>
        </View>
        <Text class="text-xs" classList={{ "text-down": qty() < 0, "text-muted-foreground": qty() >= 0 }}>
          {qty() !== 0 ? decimalText(qty(), 8).replace(/\.?0+$/, "") : t("portfolio.holdingTag")}
        </Text>
      </View>
    );
  };
  return (
    <Popover
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      align="start"
      offset={4}
      margin={8}
      trigger={
        <View
          role="button"
          testID={props.testID}
          class="flex-row items-center gap-1.5 self-start rounded-full border border-input py-1 pl-2 pr-2.5 active:opacity-70"
        >
          <If
            when={selectedInst()}
            else={
              <>
                <CurrencyBadge size="sm" code={props.cashCurrency} />
                <Text class="text-sm font-semibold text-foreground">{props.cashCurrency}</Text>
              </>
            }
          >
            {(inst) => (
              <Text class="text-sm font-semibold text-foreground">{inst().ticker}</Text>
            )}
          </If>
          <Text class="text-xs text-muted-foreground">▾</Text>
        </View>
      }
    >
      <View class="w-64 rounded-(--radius) p-1" classList={{ "border border-border bg-card": !glassOn() }}>
        <GlassLayer round="rounded-(--radius)" />
        <Each of={props.cashChoices} key={(code) => code}>
          {cashRow}
        </Each>
        <Each of={matchingAssets()} key={(item) => item.id}>
          {assetRow}
        </Each>
        <View class="my-1 h-px bg-border" />
        <View
          role="button"
          testID={`${props.testID}-more`}
          onPress={() => {
            open.set(false);
            props.onRequestCatalog();
          }}
          class="rounded-(--radius) px-2.5 py-2 active:bg-muted"
        >
          <Text class="text-xs font-medium text-primary">
            {`+ ${t("portfolio.addNoun", { noun: accountAssetNoun(props.account.subtype) })}…`}
          </Text>
        </View>
      </View>
    </Popover>
  );
}
