// The app's entry: unlock, load the ledger, then the shell (`src/shell/shell.tsx`).
// Reminders, widgets and deep links start here so they never miss an event.

import { startBack } from "./src/shell/nav";
import { startAccountDisplay } from "./src/accounts/accountCurrencies";
import { refreshLiveRates, syncBookRates } from "./src/quotes/rates";
import { refreshCryptoQuotes, syncCryptoPairQuotes } from "./src/quotes/cryptoQuotes";
import { clearDataKeys, loadDataKeys } from "./src/quotes/dataKeys";
import { refreshMarketQuotes, syncMarketQuotes } from "./src/quotes/marketQuotes";
import { loadPriceHistory, returnInstruments } from "./src/quotes/priceHistory";
import { effect, lifecycle, mount, Text, View } from "nsh";
import { Window, type WindowProps } from "nsh/desktop";
import { t } from "nsh/i18n";
import { loadAnalyticsLayout } from "./src/analytics/analytics";
import { Wealth } from "wealth-native";
import { i18nReady, language, startI18n } from "./src/i18n";
import { startCurrencies, startKeypad } from "./src/ui/pickers";
import { routeTarget, startLinks } from "./src/shell/links";
import {
  evaluateReminders,
  reminderSettingsLoaded,
  startReminders,
} from "./src/widgets/reminders";
import {
  checkIdle,
  enteredBackground,
  enteredForeground,
  lockEnabled,
  locked,
  localEncryption,
  securityReady,
  startSecurity,
} from "./src/settings/security";
import { startAgent } from "./src/agent/server";
import { syncBrokers } from "./src/brokers/autoSync";
import { clearMovements, loadMovements } from "./src/brokers/movements";
import { clearBrokerSessions } from "./src/brokers/brokerSync";
import { openWaitingCapture, startCapture } from "./src/transactions/capture";
import { LockScreen } from "./src/settings/security-view";
import { startAppearance } from "./src/ui/appearance";
import { Onboarding, onboardingDone, showOnboarding, startOnboarding } from "./src/shell/onboarding";
import { Shell } from "./src/shell/shell";
import { loading, openError, portfolio, refresh, save, saveError, start } from "./src/data/state";
import { loadWidgetConfigs, scheduleWidgetRefresh } from "./src/widgets/widgets";
import { ReminderActionSheet } from "./src/widgets/widgets-view";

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
      <Text class="text-sm text-muted-foreground">{openError() ?? ""}</Text>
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

/** The changes are only in memory: opening the ledger again would lose them,
 * so what there is to do is to save again. */
function SaveFailure() {
  return (
    <View testID="save-failure" class="flex-row items-center gap-3 border-b border-border bg-card px-4 py-2.5">
      <View class="min-w-0 flex-1">
        <Text class="text-sm font-medium text-down">{t("app.saveFailure.title")}</Text>
        <Text class="text-xs text-muted-foreground">{saveError() ?? ""}</Text>
      </View>
      <View role="button" testID="save-retry" hitSlop={8} onPress={() => void save()} class="active:opacity-70">
        <Text class="text-sm font-medium text-primary">{t("app.saveFailure.retry")}</Text>
      </View>
    </View>
  );
}

let idleTimer: ReturnType<typeof setInterval> | null = null;
let syncTimer: ReturnType<typeof setInterval> | null = null;
let lastLifecycle: ReturnType<typeof lifecycle> | null = null;

function App() {
  effect(() => {
    if (locked() || !localEncryption()) {
      clearBrokerSessions();
    }
    if (locked()) {
      clearDataKeys();
      clearMovements();
    }
  });
  void startAppearance();
  void startSecurity();
  void startOnboarding();
  void startI18n();
  void startKeypad();
  void startCurrencies();
  startBack();
  void startAccountDisplay();
  void refreshLiveRates();
  if (idleTimer === null) idleTimer = setInterval(checkIdle, 30_000);
  // A new book and its first account are named in the app's language, so the
  // language comes before the ledger.
  effect(() => Wealth.setLanguage(language()));
  effect(() => {
    if (!securityReady() || !i18nReady() || locked()) return;
    void start();
    void loadAnalyticsLayout();
    void loadWidgetConfigs();
    void loadDataKeys();
    startReminders(routeTarget);
  });
  // A read page opens the record form as soon as there is a ledger to fill it from.
  effect(() => {
    if (portfolio() && !loading() && !locked() && onboardingDone() !== null && !showOnboarding()) openWaitingCapture();
  });
  // Agents are answered from the ledger, so their API starts after it, as does
  // what waits for the user.
  effect(() => {
    if (portfolio() && !loading() && !locked() && openError() === null && onboardingDone() !== null && !showOnboarding()) {
      void startAgent();
      void startCapture();
    }
  });
  // Exchange rates and brokers are synced once the ledger is open, on coming
  // back to the app and from time to time in between. Rates that could not be
  // had are so asked for again; each account knows when it is due.
  const syncRates = () => void refreshLiveRates().then(() => syncBookRates());
  const syncIfOpen = () => {
    if (lifecycle() !== "background" && portfolio() && !loading() && !locked() && openError() === null) {
      setTimeout(() => {
        syncRates();
        void syncBrokers();
      }, 0);
    }
  };
  effect(syncIfOpen);
  if (syncTimer === null) syncTimer = setInterval(syncIfOpen, 60_000);
  // One snapshot and one reminder pass per ledger change; both read the
  // already-loaded snapshot, never the Loro document directly.
  effect(() => {
    const book = portfolio();
    if (!book || loading() || locked()) return;
    void loadMovements(book.bookId).catch(() => undefined);
    scheduleWidgetRefresh();
    // The day's exchange rates, into the book once a day.
    syncRates();
    if (book.instruments.some((item) => item.instrumentType === "crypto")) {
      syncCryptoPairQuotes();
      void refreshCryptoQuotes();
    }
    if (book.instruments.some((item) => item.instrumentType !== "crypto")) {
      syncMarketQuotes();
      void refreshMarketQuotes();
    }
    if (book.instruments.length > 0) void loadPriceHistory(returnInstruments(book));
    if (reminderSettingsLoaded()) setTimeout(() => void evaluateReminders(), 0);
  });
  // A widget's text is written in the app's language and leaves amounts out
  // while the app lock is on, so either change needs a new snapshot.
  effect(() => {
    void language();
    void lockEnabled();
    if (portfolio() && !loading() && !locked()) scheduleWidgetRefresh();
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
        // No bottom padding: what sits at the bottom (the tab bar, the
        // keypad, a page's end) reaches the screen's edge and keeps its own
        // content clear of the home indicator.
        paddingTop: "env(safe-area-inset-top)",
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
        <View class="flex-1">
          <ReminderActionSheet />
          <If when={saveError() !== null}>
            <SaveFailure />
          </If>
          <If
            when={loading() || onboardingDone() === null}
            else={
              <If when={openError() !== null} else={<If when={showOnboarding()} else={<Shell />}><Onboarding /></If>}>
                <Failure />
              </If>
            }
          >
            <Loading />
          </If>
        </View>
      </If>
    </View>
  );
}

// Register the scheme listener before the first mount so a cold start from a
// pennygrid:// link cannot deliver the URL before anyone listens. Links only pick
// a screen; the ledger, reminders and widgets still wait for the unlock.
startLinks();

const windowProps: WindowProps = {
  id: "main",
  defaultSize: { width: 1080, height: 760 },
};

mount(() => <Window {...windowProps} title={t("app.name")}>{App}</Window>);
