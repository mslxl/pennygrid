// Where the app keeps its data. A development build (`nsh run`, `nsh dev`,
// `nsh test`) syncs only with other development builds. One that `nsh run` or
// `nsh dev` launched on this machine also keeps everything, Storage and files
// alike, in the app's `.dev-data/` folder instead of the system's directory.

import { appInfo, Storage as SystemStorage } from "nsh";
import type { StorageModule } from "nsh";
import { mkdir, readFile, writeFile } from "fs/promises";
import process from "process";
import { Wealth } from "wealth-native";

Wealth.setDevelopment(appInfo().development);

/** The development data folder (`app/.dev-data`), "" when the app uses the system's. */
export const devDataDir = Wealth.devDataDir();

/** The app's data folder: attachments, backups. `null` where the host has none. */
export const dataDir: string | null = devDataDir || process.dataDir;

const STORAGE_FILE = "storage.json";

/** `Storage` in the development data folder: one JSON file, written again on
 * every change. No other window's changes come to `on`. */
function folderStorage(): StorageModule {
  const saved = new TextDecoder().decode(Wealth.devRead(STORAGE_FILE));
  const entries = new Map(Object.entries(saved ? (JSON.parse(saved) as Record<string, string>) : {}));
  const save = () => Wealth.devWrite(STORAGE_FILE, new TextEncoder().encode(JSON.stringify(Object.fromEntries(entries))));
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

/** The app's key-value storage, as `nsh`'s `Storage`. */
export const Storage: StorageModule = devDataDir ? folderStorage() : SystemStorage;

/** A file under `dataDir` (`attachments/…`). */
export async function readDataFile(path: string): Promise<Uint8Array> {
  return devDataDir ? Wealth.devRead(path) : readFile(`${dataDir}/${path}`);
}

/** Writes a file under `dataDir` (`backups/…`), creating its folder. */
export async function writeDataFile(path: string, data: string | Uint8Array): Promise<void> {
  if (devDataDir) {
    Wealth.devWrite(path, typeof data === "string" ? new TextEncoder().encode(data) : data);
    return;
  }
  await mkdir(`${dataDir}/${path.slice(0, path.lastIndexOf("/"))}`, { recursive: true });
  await writeFile(`${dataDir}/${path}`, data);
}
