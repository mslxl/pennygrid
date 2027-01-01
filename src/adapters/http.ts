// Requests and numbers for the account clients: answers that cannot be read
// become errors with a message for the user.

import { t } from "nsh/i18n";
import { errorText } from "../i18n/runtime";

/** Quantities and prices are integers scaled by this. */
export const SCALE = 100_000_000;
const TIMEOUT_MS = 20_000;

export type Tone = "info" | "ok" | "warn" | "error";

/** A failure with a message for the user. */
export class BrokerError extends Error {
  tone: Tone;
  warnings: string[];
  status: number;

  constructor(message: string, options: { tone?: Tone; warnings?: string[]; status?: number } = {}) {
    super(message);
    this.tone = options.tone ?? "error";
    this.warnings = options.warnings ?? [];
    this.status = options.status ?? 0;
  }
}

export const unreadable = () => new BrokerError(t("broker.error.parse"));

/** The venue does not take the key (401) or the key may not read (403). */
export function refused(status: 401 | 403 = 401): BrokerError {
  const detail = t(status === 401 ? "broker.error.authRejected" : "broker.error.authForbidden");
  return new BrokerError(t("broker.error.permission", { detail }), { status });
}

/** An error the venue put into a readable answer. */
export const venueError = (detail: string, status = 0) =>
  new BrokerError(t("broker.error.syncFailed", { detail: detail.slice(0, 160) }), { status });

// ---------- numbers and rows ----------

/** Decimal text as a scaled integer, digit by digit: no float rounding. */
export function toScaled(text: string | undefined): number | null {
  const value = (text ?? "").trim();
  if (!/^-?\d+(\.\d+)?$/.test(value)) return null;
  const [whole, fraction = ""] = value.replace("-", "").split(".");
  const result = Number(whole) * SCALE + Number(`${fraction}00000000`.slice(0, 8));
  return value.startsWith("-") ? -result : result;
}

export function fromScaled(value: number): string {
  const digits = String(Math.abs(value)).padStart(9, "0");
  const fraction = digits.slice(-8).replace(/0+$/, "");
  return `${value < 0 ? "-" : ""}${digits.slice(0, -8)}${fraction ? `.${fraction}` : ""}`;
}

/** A balance, scaled. One that is missing or broken is an error, not zero. */
export function amountOf(value: unknown): number {
  const scaled = toScaled(typeof value === "number" ? value.toFixed(8) : typeof value === "string" ? value : undefined);
  if (scaled === null) throw unreadable();
  return scaled;
}

/** As `amountOf`, for a field the venue leaves out or blank when it is zero. */
export const amountOrZero = (value: unknown) =>
  value === undefined || value === null || value === "" ? 0 : amountOf(value);

export function brokerCsv(header: string[], rows: string[][]): string {
  if (rows.length === 0) return "";
  const cell = (text: string) => (/[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  return `${[header, ...rows].map((row) => row.map(cell).join(",")).join("\n")}\n`;
}

// ---------- network ----------

/** A GET, or a POST of `body`, that fails with a message for the user. */
export async function brokerFetch(url: string, headers: Record<string, string>, body?: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    // Or the system's HTTP cache keeps the keys and the account on disk, unencrypted.
    const request: RequestInit = { headers, cache: "no-store", signal: controller.signal };
    response = await fetch(url, body === undefined ? request : { ...request, method: "POST", body });
  } catch (reason) {
    // The status is saved as it is shown, and some venues take a token or a
    // signature in the query.
    const query = new URL(url).search;
    const detail = query === "" ? errorText(reason) : errorText(reason).replaceAll(query, "");
    throw new BrokerError(t("broker.error.network", { detail }));
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) return response;
  const status = response.status;
  if (status === 401 || status === 403) throw refused(status);
  if (status === 429) {
    const seconds = Number(response.headers.get("retry-after") ?? "0");
    throw new BrokerError(
      seconds > 0 ? t("broker.error.rateLimitedRetry", { seconds }) : t("broker.error.rateLimited"),
      { tone: "warn", warnings: [t("broker.warning.rateLimitHint")], status },
    );
  }
  const text = (await response.text()).slice(0, 160).trim();
  const detail = text ? t("broker.error.httpWithDetail", { status, detail: text }) : t("broker.error.http", { status });
  throw new BrokerError(t("broker.error.syncFailed", { detail }), { status });
}

export async function readJson<T>(response: Response): Promise<T> {
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw unreadable();
  }
  if (typeof value !== "object" || value === null) throw unreadable();
  return value as T;
}

/** A list, or an error: anything else must not pass for an empty account. */
export function listOf<T>(value: unknown): T[] {
  if (!Array.isArray(value)) throw unreadable();
  return value as T[];
}

/** The JSON of a public address. Market data has no message to show, so a
 * failure is a plain error for the engine to go on from. */
export async function publicJson<T>(url: string, body?: object): Promise<T> {
  const response = await (body === undefined
    ? fetch(url)
    : fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
  return (await response.json()) as T;
}
