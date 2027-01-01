// Wide and medium windows share a labelled sidebar. Phones show a floating
// bar with a separate record button and put the remaining pages under More.

import { DefaultDisplayCurrency } from "../accounts/accountCurrencies";
import { safeArea, Scroll, signal, Text, token, View } from "nsh";
import type { JSX } from "nsh";
import { t } from "nsh/i18n";
import { AgentPage } from "../agent/agent-view";
import { agentRequests } from "../agent/requests";
import { agentSettings } from "../agent/server";
import { Activity } from "../transactions/activity";
import { PeriodSettings } from "../analytics/analytics";
import { CategoryManager, CategoryWindow } from "../transactions/categories";
import { EventManager } from "../transactions/events";
import { PayeeManager } from "../transactions/payees";
import { FirePage } from "../plans/firePage";
import { HoldingsPage, InstrumentPage } from "../investments/assetPages";
import { MarketPage, QuotePage } from "../investments/marketPages";
import { AssetWindow } from "../investments/assetPicker";
import { PortfolioWindow } from "../investments/portfolios";
import { CommonCurrencyChoices, CurrencyWindow } from "../ui/pickers";
import { BookCryptoRates } from "../investments/positions";
import { BackupCard } from "../settings/backup";
import { ExportCard } from "../settings/export";
import { DataKeySettings } from "../quotes/dataKeys";
import { captureNotice, CaptureSettings, pendingCaptures } from "../transactions/capture";
import { aiSees } from "../transactions/captureAi";
import { HealthCard } from "../settings/health";
import { AppearancePicker, GlassLayer, glassOn } from "../ui/appearance";
import { Icon } from "../ui/icons";
import { Import } from "../transactions/import";
import { LanguageCard } from "../settings/language";
import { closeOverlays, fireOpen, holdingsOpen, openRecord, openedAccount, marketOpen, openedInstrument, quotedAsset, recordOpen, settingOpen, tab, type Tab } from "./links";
import { AuditCard } from "../sharing/audit";
import { BookCard, CrossBookCard } from "../sharing/books";
import { IdentityCard } from "../sharing/identity";
import { PermissionsCard } from "../sharing/permissions";
import { RelayCard } from "../sharing/relay";
import { SyncCard } from "../sharing/sync";
import { AnalyticsPage, AssetsPage, HomePage, PlansPage } from "./pages";
import { ReviewPage, waitingCount } from "./review";
import { keypadShowing, Record } from "../transactions/record";
import { touch } from "../settings/security";
import { Card, layout, PushedPage, SheetFrame } from "../ui/ui";
import { subPageOpen } from "./nav";
import { SecurityCard } from "../settings/security-view";
import { shown } from "../data/state";
import { WidgetsCard } from "../widgets/widgets-view";

const moreOpen = signal(false);

interface SettingRow {
  id: string;
  icon?: string;
  label: string;
  body: () => JSX.Element;
}
/** Settings grouped the way users think; each row opens the existing card. */
const SETTING_GROUPS: { title: string; rows: SettingRow[] }[] = [
  {
    title: "app.settings.groupBooks",
    rows: [
      { id: "books", icon: "books", label: "app.settings.books", body: () => <BookCard /> },
      { id: "cross", icon: "fx", label: "app.settings.cross", body: () => <CrossBookCard /> },
      { id: "categories", icon: "tag", label: "app.settings.categories", body: () => <CategoryManager /> },
      { id: "payees", icon: "shopping", label: "app.settings.payees", body: () => <PayeeManager /> },
      { id: "events", icon: "goal", label: "app.settings.events", body: () => <EventManager /> },
      { id: "currencies", icon: "fx", label: "app.settings.currencies", body: () => (
          <View class="gap-4">
            <Card>
              <DefaultDisplayCurrency />
            </Card>
            <Card>
              <BookCryptoRates />
            </Card>
            <Card>
              <CommonCurrencyChoices />
            </Card>
          </View>
        ),
      },
    ],
  },
  {
    title: "app.settings.groupTools",
    rows: [
      { id: "agent", icon: "terminal", label: "app.settings.agent", body: () => <AgentPage /> },
      { id: "capture", icon: "capture", label: "app.settings.capture", body: () => <CaptureSettings /> },
      { id: "market-data", icon: "price", label: "app.settings.marketData", body: () => <DataKeySettings /> },
      { id: "import", icon: "import", label: "app.settings.import", body: () => <Import /> },
    ],
  },
  {
    title: "app.settings.groupSync",
    rows: [
      { id: "sync", icon: "sync", label: "app.settings.sync", body: () => <SyncCard /> },
      { id: "relay", icon: "relay", label: "app.settings.relay", body: () => <RelayCard /> },
      { id: "members", icon: "members", label: "app.settings.members", body: () => <PermissionsCard /> },
      { id: "identity", icon: "identity", label: "app.settings.identity", body: () => <IdentityCard /> },
    ],
  },
  {
    title: "app.settings.groupData",
    rows: [
      { id: "security", icon: "security", label: "app.settings.security", body: () => <SecurityCard /> },
      { id: "backup", icon: "backup", label: "app.settings.backup", body: () => <BackupCard /> },
      { id: "export", icon: "audit", label: "app.settings.export", body: () => <ExportCard /> },
      { id: "health", icon: "health", label: "app.settings.health", body: () => <HealthCard /> },
      { id: "audit", icon: "audit", label: "app.settings.audit", body: () => <AuditCard /> },
    ],
  },
  {
    title: "app.settings.groupPrefs",
    rows: [
      { id: "language", icon: "language", label: "app.settings.language", body: () => <LanguageCard /> },
      { id: "appearance", icon: "appearance", label: "app.settings.appearance", body: () => <AppearancePicker /> },
      { id: "widgets", icon: "widgets", label: "app.settings.widgets", body: () => <WidgetsCard /> },
      { id: "periods", icon: "periods", label: "app.settings.periods", body: () => <PeriodSettings /> },
    ],
  },
];
const ALL_ROWS = SETTING_GROUPS.flatMap((group) => group.rows);

/** How many things wait for the user on a page. */
function WaitingCount(props: { count: number }) {
  return (
    <If when={props.count > 0}>
      <View testID="nav-waiting" class="min-w-5 items-center rounded-full bg-primary px-1.5 py-0.5">
        <Text class="text-xs font-semibold text-primary-foreground">{props.count}</Text>
      </View>
    </If>
  );
}

function SettingBody(props: { id: string }) {
  const row = () => ALL_ROWS.find((item) => item.id === props.id);
  return (
    <PushedPage title={t(row()?.label ?? "")} backTestID="setting-back" onBack={() => settingOpen.set(null)}>
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled">
        <View class="gap-4 p-5 pb-10">{row()?.body()}</View>
      </Scroll>
    </PushedPage>
  );
}

/** Mobile-style grouped list ("Me"). */
function SettingsList() {
  return (
    <If when={settingOpen()} else={
      <Scroll class="flex-1">
        <View class="gap-6 p-6" classList={{ "pb-32": layout() === "compact" }}>
          <View class="flex-row items-center gap-3">
            <View class="h-12 w-12 items-center justify-center rounded-full bg-muted">
              <Text class="text-base text-foreground">{shown().bookName.slice(0, 1)}</Text>
            </View>
            <View class="flex-1">
              <Text class="text-base font-semibold text-foreground">{shown().bookName}</Text>
              <Text class="text-xs text-muted-foreground">{t("app.settings.bookCount", { count: shown().books.length })}</Text>
            </View>
          </View>
          <Each of={SETTING_GROUPS} key={(group) => group.title}>
            {(group) => (
              <View class="gap-2">
                <Text class="text-xs text-muted-foreground">{t(group().title)}</Text>
                <View class="rounded-(--radius) border border-border bg-card">
                  <Each of={group().rows} key={(row) => row.id}>
                    {(row) => (
                      <View
                        role="button"
                        testID={`setting-${row().id}`}
                        onPress={() => settingOpen.set(row().id)}
                        class="flex-row items-center gap-3 px-4 py-3 active:opacity-70"
                      >
                        <Icon name={row().icon ?? "tag"} />
                        <Text class="flex-1 text-sm text-foreground">{t(row().label)}</Text>
                        <Text class="text-sm text-muted-foreground">›</Text>
                      </View>
                    )}
                  </Each>
                </View>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    }>
      {(id) => <SettingBody id={id()} />}
    </If>
  );
}

/** Desktop settings: a group sidebar plus one content area (Wealthfolio). */
function SettingsSplit() {
  const current = () => settingOpen() ?? "books";
  return (
    <View class="flex-1 flex-row">
      <Scroll class="w-56 border-r border-border">
        <View class="gap-4 p-4">
          <Each of={SETTING_GROUPS} key={(group) => group.title}>
            {(group) => (
              <View class="gap-1">
                <Text class="px-2 text-xs text-muted-foreground">{t(group().title)}</Text>
                <Each of={group().rows} key={(row) => row.id}>
                  {(row) => (
                    <View
                      role="button"
                      testID={`setting-${row().id}`}
                      onPress={() => settingOpen.set(row().id)}
                      class="flex-row items-center gap-2.5 rounded-(--radius) px-2 py-1.5 active:opacity-70"
                      classList={{ "bg-muted": current() === row().id }}
                    >
                      <Icon name={row().icon ?? "tag"} size="sm" color={current() === row().id ? token("foreground") : undefined} />
                      <Text class="flex-1 text-sm text-foreground">{t(row().label)}</Text>
                    </View>
                  )}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled">
        <View class="gap-4 p-6">
          <Text class="text-xl font-semibold text-foreground">
            {t(ALL_ROWS.find((item) => item.id === current())?.label ?? "")}
          </Text>
          {ALL_ROWS.find((item) => item.id === current())?.body()}
        </View>
      </Scroll>
    </View>
  );
}


function SideItem(props: {
  icon: string;
  label: string;
  active: boolean;
  onPress: () => void;
  primary?: boolean;
  /** The narrow rail: the icon over a small label, so no name goes missing. */
  stacked?: boolean;
  /** How many things wait for the user there. */
  waiting?: number;
  testID?: string;
}) {
  const fg = () =>
    props.primary ? token("primary-foreground") : props.active ? token("foreground") : token("muted-foreground");
  return (
    <View
      role="button"
      testID={props.testID}
      onPress={props.onPress}
      accessibilityLabel={props.label}
      class="items-center rounded-(--radius) active:opacity-70"
      classList={{
        "flex-row gap-3 px-3 py-2": !props.stacked,
        "gap-1 px-1 py-2": props.stacked === true,
        "bg-muted": props.active && !props.primary,
        "bg-primary": props.primary === true,
      }}
    >
      <Icon name={props.icon} color={fg()} />
      <Text
        class={props.stacked ? "text-center text-xs" : "flex-1 text-sm"}
        style={{ color: fg(), fontWeight: props.active || props.primary ? "600" : "500" }}
      >
        {props.label}
      </Text>
      <View classList={{ "absolute top-1 right-1": props.stacked === true }}>
        <WaitingCount count={props.waiting ?? 0} />
      </View>
    </View>
  );
}

/** A slot of the floating tab bar: icon over its label, the current one on a pill. */
function TabItem(props: { icon: string; label: string; active: boolean; onPress: () => void; testID: string; waiting?: number }) {
  const fg = () => (props.active ? token("primary") : token("muted-foreground"));
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      onPress={props.onPress}
      class="flex-1 items-center gap-0.5 rounded-full py-1.5 active:opacity-70"
      classList={{ "bg-muted": props.active }}
    >
      <Icon name={props.icon} color={fg()} />
      <Text class="text-xs" style={{ color: fg(), fontWeight: props.active ? "600" : "500" }}>{props.label}</Text>
      <View class="absolute top-0.5 right-2">
        <WaitingCount count={props.waiting ?? 0} />
      </View>
    </View>
  );
}

/** The floating bar's surface: glass in Liquid Glass, a raised card otherwise. */
function floating(): Record<string, unknown> {
  return glassOn()
    ? {}
    : { backgroundColor: token("card"), boxShadow: "0 0 0 0.5px rgb(0 0 0 / 0.08), 0 8px 24px -8px rgb(0 0 0 / 0.25)" };
}

export function Shell() {
  // Only for those something can wait for: who let agents in, or did, and who
  // captures payments or picks screenshots of them there. It stays while it is
  // open and the last one is settled.
  const reviewShown = () =>
    agentSettings().enabled || aiSees() || agentRequests().length > 0 || pendingCaptures().length > 0 || tab() === "review";
  const reviewItems = () =>
    reviewShown() ? [{ id: "review", icon: "inbox", label: "app.nav.review" }] : [];
  const waitingOn = (id: string) => (id === "review" ? waitingCount() : 0);
  const items = () => [
    { id: "home", icon: "home", label: "app.nav.home" },
    { id: "activity", icon: "activity", label: "app.nav.activity" },
    ...reviewItems(),
    { id: "analytics", icon: "analytics", label: "app.nav.analytics" },
    { id: "plans", icon: "plans", label: "app.nav.plans" },
    { id: "assets", icon: "assets", label: "app.nav.assets" },
  ];
  // On phones Review / Plans / Assets / Settings sit behind More.
  const moreItems = () => [
    ...reviewItems(),
    { id: "plans", icon: "plans", label: "app.nav.plans" },
    { id: "assets", icon: "assets", label: "app.nav.assets" },
    { id: "settings", icon: "settings", label: "app.nav.settings" },
  ];
  const go = (id: string) => {
    touch();
    // What it told was read there; one from the start waits to be seen.
    if (tab() === "review" || tab() === "settings") captureNotice.set(null);
    if (id === "assets" && tab() === "assets") openedAccount.set(null);
    tab.set(id as Tab);
    moreOpen.set(false);
    settingOpen.set(null);
    recordOpen.set(false);
    closeOverlays();
  };
  const rail = () => layout() === "medium";
  const content = (
    <View class="flex-1">
      <If when={tab() === "home"}><HomePage navigate={(tab, setting) => { go(tab); if (setting) settingOpen.set(setting); }} /></If>
      <If when={tab() === "activity"}><Activity /></If>
      <If when={tab() === "review"}><ReviewPage /></If>
      <If when={tab() === "analytics"}><AnalyticsPage /></If>
      <If when={tab() === "plans"}><PlansPage /></If>
      <If when={tab() === "assets"}><AssetsPage /></If>
      <If when={tab() === "settings"}>
        <If when={layout() === "compact"} else={<SettingsSplit />}><SettingsList /></If>
      </If>
    </View>
  );
  const compact = () => layout() === "compact";
  // While the record form's keypad is up on a phone, it takes the bar's place;
  // the form's own Close still closes it.
  // The floating bar sits just over the home indicator (12 points up on a
  // screen without one).
  const barBottom = () => Math.max(12, safeArea().bottom);
  const barShown = () => compact() && !(recordOpen() && keypadShowing()) && !subPageOpen();
  // On macOS, restoring a zero-sized Text during live resize can leave its
  // layer blank. Keep both bars laid out with visibility: hidden, taking the
  // inactive sidebar out of the row so the page can use its width.
  return (
    <View class="flex-1 flex-row">
      <View
        class="flex-col justify-between py-6"
        classList={{
          "absolute invisible": compact(),
          "w-52 px-3": !rail(),
          "w-20 px-1.5": rail(),
          "border-r border-border": !glassOn(),
          "m-2 rounded-(--radius)": glassOn(),
        }}
      >
        <GlassLayer round="rounded-(--radius)" />
        <View class="gap-1">
          <Text class={`mb-3 text-lg font-semibold text-foreground ${rail() ? "text-center" : "px-3"}`}>
            {t(rail() ? "app.shortName" : "app.name")}
          </Text>
          <View class="mb-3">
            <SideItem testID="tab-record" primary stacked={rail()} icon="record" label={t("app.nav.record")} active={recordOpen()} onPress={() => recordOpen() ? recordOpen.set(false) : openRecord()} />
          </View>
          <Each of={items()} key={(item) => item.id}>
            {(item) => (
              <SideItem testID={`tab-${item().id}`} stacked={rail()} icon={item().icon} label={t(item().label)} active={tab() === item().id} waiting={waitingOn(item().id)} onPress={() => go(item().id)} />
            )}
          </Each>
        </View>
        <SideItem testID="tab-settings" stacked={rail()} icon="settings" label={t("app.nav.settings")} active={tab() === "settings"} onPress={() => go("settings")} />
      </View>

      <View class="flex-1" classList={{ invisible: compact() && recordOpen() }}>
        <View class="flex-1" classList={{ invisible: fireOpen() || holdingsOpen() || marketOpen() || quotedAsset() !== null || openedInstrument() !== null }}>{content}</View>
        <If when={fireOpen()}>
          <View class="absolute inset-0"><FirePage /></View>
        </If>
        <If when={holdingsOpen()}>
          <View class="absolute inset-0" classList={{ invisible: marketOpen() || openedInstrument() !== null }}><HoldingsPage /></View>
        </If>
        <If when={marketOpen()}>
          <View class="absolute inset-0" classList={{ invisible: quotedAsset() !== null || openedInstrument() !== null }}><MarketPage /></View>
        </If>
        <If when={quotedAsset()}>
          {(asset) => <View class="absolute inset-0"><QuotePage asset={asset()} /></View>}
        </If>
        <If when={openedInstrument()}>
          {(id) => <View class="absolute inset-0"><InstrumentPage instrumentId={id()} /></View>}
        </If>
      </View>

      <If when={recordOpen()}>
        <SheetFrame title={t("app.nav.record")} closeTestID="record-close" onClose={() => recordOpen.set(false)}>
          <Record />
        </SheetFrame>
      </If>

      <View class="absolute top-0 right-0 bottom-0 left-0" classList={{ invisible: !compact() }} style={{ pointerEvents: "box-none" }}>
        <If when={compact() && moreOpen()}>
          <View class="absolute right-4 w-56 gap-1 rounded-3xl p-2" style={{ ...floating(), bottom: barBottom() + 72 }}>
            <GlassLayer round="rounded-3xl" />
            <Each of={moreItems()} key={(item) => item.id}>
              {(item) => <SideItem testID={`tab-${item().id}`} icon={item().icon} label={t(item().label)} active={tab() === item().id} waiting={waitingOn(item().id)} onPress={() => go(item().id)} />}
            </Each>
          </View>
        </If>
        <View
          class="absolute left-4 right-20 flex-row items-center rounded-full p-1"
          classList={{ invisible: !barShown() }}
          style={{ ...floating(), bottom: barBottom() }}
        >
          <GlassLayer round="rounded-full" />
          <TabItem testID="tab-home" icon="home" label={t("app.nav.home")} active={tab() === "home" && !recordOpen()} onPress={() => go("home")} />
          <TabItem testID="tab-activity" icon="activity" label={t("app.nav.activity")} active={tab() === "activity" && !recordOpen()} onPress={() => go("activity")} />
          <TabItem testID="tab-analytics" icon="analytics" label={t("app.nav.analytics")} active={tab() === "analytics" && !recordOpen()} onPress={() => go("analytics")} />
          <TabItem
            testID="tab-more"
            icon="more"
            label={t("app.nav.more")}
            active={moreOpen() || (moreItems().some((item) => item.id === tab()) && !recordOpen())}
            waiting={waitingCount()}
            onPress={() => moreOpen.set(!moreOpen())}
          />
        </View>
        <View
          role="button"
          testID="tab-record"
          accessibilityLabel={t("app.nav.record")}
          onPress={() => {
            moreOpen.set(false);
            if (recordOpen()) recordOpen.set(false);
            else openRecord();
          }}
          class="absolute right-4 h-14 w-14 items-center justify-center rounded-full active:opacity-80"
          classList={{ invisible: !barShown() }}
          style={{
            ...(recordOpen() ? floating() : { backgroundColor: token("primary"), boxShadow: "0 8px 20px -6px rgb(0 0 0 / 0.35)" }),
            bottom: barBottom(),
          }}
        >
          <If when={recordOpen()}><GlassLayer round="rounded-full" /></If>
          <Icon name={recordOpen() ? "close" : "record"} color={token(recordOpen() ? "foreground" : "primary-foreground")} />
        </View>
      </View>
      <CategoryWindow />
      <CurrencyWindow />
      <AssetWindow />
      <PortfolioWindow />
    </View>
  );
}
