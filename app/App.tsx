// The app shell: a sidebar on wide screens, a tab bar on phones. It holds the
// net-worth home, the capture form and the ledger list. Later milestones add
// the analysis tabs.

import { effect, lifecycle, mount, Text, View } from "nsh";
import { Window, type WindowProps } from "nsh/desktop";
import { t } from "nsh/i18n";
import { Activity } from "./src/activity";
import { Analytics, loadAnalyticsLayout } from "./src/analytics";
import { i18nReady, startI18n } from "./src/i18n";
import { Import } from "./src/import";
import { routeTarget, startLinks, tab, type Tab } from "./src/links";
import { Overview } from "./src/overview";
import { Plans } from "./src/plans";
import { Record } from "./src/record";
import {
  evaluateReminders,
  reminderSettingsLoaded,
  startReminders,
} from "./src/reminders";
import {
  checkIdle,
  enteredBackground,
  enteredForeground,
  locked,
  securityReady,
  startSecurity,
  touch,
} from "./src/security";
import { LockScreen } from "./src/security-view";
import { error, loading, portfolio, refresh, start } from "./src/state";
import { loadWidgetConfigs, scheduleWidgetRefresh } from "./src/widgets";
import { ReminderActionSheet } from "./src/widgets-view";

const TABS: { id: Tab; label: string }[] = [
  { id: "home", label: "app.tab.home" },
  { id: "record", label: "app.tab.record" },
  { id: "activity", label: "app.tab.activity" },
  { id: "analytics", label: "app.tab.analytics" },
  { id: "plans", label: "app.tab.plans" },
  { id: "import", label: "app.tab.import" },
];

function NavItem(props: { id: Tab; label: string }) {
  return (
    <View
      role="button"
      testID={`tab-${props.id}`}
      onPress={() => {
        touch();
        tab.set(props.id);
      }}
      class="rounded-(--radius) px-3 py-2 active:opacity-70"
      classList={{ "bg-card": tab() === props.id }}
    >
      <Text
        class="text-sm"
        classList={{ "text-foreground": tab() === props.id, "text-muted-foreground": tab() !== props.id }}
        style={{ fontWeight: tab() === props.id ? "600" : "500" }}
      >
        {t(props.label)}
      </Text>
    </View>
  );
}

function Sidebar() {
  return (
    <View class="hidden w-56 shrink-0 flex-col gap-1 border-r border-border px-3 py-6 md:flex">
      <View class="mb-4 gap-1 px-3">
        <Text class="text-lg font-semibold tracking-tight text-foreground">Wealth</Text>
        <Text class="text-xs text-muted-foreground">{t("app.sidebar.subtitle")}</Text>
      </View>
      <Each of={TABS} key={(item) => item.id}>
        {(item) => <NavItem id={item().id} label={item().label} />}
      </Each>
    </View>
  );
}

function TabBar() {
  return (
    <View class="flex-row border-border bg-card px-2 py-1.5 md:hidden">
      <Each of={TABS} key={(item) => item.id}>
        {(item) => (
          <View
            role="button"
            testID={`tab-${item().id}`}
            onPress={() => {
              touch();
              tab.set(item().id);
            }}
            class="flex-1 items-center gap-1 rounded-lg py-2 active:opacity-70"
          >
            <View
              class="h-1.5 w-1.5 rounded-full"
              classList={{ "bg-primary": tab() === item().id }}
            />
            <Text
              class="text-xs"
              classList={{ "text-foreground": tab() === item().id, "text-muted-foreground": tab() !== item().id }}
              style={{ fontWeight: tab() === item().id ? "600" : "500" }}
            >
              {t(item().label)}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

function Loading() {
  return (
    <View class="flex-1 items-center justify-center gap-2">
      <Text class="text-base font-medium text-foreground">{t("app.loading.title")}</Text>
      <Text class="text-sm text-muted-foreground">{t("app.loading.detail")}</Text>
    </View>
  );
}

function Failure() {
  return (
    <View class="flex-1 items-center justify-center gap-3 p-8">
      <Text class="text-base font-medium text-foreground">{t("app.failure.title")}</Text>
      <Text class="text-sm text-muted-foreground">{error() ?? ""}</Text>
      <View
        role="button"
        onPress={() => void refresh()}
        class="rounded-(--radius) bg-primary px-4 py-2.5 active:opacity-80"
      >
        <Text class="text-sm font-medium text-primary-foreground">{t("app.failure.retry")}</Text>
      </View>
    </View>
  );
}

function Screens() {
  return (
    <View class="flex-1">
      <View class="flex-1" style={{ display: tab() === "home" ? "flex" : "none" }}>
        <Overview />
      </View>
      <View class="flex-1" style={{ display: tab() === "record" ? "flex" : "none" }}>
        <Record />
      </View>
      <View class="flex-1" style={{ display: tab() === "activity" ? "flex" : "none" }}>
        <Activity />
      </View>
      <View class="flex-1" style={{ display: tab() === "analytics" ? "flex" : "none" }}>
        <Analytics />
      </View>
      <View class="flex-1" style={{ display: tab() === "plans" ? "flex" : "none" }}>
        <Plans />
      </View>
      <View class="flex-1" style={{ display: tab() === "import" ? "flex" : "none" }}>
        <Import />
      </View>
    </View>
  );
}

let idleTimer: ReturnType<typeof setInterval> | null = null;
let lastLifecycle: ReturnType<typeof lifecycle> | null = null;

function App() {
  void startSecurity();
  void startI18n();
  if (idleTimer === null) idleTimer = setInterval(checkIdle, 30_000);
  effect(() => {
    if (!securityReady() || locked()) return;
    void start();
    void loadAnalyticsLayout();
    void loadWidgetConfigs();
    startReminders(routeTarget);
  });
  // One snapshot and one reminder pass per ledger change; both read the
  // already-loaded snapshot, never the Loro document directly.
  effect(() => {
    const book = portfolio();
    if (!book || loading() || locked()) return;
    void book.bookId;
    scheduleWidgetRefresh();
    if (reminderSettingsLoaded()) setTimeout(() => void evaluateReminders(), 0);
  });
  // Lock transitions follow the actual phase change, not every re-run of an
  // effect that also reads the ledger and lock state.
  effect(() => {
    const phase = lifecycle();
    if (phase === lastLifecycle) return;
    lastLifecycle = phase;
    if (phase === "active") enteredForeground();
    else enteredBackground();
  });
  // Coming back to the app is the closest thing to a refresh tick nsh offers.
  effect(() => {
    if (lifecycle() !== "active" || loading() || locked()) return;
    scheduleWidgetRefresh();
    if (reminderSettingsLoaded()) setTimeout(() => void evaluateReminders(), 0);
  });
  return (
    <View
      class="flex-1 bg-background"
      style={{
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
      }}
    >
      <If when={!securityReady() || !i18nReady()}>
        <Loading />
      </If>
      <If when={securityReady() && i18nReady() && locked()}>
        <LockScreen />
      </If>
      <If when={securityReady() && i18nReady() && !locked()}>
        <View class="flex-1 flex-row">
          <Sidebar />
          <View class="flex-1">
            <ReminderActionSheet />
            <If
              when={loading()}
              else={
                <If when={error() !== null} else={<Screens />}>
                  <Failure />
                </If>
              }
            >
              <Loading />
            </If>
            <TabBar />
          </View>
        </View>
      </If>
    </View>
  );
}

// Register the scheme listener before the first mount so a cold start from a
// wealth:// link cannot deliver the URL before anyone listens. Links only pick
// a screen; the ledger, reminders and widgets still wait for the unlock.
startLinks();

const windowProps: WindowProps = {
  id: "main",
  title: "Wealth",
  defaultSize: { width: 1080, height: 760 },
};

mount(() => <Window {...windowProps}>{App}</Window>);
