// The app's language: the system's language by default, or the one the user
// picked on the home screen. nsh reads `locales/` and provides `t`; only the
// choice has to be saved here, because `setLocale` lasts for this run.

import { signal } from "nsh";
import { Storage } from "../data/storage";
import { setLocale, t } from "nsh/i18n";

export const LOCALE_KEY = "wealth.locale";

export type LocaleChoice = "system" | "zh" | "en";

/** The language the UI is in, independent of whether it follows the system: the
 * one `t` shows. `locale()` can name another, the region's, when the user's
 * preferred language is not the system's. */
export function language(): "zh" | "en" {
  return t("app.languageCode") === "zh" ? "zh" : "en";
}

/** The saved choice; `system` until the user picks one. */
export const localeChoice = signal<LocaleChoice>("system");
/** False until the saved choice has been read. */
export const i18nReady = signal(false);

let startPromise: Promise<void> | null = null;

/** Restores the saved language once, before the app renders. */
export function startI18n(): Promise<void> {
  if (!startPromise) startPromise = load();
  return startPromise;
}

async function load(): Promise<void> {
  const saved = await Storage.getItem(LOCALE_KEY);
  const choice: LocaleChoice =
    saved === "zh" || saved === "en" || saved === "system" ? saved : "system";
  apply(choice);
  i18nReady.set(true);
}

/** Switches the app's language and remembers the choice on this device. */
export function chooseLocale(choice: LocaleChoice): void {
  apply(choice);
  void Storage.setItem(LOCALE_KEY, choice);
}

function apply(choice: LocaleChoice): void {
  localeChoice.set(choice);
  setLocale(choice === "system" ? null : choice);
}
