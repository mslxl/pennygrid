// Where the app keeps its data. A development build (`nsh run`, `nsh dev`,
// `nsh test`) syncs only with other development builds. One that `nsh run` or
// `nsh dev` launched on this machine also keeps everything, Storage and files
// alike, in the app's `.dev-data/` folder instead of the system's directory.
// A run started with `--empty` or `--demo` has data of its own (`dev/profile.ts`).

import { appInfo, Storage as SystemStorage } from "nsh";
import type { StorageModule } from "nsh";
import { mkdir, readdir, readFile, unlink, writeFile } from "fs/promises";
import process from "process";
import { Wealth } from "wealth-native";
import { devProfile, devProfileFresh } from "../dev/profile";

Wealth.setDevelopment(appInfo().development);

/** The development data folder (`.dev-data`), "" when the app uses the system's. */
export const devDataDir = Wealth.devDataDir();

/** The app's data folder: the ledger, attachments, backups. `null` where the
 * host has none (headless tests). */
export const dataDir: string | null =
  devDataDir || (process.dataDir && devProfile ? `${process.dataDir}/dev-${devProfile}` : process.dataDir);

// Attachments go to and come from the other devices on native threads.
Wealth.setDataDir(dataDir ?? "");

const STORAGE_FILE = "storage.json";

/** `Storage` in the development data folder: one JSON file, written again on
 * every change. No other window's changes come to `on`. */
function folderStorage(): StorageModule {
  const saved = new TextDecoder().decode(Wealth.fileRead(devDataDir, STORAGE_FILE) ?? new Uint8Array());
  const entries = new Map(Object.entries(saved ? (JSON.parse(saved) as Record<string, string>) : {}));
  const save = () => Wealth.fileWrite(devDataDir, STORAGE_FILE, new TextEncoder().encode(JSON.stringify(Object.fromEntries(entries))));
  return {
    getItem: async (key) => entries.get(key) ?? null,
    setItem: async (key, value) => {
      entries.set(key, value);
      save();
    },
    removeItem: async (key) => {
      entries.delete(key);
      save();
    },
    keys: async () => [...entries.keys()],
    clear: async () => {
      entries.clear();
      save();
    },
    on: () => () => {},
  };
}

/** The system's `Storage` under a prefix: a development profile where the app
 * has no `.dev-data/` (phones, the web), emptied first on a new launch. */
function profileStorage(prefix: string, fresh: boolean): StorageModule {
  const ownKeys = async () => (await SystemStorage.keys()).filter((key) => key.startsWith(prefix));
  const clear = async () => {
    for (const key of await ownKeys()) await SystemStorage.removeItem(key);
  };
  const ready = fresh ? clear() : Promise.resolve();
  return {
    getItem: async (key) => {
      await ready;
      return SystemStorage.getItem(prefix + key);
    },
    setItem: async (key, value) => {
      await ready;
      await SystemStorage.setItem(prefix + key, value);
    },
    removeItem: async (key) => {
      await ready;
      await SystemStorage.removeItem(prefix + key);
    },
    keys: async () => {
      await ready;
      return (await ownKeys()).map((key) => key.slice(prefix.length));
    },
    clear: async () => {
      await ready;
      await clear();
    },
    on: () => () => {},
  };
}

const WIDGET_KEY = "wealth.widget.";

/** `Storage` on iOS and macOS, where the system's widgets learn of a change
 * only from the app. Sitting under every write, it also covers sealing the
 * values again and erasing them. */
function widgetStorage(inner: StorageModule): StorageModule {
  const publish = async () => {
    const keys = (await inner.keys()).filter((key) => key.startsWith(WIDGET_KEY));
    const values = await Promise.all(keys.map(async (key) => [key, await inner.getItem(key)] as const));
    try {
      Wealth.widgetPublish(JSON.stringify(Object.fromEntries(values.filter(([, value]) => value !== null))));
    } catch (reason) {
      // Widgets are a copy: the app's own save has succeeded.
      console.warn(String(reason));
    }
  };
  return {
    getItem: (key) => inner.getItem(key),
    setItem: async (key, value) => {
      await inner.setItem(key, value);
      if (key.startsWith(WIDGET_KEY)) await publish();
    },
    removeItem: async (key) => {
      await inner.removeItem(key);
      if (key.startsWith(WIDGET_KEY)) await publish();
    },
    keys: () => inner.keys(),
    clear: async () => {
      await inner.clear();
      await publish();
    },
    on: (...args: Parameters<StorageModule["on"]>) => inner.on(...args),
  };
}

const hasWidgetKit = process.platform === "ios" || process.platform === "macos";

/** The app's key-value storage, as `nsh`'s `Storage`. */
export const Storage: StorageModule = devDataDir
  ? folderStorage()
  : devProfile
    ? profileStorage(`dev-${devProfile}:`, devProfileFresh)
    : hasWidgetKit
      ? widgetStorage(SystemStorage)
      : SystemStorage;

// Rust reads and writes the files where the host has a file system: whole and
// of any size. On the web they are nsh's, in the browser's private file system.
const nativeFiles = Wealth.hasFiles();

/** A file under `dataDir` (`attachments/…`), `null` when it does not exist. */
export async function readDataFile(path: string): Promise<Uint8Array | null> {
  if (nativeFiles) return Wealth.fileRead(dataDir ?? "", path);
  try {
    return await readFile(`${dataDir}/${path}`);
  } catch (reason) {
    if ((reason as { code?: string }).code === "ENOENT") return null;
    throw reason;
  }
}

/** Replaces a file under `dataDir` (`backups/…`), creating its folder. */
export async function writeDataFile(path: string, data: string | Uint8Array): Promise<void> {
  if (nativeFiles) {
    Wealth.fileWrite(dataDir ?? "", path, typeof data === "string" ? new TextEncoder().encode(data) : data);
    return;
  }
  const file = `${dataDir}/${path}`;
  await mkdir(file.slice(0, file.lastIndexOf("/")), { recursive: true });
  await writeFile(file, data);
}

/** The names of the files in a folder under `dataDir`; none when there is no such folder. */
export async function listDataFiles(folder: string): Promise<string[]> {
  if (nativeFiles) return Wealth.fileList(dataDir ?? "", folder);
  try {
    return await readdir(`${dataDir}/${folder}`);
  } catch (reason) {
    if ((reason as { code?: string }).code === "ENOENT") return [];
    throw reason;
  }
}

/** Deletes a file under `dataDir`, if it exists. */
export async function removeDataFile(path: string): Promise<void> {
  if (nativeFiles) {
    Wealth.fileRemove(dataDir ?? "", path);
    return;
  }
  try {
    await unlink(`${dataDir}/${path}`);
  } catch (reason) {
    if ((reason as { code?: string }).code !== "ENOENT") throw reason;
  }
}

/** Resolves once the data folder may be read. A development profile outside
 * `.dev-data/` first loses what an earlier launch left there. */
export const dataReady: Promise<void> = dataDir && !devDataDir && devProfileFresh ? emptyDataDir() : Promise.resolve();

async function emptyDataDir(): Promise<void> {
  for (const folder of ["ledger", "attachments", "backups", "captures"]) {
    for (const file of await listDataFiles(folder)) await removeDataFile(`${folder}/${file}`);
  }
}
