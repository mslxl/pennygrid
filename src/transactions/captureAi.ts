// The user's own AI, which reads the pages the local rules could not: an
// OpenAI-compatible endpoint, set up once in Settings → Automatic capture. The
// app sends it a page's text or, for a model that sees, the screenshot itself.
// Nothing is sent until the user turned it on.

import { signal } from "nsh";
import { t } from "nsh/i18n";
import { Wealth } from "wealth-native";
import { dataDir, Storage } from "../data/storage";
import { errorText } from "../i18n/runtime";
import {
  CAPTURE_AI_KEY,
  keepsSecrets,
  listCapturedPictures,
  readCapturedPicture,
  removeCapturedPicture,
  secretGet,
  secretSet,
  secureGet,
  secureSet,
  writeCapturedPicture,
} from "../settings/security";

const AI_KEY = "wealth.capture.ai";
/** A model that thinks first, or runs on the user's own machine, takes a while. */
const TIMEOUT_MS = 120_000;

export interface CaptureAi {
  enabled: boolean;
  endpoint: string;
  model: string;
  /** Empty for a service that asks for none. Kept apart from the rest, sealed. */
  apiKey: string;
  /** The model sees: screenshots go to it as they are, without OCR. */
  image: boolean;
}

const OFF: CaptureAi = { enabled: false, endpoint: "", model: "", apiKey: "", image: false };

export const captureAi = signal<CaptureAi>(OFF);
const apiKeyKept = signal(false);
/** Whether the key outlives this run: the one saved or, without one, the next. */
export const keepsApiKey = () => (captureAi().apiKey === "" ? keepsSecrets() : apiKeyKept());

/** Where requests go: a base address such as `https://host/v1` is completed.
 * `null` when it is no web address. */
export function chatUrl(endpoint: string): string | null {
  let url: URL;
  try {
    url = new URL(endpoint.trim());
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.hostname === "") return null;
  const path = url.pathname.replace(/\/+$/, "");
  if (path.endsWith("/chat/completions")) return `${url.origin}${path}${url.search}`;
  return `${url.origin}${path === "" ? "/v1" : path}/chat/completions${url.search}`;
}

export const aiReady = () => captureAi().enabled && captureAi().model !== "" && chatUrl(captureAi().endpoint) !== null;
/** Whether screenshots go to the AI as pictures. */
export const aiSees = () => aiReady() && captureAi().image;

/** The iOS extension runs without the app: it is told whether to read a
 * screenshot's text itself, and nothing else of the settings. */
function tellExtension(): void {
  try {
    Wealth.captureWantPictures(aiSees());
  } catch (reason) {
    console.warn(String(reason));
  }
}

export async function loadCaptureAi(): Promise<void> {
  const saved = await secureGet(AI_KEY);
  if (saved) {
    const apiKey = await secretGet(CAPTURE_AI_KEY);
    captureAi.set({ ...(JSON.parse(saved) as Omit<CaptureAi, "apiKey">), apiKey: apiKey ?? "" });
    apiKeyKept.set(apiKey !== null);
  }
  tellExtension();
}

export async function saveCaptureAi(change: Partial<CaptureAi>): Promise<void> {
  const next = { ...captureAi(), ...change };
  const { apiKey, ...rest } = next;
  if (change.apiKey !== undefined) {
    const keep = apiKey !== "" && keepsSecrets();
    if (keep) await secretSet(CAPTURE_AI_KEY, apiKey);
    else await Storage.removeItem(CAPTURE_AI_KEY);
    apiKeyKept.set(keep);
  }
  await secureSet(AI_KEY, JSON.stringify(rest));
  captureAi.set(next);
  tellExtension();
}

export function resetCaptureAi(): void {
  captureAi.set(OFF);
  apiKeyKept.set(false);
  pictures.clear();
  tellExtension();
}

// ---------- screenshots ----------

/** The screenshots that wait, by name. They are on disk too, where there is
 * one, for a try after a restart. */
const pictures = new Map<string, Uint8Array>();

/** Keeps a screenshot until it is read or ignored, and returns its name. It
 * does not wait for the disk: the caller queues the name at once, before
 * `keepOnlyPictures` could take it for a leftover. */
export function keepPicture(bytes: Uint8Array): string {
  const name = Wealth.captureImageName(bytes);
  pictures.set(name, bytes);
  if (dataDir !== null) void writeCapturedPicture(name, bytes).catch((reason) => console.warn(String(reason)));
  return name;
}

async function picture(name: string): Promise<Uint8Array> {
  const bytes = pictures.get(name) ?? (dataDir === null ? null : await readCapturedPicture(name));
  if (!bytes) throw new Error(t("capture.ai.pictureGone"));
  return bytes;
}

/** Deletes every screenshot but these. */
export async function keepOnlyPictures(names: string[]): Promise<void> {
  for (const name of [...pictures.keys()]) if (!names.includes(name)) pictures.delete(name);
  if (dataDir === null) return;
  for (const name of await listCapturedPictures()) if (!names.includes(name)) await removeCapturedPicture(name);
}

// ---------- the request ----------

/** The JSON object in what the model wrote: it may think aloud first, or wrap
 * the answer in a sentence or a code fence. */
function jsonIn(content: string): string {
  const answer = content.replace(/<think>[\s\S]*?<\/think>/g, "");
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error(t("capture.ai.noJson"));
  return answer.slice(start, end + 1);
}

/** Asks the AI about a page, given its `image` when it is a screenshot, and
 * returns the JSON it answers with, still to be checked. */
export async function askAi(snapshot: string, image: string): Promise<string> {
  const { endpoint, model, apiKey } = captureAi();
  const url = chatUrl(endpoint);
  if (!aiReady() || url === null) throw new Error(t("capture.ai.notSetUp"));
  const request = Wealth.captureCloudRequest(snapshot);
  const content = image === ""
    ? request.payloadJson
    : [
        { type: "text", text: request.payloadJson },
        { type: "image_url", image_url: { url: Wealth.captureImageUrl(await picture(image)) } },
      ];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let status: number;
  let text: string;
  try {
    const response = await fetch(url, {
      method: "POST",
      // Or the system's HTTP cache keeps the screenshot and the key on disk, unencrypted.
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...(apiKey === "" ? {} : { Authorization: `Bearer ${apiKey}` }) },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: request.systemPrompt },
          { role: "user", content },
        ],
      }),
      signal: controller.signal,
    });
    status = response.status;
    text = await response.text();
  } catch (reason) {
    if (controller.signal.aborted) throw new Error(t("capture.ai.timeout"));
    throw new Error(t("capture.ai.unreachable", { error: errorText(reason) }));
  } finally {
    clearTimeout(timer);
  }
  if (status === 401 || status === 403) throw new Error(t("capture.ai.refused", { status }));
  if (status < 200 || status >= 300) {
    throw new Error(t("capture.ai.http", { status, detail: text.slice(0, 160).trim() }));
  }
  let answer: unknown;
  try {
    answer = (JSON.parse(text) as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
  } catch {
    // Reported below: a web page, for one, when the address is wrong.
  }
  if (typeof answer !== "string") throw new Error(t("capture.ai.notCompatible"));
  return jsonIn(answer);
}
