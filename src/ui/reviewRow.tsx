// The rows of the review page: what agents ask for and what automatic capture
// read are laid out alike.

import { Text, View, windowSize } from "nsh";
import type { JSX } from "nsh";
import { recordOpen } from "../shell/links";
import { layout } from "./ui";

/** Beside the open record form the page is a narrow column. */
export const narrow = () => layout() === "compact" || (recordOpen() && windowSize().width < 1400);
/** Room for the details beside the title rather than under it. */
export const roomy = () => layout() === "wide" && !narrow();

export const joined = (parts: string[]) => parts.filter(Boolean).join(" · ");

export function Quiet(props: { label: string; testID: string; onPress: () => void; hidden?: boolean }) {
  return (
    <View
      role="button"
      testID={props.testID}
      disabled={props.hidden}
      onPress={props.onPress}
      class="rounded-(--radius) px-2 py-1.5 active:opacity-70"
      classList={{ invisible: props.hidden === true }}
    >
      <Text class="text-sm text-muted-foreground">{props.label}</Text>
    </View>
  );
}

/** What stands over the rows that came together. */
export function GroupLine(props: { left: string; right: string }) {
  return (
    <View class="flex-row items-end justify-between gap-4 border-b border-border pb-1">
      <Text class="min-w-0 flex-1 text-xs text-foreground">{props.left}</Text>
      <Text class="shrink-0 text-xs text-muted-foreground">{props.right}</Text>
    </View>
  );
}

/** Details as lines where they have a column, and as one line under a title. */
export function DetailLines(props: { lines: string[] }) {
  return (
    <Each of={roomy() || narrow() ? props.lines : [joined(props.lines)]} key={(_, index) => index}>
      {(line) => <Text class="text-xs text-muted-foreground">{line()}</Text>}
    </Each>
  );
}

/** A line under a row, in line with its title. */
export function RowNote(props: { text: string; testID?: string; alert?: boolean }) {
  return (
    <Text
      testID={props.testID}
      class="w-full pl-12 text-xs"
      classList={{ "text-destructive": props.alert === true, "text-muted-foreground": !props.alert }}
    >
      {props.text}
    </Text>
  );
}

export function ReviewRow(props: {
  testID: string;
  badge: JSX.Element;
  title: string;
  subtitle: string;
  details: () => JSX.Element;
  amount: JSX.Element;
  decisions: JSX.Element;
  /** What goes under the row, over its whole width. */
  children?: JSX.Element;
}) {
  const details = () => (
    <View class="gap-0.5" classList={{ "min-w-0": !narrow(), "min-w-32": narrow(), "flex-1": roomy() || narrow() }}>
      {props.details()}
    </View>
  );
  return (
    <View testID={props.testID} class="flex-row flex-wrap items-center gap-x-3 gap-y-1 py-2">
      {props.badge}
      <View class="min-w-0 flex-1" classList={{ "flex-row items-center gap-6": roomy(), "gap-0.5": !roomy() }}>
        <View class="min-w-0 gap-0.5" classList={{ "flex-1": roomy() }}>
          <Text class="text-sm font-medium text-foreground">{props.title}</Text>
          <Text class="text-xs text-muted-foreground">{props.subtitle}</Text>
        </View>
        <If when={!narrow()}>{details()}</If>
      </View>
      <View class="items-end" classList={{ "min-w-28": roomy() }}>{props.amount}</View>
      <View class="flex-row items-center justify-end gap-1" classList={{ "w-full flex-wrap pl-12": narrow() }}>
        <If when={narrow()}>{details()}</If>
        {/* Together: where they do not fit beside the details, all go below. */}
        <View class="min-w-0 flex-row items-center justify-end gap-1">{props.decisions}</View>
      </View>
      {props.children}
    </View>
  );
}
