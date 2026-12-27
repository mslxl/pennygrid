// The agents' part of the review page: what they asked to write, as rows like
// the ledger's, each with everything it would put there, and what became of the
// earlier ones.

import { locale, signal, Text, token, View } from "nsh";
import type { JSX } from "nsh";
import { t } from "nsh/i18n";
import type { Transaction } from "wealth-native";
import { accountLabel, NO_ACCOUNT } from "../accounts/noAccount";
import { CURRENCIES, decimalText, money, shown, switchBook } from "../data/state";
import { amountsMasked, revealAmounts } from "../settings/security";
import { recordOpen } from "../shell/links";
import { prefillRecord, readPageId } from "../transactions/record";
import { eventName } from "../transactions/search";
import { CategoryBadge, categoryById, categoryPath } from "../ui/pickers";
import { Icon, IconBadge } from "../ui/icons";
import { DetailLines, GroupLine, joined, narrow, Quiet, ReviewRow, roomy, RowNote } from "../ui/reviewRow";
import { Action, SectionTitle } from "../ui/ui";
import {
  agentRequests,
  approveRequest,
  commandId,
  pendingRequests,
  recordedAs,
  rejectRequest,
  requestsNotice,
  resultOf,
  type AgentRequest,
} from "./requests";
import { agentSettings } from "./server";

const RECENT = 6;

const allRecent = signal(false);

/** Whether it is open in the record form. */
const isEditing = (request: AgentRequest) => recordOpen() && readPageId() === request.id;
const here = (request: AgentRequest) => request.bookId === shown().bookId;

// ---------- a request in words ----------

function scaleOf(currency: string): number {
  return (shown().currencies.find((item) => item.code === currency) ?? CURRENCIES.find((item) => item.code === currency))?.scale ?? 2;
}

const amountText = (minor: number, currency: string) => money(minor, scaleOf(currency), currency);

function accountName(id: string): string {
  if (id === NO_ACCOUNT) return accountLabel(id, "");
  return shown().accounts.find((account) => account.id === id)?.name ?? t("agent.review.unknown");
}

const categoryName = (id: string) => categoryPath(id, t("agent.review.unknown"));
const dayText = (date: string, time: string) => (time ? `${date} ${time}` : date);

/** The transaction a request changes or reverses. */
function target(request: AgentRequest): Transaction | undefined {
  const { payload } = request;
  return "transaction_id" in payload ? shown().transactions.find((item) => item.id === payload.transaction_id) : undefined;
}

function transactionTitle(transaction: Transaction): string {
  if (transaction.primitive === "transfer") {
    return `${accountLabel(transaction.accountId, transaction.accountName)} → ${accountLabel(transaction.toAccountId, transaction.toAccountName)}`;
  }
  return transaction.payee || transaction.description || categoryPath(transaction.categoryId, transaction.categoryName);
}

function title(request: AgentRequest): string {
  const { payload } = request;
  switch (payload.type) {
    case "post_expense":
    case "post_income":
      return payload.payee || payload.description || (here(request) ? categoryName(payload.category_id) : request.bookName);
    case "post_transfer":
      return here(request) ? `${accountName(payload.from_account_id)} → ${accountName(payload.to_account_id)}` : request.bookName;
    case "create_category":
      return payload.name;
    default: {
      const transaction = target(request);
      return transaction ? transactionTitle(transaction) : t("agent.review.gone");
    }
  }
}

/** The amount a request is about, or empty for one without. */
function amount(request: AgentRequest): string {
  const { payload } = request;
  switch (payload.type) {
    case "post_expense":
      return `-${amountText(payload.amount_minor, payload.currency)}`;
    case "post_income":
      return `+${amountText(payload.amount_minor, payload.currency)}`;
    case "post_transfer":
      return amountText(payload.amount_minor, payload.currency);
    case "create_category":
      return "";
    default: {
      const transaction = target(request);
      if (transaction && payload.type === "update_transaction" && payload.amount_minor !== undefined) {
        return money(payload.amount_minor, transaction.scale, transaction.currency);
      }
      return transaction ? money(transaction.amountMinor, transaction.scale, transaction.currency) : "";
    }
  }
}

/** What was recorded, when the user changed it first. */
function recordedAmount(request: AgentRequest): string {
  const entry = request.edited ? shown().transactions.find((item) => item.id === request.resultId) : undefined;
  if (!entry) return amount(request);
  const sign = entry.primitive === "expense" ? "-" : entry.primitive === "income" ? "+" : "";
  return `${sign}${money(entry.amountMinor, entry.scale, entry.currency)}`;
}

/** The amount the ledger has now, when a request changes it. */
function amountBefore(request: AgentRequest): string {
  const { payload } = request;
  const now = payload.type === "update_transaction" && payload.amount_minor !== undefined ? target(request) : undefined;
  return now ? money(now.amountMinor, now.scale, now.currency) : "";
}

const labelled = (label: string, value: string) => `${t(`agent.fact.${label}`)} ${value}`;

/** Under a request's title: what it does, and what the title leaves out. */
function subtitle(request: AgentRequest): string {
  const { payload } = request;
  const action = t(`agent.action.${payload.type}`);
  if (!here(request)) return action;
  switch (payload.type) {
    case "post_expense":
    case "post_income":
      return joined([action, payload.payee ? payload.description : "", payload.event_id ? eventName(payload.event_id) : ""]);
    case "post_transfer":
      return joined([action, payload.description]);
    case "create_category":
      return action;
    default: {
      const transaction = target(request);
      if (!transaction) return action;
      const note = transaction.description === transactionTitle(transaction) ? "" : transaction.description;
      return joined([action, note]);
    }
  }
}

/** Where a request's money goes and when, a line each. */
function places(request: AgentRequest): string[] {
  const { payload } = request;
  if (!here(request)) return [];
  switch (payload.type) {
    case "post_expense":
    case "post_income":
      return [
        joined([categoryName(payload.category_id), accountName(payload.account_id)]),
        dayText(payload.occurred_on, payload.occurred_time),
      ];
    case "post_transfer":
      return [
        dayText(payload.occurred_on, payload.occurred_time),
        joined([
          payload.to_currency === payload.currency ? "" : labelled("received", amountText(payload.to_amount_minor, payload.to_currency)),
          payload.fee_minor > 0 ? labelled("fee", amountText(payload.fee_minor, payload.currency)) : "",
        ]),
      ].filter(Boolean);
    case "create_category":
      return [joined([t(`agent.kind.${payload.kind}`), payload.parent_id ? labelled("parent", categoryName(payload.parent_id)) : ""])];
    default: {
      const now = target(request);
      if (!now) return [];
      return [
        joined([
          now.categoryId ? categoryPath(now.categoryId, now.categoryName) : "",
          now.primitive === "transfer" ? "" : accountLabel(now.accountId, now.accountName),
        ]),
        dayText(now.occurredOn, now.occurredTime),
      ].filter(Boolean);
    }
  }
}

interface Change {
  label: string;
  before: string;
  after: string;
}

const NONE = "—";

/** What a request changes in an entry, besides its amount. */
function changes(request: AgentRequest): Change[] {
  const { payload } = request;
  const now = payload.type === "update_transaction" ? target(request) : undefined;
  if (payload.type !== "update_transaction" || !now) return [];
  const list: Change[] = [];
  const changed = (label: string, before: string, after: string) =>
    list.push({ label: t(`agent.fact.${label}`), before: before || NONE, after: after || NONE });
  if (payload.category_id !== undefined) {
    changed("category", categoryPath(now.categoryId, now.categoryName), categoryName(payload.category_id));
  }
  if (payload.occurred_on !== undefined || payload.occurred_time !== undefined) {
    changed(
      "date",
      dayText(now.occurredOn, now.occurredTime),
      dayText(payload.occurred_on ?? now.occurredOn, payload.occurred_time ?? now.occurredTime),
    );
  }
  if (payload.payee !== undefined) changed("payee", now.payee, payload.payee);
  if (payload.description !== undefined) changed("description", now.description, payload.description);
  if (payload.event_id !== undefined) {
    changed("event", now.eventId ? eventName(now.eventId) : "", payload.event_id ? eventName(payload.event_id) : "");
  }
  return list;
}

/** An entry in the ledger with the same day, amount and account. */
function lookalike(request: AgentRequest): Transaction | undefined {
  const { payload } = request;
  if (!("amount_minor" in payload) || payload.type === "update_transaction") return undefined;
  const primitive = payload.type.slice("post_".length);
  const accountId = payload.type === "post_transfer" ? payload.from_account_id : payload.account_id;
  return shown().transactions.find(
    (item) =>
      item.primitive === primitive &&
      item.occurredOn === payload.occurred_on &&
      item.amountMinor === payload.amount_minor &&
      item.currency === payload.currency &&
      item.accountId === accountId &&
      !item.reversedBy &&
      !item.reverses,
  );
}

function momentText(iso: string): string {
  return new Intl.DateTimeFormat(locale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

const clientName = (request: AgentRequest) => request.client || t("agent.review.someAgent");

// ---------- the user's decisions ----------

/** Opens an entry in the record form; saving it there closes the request. */
function edit(request: AgentRequest): void {
  const { payload } = request;
  const common = {
    id: request.id,
    currency: "",
    categoryId: "",
    day: "",
    payee: "",
    warnings: [t("agent.review.editing", { client: clientName(request) })],
    commandId: commandId(request),
    onRecorded: () => void recordedAs(request.id, resultOf(request), true),
  };
  if (payload.type === "post_expense" || payload.type === "post_income") {
    prefillRecord({
      kind: payload.type === "post_expense" ? "expense" : "income",
      accountId: payload.account_id,
      amount: decimalText(payload.amount_minor, scaleOf(payload.currency)),
      description: payload.description,
      closeAfterSave: true,
      readPage: {
        ...common,
        currency: payload.currency,
        categoryId: payload.category_id,
        day: dayText(payload.occurred_on, payload.occurred_time),
        payee: payload.payee,
        eventId: payload.event_id,
      },
    });
  } else if (payload.type === "post_transfer") {
    prefillRecord({
      kind: "transfer",
      accountId: payload.from_account_id,
      toAccountId: payload.to_account_id,
      amount: decimalText(payload.amount_minor, scaleOf(payload.currency)),
      description: payload.description,
      closeAfterSave: true,
      readPage: {
        ...common,
        currency: payload.currency,
        day: dayText(payload.occurred_on, payload.occurred_time),
        toCurrency: payload.to_currency,
        toAmount: payload.to_currency === payload.currency ? "" : decimalText(payload.to_amount_minor, scaleOf(payload.to_currency)),
        fee: payload.fee_minor > 0 ? decimalText(payload.fee_minor, scaleOf(payload.currency)) : "",
      },
    });
  } else return;
  recordOpen.set(true);
}

/** Those one press can approve: of this book and not open in the form. */
export const readyRequests = () => pendingRequests().filter((request) => here(request) && !isEditing(request));

/** Oldest first, as they were asked for. */
export function approveAll(): void {
  for (const request of readyRequests().reverse()) approveRequest(request.id);
}

// ---------- the views ----------

function RequestBadge(props: { request: AgentRequest }): JSX.Element {
  const { payload } = props.request;
  if (payload.type === "post_expense" || payload.type === "post_income") {
    return <CategoryBadge id={payload.category_id} name={categoryById(payload.category_id)?.name ?? ""} />;
  }
  const icon = {
    post_transfer: "fx",
    update_transaction: "edit",
    reverse_transaction: "exclude",
    create_category: "tag",
  }[payload.type];
  return <IconBadge name={icon} color={token(payload.type === "reverse_transaction" ? "destructive" : "muted-foreground")} />;
}

function amountColor(request: AgentRequest): string {
  const { type } = request.payload;
  return token(type === "post_expense" ? "down" : type === "post_income" ? "up" : "foreground");
}

function Decisions(props: { request: AgentRequest; index: number }) {
  const editable = () => ["post_expense", "post_income", "post_transfer"].includes(props.request.payload.type);
  const held = () => shown().books.some((book) => book.id === props.request.bookId);
  const reject = () => (
    <Quiet label={t("agent.review.reject")} testID={`agent-reject-${props.index}`} onPress={() => rejectRequest(props.request.id)} />
  );
  return (
    <If
      when={here(props.request)}
      else={
        <>
          {reject()}
          <If when={held()}>
            <Action
              label={t("agent.review.openBook")}
              testID={`agent-open-book-${props.index}`}
              onPress={() => void switchBook(props.request.bookId)}
            />
          </If>
        </>
      }
    >
      <If
        when={isEditing(props.request)}
        else={
          <>
            {/* Beside the amounts its place is kept, so that they line up. */}
            <If when={!narrow() || (editable() && !amountsMasked())}>
              <Quiet
                label={t("agent.review.edit")}
                testID={`agent-edit-${props.index}`}
                hidden={!editable() || amountsMasked()}
                onPress={() => edit(props.request)}
              />
            </If>
            {reject()}
            <If
              when={amountsMasked()}
              else={
                <Action
                  label={t("agent.review.approve")}
                  testID={`agent-approve-${props.index}`}
                  onPress={() => void approveRequest(props.request.id)}
                />
              }
            >
              <Action label={t("agent.review.reveal")} testID={`agent-reveal-${props.index}`} onPress={revealAmounts} />
            </If>
          </>
        }
      >
        <Text class="min-w-0 shrink text-xs text-muted-foreground">{t("agent.review.inForm")}</Text>
      </If>
    </If>
  );
}

function ChangeLine(props: { change: Change }) {
  return (
    <View class="flex-row flex-wrap items-center gap-x-1.5">
      <Text class="text-xs text-muted-foreground">{props.change.label}</Text>
      <Text class="max-w-full text-xs text-muted-foreground line-through">{props.change.before}</Text>
      <Text class="text-xs text-muted-foreground">→</Text>
      <Text class="max-w-full text-xs font-medium text-foreground">{props.change.after}</Text>
    </View>
  );
}

function RequestRow(props: { request: AgentRequest; index: number }) {
  const twin = () => (here(props.request) ? lookalike(props.request) : undefined);
  const elsewhere = () => {
    if (here(props.request)) return "";
    const held = shown().books.some((book) => book.id === props.request.bookId);
    return t(held ? "agent.review.otherBook" : "agent.review.bookGone", { name: props.request.bookName });
  };
  return (
    <ReviewRow
      testID={`agent-request-${props.index}`}
      badge={<RequestBadge request={props.request} />}
      title={title(props.request)}
      subtitle={subtitle(props.request)}
      details={() => (
        <If when={changes(props.request).length > 0} else={<DetailLines lines={places(props.request)} />}>
          <Each of={changes(props.request)} key={(change) => change.label}>
            {(change) => <ChangeLine change={change()} />}
          </Each>
        </If>
      )}
      amount={
        <>
          <If when={amountBefore(props.request) !== ""}>
            <Text class="text-xs text-muted-foreground line-through">{amountBefore(props.request)}</Text>
          </If>
          <Text testID={`agent-amount-${props.index}`} class="text-sm font-medium" style={{ color: amountColor(props.request) }}>
            {amount(props.request)}
          </Text>
        </>
      }
      decisions={<Decisions request={props.request} index={props.index} />}
    >
      <If when={twin()}>
        {(entry) => <RowNote alert testID={`agent-twin-${props.index}`} text={t("agent.review.twin", { title: transactionTitle(entry()) })} />}
      </If>
      <If when={elsewhere() !== ""}><RowNote text={elsewhere()} /></If>
      <If when={props.request.error !== ""}>
        <RowNote alert testID={`agent-refused-${props.index}`} text={t("agent.review.notRecorded", { error: props.request.error })} />
      </If>
    </ReviewRow>
  );
}

/** What one call asked for: its requests' ids differ in their last number. */
interface Batch {
  id: string;
  requests: AgentRequest[];
}

function batches(): Batch[] {
  const list: Batch[] = [];
  for (const request of pendingRequests()) {
    const id = request.id.replace(/-\d+$/, "");
    const last = list[list.length - 1];
    if (last?.id === id) last.requests.push(request);
    else list.push({ id, requests: [request] });
  }
  return list;
}

/** The requests that wait, newest first, under who asked, when and why. */
function Batches() {
  return (
    <View testID="agent-queue" class="gap-5">
      <Each of={batches()} key={(batch) => batch.id}>
        {(batch) => {
          const first = () => batch().requests[0];
          return (
            <View class="gap-0.5">
              <GroupLine
                left={first().reason ? t("agent.review.reason", { reason: first().reason }) : clientName(first())}
                right={joined([first().reason ? clientName(first()) : "", momentText(first().createdAt)])}
              />
              <Each of={batch().requests} key={(request) => request.id}>
                {(request) => <RequestRow request={request()} index={pendingRequests().findIndex((item) => item.id === request().id)} />}
              </Each>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

const STATUS_LOOK = {
  pending: { icon: "calendar", color: "muted-foreground" },
  recorded: { icon: "check", color: "up" },
  rejected: { icon: "close", color: "muted-foreground" },
  failed: { icon: "exclude", color: "destructive" },
} as const;

function DecidedRow(props: { request: AgentRequest }) {
  const look = () => STATUS_LOOK[props.request.status];
  const status = () => {
    const { status, reviewed, edited } = props.request;
    return t(`agent.status.${status !== "recorded" ? status : edited ? "edited" : reviewed ? "recorded" : "automatic"}`);
  };
  return (
    <View class="flex-row items-center gap-3 py-1.5">
      <View class="w-9 items-center">
        <Icon size="sm" name={look().icon} color={token(look().color)} />
      </View>
      <View class="min-w-0 flex-1" classList={{ "flex-row items-center gap-6": roomy(), "gap-0.5": !roomy() }}>
        <Text class="line-clamp-1 min-w-0 text-sm text-foreground" classList={{ "flex-1": roomy() }}>
          {joined([t(`agent.action.${props.request.payload.type}`), title(props.request)])}
        </Text>
        <View class="min-w-0" classList={{ "flex-1": roomy() }}>
          <Text class="text-xs text-muted-foreground">
            {joined([status(), clientName(props.request), momentText(props.request.decidedAt)])}
          </Text>
          <If when={props.request.error !== ""}>
            <Text class="text-xs text-destructive">{props.request.error}</Text>
          </If>
        </View>
      </View>
      <Text class="shrink-0 text-right text-sm text-muted-foreground" classList={{ "min-w-28": roomy() }}>{recordedAmount(props.request)}</Text>
    </View>
  );
}

/** What was recorded, rejected or refused, the latest decision first. */
export function RecentRequests() {
  const decided = () =>
    agentRequests()
      .filter((request) => request.status !== "pending")
      .sort((one, other) => other.decidedAt.localeCompare(one.decidedAt));
  return (
    <If when={decided().length > 0}>
      <View testID="agent-recent" class="gap-1">
        <SectionTitle right={t("agent.recent.count", { count: decided().length })}>{t("agent.recent.title")}</SectionTitle>
        <Each of={decided().slice(0, allRecent() ? undefined : RECENT)} key={(request) => request.id}>
          {(request) => <DecidedRow request={request()} />}
        </Each>
        <If when={decided().length > RECENT}>
          <View role="button" testID="agent-recent-all" onPress={() => allRecent.set(!allRecent())} class="self-start pt-1 active:opacity-70">
            <Text class="text-xs text-primary">{t(allRecent() ? "agent.recent.less" : "agent.recent.all")}</Text>
          </View>
        </If>
      </View>
    </If>
  );
}

/** What agents wait for, with what the user should know about it. */
export function AgentQueue() {
  return (
    <>
      <If when={requestsNotice() !== null}>
        <Text testID="agent-notice" class="text-sm text-destructive">{requestsNotice() ?? ""}</Text>
      </If>
      <If when={agentSettings().enabled && !agentSettings().review}>
        <Text class="text-sm text-destructive">{t("agent.reviewSwitch.off")}</Text>
      </If>
      <If when={pendingRequests().length > 0}><Batches /></If>
    </>
  );
}
