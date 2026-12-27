// App lock, amount masking and optional at-rest encryption for this install.
//
// The 6-digit PIN is never stored: Rust derives a key from it and keeps a
// verifier plus the local data key wrapped under that key. E2EE is independent
// and always on; this module only decides whether the local copy (`Storage` and
// the ledger files) is ciphertext too. When it is, everything except the small
// security settings record is sealed on the way in and opened after unlock.
//
// nsh 0.7.2 has no biometric API (`LocalAuthentication`, Android BiometricPrompt
// or a keystore), so this build offers the 6-digit PIN path everywhere. The
// biometric slot stays in the design and is documented as a platform gap.

import { signal } from "nsh";
import { dataDir, listDataFiles, readDataFile, removeDataFile, Storage, writeDataFile } from "../data/storage";
import { t } from "nsh/i18n";
import { Wealth, type PinSetup } from "wealth-native";
import { LOCALE_KEY } from "../i18n";

export type AutoLock = "immediate" | "1" | "5" | "15";

interface SecuritySettings {
  version: 1;
  lockEnabled: boolean;
  localEncryption: boolean;
  salt: string;
  verifier: string;
  wrappedKey: string;
  autoLock: AutoLock;
  maskAmounts: boolean;
  eraseAfterFailures: boolean;
  failedAttempts: number;
  lockedUntil: number;
}

export const BROKER_CREDENTIALS = "wealth.broker.credentials";
const SETTINGS_KEY = "wealth.security.settings";
const DATA_PREFIX = "wealth.";
/** The key of the user's own AI (`transactions/captureAi.ts`). */
export const CAPTURE_AI_KEY = "wealth.capture.ai.key";
const LOCK_ENVELOPE = "l1.";
const DEVICE_ENVELOPE = "d1.";
const LEDGER_FOLDER = "ledger";
/** Screenshots that wait to be read (`transactions/captureAi.ts`). */
const PICTURE_FOLDER = "captures";
const ERASE_AFTER_FAILURES = 10;

function defaults(): SecuritySettings {
  return {
    version: 1,
    lockEnabled: false,
    localEncryption: false,
    salt: "",
    verifier: "",
    wrappedKey: "",
    autoLock: "1",
    maskAmounts: true,
    eraseAfterFailures: false,
    failedAttempts: 0,
    lockedUntil: 0,
  };
}

/** Loaded from Storage; the shell waits for it before opening the ledger. */
export const securityReady = signal(false);
/** The lock screen covers the app and no data is read until it clears. */
export const locked = signal(false);
/** Amounts render as placeholders while true. */
export const amountsMasked = signal(false);
/** The last unlock failure, cleared on the next attempt. */
export const securityError = signal<string | null>(null);
export const lockEnabled = signal(false);
export const localEncryption = signal(false);
export const autoLock = signal<AutoLock>("1");
export const maskAmountsByDefault = signal(true);
export const eraseAfterFailures = signal(false);
export const failedAttempts = signal(0);
/** Epoch milliseconds before which unlock is refused, or 0. */
export const lockedUntil = signal(0);

let settings: SecuritySettings | null = null;
let dataKey: string | null = null;
let wiped = false;
let backgroundedAt = 0;
let lastActive = Date.now();

const AUTO_LOCK_MS: Record<AutoLock, number> = {
  immediate: 0,
  "1": 60_000,
  "5": 5 * 60_000,
  "15": 15 * 60_000,
};

/** The delay a failure count earns: 30s, 1m, 5m, then 15m. */
export function failureDelay(attempts: number): number {
  if (attempts >= 9) return 15 * 60_000;
  if (attempts >= 7) return 5 * 60_000;
  if (attempts >= 5) return 60_000;
  if (attempts >= 3) return 30_000;
  return 0;
}

/** A 6-digit PIN, the only shape the native side accepts. */
export function validPin(pin: string): boolean {
  return /^\d{6}$/.test(pin);
}

/** The Keychain or Keystore holds a key for the app. Not for headless tests,
 * which have no data folder and must leave the user's own Keychain alone. */
const deviceKey = dataDir !== null && Wealth.hasDeviceKey();

/** Whether a Storage key holds a key to another service (`secretSet`). */
function isSecretKey(key: string): boolean {
  return key === CAPTURE_AI_KEY || key.startsWith(`${BROKER_CREDENTIALS}.`);
}

/** Whether a Storage key holds app data (everything `secureGet` covers). */
function isDataKey(key: string): boolean {
  if (key === SETTINGS_KEY || key === LOCALE_KEY) return false;
  // Risk Lab caches reports by input hash; those are app data too.
  return key.startsWith(DATA_PREFIX) || key.startsWith("risk-lab:");
}

function apply(next: SecuritySettings): void {
  settings = next;
  lockEnabled.set(next.lockEnabled);
  localEncryption.set(next.localEncryption);
  autoLock.set(next.autoLock);
  maskAmountsByDefault.set(next.maskAmounts);
  eraseAfterFailures.set(next.eraseAfterFailures);
  failedAttempts.set(next.failedAttempts);
  lockedUntil.set(next.lockedUntil);
}

async function persist(): Promise<void> {
  if (!settings) return;
  await Storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  apply(settings);
}

let startPromise: Promise<void> | null = null;

/** Reads the settings record once, before the ledger opens. */
export function startSecurity(): Promise<void> {
  if (!startPromise) startPromise = load();
  return startPromise;
}

async function load(): Promise<void> {
  const raw = await Storage.getItem(SETTINGS_KEY);
  const next = defaults();
  if (raw) {
    try {
      Object.assign(next, JSON.parse(raw) as Partial<SecuritySettings>, { version: 1 });
    } catch {
      // A damaged settings record must not lock the user out of a lock-free
      // install; keep the defaults and let the next save replace it.
    }
  }
  apply(next);
  // Local encryption needs the PIN to open the data key even if the app lock
  // itself was turned off, so it keeps the lock screen up as well.
  locked.set(next.lockEnabled || next.localEncryption);
  // With a lock on, amounts start hidden. Clearing the lock turns masking off
  // so a lock-free install keeps the amounts it always showed.
  amountsMasked.set(next.lockEnabled && next.maskAmounts);
  if ((next.lockEnabled || next.localEncryption) && next.failedAttempts > 0 && next.lockedUntil > Date.now()) {
    securityError.set(delayMessage(next.lockedUntil));
  }
  securityReady.set(true);
}

function delayMessage(until: number): string {
  const seconds = Math.max(1, Math.ceil((until - Date.now()) / 1000));
  if (seconds < 60) return t("security.error.tooManySeconds", { seconds });
  return t("security.error.tooManyMinutes", { minutes: Math.ceil(seconds / 60) });
}

/** Creates the app lock and leaves this run unlocked. */
export async function enableLock(pin: string): Promise<void> {
  if (!validPin(pin)) throw new Error(t("security.error.pinInvalid"));
  const setup: PinSetup = Wealth.securitySetup(pin);
  const next: SecuritySettings = {
    ...(settings ?? defaults()),
    lockEnabled: true,
    salt: setup.salt,
    verifier: setup.verifier,
    wrappedKey: setup.wrappedKey,
    failedAttempts: 0,
    lockedUntil: 0,
  };
  settings = next;
  dataKey = Wealth.securityUnwrapKey(pin, setup.salt, setup.wrappedKey);
  await persist();
  locked.set(false);
  amountsMasked.set(next.maskAmounts);
  securityError.set(null);
  lastActive = Date.now();
}

/** Removes the lock. The PIN must open the verifier first. */
export async function disableLock(pin: string): Promise<void> {
  if (!settings) throw new Error(t("security.error.settingsNotLoaded"));
  if (settings.localEncryption) throw new Error(t("security.error.disableEncryptionFirst"));
  if (!Wealth.securityVerify(pin, settings.salt, settings.verifier)) {
    throw new Error(t("security.error.pinWrong"));
  }
  settings = { ...settings, lockEnabled: false, failedAttempts: 0, lockedUntil: 0 };
  await persist();
  locked.set(false);
  amountsMasked.set(false);
}

export interface UnlockResult {
  ok: boolean;
  message?: string;
}

/** Opens the lock screen with a PIN. Wrong PINs earn a growing delay. */
export async function unlock(pin: string): Promise<UnlockResult> {
  if (wiped) return { ok: false, message: t("security.error.wiped") };
  if (!settings?.lockEnabled && !settings?.localEncryption) {
    locked.set(false);
    return { ok: true };
  }
  if (!validPin(pin)) return { ok: false, message: t("security.error.pinInvalid") };
  const now = Date.now();
  if (settings.lockedUntil > now) {
    return { ok: false, message: delayMessage(settings.lockedUntil) };
  }
  try {
    dataKey = Wealth.securityUnwrapKey(pin, settings.salt, settings.wrappedKey);
  } catch {
    settings.failedAttempts += 1;
    if (settings.eraseAfterFailures && settings.failedAttempts >= ERASE_AFTER_FAILURES) {
      await eraseEverything();
      return { ok: false, message: t("security.error.erased") };
    }
    settings.lockedUntil = now + failureDelay(settings.failedAttempts);
    await persist();
    securityError.set(
      settings.lockedUntil > now ? delayMessage(settings.lockedUntil) : t("security.error.pinWrongRetry"),
    );
    return { ok: false, message: securityError() ?? t("security.error.pinWrong") };
  }
  settings.failedAttempts = 0;
  settings.lockedUntil = 0;
  await persist();
  locked.set(false);
  amountsMasked.set(settings.maskAmounts);
  securityError.set(null);
  lastActive = Date.now();
  return { ok: true };
}

/** Hides the amounts again and, with a lock, clears the in-memory data key. */
export function lockNow(): void {
  if (!settings?.lockEnabled && !settings?.localEncryption) return;
  amountsMasked.set(true);
  dataKey = null;
  locked.set(true);
}

/** Leaving the app masks amounts immediately; a timeout may also lock it. */
export function enteredBackground(): void {
  backgroundedAt = Date.now();
  if (settings?.lockEnabled) amountsMasked.set(true);
  if (settings?.lockEnabled && settings.autoLock === "immediate") lockNow();
}

/** Returning from the background enforces the auto-lock timeout. */
export function enteredForeground(): void {
  const now = Date.now();
  const timeout = settings ? AUTO_LOCK_MS[settings.autoLock] : 0;
  if (
    settings?.lockEnabled &&
    (settings.autoLock === "immediate" || (backgroundedAt > 0 && now - backgroundedAt >= timeout))
  ) {
    lockNow();
  }
  backgroundedAt = 0;
  lastActive = now;
}

/** Long idleness in the foreground locks too. The shell calls this each minute. */
export function checkIdle(): void {
  if (!settings?.lockEnabled || settings.autoLock === "immediate") return;
  if (Date.now() - lastActive >= AUTO_LOCK_MS[settings.autoLock]) lockNow();
}

/** A user interaction that keeps the current session alive. */
export function touch(): void {
  lastActive = Date.now();
}

/** The transient "show amounts" affordance. It does not change the setting. */
export function revealAmounts(): void {
  amountsMasked.set(false);
  touch();
}

export function hideAmounts(): void {
  amountsMasked.set(true);
}

/** The persisted default masking preference. */
export async function setMaskAmounts(mask: boolean): Promise<void> {
  if (!settings) return;
  settings = { ...settings, maskAmounts: mask };
  await persist();
  amountsMasked.set(mask);
}

export async function setAutoLock(value: AutoLock): Promise<void> {
  if (!settings) return;
  settings = { ...settings, autoLock: value };
  await persist();
  lastActive = Date.now();
}

export async function setEraseAfterFailures(value: boolean): Promise<void> {
  if (!settings) return;
  settings = { ...settings, eraseAfterFailures: value };
  await persist();
}

/** Replaces the PIN without rewriting locally encrypted data. */
export async function changePin(current: string, next: string): Promise<void> {
  if (!settings) throw new Error(t("security.error.settingsNotLoaded"));
  if (!validPin(next)) throw new Error(t("security.error.newPinInvalid"));
  if (!Wealth.securityVerify(current, settings.salt, settings.verifier)) {
    throw new Error(t("security.error.currentPinWrong"));
  }
  if (!dataKey) dataKey = Wealth.securityUnwrapKey(current, settings.salt, settings.wrappedKey);
  const setup: PinSetup = Wealth.securitySetup(next);
  const wrappedKey = settings.localEncryption
    ? Wealth.securityWrapKey(dataKey, next, setup.salt)
    : setup.wrappedKey;
  settings = { ...settings, salt: setup.salt, verifier: setup.verifier, wrappedKey };
  await persist();
  if (!settings.localEncryption) {
    dataKey = Wealth.securityUnwrapKey(next, setup.salt, setup.wrappedKey);
  }
}

/** Verifies the PIN without changing the lock state (for sensitive actions). */
export function verifyPin(pin: string): boolean {
  if (!settings) return false;
  return Wealth.securityVerify(pin, settings.salt, settings.verifier);
}

/** Seals the current plaintext data values with the unlocked local key. */
export async function enableLocalEncryption(): Promise<void> {
  if (!settings) throw new Error(t("security.error.settingsNotLoaded"));
  if (!dataKey) throw new Error(t("security.error.unlockFirst"));
  for (const key of await Storage.keys()) {
    if (!isDataKey(key)) continue;
    const raw = await Storage.getItem(key);
    if (raw === null || raw.startsWith(LOCK_ENVELOPE)) continue;
    await Storage.setItem(key, Wealth.securitySeal(dataKey, raw));
  }
  settings = { ...settings, localEncryption: true };
  await persist();
  // Every later write is sealed already; this seals the files from before.
  await rewriteLedgerFiles();
}

/** Decrypts everything back to plaintext. The PIN confirms the action. */
export async function disableLocalEncryption(pin: string): Promise<void> {
  if (!settings) throw new Error(t("security.error.settingsNotLoaded"));
  if (!verifyPin(pin)) throw new Error(t("security.error.pinWrong"));
  if (!dataKey) dataKey = Wealth.securityUnwrapKey(pin, settings.salt, settings.wrappedKey);
  for (const key of await Storage.keys()) {
    if (!isDataKey(key)) continue;
    const raw = await Storage.getItem(key);
    if (raw === null || !raw.startsWith(LOCK_ENVELOPE)) continue;
    const value = Wealth.securityOpen(dataKey, raw);
    if (isSecretKey(key) && !value.startsWith(DEVICE_ENVELOPE)) await Storage.removeItem(key);
    else await Storage.setItem(key, value);
  }
  // The files are opened first: a stop in between leaves some that read anyway.
  await rewriteLedgerFiles(() => {
    if (settings) settings = { ...settings, localEncryption: false };
  });
  await persist();
}

async function eraseEverything(): Promise<void> {
  await removeLedgerFiles().catch(() => undefined);
  for (const key of await Storage.keys()) {
    if (key === SETTINGS_KEY || key.startsWith(DATA_PREFIX)) {
      await Storage.removeItem(key).catch(() => undefined);
    }
  }
  settings = defaults();
  dataKey = null;
  wiped = true;
  apply(settings);
  locked.set(true);
  amountsMasked.set(true);
}

/**
 * Deletes every local data key and security setting after the Rust profile
 * itself was destroyed. The caller saves the freshly seeded ledger afterwards,
 * so this install comes back with a new recovery code and no old ciphertext.
 */
export async function resetLocalSecurity(): Promise<void> {
  await removeLedgerFiles();
  for (const key of await Storage.keys()) {
    if (key.startsWith(DATA_PREFIX) || key.startsWith("risk-lab:")) {
      await Storage.removeItem(key).catch(() => undefined);
    }
  }
  settings = defaults();
  dataKey = null;
  wiped = false;
  startPromise = Promise.resolve();
  apply(settings);
  amountsMasked.set(false);
  locked.set(false);
  securityError.set(null);
  securityReady.set(true);
}

/** Opens a raw Storage value: an `l1` envelope when local encryption is on. */
export function decodeValue(raw: string): string {
  if (!settings?.localEncryption || !raw.startsWith(LOCK_ENVELOPE)) return raw;
  if (!dataKey) throw new Error(t("security.error.dataLocked"));
  return Wealth.securityOpen(dataKey, raw);
}

/** A Storage read that transparently opens locally encrypted values. */
export async function secureGet(key: string): Promise<string | null> {
  const raw = await Storage.getItem(key);
  return raw === null ? null : decodeValue(raw);
}

/** A Storage write that seals the value when local encryption is on. */
export async function secureSet(key: string, value: string): Promise<void> {
  if (!settings?.localEncryption) {
    if (isSecretKey(key) && !value.startsWith(DEVICE_ENVELOPE)) {
      throw new Error(t("broker.remember.requiresEncryption"));
    }
    await Storage.setItem(key, value);
    return;
  }
  // Never fall back to plaintext while encryption is on: a locked session has
  // no key and must fail instead of leaving a readable copy behind.
  if (!dataKey) throw new Error(t("security.error.dataLocked"));
  await Storage.setItem(key, Wealth.securitySeal(dataKey, value));
}

/** Whether keys to other services can be kept: never as plain text. */
export const keepsSecrets = () => deviceKey || localEncryption();

/** Keeps a key to another service, sealed by the system's key and, when it is
 * on, by local encryption. */
export async function secretSet(key: string, value: string): Promise<void> {
  await secureSet(key, deviceKey ? await Wealth.deviceSeal(value) : value);
}

/** What `secretSet` kept. `null` also when it cannot be opened, as after moving
 * the data to another device: the user enters it again. */
export async function secretGet(key: string): Promise<string | null> {
  const value = await secureGet(key);
  if (value === null || !value.startsWith(DEVICE_ENVELOPE)) return localEncryption() ? value : null;
  try {
    return await Wealth.deviceOpen(value);
  } catch (reason) {
    console.warn(String(reason));
    return null;
  }
}

// The ledger files' reads and writes run one after another, so rewriting them
// for local encryption never puts back one that a save just removed.
let ledgerFiles: Promise<unknown> = Promise.resolve();
/** Runs `act` alone on the ledger files; the functions below are for it. */
export function withLedgerFiles<T>(act: () => Promise<T>): Promise<T> {
  const next = ledgerFiles.then(act);
  ledgerFiles = next.catch(() => undefined);
  return next;
}

export function listLedgerFiles(): Promise<string[]> {
  return listDataFiles(LEDGER_FOLDER);
}

/** A file that is sealed with local encryption, opened, or `null` when it is gone. */
async function readSealable(path: string): Promise<Uint8Array | null> {
  const raw = await readDataFile(path);
  // The file says itself whether it is sealed, whatever the settings say.
  if (raw === null || !Wealth.securityIsSealed(raw)) return raw;
  if (!dataKey) throw new Error(t("security.error.dataLocked"));
  return Wealth.securityOpenBytes(dataKey, raw);
}

/** Writes a file, sealed when local encryption is on. */
async function writeSealable(path: string, bytes: Uint8Array): Promise<void> {
  if (settings?.localEncryption) {
    if (!dataKey) throw new Error(t("security.error.dataLocked"));
    bytes = Wealth.securitySealBytes(dataKey, bytes);
  }
  await writeDataFile(path, bytes);
}

export const readLedgerFile = (name: string) => readSealable(`${LEDGER_FOLDER}/${name}`);
export const writeLedgerFile = (name: string, bytes: Uint8Array) => writeSealable(`${LEDGER_FOLDER}/${name}`, bytes);

export function removeLedgerFile(name: string): Promise<void> {
  return removeDataFile(`${LEDGER_FOLDER}/${name}`);
}

export const listCapturedPictures = () => listDataFiles(PICTURE_FOLDER);
export const readCapturedPicture = (name: string) => readSealable(`${PICTURE_FOLDER}/${name}`);
/** In line with the files' rewriting, which would else miss it. */
export const writeCapturedPicture = (name: string, bytes: Uint8Array) =>
  withLedgerFiles(() => writeSealable(`${PICTURE_FOLDER}/${name}`, bytes));
export const removeCapturedPicture = (name: string) =>
  withLedgerFiles(() => removeDataFile(`${PICTURE_FOLDER}/${name}`));

/** The paths of all files that are sealed with local encryption. */
async function sealableFiles(): Promise<string[]> {
  if (dataDir === null) return [];
  const paths: string[] = [];
  for (const folder of [LEDGER_FOLDER, PICTURE_FOLDER]) {
    for (const name of await listDataFiles(folder)) paths.push(`${folder}/${name}`);
  }
  return paths;
}

/** Writes the files again as `localEncryption` asks, after `change` set it. */
function rewriteLedgerFiles(change: () => void = () => {}): Promise<void> {
  return withLedgerFiles(async () => {
    const paths = await sealableFiles();
    const before = settings;
    change();
    try {
      for (const path of paths) {
        const bytes = await readSealable(path);
        if (bytes) await writeSealable(path, bytes);
      }
    } catch (reason) {
      settings = before;
      throw reason;
    }
  });
}

function removeLedgerFiles(): Promise<void> {
  return withLedgerFiles(async () => {
    for (const path of await sealableFiles()) await removeDataFile(path);
  });
}

/** Whether a Storage value is a local ciphertext envelope. */
export function isEncryptedValue(raw: string): boolean {
  return raw.startsWith(LOCK_ENVELOPE);
}
