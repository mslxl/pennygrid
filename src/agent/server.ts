// The local API's settings and its run loop. Rust listens on 127.0.0.1 and
// checks who calls; what is called runs here, one call after another, so two
// calls with the same idempotency key cannot both be new.

import { signal } from "nsh";
import { t } from "nsh/i18n";
import { Wealth, type AgentCall } from "wealth-native";
import { errorText } from "../i18n/runtime";
import { locked, secureGet, secureSet } from "../settings/security";
import { clearRequests, loadRequests } from "./requests";
import { INSTRUCTIONS, runTool, TOOL_DEFINITIONS, type Answer } from "./tools";

const SETTINGS_KEY = "wealth.agent";
const DEFAULT_PORT = 47821;

interface AgentSettings {
  enabled: boolean;
  port: number;
  /** Made when the API is first turned on; empty before. */
  token: string;
  /** Whether what agents write waits for the user. */
  review: boolean;
}

const defaults = (): AgentSettings => ({ enabled: false, port: DEFAULT_PORT, token: "", review: true });

export const agentSettings = signal<AgentSettings>(defaults());
export const agentReady = signal(false);
/** The port the API answers on, or null while it does not run. */
export const servedPort = signal<number | null>(null);
/** Why it does not run, or why the settings could not be kept. */
export const agentError = signal<string | null>(null);
/** The last call since the app started. `at` is in epoch milliseconds. */
export const lastCall = signal<{ client: string; at: number } | null>(null);

let starting: Promise<void> | null = null;

/** Reads the settings and serves the API when it is on. Once per run, after
 * the ledger is open and unlocked. */
export function startAgent(): Promise<void> {
  starting ??= load();
  return starting;
}

async function load(): Promise<void> {
  await loadRequests();
  try {
    const raw = await secureGet(SETTINGS_KEY);
    if (raw) {
      const stored = JSON.parse(raw) as Partial<AgentSettings>;
      // Only an explicit choice turns the review off.
      agentSettings.set({ ...defaults(), ...stored, review: stored.review !== false });
    }
  } catch (reason) {
    agentError.set(t("agent.error.loadSettings", { error: errorText(reason) }));
  }
  agentReady.set(true);
  if (agentSettings().enabled) serve();
}

/** Keeps the settings first: a choice that cannot be kept is not made. */
async function change(next: Partial<AgentSettings>): Promise<boolean> {
  const settings = { ...agentSettings(), ...next };
  try {
    await secureSet(SETTINGS_KEY, JSON.stringify(settings));
  } catch (reason) {
    agentError.set(t("agent.error.saveSettings", { error: errorText(reason) }));
    return false;
  }
  agentSettings.set(settings);
  agentError.set(null);
  return true;
}

/** Serves the API as the settings say, in place of what ran before. */
export function serve(): void {
  servedPort.set(null);
  try {
    const { port, token } = agentSettings();
    const server = Wealth.agentStart(port, token, JSON.stringify(TOOL_DEFINITIONS), INSTRUCTIONS);
    servedPort.set(server.port);
    agentError.set(null);
    void answerCalls(server.id);
  } catch (reason) {
    agentError.set(errorText(reason));
  }
}

async function answerCalls(server: number): Promise<void> {
  for (;;) {
    const call = await Wealth.agentNext(server);
    if (!call) return;
    const answer = await run(call);
    Wealth.agentAnswer(server, call.id, answer.status, JSON.stringify(answer.body));
  }
}

async function run(call: AgentCall): Promise<Answer> {
  if (locked()) {
    const message = "Pennygrid is locked. Ask the user to unlock it, then try again.";
    return { status: 423, body: { error: { code: "locked", message } } };
  }
  const client = call.client.replace(/\p{Cf}/gu, "");
  lastCall.set({ client, at: Date.now() });
  return runTool(call.tool, call.arguments, client, agentSettings().review);
}

export async function setAgentEnabled(enabled: boolean): Promise<void> {
  try {
    const token = agentSettings().token || Wealth.agentNewToken();
    if (!(await change({ enabled, token }))) return;
  } catch (reason) {
    agentError.set(errorText(reason));
    return;
  }
  if (enabled) serve();
  else {
    Wealth.agentStop();
    servedPort.set(null);
  }
}

export async function setAgentReview(review: boolean): Promise<void> {
  await change({ review });
}

export async function setAgentPort(port: number): Promise<void> {
  if ((await change({ port })) && agentSettings().enabled) serve();
}

/** Replaces the access token, so that agents with the old one are refused. */
export async function renewAgentToken(): Promise<void> {
  try {
    if ((await change({ token: Wealth.agentNewToken() })) && agentSettings().enabled) serve();
  } catch (reason) {
    agentError.set(errorText(reason));
  }
}

/** Ends the API and forgets its settings, after the local data was destroyed. */
export function resetAgent(): void {
  Wealth.agentStop();
  agentSettings.set(defaults());
  servedPort.set(null);
  agentError.set(null);
  lastCall.set(null);
  clearRequests();
}
