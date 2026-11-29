// The app's state: the portfolio from the Loro document (`wealth-native`),
// shared by every screen. The document lives in Rust; its latest snapshot is
// kept in `Storage` so the app opens where the user left it.
//
// Persistence is here, in TSX, because `Storage` is ambient to the engine's
// JS: Rust code in a module call runs outside the reactive runtime and cannot
// reach it. TSX reads and writes it on every platform (localStorage on the
// web), so the desktop, the phone and the browser keep the same data.

import { Storage, signal } from "nsh";
import { Wealth, type Snapshot } from "wealth-native";

const SNAPSHOT_KEY = "wealth.loro";

// `null` until the document opens; the shell shows the loading state while
// it is null.
export const portfolio = signal<Snapshot>(null as unknown as Snapshot);
// A version the user is looking at, without changing the document.
export const preview = signal<Snapshot | null>(null);
export const loading = signal(true);
export const error = signal<string | null>(null);

let started = false;
let watching = false;
// The bytes this instance last wrote; a change reporting them is its own, not
// another window's.
let lastSaved = "";

/** What the screens show: a previewed version, or the portfolio. */
export function shown(): Snapshot {
  return preview() ?? portfolio();
}

/** Opens the document once; later calls share the same run. */
export async function start() {
  if (started) return;
  started = true;
  // The module's document is shared by every engine in a process (a test
  // run's engines, a preview's surfaces); launch starts from the storage of
  // this app instance alone.
  Wealth.reset();
  await refresh();
  watchOtherWindows();
}

/** Reads the document into the screen, from what `Storage` kept. */
export async function refresh() {
  try {
    const saved = (await Storage.getItem(SNAPSHOT_KEY)) ?? "";
    portfolio.set(Wealth.load(saved));
    preview.set(null);
    error.set(null);
  } catch (reason) {
    error.set(String(reason));
  } finally {
    loading.set(false);
  }
}

/** Runs a document operation, saves the result and shows it. */
export function apply(run: () => Snapshot): boolean {
  try {
    const next = run();
    portfolio.set(next);
    preview.set(null);
    error.set(null);
    void save();
    return true;
  } catch (reason) {
    error.set(String(reason));
    return false;
  }
}

/** Shows an earlier version without changing the document. */
export function showPreview(version: string): void {
  try {
    preview.set(Wealth.preview(version));
    error.set(null);
  } catch (reason) {
    error.set(String(reason));
  }
}

/** Returns to the portfolio. */
export function showLatest(): void {
  preview.set(null);
}

/** Merges what another tab or window of the app writes into this document. */
function watchOtherWindows() {
  if (watching) return;
  watching = true;
  Storage.on("change", ({ key, value }) => {
    if (!started || !value) return;
    if (key !== null && key !== SNAPSHOT_KEY) return;
    if (value === lastSaved) return;
    try {
      const merged = Wealth.importUpdate(value);
      lastSaved = value;
      portfolio.set(merged);
      preview.set(null);
    } catch (reason) {
      console.warn("a portfolio change from another window could not be merged", reason);
    }
  });
}

/** Keeps the document's own snapshot, which merges back at launch.
 *
 * What is stored first is merged into the document, so a change another tab
 * made between this app's last read and this write is not lost: Loro merges
 * the two histories and the result is what gets saved.
 */
async function save() {
  try {
    const stored = await Storage.getItem(SNAPSHOT_KEY);
    if (stored && stored !== lastSaved) Wealth.importUpdate(stored);
    const bytes = Wealth.exportUpdate();
    lastSaved = bytes;
    await Storage.setItem(SNAPSHOT_KEY, bytes);
  } catch (reason) {
    error.set(`The portfolio could not be saved: ${reason}`);
  }
}

export function currency(amount: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: Math.abs(amount) >= 1000 ? 0 : 2,
  }).format(amount);
}

export function signedCurrency(amount: number): string {
  return `${amount >= 0 ? "+" : "−"}${currency(Math.abs(amount))}`;
}

export function percent(part: number, whole: number): string {
  if (!whole) return "0.0%";
  return `${(part / whole * 100).toFixed(1)}%`;
}

const KINDS: Record<string, string> = {
  brokerage: "Brokerage",
  retirement: "Retirement",
  cash: "Cash",
  crypto: "Crypto",
};

export function kindLabel(kind: string): string {
  return KINDS[kind] ?? kind;
}

export const ACCOUNT_KINDS = ["brokerage", "retirement", "cash", "crypto"];
