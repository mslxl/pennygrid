// What the steps of the import window share.

import { Scroll, Text, token, View } from "nsh";
import type { JSX } from "nsh";
import { Icon } from "../ui/icons";
import { layout } from "../ui/ui";

export const INPUT = "rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground";

/** A list with what is opened in it: side by side when there is room, on
 * phones one in the place of the other. */
export function Split(props: { opened: boolean; list: JSX.Element; detail: JSX.Element }) {
  const compact = () => layout() === "compact";
  return (
    <View class="min-h-0 flex-1 flex-row">
      <View
        class="min-h-0"
        // Hidden, not removed: it keeps its place while a phone shows the detail.
        classList={{ "flex-1": compact(), "w-96 border-r border-border": !compact(), "absolute invisible": compact() && props.opened }}
      >
        <Scroll testID="import-list" class="flex-1"><View class="gap-5 p-4">{props.list}</View></Scroll>
      </View>
      <If when={props.opened}>
        <Scroll testID="import-detail" class="min-h-0 flex-1" keyboardShouldPersistTaps="handled">
          <View class="gap-5 p-5">{props.detail}</View>
        </Scroll>
      </If>
    </View>
  );
}

/** A titled group of a step's list. */
export function Group(props: { title: string; hint?: string; children: JSX.Element }) {
  return (
    <View class="gap-1.5">
      <View class="gap-0.5 px-2">
        <Text class="text-xs font-semibold text-foreground">{props.title}</Text>
        <If when={props.hint}>
          <Text class="text-xs text-muted-foreground">{props.hint ?? ""}</Text>
        </If>
      </View>
      <View>{props.children}</View>
    </View>
  );
}

export function ListRow(props: {
  testID: string;
  selected: boolean;
  onPress: () => void;
  badge: JSX.Element;
  title: string;
  detail?: string;
  /** A second line under the detail: where it comes from. */
  origin?: string;
  value?: string;
  indent?: boolean;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      onPress={props.onPress}
      accessibilityState={{ selected: props.selected }}
      class="flex-row items-center gap-3 rounded-(--radius) px-2 py-2.5 active:opacity-70"
      classList={{ "bg-muted": props.selected && layout() !== "compact", "ml-6": props.indent === true }}
    >
      {props.badge}
      <View class="min-w-0 flex-1 gap-0.5">
        <Text class="text-sm font-medium text-foreground">{props.title}</Text>
        <If when={props.detail}>
          <Text class="text-xs text-muted-foreground">{props.detail ?? ""}</Text>
        </If>
        <If when={props.origin}>
          <View class="flex-row items-start gap-1">
            <Text class="text-xs text-primary">←</Text>
            <Text class="min-w-0 flex-1 text-xs text-foreground">{props.origin ?? ""}</Text>
          </View>
        </If>
      </View>
      <If when={props.value}>
        <Text class="max-w-32 text-right text-xs text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>{props.value ?? ""}</Text>
      </If>
      <If when={layout() === "compact"}>
        <Icon size="sm" name="forward" color={token("muted-foreground")} />
      </If>
    </View>
  );
}

/** One of several, with a check on the chosen one. */
export function ChoiceRow(props: { testID: string; selected: boolean; onPress: () => void; badge?: JSX.Element; label: string; detail?: string; indent?: boolean }) {
  return (
    <View
      role="radio"
      testID={props.testID}
      accessibilityState={{ checked: props.selected }}
      onPress={props.onPress}
      class="flex-row items-center gap-3 rounded-(--radius) px-2 py-2 active:opacity-70"
      classList={{ "bg-muted": props.selected, "ml-6": props.indent === true }}
    >
      {props.badge}
      <View class="min-w-0 flex-1">
        <Text class="text-sm text-foreground">{props.label}</Text>
        <If when={props.detail}>
          <Text class="text-xs text-muted-foreground">{props.detail ?? ""}</Text>
        </If>
      </View>
      <If when={props.selected}>
        <Icon size="sm" name="check" color={token("primary")} />
      </If>
    </View>
  );
}
