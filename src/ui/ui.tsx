// The small pieces every screen shares: cards, labels, buttons, pills, and the
// page layout (one hero number, segmented sub-views, a side sheet for forms and
// details, ⋮ for rare actions). Colors come from `theme.json` tokens, so light
// and dark appearances both work.

import { createMotion, safeArea, Scroll, signal, token, Text, View, windowSize } from "nsh";
import type { JSX } from "nsh";
import { Dialog, Popover, Sheet } from "nsh/base";
import { t } from "nsh/i18n";
import { GlassLayer, glassOn } from "./appearance";
import { Icon } from "./icons";
import { EdgeSwipe, subPageOpen, useBack } from "../shell/nav";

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
  const variant = () => props.variant ?? "primary";
  const look = () =>
    variant() === "primary" ? "bg-primary" : variant() === "ghost" ? "border border-border bg-card" : "";
  const label = () =>
    variant() === "primary"
      ? "text-primary-foreground"
      : variant() === "ghost"
        ? "text-foreground"
        : "text-primary";
  return (
    <View
      role="button"
      testID={props.testID}
      disabled={props.disabled}
      onPress={props.onPress}
      class={`items-center justify-center rounded-(--radius) px-4 py-2.5 active:opacity-80 ${look()}`}
    >
      <Text class={`text-sm font-medium ${label()}`}>{props.label}</Text>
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
/** Page padding; on phones it leaves room at the bottom for the floating tab
 * bar and the home indicator, or for the home indicator alone on a page over
 * the tabs (where the bar steps aside). */
export const pad = () => (layout() === "compact" ? (subPageOpen() ? "p-5 pb-12" : "p-5 pb-32") : "p-8");
export function Hero(props: { label?: string; value: string; sub?: string; small?: boolean }) {
  return (
    <View class="gap-1">
      <If when={props.label}>
        <Text class="text-xs tracking-wider text-muted-foreground">{props.label ?? ""}</Text>
      </If>
      <Text class={`${props.small ? "text-3xl" : "text-4xl"} font-semibold text-foreground`}>{props.value}</Text>
      <If when={props.sub}>
        <Text class="text-sm text-muted-foreground">{props.sub ?? ""}</Text>
      </If>
    </View>
  );
}

export function Segmented(props: { items: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <View class="max-w-full flex-row flex-wrap rounded-full bg-muted p-1">
      <Each of={props.items} key={(item) => item.id}>
        {(item) => (
          <View
            role="button"
            testID={`seg-${item().id}`}
            onPress={() => props.onChange(item().id)}
            // As wide as its label at least, so a label never breaks.
            class="min-w-0 grow rounded-full px-3 py-1.5 active:opacity-70"
            classList={{ "bg-card": props.value === item().id }}
          >
            <Text
              class="line-clamp-1 text-center text-sm"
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

/** How a sheet comes onto a phone: `up` from the bottom for a task (record,
 * add, edit: it closes with Close), `side` from the right for a detail one goes
 * into (it goes back with ‹ and a swipe from the left edge). */
export type SheetEntrance = "up" | "side";

const DESKTOP_SHEET_WIDTH = 440;

/** A sheet's frame: beside the page on wide windows, where it slides in from
 * the right with a close button; on phones the whole screen, coming in as
 * `entrance` says. `canBack`: a step back inside it (a form's previous step)
 * comes before closing; `onBack` takes it. */
export function SheetFrame(props: {
  title: string;
  onClose: () => void;
  closeTestID?: string;
  canBack?: boolean;
  onBack?: () => void;
  entrance?: SheetEntrance;
  children: JSX.Element;
}) {
  // Read again on every resize: a sheet stays open while the window crosses
  // the phone width.
  const compact = () => layout() === "compact";
  const side = () => compact() && props.entrance === "side";
  const up = () => compact() && props.entrance !== "side";
  const width = () => windowSize().width;
  const height = () => windowSize().height;
  const enter = () =>
    up()
      ? { keyframes: { translateY: [height(), 0] }, duration: 280, easing: "easeOut" as const }
      : side()
        ? { keyframes: { translateX: [width(), 0] }, duration: 260, easing: "easeOut" as const }
        : { keyframes: { translateX: [40, 0], opacity: [0, 1] }, duration: 220, easing: "easeOut" as const };
  const motion = createMotion({ enter: enter() });
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    // The same frame can show another sheet while this one slides out; only
    // close it if it still shows the sheet the user closed.
    const title = props.title;
    const out = up()
      ? { keyframes: { translateY: [0, height()] }, duration: 220, easing: "easeIn" as const }
      : side()
        ? { keyframes: { translateX: [drag(), width()] }, duration: 220, easing: "easeIn" as const }
        : { keyframes: { translateX: [0, 40], opacity: [1, 0] }, duration: 160, easing: "easeIn" as const };
    void motion.play(out).then(() => {
      closing = false;
      drag.set(0);
      if (props.title === title) props.onClose();
      else void motion.play(enter());
    });
  };
  const back = () => {
    if (props.canBack && props.onBack) props.onBack();
    else close();
  };
  // The system's back (and Escape) leaves it as its own ‹ does.
  useBack(() => true, back);
  // A detail drags away with a swipe from the left edge on phones.
  const drag = signal(0);
  const closeID = () => props.closeTestID ?? "sheet-close";
  return (
    <View
      testID="sheet-frame"
      class="min-w-0 shrink-0"
      classList={{
        "absolute top-0 right-0 bottom-0 left-0": compact(),
        "border-l border-border": !compact() && !glassOn(),
        "bg-background": !glassOn() || compact(),
        "m-2 rounded-(--radius)": glassOn() && !compact(),
      }}
      style={{ width: compact() ? undefined : DESKTOP_SHEET_WIDTH, ...motion.style }}
    >
      <View class="flex-1" style={{ transform: [{ translateX: drag() }] }}>
      <GlassLayer round={compact() ? "" : "rounded-(--radius)"} />
      <View class="flex-row items-center gap-2 border-b border-border px-4 py-3">
        <If when={side() || props.canBack}>
          <View
            role="button"
            // A detail's arrow is how it closes.
            testID={side() && !props.canBack ? closeID() : "sheet-back"}
            accessibilityLabel={t(props.canBack ? "app.sheet.back" : "app.sheet.close")}
            hitSlop={12}
            onPress={back}
            class="-ml-1 pr-1 active:opacity-70"
          >
            <Icon name="back" color={token("foreground")} />
          </View>
        </If>
        <Text class="flex-1 text-base font-semibold text-foreground">{props.title}</Text>
        <If when={!side()}>
          <View role="button" testID={closeID()} hitSlop={8} onPress={close} class="active:opacity-70">
            <Text class="text-sm text-muted-foreground">{t("app.sheet.close")}</Text>
          </View>
        </If>
      </View>
      {props.children}
      </View>
      <If when={side()}>
        <EdgeSwipe
          width={width()}
          onMove={(dx) => drag.set(dx)}
          onEnd={(leave) => {
            if (leave) back();
            else drag.set(0);
          }}
        />
      </If>
    </View>
  );
}

/** A page opened from a tab's own (an account, a setting): a bar with ‹ and
 * its title over it. On phones it slides in from the right and a swipe from
 * the left edge takes it back; the system's back and Escape do everywhere. */
export function PushedPage(props: { title: string; onBack: () => void; backTestID: string; children: JSX.Element }) {
  const compact = () => layout() === "compact";
  const width = () => windowSize().width;
  const motion = createMotion({
    enter: compact()
      ? { keyframes: { translateX: [width(), 0] }, duration: 260, easing: "easeOut" }
      : { keyframes: { translateX: [24, 0], opacity: [0, 1] }, duration: 200, easing: "easeOut" },
  });
  const drag = signal(0);
  let leaving = false;
  const back = () => {
    if (leaving) return;
    leaving = true;
    // Computers go back at once; a phone's page slides away to the right.
    if (!compact()) {
      props.onBack();
      return;
    }
    void motion
      .play({ keyframes: { translateX: [drag(), width()] }, duration: 200, easing: "easeIn" })
      .then(() => props.onBack());
  };
  useBack(() => true, back);
  return (
    <View class="flex-1 bg-background" style={motion.style}>
      <View class="flex-1" style={{ transform: [{ translateX: drag() }] }}>
        <View class="flex-row items-center gap-2 border-b border-border px-4 py-3">
          <View
            role="button"
            testID={props.backTestID}
            accessibilityLabel={t("app.sheet.back")}
            hitSlop={12}
            onPress={back}
            class="-ml-1 pr-1 active:opacity-70"
          >
            <Icon name="back" color={token("foreground")} />
          </View>
          <Text class="flex-1 text-base font-semibold text-foreground">{props.title}</Text>
        </View>
        {props.children}
      </View>
      <If when={compact()}>
        <EdgeSwipe
          width={width()}
          onMove={(dx) => drag.set(dx)}
          onEnd={(leave) => {
            if (leave) back();
            else drag.set(0);
          }}
        />
      </If>
    </View>
  );
}

export function WithSheet(props: {
  title: string | null;
  onClose: () => void;
  sheet: () => JSX.Element;
  /** A step back inside the sheet before it closes (see `SheetFrame`). */
  canBack?: boolean;
  onBack?: () => void;
  /** How it comes onto a phone (default `up`, a task). */
  entrance?: SheetEntrance;
  children: JSX.Element;
}) {
  const panel = () => (
    <SheetFrame title={props.title ?? ""} onClose={props.onClose} canBack={props.canBack} onBack={props.onBack} entrance={props.entrance}>
      <Scroll class="flex-1">
        <View class="gap-4 p-4" classList={{ "pb-10": layout() === "compact" }}>{props.sheet()}</View>
      </Scroll>
    </SheetFrame>
  );
  // The page and the sheet stay mounted across a resize (a Text mounted while
  // the window is being resized can be drawn blank on macOS): beside the
  // page on wide windows, over it on phones.
  const over = () => props.title !== null && layout() === "compact";

  return (
    <View class="flex-1 flex-row">
      <View class="flex-1" classList={{ invisible: over() }}>{props.children}</View>
      <If when={props.title !== null}>{panel()}</If>
    </View>
  );
}

/** A window over the app with a title bar and a close button: centered on
 * computers, a sheet from the bottom on phones that stops below the status
 * bar (so its close button stays reachable) and closes on a swipe down.
 * `fill`: on phones as tall as it may be (a long list), else as tall as its
 * content. `header` stays in place over the scrolling `content`; both are made
 * on each opening. */
export function AppWindow(props: {
  testID: string;
  closeTestID: string;
  title: string;
  open: boolean;
  onClose: () => void;
  width: number;
  height: number;
  fill?: boolean;
  /** Its content is past its first page: the title bar shows a ‹ back. */
  canBack?: boolean;
  onBack?: () => void;
  header?: () => JSX.Element;
  content: () => JSX.Element;
  /** Under the content, in sight whatever is scrolled. */
  footer?: () => JSX.Element;
  /** The content fills the window and scrolls by itself. */
  panes?: boolean;
}) {
  const compact = () => layout() === "compact";
  // The title bar carries `testID`: the sheet and the dialog do not.
  const titleBar = () => (
    <View testID={props.testID} class="flex-row items-center gap-2 border-b border-border px-5 py-3">
      <If when={props.canBack}>
        <View
          role="button"
          testID={`${props.testID}-back`}
          accessibilityLabel={t("app.sheet.back")}
          hitSlop={12}
          onPress={() => props.onBack?.()}
          class="-ml-1 pr-1 active:opacity-70"
        >
          <Icon name="back" color={token("foreground")} />
        </View>
      </If>
      <Text class="flex-1 text-base font-semibold text-foreground">{props.title}</Text>
      <View role="button" testID={props.closeTestID} onPress={props.onClose} class="active:opacity-70">
        <Text class="text-sm text-muted-foreground">{t("app.sheet.close")}</Text>
      </View>
    </View>
  );
  // Both stay mounted; only the one for this width opens.
  const sheetHeight = () => windowSize().height - safeArea().top - 24;
  return (
    <>
      <Sheet
        open={props.open && compact()}
        side="bottom"
        closeOnSwipe
        grabber
        grabberClass="mx-auto mt-2 h-1 w-10 rounded-full bg-border"
        accessibilityLabel={props.title}
        onOpenChange={(event) => {
          if (!event.open) props.onClose();
        }}
        backdropClass="bg-black/40"
        popupClass="overflow-hidden rounded-t-2xl bg-background"
        popupStyle={props.fill ? { height: sheetHeight() } : { maxHeight: sheetHeight() }}
      >
        {titleBar()}
        {props.header?.()}
        <If
          when={props.panes}
          else={
            <Scroll class={props.fill ? "flex-1" : ""} style={props.fill ? undefined : { flexGrow: 0, flexShrink: 1 }}>
              <View style={{ paddingBottom: props.footer ? 0 : safeArea().bottom }}>{props.content()}</View>
            </Scroll>
          }
        >
          <View class="min-h-0 flex-1">{props.content()}</View>
        </If>
        <If when={props.footer}>
          <View class="border-t border-border bg-background" style={{ paddingBottom: safeArea().bottom }}>{props.footer?.()}</View>
        </If>
      </Sheet>
      <Dialog
        open={props.open && !compact()}
        animation="fade"
        accessibilityLabel={props.title}
        onOpenChange={(event) => {
          if (!event.open) props.onClose();
        }}
        backdropClass="bg-black/40"
        class="overflow-hidden rounded-(--radius) border border-border bg-background"
        style={(() => {
          const width = Math.min(props.width, windowSize().width - 64);
          const height = Math.min(props.height, windowSize().height - 64);
          return {
            width,
            height,
            marginLeft: (windowSize().width - width) / 2,
            marginTop: (windowSize().height - height) / 2,
          };
        })()}
      >
        {titleBar()}
        {props.header?.()}
        <If when={props.panes} else={<Scroll class="flex-1">{props.content()}</Scroll>}>
          <View class="min-h-0 flex-1">{props.content()}</View>
        </If>
        <If when={props.footer}>
          <View class="border-t border-border bg-background">{props.footer?.()}</View>
        </If>
      </Dialog>
    </>
  );
}

/** Asks before something hard to undo: its title, what it does, a red
 * confirm and a way out. Centered on every screen. */
export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const width = () => Math.min(360, windowSize().width - 48);
  return (
    <Dialog
      testID="confirm-dialog"
      role="alertdialog"
      open={props.open}
      animation="fade"
      accessibilityLabel={props.title}
      accessibilityDescription={props.message}
      onOpenChange={(event) => {
        if (!event.open) props.onCancel();
      }}
      backdropClass="bg-black/40"
      class="gap-3 rounded-(--radius) border border-border bg-background p-5"
      style={{ width: width(), marginLeft: (windowSize().width - width()) / 2, marginTop: windowSize().height * 0.3 }}
    >
      <Text class="text-base font-semibold text-foreground">{props.title}</Text>
      <Text class="text-sm text-muted-foreground">{props.message}</Text>
      <View class="flex-row justify-end gap-2 pt-2">
        <View role="button" testID="confirm-cancel" onPress={props.onCancel} class="rounded-(--radius) px-4 py-2 active:opacity-70">
          <Text class="text-sm text-foreground">{t("app.confirm.cancel")}</Text>
        </View>
        <View role="button" testID="confirm-ok" onPress={props.onConfirm} class="rounded-(--radius) bg-down px-4 py-2 active:opacity-80">
          <Text class="text-sm font-medium text-white">{props.confirmLabel}</Text>
        </View>
      </View>
    </Dialog>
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
