// The small pieces every screen shares: cards, labels, buttons, pills, and the
// page layout (one hero number, segmented sub-views, a side sheet for forms and
// details, ⋮ for rare actions). Colors come from `theme.json` tokens, so light
// and dark appearances both work.

import { createMotion, Scroll, signal, token, Text, View, windowSize } from "nsh";
import type { JSX } from "nsh";
import { Popover } from "nsh/base";
import { t } from "nsh/i18n";
import { GlassLayer, glassOn } from "./appearance";
import { Icon } from "./icons";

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

// ---------- page layout ----------

/** wide ≥1024: sidebar, two columns. medium 600–1024: icon rail. compact: phone. */
export type Layout = "wide" | "medium" | "compact";
export const layout = (): Layout => {
  const width = windowSize().width;
  return width >= 1024 ? "wide" : width >= 600 ? "medium" : "compact";
};
/** Page padding; on phones it leaves room at the bottom for the floating tab bar. */
export const pad = () => (layout() === "compact" ? "p-5 pb-28" : "p-8");
export function Hero(props: { label: string; value: string; sub?: string; small?: boolean }) {
  return (
    <View class="gap-1">
      <Text class="text-xs tracking-wider text-muted-foreground">{props.label}</Text>
      <Text class={`${props.small ? "text-3xl" : "text-4xl"} font-semibold text-foreground`}>{props.value}</Text>
      <If when={props.sub}>
        <Text class="text-sm text-muted-foreground">{props.sub ?? ""}</Text>
      </If>
    </View>
  );
}

export function Segmented(props: { items: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <View class="flex-row self-start rounded-full bg-muted p-1">
      <Each of={props.items} key={(item) => item.id}>
        {(item) => (
          <View
            role="button"
            testID={`seg-${item().id}`}
            onPress={() => props.onChange(item().id)}
            class="rounded-full px-4 py-1.5 active:opacity-70"
            classList={{ "bg-card": props.value === item().id }}
          >
            <Text
              class="text-sm"
              classList={{ "text-foreground": props.value === item().id, "text-muted-foreground": props.value !== item().id }}
              style={{ fontWeight: props.value === item().id ? "600" : "500" }}
            >
              {item().label}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

export function Action(props: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  active?: boolean;
  icon?: string;
  testID?: string;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      onPress={props.onPress}
      class="flex-row items-center gap-1.5 rounded-(--radius) px-3 py-1.5 active:opacity-70"
      classList={{
        "bg-primary": props.primary === true,
        "border border-border": !props.primary,
        "bg-muted": props.active === true && !props.primary,
      }}
    >
      <If when={props.icon}>
        <Icon size="sm" name={props.icon ?? ""} color={props.primary ? token("primary-foreground") : token("foreground")} />
      </If>
      <Text class="text-sm font-medium" classList={{ "text-primary-foreground": props.primary === true, "text-foreground": !props.primary }}>
        {props.label}
      </Text>
    </View>
  );
}

/** The ⋮ menu's list; it fades down into place. */
function MenuPanel(props: { children: JSX.Element }) {
  const motion = createMotion({ enter: { keyframes: { translateY: [-6, 0], opacity: [0, 1] }, duration: 140, easing: "easeOut" } });
  return (
    <View class="w-48 rounded-(--radius) p-1" classList={{ "border border-border bg-card": !glassOn() }} style={motion.style}>
      <GlassLayer round="rounded-(--radius)" />
      {props.children}
    </View>
  );
}

export function More(props: {
  items: { label: string; icon?: string; testID?: string; onPress: () => void }[];
  testID?: string;
}) {
  const open = signal(false);
  return (
    <Popover
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      align="end"
      offset={4}
      margin={8}
      trigger={
        <View role="button" testID={props.testID} accessibilityLabel={t("app.more")} class="rounded-(--radius) px-3 py-1 active:opacity-70">
          <Text class="text-lg text-muted-foreground">⋮</Text>
        </View>
      }
    >
      <MenuPanel>
        <Each of={props.items} key={(item) => item.testID ?? item.label}>
          {(item) => (
            <View
              role="button"
              testID={item().testID}
              onPress={() => {
                open.set(false);
                item().onPress();
              }}
              class="flex-row items-center gap-2.5 rounded-(--radius) px-3 py-2 active:opacity-70"
            >
              <Icon size="sm" name={item().icon ?? "tag"} />
              <Text class="text-sm text-foreground">{item().label}</Text>
            </View>
          )}
        </Each>
      </MenuPanel>
    </Popover>
  );
}

/** A page with an optional sheet: a right panel when wide, the whole screen on phones. */
/** A sheet's frame: it slides in from the right (from the bottom on phones)
 * when it opens and back out when its close button is pressed. */
export function SheetFrame(props: {
  title: string;
  onClose: () => void;
  closeTestID?: string;
  maxWidth?: number;
  children: JSX.Element;
}) {
  const compact = layout() === "compact";
  const offset = compact ? { translateY: [40, 0], opacity: [0, 1] } : { translateX: [40, 0], opacity: [0, 1] };
  const motion = createMotion({ enter: { keyframes: offset, duration: 220, easing: "easeOut" } });
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    // The same frame can show another sheet while this one slides out; only
    // close it if it still shows the sheet the user closed.
    const title = props.title;
    const back = compact ? { translateY: [0, 40], opacity: [1, 0] } : { translateX: [0, 40], opacity: [1, 0] };
    void motion.play({ keyframes: back, duration: 160, easing: "easeIn" }).then(() => {
      closing = false;
      if (props.title === title) props.onClose();
      else void motion.play({ keyframes: offset, duration: 220, easing: "easeOut" });
    });
  };
  return (
    <View
      class="flex-1"
      classList={{ "border-l border-border": !compact && !glassOn(), "bg-background": !glassOn(), "m-2 rounded-(--radius)": glassOn() && !compact }}
      style={{ maxWidth: compact ? undefined : props.maxWidth ?? 440, ...motion.style }}
    >
      <GlassLayer round={compact ? "" : "rounded-(--radius)"} />
      <View class="flex-row items-center justify-between border-b border-border px-4 py-3">
        <Text class="text-base font-semibold text-foreground">{props.title}</Text>
        <View role="button" testID={props.closeTestID ?? "sheet-close"} onPress={close} class="active:opacity-70">
          <Text class="text-sm text-muted-foreground">{t("app.sheet.close")}</Text>
        </View>
      </View>
      {props.children}
    </View>
  );
}

export function WithSheet(props: { title: string | null; onClose: () => void; sheet: () => JSX.Element; children: JSX.Element }) {
  const panel = () => (
    <SheetFrame title={props.title ?? ""} onClose={props.onClose}>
      <Scroll class="flex-1">
        <View class="gap-4 p-4" classList={{ "pb-28": layout() === "compact" }}>{props.sheet()}</View>
      </Scroll>
    </SheetFrame>
  );
  return (
    <If when={props.title !== null && layout() === "compact"} else={
      <View class="flex-1 flex-row">
        <View class="flex-1">{props.children}</View>
        <If when={props.title !== null}>{panel()}</If>
      </View>
    }>
      {panel()}
    </If>
  );
}

export function SectionTitle(props: { children: string; right?: string }) {
  return (
    <View class="flex-row items-center justify-between">
      <Text class="text-sm font-semibold text-foreground">{props.children}</Text>
      <If when={props.right}>
        <Text class="text-xs text-muted-foreground">{props.right ?? ""}</Text>
      </If>
    </View>
  );
}

/** Two columns when wide, one otherwise. */
export function Columns(props: { left: JSX.Element; right: JSX.Element }) {
  return (
    <View class="gap-8" classList={{ "flex-row": layout() === "wide" }}>
      {/* flex-1 only side by side: stacked, it would give each column no height. */}
      <View class="gap-3" classList={{ "flex-1": layout() === "wide" }}>{props.left}</View>
      <View class="gap-3" classList={{ "flex-1": layout() === "wide" }}>{props.right}</View>
    </View>
  );
}


export function EmptyState(props: { text: string; action: string; onPress: () => void }) {
  return (
    <View class="items-center gap-3 py-10">
      <Text class="text-sm text-muted-foreground">{props.text}</Text>
      <Action label={props.action} onPress={props.onPress} />
    </View>
  );
}
