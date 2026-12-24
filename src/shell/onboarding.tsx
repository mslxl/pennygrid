// The first-run guide, after Wealthfolio's: a logo and step dots on top, one
// step at a time in the middle, back/continue fixed at the bottom. Three
// steps: how to start (a new book, an import, or the book of another device),
// then preferences (language, the common currencies and an optional opening
// balance) or, for another device's book, its invitation code, and appearance.
// A book that already has entries never sees it.

import { DefaultDisplayCurrency } from "../accounts/accountCurrencies";
import { createMotion, effect, platform, safeArea, Scroll, signal, Text, token, untracked, View } from "nsh";
import { Storage } from "../data/storage";
import type { JSX } from "nsh";
import { t } from "nsh/i18n";
import { AppearancePicker } from "../ui/appearance";
import { Icon, IconBadge } from "../ui/icons";
import { language } from "../i18n";
import { LanguageChoices } from "../settings/language";
import { openSetting, tab } from "./links";
import {
  AccountForm,
  accountFormBack,
  accountFormCanBack,
  accountFormTitle,
  OpeningForm,
} from "../accounts/forms";
import { JoinForm, syncMessage } from "../sharing/sync";
import { CommonCurrencyChips, CurrencyWindow } from "../ui/pickers";
import { localizeStarterNames, shown } from "../data/state";
import { Action, AppWindow, layout } from "../ui/ui";

const DONE_KEY = "wealth.onboarding";
const STEPS = 3;

type Start = "fresh" | "import" | "sync";

/** Whether the guide was finished; `null` until the saved answer is read. */
export const onboardingDone = signal<boolean | null>(null);
const step = signal(1);
const start = signal<Start>("fresh");
/** Past the first step: an opening balance saved in the guide puts entries in
 * the book, and must not end it. */
const underway = signal(false);
/** The book is another device's now; there is no way back to a new one. */
const joined = signal(false);
/** The new account's form is open over the guide. */
const addingAccount = signal(false);

export async function startOnboarding(): Promise<void> {
  if (onboardingDone() !== null) return;
  try {
    onboardingDone.set((await Storage.getItem(DONE_KEY)) === "done");
  } catch {
    onboardingDone.set(true);
  }
}

/** The guide shows on a fresh install only: once finished, or once the book
 * has entries (an upgrade, a restored backup), it stays away. */
export function showOnboarding(): boolean {
  return onboardingDone() === false && (underway() || shown().transactions.length === 0);
}

function finish() {
  onboardingDone.set(true);
  void Storage.setItem(DONE_KEY, "done");
  if (start() === "import") openSetting("import");
  else tab.set("home");
}

function Dots() {
  return (
    <View class="flex-row gap-2">
      <Each of={Array.from({ length: STEPS }, (_, index) => index + 1)} key={(index) => index}>
        {(index) => (
          <View
            class="h-1.5 rounded-full"
            style={{
              width: index() === step() ? 32 : 6,
              backgroundColor: index() <= step() ? token("primary") : token("muted"),
              opacity: index() < step() ? 0.5 : 1,
              transitionProperty: "width, opacity",
              transitionDuration: 300,
            }}
          />
        )}
      </Each>
    </View>
  );
}

/** One step, fading in when it appears. */
function StepFrame(props: { subtitle: string; children: JSX.Element }) {
  const motion = createMotion({ enter: { keyframes: { opacity: [0, 1], translateY: [8, 0] }, duration: 200, easing: "easeOut" } });
  return (
    <View class="w-full items-center gap-6" style={{ maxWidth: 880, ...motion.style }}>
      <Text class="text-center text-base text-muted-foreground">{props.subtitle}</Text>
      {props.children}
    </View>
  );
}

function ChoiceCard(props: {
  id: Start;
  icon: string;
  color: string;
  features: string[];
}) {
  const selected = () => start() === props.id;
  // On a phone only the chosen one is open, so that all of them fit.
  const open = () => selected() || layout() !== "compact";
  return (
    <View
      role="button"
      testID={`onboarding-start-${props.id}`}
      onPress={() => start.set(props.id)}
      class="gap-4 rounded-2xl border-2 bg-card p-5 active:opacity-90"
      classList={{ "flex-1": layout() !== "compact" }}
      style={{ borderColor: selected() ? token("primary") : token("border"), minWidth: 260 }}
    >
      <View class="flex-row items-center gap-3">
        <IconBadge name={props.icon} color={props.color} />
        <View class="flex-1 gap-0.5">
          <Text class="text-lg font-semibold text-foreground">{t(`onboarding.start.${props.id}.title`)}</Text>
          <Text class="text-sm text-muted-foreground">{t(`onboarding.start.${props.id}.subtitle`)}</Text>
        </View>
      </View>
      <If when={open()}>
        <View class="gap-4">
          <View class="rounded-(--radius) px-3 py-2" style={{ backgroundColor: `${props.color.slice(0, 7)}1f` }}>
            <Text class="text-sm" style={{ color: props.color }}>{t(`onboarding.start.${props.id}.badge`)}</Text>
          </View>
          <View class="gap-2.5">
            <Each of={props.features} key={(feature) => feature}>
              {(feature) => (
                <View class="flex-row items-center gap-2.5">
                  <Icon size="sm" name="check" color={props.color} />
                  <Text class="flex-1 text-sm text-foreground">{t(`onboarding.start.${props.id}.features.${feature()}`)}</Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>
    </View>
  );
}

function StepStart() {
  return (
    <StepFrame subtitle={t("onboarding.start.subtitle")}>
      <View class="w-full gap-5" classList={{ "flex-row flex-wrap": layout() !== "compact" }}>
        <ChoiceCard id="fresh" icon="record" color={token("chart-2")} features={["record", "capture", "plans", "networth"]} />
        <ChoiceCard id="import" icon="import" color={token("chart-1")} features={["qianji", "wallets", "broker", "dedupe"]} />
        <If when={platform.os !== "web"}>
          <ChoiceCard id="sync" icon="sync" color={token("chart-3")} features={["devices", "shared", "direct"]} />
        </If>
      </View>
      <Text class="text-center text-xs text-muted-foreground">{t("onboarding.start.footnote")}</Text>
    </StepFrame>
  );
}

function StepPreferences() {
  return (
    <StepFrame subtitle={t("onboarding.preferences.subtitle")}>
      <View class="w-full gap-6" style={{ maxWidth: 520 }}>
        <View class="gap-2">
          <Text class="text-sm font-semibold text-foreground">{t("onboarding.preferences.language")}</Text>
          <LanguageChoices />
        </View>
        <View class="gap-2">
          <Text class="text-sm font-semibold text-foreground">{t("onboarding.preferences.currencies")}</Text>
          <Text class="text-xs text-muted-foreground">{t("onboarding.preferences.currenciesHint")}</Text>
          <CommonCurrencyChips />
        </View>
        <DefaultDisplayCurrency />
        <View class="gap-2">
          <Text class="text-sm font-semibold text-foreground">{t("onboarding.preferences.opening")}</Text>
          <OpeningForm onAddAccount={() => addingAccount.set(true)} />
        </View>
      </View>
    </StepFrame>
  );
}

function StepJoin() {
  return (
    <StepFrame subtitle={t("onboarding.join.subtitle")}>
      <View testID="onboarding-join" class="w-full gap-4" style={{ maxWidth: 520 }}>
        <View class="gap-1.5">
          <Text class="text-sm text-foreground">{t("onboarding.join.open")}</Text>
          <Text class="text-sm text-foreground">{t("onboarding.join.invite")}</Text>
          <Text class="text-sm text-foreground">{t("onboarding.join.code")}</Text>
        </View>
        <JoinForm onJoined={onJoined} />
        <If when={syncMessage() !== null}>
          <Text testID="onboarding-join-message" class="text-sm text-foreground">{syncMessage() ?? ""}</Text>
        </If>
      </View>
    </StepFrame>
  );
}

/** The book is there: the guide only has the looks left to ask about, and does
 * not come back if it is left now. */
function onJoined() {
  joined.set(true);
  void Storage.setItem(DONE_KEY, "done");
  step.set(3);
}

function StepAppearance() {
  return (
    <StepFrame subtitle={t("onboarding.appearance.subtitle")}>
      <AppearancePicker />
      <Text class="text-center text-xs text-muted-foreground">{t("onboarding.appearance.later")}</Text>
    </StepFrame>
  );
}

export function Onboarding() {
  const canBack = () => step() > 1 && !joined();
  // The book was made before its language could be picked here.
  effect(() => {
    const next = language();
    untracked(() => localizeStarterNames(next));
  });
  return (
    <View testID="onboarding" class="flex-1 bg-background">
      <View class="items-center gap-3 px-6 pt-8">
        <View class="h-14 w-14 items-center justify-center rounded-2xl bg-primary">
          <Icon name="sparkle" color={token("primary-foreground")} />
        </View>
        <Text class="text-lg font-semibold text-foreground">{t("onboarding.welcome")}</Text>
        <Dots />
      </View>
      <Scroll class="flex-1" keyboardShouldPersistTaps="handled">
        <View class="items-center px-6 py-8">
          <If when={step() === 1}><StepStart /></If>
          <If when={step() === 2 && start() !== "sync"}><StepPreferences /></If>
          <If when={step() === 2 && start() === "sync"}><StepJoin /></If>
          <If when={step() === 3}><StepAppearance /></If>
        </View>
      </Scroll>
      <View class="flex-row items-center justify-between border-t border-border px-6 pt-4" style={{ paddingBottom: Math.max(16, safeArea().bottom) }}>
        <View style={{ opacity: canBack() ? 1 : 0 }}>
          <Action testID="onboarding-back" label={t("onboarding.back")} onPress={() => {
            if (canBack()) step.set(step() - 1);
          }} />
        </View>
        <If
          when={step() === STEPS}
          else={
            // Joining is what leads on from the code.
            <If when={step() === 1 || start() !== "sync"}>
              <Action primary testID="onboarding-next" label={t("onboarding.next")} onPress={() => {
                underway.set(true);
                step.set(step() + 1);
              }} />
            </If>
          }
        >
          <Action primary testID="onboarding-finish" icon="check" label={t("onboarding.finish")} onPress={finish} />
        </If>
      </View>
      <AppWindow
        testID="onboarding-account"
        closeTestID="onboarding-account-close"
        title={accountFormTitle()}
        open={addingAccount()}
        onClose={() => addingAccount.set(false)}
        width={480}
        height={640}
        fill
        canBack={accountFormCanBack()}
        onBack={accountFormBack}
        content={() => (
          <View class="p-4">
            <AccountForm onCreated={() => addingAccount.set(false)} />
          </View>
        )}
      />
      <CurrencyWindow />
    </View>
  );
}
