// What agents ask to write, and what became of it. While the review is on, a
// request waits here until the user approves it; the ledger is not touched
// before that. The list lives on this install, not in Loro.
//
// A request's command id comes from its own id, and the ledger takes each
// command once, so a request can never be recorded twice: not by two windows,
// nor after the app closed between the ledger's save and this list's.

import { signal } from "nsh";
import { t } from "nsh/i18n";
import { applyPayload, canWrite, error, save, shown } from "../data/state";
import { errorText } from "../i18n/runtime";
import { secureGet, secureSet } from "../settings/security";

const REQUESTS_KEY = "wealth.agent.requests";
export const MAX_PENDING = 200;
const MAX_DECIDED = 200;

/** The ledger commands an agent can ask for, as `applyPayload` takes them. */
export interface EntryPayload {
  type: "post_expense" | "post_income";
  account_id: string;
  category_id: string;
  amount_minor: number;
  currency: string;
  occurred_on: string;
  occurred_time: string;
  description: string;
  payee: string;
  event_id: string;
}
export interface TransferPayload {
  type: "post_transfer";
  from_account_id: string;
  to_account_id: string;
  amount_minor: number;
  currency: string;
  to_currency: string;
  to_amount_minor: number;
  fee_minor: number;
  occurred_on: string;
  occurred_time: string;
  description: string;
}
export interface UpdatePayload {
  type: "update_transaction";
  transaction_id: string;
  amount_minor?: number;
  category_id?: string;
  occurred_on?: string;
  occurred_time?: string;
  description?: string;
  payee?: string;
  event_id?: string;
}
export interface ReversePayload {
  type: "reverse_transaction";
  transaction_id: string;
  occurred_on: string;
}
export interface CategoryPayload {
  type: "create_category";
  name: string;
  kind: "expense" | "income";
  parent_id: string;
}
export type AgentPayload = EntryPayload | TransferPayload | UpdatePayload | ReversePayload | CategoryPayload;

export type RequestStatus = "pending" | "recorded" | "rejected" | "failed";

export interface AgentRequest {
  id: string;
  bookId: string;
  bookName: string;
  payload: AgentPayload;
  /** What the client calls itself, or empty. */
  client: string;
  /** Why the agent asks, in its words, or empty. */
  reason: string;
  createdAt: string;
  status: RequestStatus;
  /** When it was recorded or rejected, or empty. */
  decidedAt: string;
  /** Whether the user decided, rather than the review being off. */
  reviewed: boolean;
  /** Whether the user changed it in the record form before recording it. */
  edited: boolean;
  /** The transaction or category it made or changed, or empty. */
  resultId: string;
  /** Why the ledger refused it, or empty. */
  error: string;
  /** The client's idempotency key, or empty, and what it was sent with. */
  key: string;
  fingerprint: string;
}

/** Newest first. */
export const agentRequests = signal<AgentRequest[]>([]);
/** Why the list could not be read or kept. */
export const requestsNotice = signal<string | null>(null);

export const pendingRequests = (): AgentRequest[] => agentRequests().filter((item) => item.status === "pending");

let loading: Promise<void> | null = null;
let saving: Promise<void> = Promise.resolve();

/** Reads the list once, after the ledger is open. */
export function loadRequests(): Promise<void> {
  loading ??= readRequests();
  return loading;
}

async function readRequests(): Promise<void> {
  try {
    const raw = await secureGet(REQUESTS_KEY);
    if (raw) agentRequests.set((JSON.parse(raw) as AgentRequest[]).map(settled));
  } catch (reason) {
    requestsNotice.set(t("agent.error.loadRequests", { error: errorText(reason) }));
  }
}

function keep(next: AgentRequest[]): Promise<void> {
  let decided = 0;
  const kept = next.filter((item) => item.status === "pending" || (decided += 1) <= MAX_DECIDED);
  agentRequests.set(kept);
  saving = saving.then(async () => {
    try {
      await secureSet(REQUESTS_KEY, JSON.stringify(kept));
      requestsNotice.set(null);
    } catch (reason) {
      requestsNotice.set(t("agent.error.saveRequests", { error: errorText(reason) }));
    }
  });
  return saving;
}

function update(id: string, change: Partial<AgentRequest>): Promise<void> {
  return keep(agentRequests().map((item) => (item.id === id ? { ...item, ...change } : item)));
}

/** Forgets every request, after the local data was destroyed. */
export function clearRequests(): void {
  agentRequests.set([]);
  requestsNotice.set(null);
}

export const commandId = (request: AgentRequest): string => `cmd-${request.id}`;

/** What the ledger names the thing a request makes or changes. */
export function resultOf(request: AgentRequest): string {
  const { payload } = request;
  if (payload.type === "create_category") return `cat-user-${commandId(request)}`;
  if (payload.type === "update_transaction") return payload.transaction_id;
  return `tx-${commandId(request)}`;
}

/** A pending request whose command the ledger already has is recorded. */
function settled(request: AgentRequest): AgentRequest {
  if (request.status !== "pending" || request.bookId !== shown().bookId) return request;
  const command = shown().commands.find((item) => item.id === commandId(request));
  return command
    ? { ...request, status: "recorded", decidedAt: command.issuedAt, reviewed: true, resultId: resultOf(request), error: "" }
    : request;
}

export interface NewRequest {
  payload: AgentPayload;
  client: string;
  reason: string;
  key: string;
  fingerprint: string;
}

/** Takes in what an agent asks for in one call. With `review` it waits;
 * otherwise each is recorded right away, and one the ledger refuses fails
 * alone. */
export async function addRequests(asked: NewRequest[], review: boolean): Promise<AgentRequest[]> {
  const now = new Date();
  const stamp = `${now.getTime().toString(36)}-${Math.floor(Math.random() * 36 ** 6).toString(36)}`;
  const added = asked.map((item, index): AgentRequest => {
    const request: AgentRequest = {
      ...item,
      id: `agent-${stamp}-${index + 1}`,
      bookId: shown().bookId,
      bookName: shown().bookName,
      createdAt: now.toISOString(),
      status: "pending",
      decidedAt: "",
      reviewed: false,
      edited: false,
      resultId: "",
      error: "",
    };
    if (review) return request;
    const recorded = applyPayload(request.payload, commandId(request));
    return {
      ...request,
      status: recorded ? "recorded" : "failed",
      decidedAt: now.toISOString(),
      resultId: recorded ? resultOf(request) : "",
      error: recorded ? "" : error() ?? t("agent.error.refused"),
    };
  });
  await keep([...[...added].reverse(), ...agentRequests()]);
  if (!review) await save();
  return added;
}

/** Records a pending request. One the ledger refuses keeps waiting, with the
 * reason, so that the user can edit or reject it. */
export function approveRequest(id: string): boolean {
  const request = agentRequests().find((item) => item.id === id);
  if (!request || request.status !== "pending") return false;
  const now = settled(request);
  if (now.status === "recorded") {
    void update(id, now);
    return true;
  }
  const problem =
    request.bookId !== shown().bookId
      ? t("agent.error.otherBook", { name: request.bookName })
      : !canWrite()
        ? t("agent.error.readOnly")
        : applyPayload(request.payload, commandId(request))
          ? ""
          : error() ?? t("agent.error.refused");
  if (problem !== "") {
    void update(id, { error: problem });
    return false;
  }
  void recordedAs(id, resultOf(request));
  return true;
}

/** Closes a request the user recorded, as it was or `edited` in the record form. */
export function recordedAs(id: string, resultId: string, edited = false): Promise<void> {
  return update(id, {
    status: "recorded",
    decidedAt: new Date().toISOString(),
    reviewed: true,
    edited,
    resultId,
    error: "",
  });
}

export function rejectRequest(id: string): void {
  if (agentRequests().find((item) => item.id === id)?.status !== "pending") return;
  void update(id, { status: "rejected", decidedAt: new Date().toISOString(), reviewed: true, error: "" });
}
