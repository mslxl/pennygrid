// The small pieces every screen shares: cards, labels, buttons, pills. Colors
// come from `theme.json` tokens, so light and dark appearances both work.

import { token, Text, View } from "nsh";
import type { JSX } from "nsh";

/** An account kind's color: the app's chart tokens, which follow the theme. */
export function kindColor(kind: string): string {
  switch (kind) {
    case "retirement":
      return token("chart-2");
    case "cash":
      return token("chart-3");
    case "crypto":
      return token("chart-4");
    default:
      return token("chart-1");
  }
}

/** The same color as a low-alpha tint (`#rrggbbaa`). */
export function kindTint(kind: string): string {
  return `${kindColor(kind).slice(0, 7)}22`;
}

/** Up is green, down is red, in both appearances. */
export function deltaColor(amount: number): string {
  return amount >= 0 ? token("up") : token("down");
}

export function Card(props: {
  children?: JSX.Element;
  class?: string;
  style?: object;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      class={`rounded-(--radius) border border-border bg-card p-5 ${props.class ?? ""}`}
      style={props.style}
    >
      {props.children}
    </View>
  );
}

export function SectionLabel(props: { children: JSX.Element }) {
  return (
    <Text class="text-xs font-medium tracking-wider text-muted-foreground">{props.children}</Text>
  );
}

export function Pill(props: { kind: string; label?: string }) {
  return (
    <View class="rounded-full px-2.5 py-1" style={{ backgroundColor: kindTint(props.kind) }}>
      <Text class="text-xs font-medium" style={{ color: kindColor(props.kind) }}>
        {props.label ?? props.kind}
      </Text>
    </View>
  );
}

export function Button(props: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "ghost" | "quiet";
  disabled?: boolean;
  testID?: string;
}) {
  const variant = props.variant ?? "primary";
  const look =
    variant === "primary" ? "bg-primary" : variant === "ghost" ? "border border-border bg-card" : "";
  const label =
    variant === "primary"
      ? "text-primary-foreground"
      : variant === "ghost"
        ? "text-foreground"
        : "text-primary";
  return (
    <View
      role="button"
      testID={props.testID}
      disabled={props.disabled}
      onPress={props.onPress}
      class={`items-center justify-center rounded-(--radius) px-4 py-2.5 active:opacity-80 ${look}`}
    >
      <Text class={`text-sm font-medium ${label}`}>{props.label}</Text>
    </View>
  );
}

/** A selectable rounded option. */
export function Chip(props: {
  label: string;
  selected: boolean;
  testID: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      disabled={props.disabled}
      onPress={props.onPress}
      class="rounded-full border px-3 py-1.5 active:opacity-70"
      classList={{
        "border-primary bg-muted": props.selected,
        "border-input": !props.selected,
        "opacity-40": props.disabled,
      }}
    >
      <Text class="text-xs text-foreground">{props.label}</Text>
    </View>
  );
}
