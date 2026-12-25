// Searchable investment asset picker backed by local curated directories +
// public exchange, Yahoo and Tiantian sync. Picking any item ensures the asset
// exists in the book automatically with zero manual boilerplate.

import { signal, Text, token, View } from "nsh";
import type { JSX } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Account, Instrument } from "wealth-native";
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
import { inferInstrumentCurrency, institutionTrades } from "../accounts/institutions";
import { Icon } from "../ui/icons";
import { CurrencyBadge, currencyName } from "../ui/pickers";
import { instrumentName } from "../analytics/reports";
import { decimalText, error as ledgerError, shown } from "../data/state";
import { AppWindow } from "../ui/ui";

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

/** Context-aware noun for assets in an investment account (coin, security, fund, metal, contract). */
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

/** What the asset window picks for: the account the asset sits in, what is
 * chosen now and what to do with the pick. With `cashChoices` the account's
 * cash can be picked too. */
interface AssetRequest {
  title: string;
  account: Account;
  instrumentId?: string;
  cashCurrency?: string;
  cashChoices?: string[];
  excludeInstrumentId?: string;
  onPickCash?: (currency: string) => void;
  onPickInstrument: (instrument: Instrument) => void;
}

/** The asset window's request; null: closed. */
const assetWindow = signal<AssetRequest | null>(null);
const query = signal("");
const online = signal<CatalogAsset[]>([]);
const onlineBusy = signal(false);
const syncStatus = signal("");
const pickError = signal("");

export function openAssetWindow(request: AssetRequest): void {
  void loadExchangeCatalog();
  query.set("");
  online.set([]);
  syncStatus.set("");
  pickError.set("");
  assetWindow.set(request);
}

/** One choice in the asset window: a full-width row, checked when chosen. */
export function AssetRow(props: {
  testID: string;
  title: string;
  detail: string;
  trailing?: string;
  negative?: boolean;
  /** `trailing` is a price change: colored as it rises or falls. */
  change?: number;
  selected?: boolean;
  badge?: JSX.Element;
  onPress: () => void;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      onPress={props.onPress}
      class="min-h-12 flex-row items-center gap-3 rounded-(--radius) px-3 py-2 active:bg-muted"
      classList={{ "bg-muted": props.selected === true }}
    >
      {props.badge}
      <View class="min-w-0 flex-1">
        <Text class="text-sm font-semibold text-foreground">{props.title}</Text>
        <If when={props.detail && props.detail !== props.title}>
          <Text class="text-xs text-muted-foreground">{props.detail}</Text>
        </If>
      </View>
      <If when={props.trailing}>
        <Text class="text-xs" classList={{
          "text-down": props.negative === true,
          "text-rise": (props.change ?? 0) > 0,
          "text-fall": (props.change ?? 0) < 0,
          "text-muted-foreground": !props.negative && !props.change,
        }}>
          {props.trailing ?? ""}
        </Text>
      </If>
      <If when={props.selected}>
        <Icon size="sm" name="check" color={token("primary")} />
      </If>
    </View>
  );
}

export function AssetSection(props: { title: string; shown: boolean; children: JSX.Element }) {
  return (
    <If when={props.shown}>
      <View>
        <Text class="px-3 pb-1 text-xs font-medium text-muted-foreground">{props.title}</Text>
        {props.children}
      </View>
    </If>
  );
}

export function catalogKey(item: { instrumentType: string; ticker: string; mic: string }): string {
  const ticker = item.ticker.toUpperCase();
  return item.instrumentType === "crypto" ? `crypto:${ticker}` : `${item.instrumentType}:${ticker}:${item.mic.toUpperCase()}`;
}

export function catalogDetail(item: CatalogAsset): string {
  return [
    item.name !== item.ticker ? item.name : "",
    (item.exchanges ?? []).map(exchangeLabel).join(" / "),
    ...(item.markets ?? []).slice(0, 3),
  ].filter(Boolean).join(" · ");
}

/** The search field, which stays in place while the list under it scrolls. */
function AssetSearch(props: { account: Account }) {
  const allowed = () => allowedAssetTypes(props.account.subtype, props.account.institution);
  const syncLabel = () => {
    const exchange = props.account.institution.trim().toLowerCase();
    return ["binance", "okx", "coinbase", "kraken", "bybit"].includes(exchange)
      ? t("portfolio.syncExchangeCatalog", { exchange: exchangeLabel(exchange) })
      : t("portfolio.syncCatalog");
  };
  const doSync = async () => {
    syncStatus.set("");
    const count = await syncExchangeCatalog(props.account.institution);
    syncStatus.set(count > 0 ? t("portfolio.syncedCount", { count }) : t("portfolio.syncFailed"));
  };
  return (
    <View class="gap-2 border-b border-border px-4 py-3">
      <Input
        testID="asset-window-search"
        value={query()}
        placeholder={t("portfolio.catalogSearch")}
        onChange={(event) => {
          query.set(event.value);
          online.set([]);
        }}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <If when={pickError() !== ""}>
        <Text class="text-xs text-down">{pickError()}</Text>
      </If>
      <If when={allowed().length === 1 && allowed()[0] === "crypto"}>
        <View class="flex-row items-center justify-between gap-3">
          <Text class="min-w-0 flex-1 text-xs text-muted-foreground">{syncStatus()}</Text>
          <View
            role="button"
            testID="asset-window-sync"
            hitSlop={8}
            disabled={catalogSyncBusy()}
            onPress={() => void doSync()}
            class="active:opacity-70"
          >
            <Text class="text-xs font-medium text-primary">
              {catalogSyncBusy() ? t("portfolio.syncingCatalog") : syncLabel()}
            </Text>
          </View>
        </View>
      </If>
    </View>
  );
}

/** What there is to pick, nearest first: the account's cash, what it holds,
 * the book's other assets, then the directory. */
function AssetList(props: { request: AssetRequest }) {
  const account = () => props.request.account;
  const allowed = () => allowedAssetTypes(account().subtype, account().institution);
  const text = () => query().trim();
  const matches = (...names: string[]) => names.some((name) => name.toLowerCase().includes(text().toLowerCase()));

  const quantities = () =>
    new Map(
      shown()
        .holdings.filter((item) => item.accountId === account().id && item.quantityScaled !== 0)
        .map((item) => [item.instrumentId, item.quantityScaled]),
    );
  const quantity = (id: string) => quantities().get(id) ?? 0;
  const excluded = () => shown().instruments.find((item) => item.id === props.request.excludeInstrumentId);
  const cash = () => (props.request.cashChoices ?? []).filter((code) => matches(code, currencyName(code)));
  const bookMatches = () => {
    const held = quantities();
    return shown()
      .instruments.filter(
        (item) =>
          item.id !== props.request.excludeInstrumentId &&
          (held.has(item.id) || (allowed().includes(item.instrumentType) && institutionTrades(account().institution, item))) &&
          matches(item.ticker, item.name),
      )
      .sort((a, b) => a.ticker.localeCompare(b.ticker));
  };
  const heldAssets = () => bookMatches().filter((item) => quantity(item.id) !== 0);
  const otherAssets = () => bookMatches().filter((item) => quantity(item.id) === 0);
  const catalogMatches = () => {
    const seen = new Set(bookMatches().map(catalogKey));
    const out = excluded();
    if (out) seen.add(catalogKey(out));
    return [...online(), ...queryLocalCatalog(query(), allowed(), account().institution, 60)].filter((item) => {
      if (!institutionTrades(account().institution, item)) return false;
      const key = catalogKey(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const canSearchOnline = () =>
    text().length >= 2 && allowed().some((type) => type === "stock" || type === "etf" || type === "fund");
  const canAddCustom = () =>
    text() !== "" &&
    ![...bookMatches(), excluded()].some((item) => item?.ticker.toUpperCase() === text().toUpperCase());

  const pick = (instrument: Instrument | null) => {
    if (!instrument) {
      pickError.set(ledgerError() ?? t("portfolio.assetNotAdded"));
      return;
    }
    const request = props.request;
    assetWindow.set(null);
    request.onPickInstrument(instrument);
  };
  const pickCash = (currency: string) => {
    const request = props.request;
    assetWindow.set(null);
    request.onPickCash?.(currency);
  };
  const addCustom = () => {
    const code = text().toUpperCase();
    const type = allowed()[0] ?? "stock";
    const currency = type === "crypto" ? "" : inferInstrumentCurrency("", type, account().primaryCurrency);
    pick(ensureCatalogInstrument({ ticker: code, name: code, instrumentType: type, mic: "", currency }, account()));
  };
  const doOnlineSearch = async () => {
    const asked = text();
    onlineBusy.set(true);
    try {
      const found = await searchOnlineCatalog(asked, allowed());
      // What was typed since asks for something else.
      if (text() === asked) online.set(found);
    } finally {
      onlineBusy.set(false);
    }
  };

  const bookRow = (item: () => Instrument) => (
    <AssetRow
      testID={`asset-window-existing-${item().ticker}`}
      title={item().ticker}
      detail={item().name}
      trailing={quantity(item().id) !== 0 ? decimalText(quantity(item().id), 8).replace(/\.?0+$/, "") : item().currency}
      negative={quantity(item().id) < 0}
      selected={props.request.instrumentId === item().id}
      onPress={() => pick(item())}
    />
  );

  return (
    <View class="gap-4 px-2 py-3">
      <AssetSection title={t("portfolio.cashTag")} shown={cash().length > 0}>
        <Each of={cash()} key={(code) => code}>
          {(code) => (
            <AssetRow
              testID={`asset-window-cash-${code()}`}
              badge={<CurrencyBadge size="sm" code={code()} />}
              title={code()}
              detail={currencyName(code())}
              selected={!props.request.instrumentId && props.request.cashCurrency === code()}
              onPress={() => pickCash(code())}
            />
          )}
        </Each>
      </AssetSection>
      <AssetSection title={t("portfolio.holdingTag")} shown={heldAssets().length > 0}>
        <Each of={heldAssets()} key={(item) => item.id}>{bookRow}</Each>
      </AssetSection>
      <AssetSection title={t("portfolio.addedAssets")} shown={otherAssets().length > 0}>
        <Each of={otherAssets()} key={(item) => item.id}>{bookRow}</Each>
      </AssetSection>
      <AssetSection title={t("portfolio.assetDirectory")} shown={catalogMatches().length > 0}>
        <Each of={catalogMatches()} key={catalogKey}>
          {(item) => (
            <AssetRow
              testID={`asset-window-item-${item().ticker}`}
              title={item().ticker}
              detail={catalogDetail(item())}
              trailing={item().currency}
              onPress={() => pick(ensureCatalogInstrument(item(), account()))}
            />
          )}
        </Each>
      </AssetSection>
      <If when={text() !== "" && cash().length + bookMatches().length + catalogMatches().length === 0}>
        <Text testID="asset-window-empty" class="px-3 text-sm text-muted-foreground">{t("portfolio.noAssetMatches")}</Text>
      </If>
      <If when={canSearchOnline() || canAddCustom()}>
        <View class="border-t border-border pt-2">
          <If when={canSearchOnline()}>
            <View
              role="button"
              testID="asset-window-online-search"
              disabled={onlineBusy()}
              onPress={() => void doOnlineSearch()}
              class="min-h-12 flex-row items-center gap-3 rounded-(--radius) px-3 py-2 active:bg-muted"
            >
              <Icon size="sm" name="search" color={token("primary")} />
              <Text class="flex-1 text-sm font-medium text-primary">
                {t(onlineBusy() ? "portfolio.searchingOnline" : "portfolio.onlineSearch")}
              </Text>
            </View>
          </If>
          <If when={canAddCustom()}>
            <View
              role="button"
              testID="asset-window-custom-add"
              onPress={addCustom}
              class="min-h-12 flex-row items-center gap-3 rounded-(--radius) px-3 py-2 active:bg-muted"
            >
              <Icon size="sm" name="record" color={token("primary")} />
              <Text class="flex-1 text-sm font-medium text-primary">
                {`${t("portfolio.addCustomAsset", { code: text().toUpperCase() })} (${instrumentName(allowed()[0] ?? "stock")})`}
              </Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

/** The one place to pick an asset, in a window over the app (`AppWindow`).
 * Mounted once, by the shell; `openAssetWindow` opens it. */
export function AssetWindow() {
  return (
    <AppWindow
      testID="asset-window"
      closeTestID="asset-window-close"
      title={assetWindow()?.title ?? ""}
      open={assetWindow() !== null}
      onClose={() => assetWindow.set(null)}
      width={480}
      height={640}
      fill
      header={() => <If when={assetWindow()}>{(request) => <AssetSearch account={request().account} />}</If>}
      content={() => <If when={assetWindow()}>{(request) => <AssetList request={request()} />}</If>}
    />
  );
}

/** What an investment account sends or takes in, as a compact button: a cash
 * currency or an asset. It opens the asset window. */
export function TransferUnitPicker(props: {
  title: string;
  account: Account;
  cashCurrency: string;
  instrumentId: string;
  cashChoices: string[];
  excludeInstrumentId?: string;
  onPickCash: (currency: string) => void;
  onPickInstrument: (instrumentId: string) => void;
  testID: string;
}) {
  const selected = () => shown().instruments.find((item) => item.id === props.instrumentId);
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={`${props.title} ${selected()?.ticker ?? props.cashCurrency}`}
      onPress={() =>
        openAssetWindow({
          title: props.title,
          account: props.account,
          instrumentId: props.instrumentId,
          cashCurrency: props.cashCurrency,
          cashChoices: props.cashChoices,
          excludeInstrumentId: props.excludeInstrumentId,
          onPickCash: props.onPickCash,
          onPickInstrument: (instrument) => props.onPickInstrument(instrument.id),
        })
      }
      class="min-h-[34px] flex-row items-center gap-1.5 rounded-full border border-input py-1 pl-2 pr-2.5 active:opacity-70"
    >
      <If
        when={selected()}
        else={
          <>
            <CurrencyBadge size="sm" code={props.cashCurrency} />
            <Text class="text-sm font-semibold text-foreground">{props.cashCurrency}</Text>
          </>
        }
      >
        {(instrument) => <Text class="text-sm font-semibold text-foreground">{instrument().ticker}</Text>}
      </If>
      <Text class="text-xs text-muted-foreground">▾</Text>
    </View>
  );
}
