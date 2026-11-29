// The app shell: a sidebar on wide screens, a tab bar on phones, and four
// screens. Every screen stays mounted, so a form half-filled is still there
// after a glance at another tab.

import { mount, signal, Text, token, View } from "nsh";
import { Window, type WindowProps } from "nsh/desktop";
import { Activity } from "./src/activity";
import { Accounts } from "./src/accounts";
import { History } from "./src/history";
import { Overview } from "./src/overview";
import { error, loading, refresh, showLatest, start } from "./src/state";

type Tab = "overview" | "accounts" | "activity" | "history";

const TABS: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "accounts", label: "Accounts" },
  { id: "activity", label: "Activity" },
  { id: "history", label: "History" },
];

const tab = signal<Tab>("overview");

function NavItem(props: { id: Tab; label: string }) {
  return (
    <View
      role="button"
      testID={`tab-${props.id}`}
      onPress={() => tab.set(props.id)}
      class="rounded-(--radius) px-3 py-2 active:opacity-70"
      classList={{ "bg-card": tab() === props.id }}
    >
      <Text
        class="text-sm"
        classList={{ "text-foreground": tab() === props.id, "text-muted-foreground": tab() !== props.id }}
        style={{ fontWeight: tab() === props.id ? "600" : "500" }}
      >
        {props.label}
      </Text>
    </View>
  );
}

function Sidebar() {
  return (
    <View class="hidden w-56 shrink-0 flex-col gap-1 border-r border-border px-3 py-6 md:flex">
      <View class="mb-4 gap-1 px-3">
        <Text class="text-lg font-semibold tracking-tight text-foreground">Wealth</Text>
        <Text class="text-xs text-muted-foreground">Local-first portfolio</Text>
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
            onPress={() => tab.set(item().id)}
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
              {item().label}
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
      <Text class="text-base font-medium text-foreground">Opening the portfolio…</Text>
      <Text class="text-sm text-muted-foreground">Reading the Loro document</Text>
    </View>
  );
}

function Failure() {
  return (
    <View class="flex-1 items-center justify-center gap-3 p-8">
      <Text class="text-base font-medium text-foreground">The portfolio could not be read</Text>
      <Text class="text-sm text-muted-foreground">{error() ?? ""}</Text>
      <View
        role="button"
        onPress={() => void refresh()}
        class="rounded-(--radius) bg-primary px-4 py-2.5 active:opacity-80"
      >
        <Text class="text-sm font-medium text-primary-foreground">Try again</Text>
      </View>
    </View>
  );
}

function Screens() {
  return (
    <View class="flex-1">
      <View class="flex-1" style={{ display: tab() === "overview" ? "flex" : "none" }}>
        <Overview onSeeActivity={() => tab.set("activity")} />
      </View>
      <View class="flex-1" style={{ display: tab() === "accounts" ? "flex" : "none" }}>
        <Accounts />
      </View>
      <View class="flex-1" style={{ display: tab() === "activity" ? "flex" : "none" }}>
        <Activity />
      </View>
      <View class="flex-1" style={{ display: tab() === "history" ? "flex" : "none" }}>
        <History onClosePreview={showLatest} />
      </View>
    </View>
  );
}

function App() {
  void start();
  return (
    <View
      class="flex-1 flex-row bg-background"
      style={{
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
        paddingLeft: "env(safe-area-inset-left)",
        paddingRight: "env(safe-area-inset-right)",
      }}
    >
      <Sidebar />
      <View class="flex-1">
        <If when={loading()} else={<If when={error() !== null} else={<Screens />}><Failure /></If>}>
          <Loading />
        </If>
        <TabBar />
      </View>
    </View>
  );
}

const windowProps: WindowProps = {
  id: "main",
  title: "Wealth",
  defaultSize: { width: 1080, height: 760 },
};

mount(() => <Window {...windowProps}>{App}</Window>);
