// The app's look: a theme (the built-in Classic one, or Liquid Glass) and a
// light/dark choice, both saved on this device. Liquid Glass follows
// Wealthfolio's Cupertino theme: Apple's system colors on a plain grouped
// background with white cards, large radii, and glass only on what floats
// (bars, sheets, menus): the native material on iOS/macOS 26, a saturated
// blur elsewhere.

import { colorScheme, platform, setColorScheme, setTheme, signal, Text, token, View } from "nsh";
import { Storage } from "../data/storage";
import type { Theme } from "nsh";
import { t } from "nsh/i18n";
import classic from "../../theme.json";
import { Chip } from "./ui";

export type ThemeId = "classic" | "glass";
export type SchemeChoice = "system" | "light" | "dark";
/** The color of a rising price; a falling one takes the other. */
export type RiseColor = "green" | "red";

const THEME_KEY = "wealth.appearance.theme";
const SCHEME_KEY = "wealth.appearance.scheme";
const RISE_KEY = "wealth.appearance.rise";

/** Until one is chosen: Liquid Glass where it is the system's own look. */
const DEFAULT_THEME: ThemeId = platform.os === "macos" || platform.os === "ios" ? "glass" : "classic";

export const themeId = signal<ThemeId>(DEFAULT_THEME);
export const schemeChoice = signal<SchemeChoice>("system");
export const riseColor = signal<RiseColor>("green");

const GLASS: Theme = {
  cssVars: {
    theme: {
      radius: "18px",
      "font-sans": "-apple-system, SF Pro Text, system-ui, sans-serif",
      "font-mono": "SF Mono, ui-monospace, monospace",
    },
    light: {
      background: "#f2f2f7",
      foreground: "#000000",
      card: "#ffffff",
      "card-foreground": "#000000",
      popover: "#fafafccc",
      "popover-foreground": "#000000",
      primary: "#0066cc",
      "primary-foreground": "#ffffff",
      secondary: "#7676801f",
      "secondary-foreground": "#0060c0",
      muted: "#7676801a",
      "muted-foreground": "#636366",
      accent: "#7676801f",
      "accent-foreground": "#000000",
      destructive: "#d70015",
      "destructive-foreground": "#ffffff",
      border: "#0000001a",
      input: "#0000001f",
      ring: "#0066cc",
      up: "#1b7a33",
      down: "#d70015",
      "chart-1": "#007aff",
      "chart-2": "#34c759",
      "chart-3": "#ff9500",
      "chart-4": "#af52de",
      "chart-5": "#ff2d55",
    },
    dark: {
      background: "#000000",
      foreground: "#ffffff",
      card: "#1c1c1e",
      "card-foreground": "#ffffff",
      popover: "#1c1c1eb8",
      "popover-foreground": "#ffffff",
      primary: "#0a84ff",
      "primary-foreground": "#ffffff",
      secondary: "#7878803d",
      "secondary-foreground": "#64d2ff",
      muted: "#78788033",
      "muted-foreground": "#98989f",
      accent: "#7878803d",
      "accent-foreground": "#ffffff",
      destructive: "#ff453a",
      "destructive-foreground": "#ffffff",
      border: "#ffffff1f",
      input: "#ffffff24",
      ring: "#0a84ff",
      up: "#30d158",
      down: "#ff453a",
      "chart-1": "#0a84ff",
      "chart-2": "#30d158",
      "chart-3": "#ff9f0a",
      "chart-4": "#bf5af2",
      "chart-5": "#ff375f",
    },
  },
};

/** `rise` and `fall` color prices, returns and gains. `up` and `down` stay
 * green and red whatever is chosen: they also mean fine and wrong. */
function apply() {
  const { cssVars } = themeId() === "glass" ? GLASS : (classic as Theme);
  const [rise, fall] = riseColor() === "red" ? ["var(--down)", "var(--up)"] : ["var(--up)", "var(--down)"];
  setTheme({ cssVars: { ...cssVars, theme: { ...cssVars.theme, rise, fall } } });
  setColorScheme(schemeChoice());
}

let loaded = false;

/** Restores the saved look before the first screen draws. */
export async function startAppearance(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const [theme, scheme, rise] = await Promise.all([THEME_KEY, SCHEME_KEY, RISE_KEY].map((key) => Storage.getItem(key)));
    if (theme === "glass" || theme === "classic") themeId.set(theme);
    if (scheme === "light" || scheme === "dark" || scheme === "system") schemeChoice.set(scheme);
    if (rise === "green" || rise === "red") riseColor.set(rise);
  } catch {
    // An unreadable choice leaves the defaults.
  }
  apply();
}

export function chooseTheme(next: ThemeId): void {
  themeId.set(next);
  apply();
  void Storage.setItem(THEME_KEY, next);
}

export function chooseScheme(next: SchemeChoice): void {
  schemeChoice.set(next);
  apply();
  void Storage.setItem(SCHEME_KEY, next);
}

export function chooseRise(next: RiseColor): void {
  riseColor.set(next);
  apply();
  void Storage.setItem(RISE_KEY, next);
}

export const glassOn = () => themeId() === "glass";

function glassStyle(): Record<string, unknown> {
  const dark = colorScheme() === "dark";
  return {
    glassEffect: "regular",
    backdropFilter: "blur(24px) saturate(180%)",
    backgroundColor: token("popover"),
    boxShadow: dark
      ? "inset 0 1px 0 rgb(255 255 255 / 0.14), 0 0 0 0.5px rgb(255 255 255 / 0.12), 0 12px 32px -8px rgb(0 0 0 / 0.6)"
      : "inset 0 1px 0 rgb(255 255 255 / 0.75), 0 0 0 0.5px rgb(0 0 0 / 0.1), 0 12px 32px -8px rgb(0 0 0 / 0.2)",
  };
}

/** The glass of a floating surface (sidebar, bars, sheets, menus), in the
 * Liquid Glass theme only. It is a layer of its own behind the surface's
 * content: the native material drawn on a view hides that view's text, so
 * labels must sit on top of the glass, not inside it. Put it first in the
 * surface and give it the surface's rounding. */
export function GlassLayer(props: { round?: string }) {
  return (
    <If when={glassOn()}>
      <View
        class={`absolute top-0 right-0 bottom-0 left-0 ${props.round ?? ""}`}
        style={{ ...glassStyle(), pointerEvents: "none" }}
      />
    </If>
  );
}


// ---------- the picker (settings and onboarding) ----------

const THEMES: { id: ThemeId; label: string; swatch: { page: string; card: string; accent: string; ink: string } }[] = [
  { id: "classic", label: "appearance.theme.classic", swatch: { page: "#f7f5f0", card: "#ffffff", accent: "#12100e", ink: "#e3dfd7" } },
  { id: "glass", label: "appearance.theme.glass", swatch: { page: "#f2f2f7", card: "#ffffff", accent: "#0066cc", ink: "#e5e5ea" } },
];

const SCHEMES: { id: SchemeChoice; label: string }[] = [
  { id: "system", label: "appearance.scheme.system" },
  { id: "light", label: "appearance.scheme.light" },
  { id: "dark", label: "appearance.scheme.dark" },
];

/** A small drawing of the theme: a page, a sidebar, a card with a button. */
function ThemePreview(props: { swatch: (typeof THEMES)[number]["swatch"] }) {
  return (
    <View
      class="h-24 w-full flex-row gap-2 overflow-hidden rounded-xl p-2"
      style={{
        backgroundColor: props.swatch.page,
      }}
    >
      <View class="w-8 gap-1.5 rounded-lg p-1.5" style={{ backgroundColor: props.swatch.card }}>
        <View class="h-1.5 w-full rounded-full" style={{ backgroundColor: props.swatch.accent }} />
        <View class="h-1.5 w-4 rounded-full" style={{ backgroundColor: props.swatch.ink }} />
        <View class="h-1.5 w-5 rounded-full" style={{ backgroundColor: props.swatch.ink }} />
      </View>
      <View class="flex-1 justify-between rounded-lg p-2" style={{ backgroundColor: props.swatch.card }}>
        <View class="gap-1">
          <View class="h-2 w-12 rounded-full" style={{ backgroundColor: props.swatch.ink }} />
          <View class="h-3 w-16 rounded-full" style={{ backgroundColor: props.swatch.accent }} />
        </View>
        <View class="h-4 w-10 self-end rounded-full" style={{ backgroundColor: props.swatch.accent }} />
      </View>
    </View>
  );
}

const RISES: RiseColor[] = ["green", "red"];

/** Which color rises, each choice drawn in its own colors. */
function RisePicker() {
  const colors = (id: RiseColor) => (id === "red" ? [token("down"), token("up")] : [token("up"), token("down")]);
  return (
    <View class="gap-2">
      <Text class="text-sm font-semibold text-foreground">{t("appearance.rise.title")}</Text>
      <View class="flex-row flex-wrap gap-3">
        <Each of={RISES} key={(id) => id}>
          {(id) => (
            <View
              role="button"
              testID={`rise-${id()}`}
              accessibilityLabel={t(`appearance.rise.${id()}`)}
              accessibilityState={{ selected: riseColor() === id() }}
              onPress={() => chooseRise(id())}
              class="min-w-36 max-w-48 flex-1 gap-1.5 rounded-2xl border-2 bg-card p-3 active:opacity-80"
              style={{ borderColor: riseColor() === id() ? token("primary") : token("border") }}
            >
              <Text class="text-sm font-medium text-foreground">{t(`appearance.rise.${id()}`)}</Text>
              <View class="flex-row gap-3">
                <Text class="text-sm font-medium" style={{ color: colors(id())[0] }}>▲ 1.25%</Text>
                <Text class="text-sm font-medium" style={{ color: colors(id())[1] }}>▼ 0.86%</Text>
              </View>
            </View>
          )}
        </Each>
      </View>
      <Text class="text-xs text-muted-foreground">{t("appearance.rise.hint")}</Text>
    </View>
  );
}

export function AppearancePicker() {
  return (
    <View testID="appearance-picker" class="w-full gap-5" style={{ maxWidth: 396 }}>
      <View class="flex-row flex-wrap gap-3">
        <Each of={THEMES} key={(item) => item.id}>
          {(item) => (
            <View
              role="button"
              testID={`theme-${item().id}`}
              accessibilityLabel={t(item().label)}
              onPress={() => chooseTheme(item().id)}
              class="min-w-36 max-w-48 flex-1 gap-2 rounded-2xl border-2 p-2 active:opacity-80"
              style={{ borderColor: themeId() === item().id ? token("primary") : token("border") }}
            >
              <ThemePreview swatch={item().swatch} />
              <Text class="px-1 text-sm font-medium text-foreground">{t(item().label)}</Text>
            </View>
          )}
        </Each>
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Each of={SCHEMES} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={t(item().label)}
              selected={schemeChoice() === item().id}
              testID={`scheme-${item().id}`}
              onPress={() => chooseScheme(item().id)}
            />
          )}
        </Each>
      </View>
      <RisePicker />
    </View>
  );
}
