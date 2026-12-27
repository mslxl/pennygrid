// The tools agents get over the local API: their MCP definitions and what runs
// them. Arguments come from outside the app, so each is checked here before it
// reads or asks for anything; the ledger then applies its own rules. Text for
// agents is English, whatever the app's language.

import { Wealth, type Account, type Transaction } from "wealth-native";
import { accountLabel, NO_ACCOUNT, noAccount } from "../accounts/noAccount";
import { consumptionReport, customPeriod } from "../analytics/reports";
import { canWrite, CURRENCIES, decimalText, parseMinor, portfolio, shown, today } from "../data/state";
import { EMPTY_FILTER, filterTransactions } from "../transactions/search";
import { categoryLabel, categoryPath } from "../ui/pickers";
import {
  addRequests,
  agentRequests,
  loadRequests,
  MAX_PENDING,
  pendingRequests,
  type AgentPayload,
  type AgentRequest,
  type UpdatePayload,
} from "./requests";

export interface Answer {
  /** An HTTP status; 400 and up is an error to MCP clients. */
  status: number;
  body: unknown;
}

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const invalid = (message: string) => new Refusal(400, "invalid_arguments", message);

type Arguments = Record<string, unknown>;
type Schema = Record<string, unknown>;

interface Tool {
  name: string;
  title: string;
  description: string;
  writes?: boolean;
  destructive?: boolean;
  properties: Record<string, Schema>;
  required?: string[];
  run: (args: Arguments, client: string) => unknown;
}

const MAX_BATCH = 50;

const AMOUNT: Schema = {
  type: "string",
  pattern: "^\\d+(\\.\\d+)?$",
  description: 'A positive decimal string in the currency\'s main unit, such as "12.50".',
};
const DATE: Schema = { type: "string", format: "date", description: "Local calendar day, YYYY-MM-DD." };
const TIME: Schema = { type: "string", description: "Local time of day, HH:MM. Leave out when unknown." };
const REASON: Schema = {
  type: "string",
  maxLength: 300,
  description: "Why you ask for this, such as where the data came from. The user reads it when reviewing.",
};
const KEY: Schema = {
  type: "string",
  maxLength: 200,
  description:
    "A unique string for this call. Sending the same call again with the same key returns the first result instead of recording it twice.",
};

const ENTRY: Record<string, Schema> = {
  type: { type: "string", enum: ["expense", "income", "transfer"] },
  amount: AMOUNT,
  currency: { type: "string", description: "Currency code. Defaults to the account's main currency." },
  account_id: {
    type: "string",
    description:
      "The account that pays or receives; for a transfer, the source. For an expense or income, leave it out when the account is unknown.",
  },
  category_id: { type: "string", description: "Required for expense and income; its type must match." },
  to_account_id: { type: "string", description: "Transfer only: the account that receives the money." },
  to_currency: { type: "string", description: "Transfer only: the currency received. Defaults to the same currency." },
  to_amount: { ...AMOUNT, description: "Transfer only: the amount received. Required when the currencies differ." },
  fee: { ...AMOUNT, description: "Transfer only: a fee the source account pays on top, in the transfer's currency." },
  date: { ...DATE, description: "Local calendar day, YYYY-MM-DD. Defaults to today." },
  time: TIME,
  description: { type: "string", maxLength: 200, description: "A short note, in the user's language." },
  payee: { type: "string", maxLength: 80, description: "Expense and income only: who was paid, or who paid." },
  event_id: { type: "string", description: "Expense and income only: an event from get_book." },
};

// ---------- reading arguments ----------

/** An optional text argument, `""` when left out. */
function text(args: Arguments, name: string, max = 200): string {
  const value = args[name];
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw invalid(`${name} must be a string.`);
  // Line breaks and other control characters would let it pose as the app's own text.
  const clean = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim();
  if (clean.length > max) throw invalid(`${name} is longer than ${max} characters.`);
  return clean;
}

function choice<Value extends string>(args: Arguments, name: string, choices: readonly Value[]): Value | "" {
  const value = text(args, name);
  if (value !== "" && !choices.includes(value as Value)) throw invalid(`${name} must be one of: ${choices.join(", ")}.`);
  return value as Value | "";
}

/** A whole number; the JSON API's query has it as text. */
function count(args: Arguments, name: string, fallback: number, max: number): number {
  const value = args[name] ?? fallback;
  const number = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 0 || number > max) {
    throw invalid(`${name} must be a whole number from 0 to ${max}.`);
  }
  return number;
}

function day(args: Arguments, name: string): string {
  const value = text(args, name);
  if (value === "") return "";
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw invalid(`${name} must be a real date written as YYYY-MM-DD.`);
  }
  return value;
}

function time(args: Arguments): string {
  const value = text(args, "time");
  if (value !== "" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw invalid("time must be written as HH:MM.");
  return value;
}

function decimal(args: Arguments, name: string): string {
  const value = typeof args[name] === "number" ? String(args[name]) : text(args, name);
  if (value !== "" && !/^\d+(\.\d+)?$/.test(value)) throw invalid(`${name} must be a decimal such as "12.50", without a sign.`);
  return value;
}

/** An amount in minor units, or null when left out. */
function minor(args: Arguments, name: string, currency: string): number | null {
  const value = decimal(args, name);
  if (value === "") return null;
  const scale = scaleOf(currency);
  const parsed = parseMinor(value, scale);
  if (parsed === null) throw invalid(`${name} does not fit ${currency}, which has ${scale} decimal places.`);
  return parsed;
}

function scaleOf(currency: string): number {
  const known = portfolio().currencies.find((item) => item.code === currency);
  if (!known) {
    const codes = portfolio().currencies.map((item) => item.code).join(", ");
    throw invalid(`The book has no currency ${currency}. It has: ${codes}. The user can add one in Pennygrid.`);
  }
  return known.scale;
}

function accountOf(id: string, name: string): Account {
  const found = id === NO_ACCOUNT ? noAccount() : portfolio().accounts.find((account) => account.id === id);
  if (!found || found.archived) throw invalid(`${name} ${id} is not an account in use. See list_accounts.`);
  return found;
}

function currencyIn(account: Account, code: string): string {
  if (code === "") return account.primaryCurrency;
  scaleOf(code);
  if (!account.currencies.includes(code)) {
    throw invalid(`The account "${account.name}" holds ${account.currencies.join(", ")}, not ${code}.`);
  }
  return code;
}

function categoryOf(id: string, kind: string): string {
  const found = portfolio().categories.find((category) => category.id === id);
  if (!found || found.archived) throw invalid(`category_id ${id} is not a category in use. See list_categories.`);
  if (found.kind !== kind) throw invalid(`The category "${found.name}" is for ${found.kind}, not ${kind}.`);
  return id;
}

function eventOf(id: string): string {
  if (id !== "" && !portfolio().events.some((event) => event.id === id)) throw invalid(`There is no event ${id}. See get_book.`);
  return id;
}

/** Refuses names the tool does not know, so a misspelt one is not lost. */
function checkNames(args: Arguments, properties: Record<string, Schema>, where = ""): void {
  const unknown = Object.keys(args).filter((name) => !Object.hasOwn(properties, name));
  if (unknown.length > 0) {
    throw invalid(`Unknown argument${where}: ${unknown.join(", ").slice(0, 200)}. Known: ${Object.keys(properties).join(", ")}.`);
  }
}

// ---------- what agents read ----------

function transactionView(transaction: Transaction) {
  const transfer = transaction.primitive === "transfer";
  return {
    id: transaction.id,
    type: transaction.primitive,
    date: transaction.occurredOn,
    ...(transaction.occurredTime ? { time: transaction.occurredTime } : {}),
    amount: decimalText(transaction.amountMinor, transaction.scale),
    currency: transaction.currency,
    account_id: transaction.accountId,
    account: accountLabel(transaction.accountId, transaction.accountName),
    ...(transfer
      ? {
          to_account_id: transaction.toAccountId,
          to_account: accountLabel(transaction.toAccountId, transaction.toAccountName),
          to_amount: decimalText(transaction.toAmountMinor, transaction.toScale),
          to_currency: transaction.toCurrency,
        }
      : {}),
    ...(transaction.categoryId
      ? { category_id: transaction.categoryId, category: categoryPath(transaction.categoryId, transaction.categoryName) }
      : {}),
    description: transaction.description,
    ...(transaction.payee ? { payee: transaction.payee } : {}),
    ...(transaction.eventId ? { event_id: transaction.eventId } : {}),
    ...(transaction.reversedBy ? { reversed_by: transaction.reversedBy } : {}),
    ...(transaction.reverses ? { reverses: transaction.reverses } : {}),
  };
}

/** A request's command with its amounts as agents write them. */
function actionView(payload: AgentPayload) {
  const changed =
    payload.type === "update_transaction" ? portfolio().transactions.find((item) => item.id === payload.transaction_id) : undefined;
  const main = "currency" in payload ? payload.currency : changed?.currency;
  const view: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(payload) as [string, string | number][]) {
    if (typeof value === "string") {
      // In a change, an empty text removes what is there.
      if (value !== "" || payload.type === "update_transaction") view[name] = value;
      continue;
    }
    const code = name === "to_amount_minor" && "to_currency" in payload ? payload.to_currency : main;
    const scale = [...portfolio().currencies, ...CURRENCIES].find((item) => item.code === code)?.scale;
    if (scale !== undefined) view[name.replace(/_minor$/, "")] = decimalText(value, scale);
  }
  return view;
}

function requestView(request: AgentRequest) {
  const result = request.payload.type === "create_category" ? "category_id" : "transaction_id";
  return {
    request_id: request.id,
    status: request.status === "pending" ? "pending_review" : request.status,
    ...(request.resultId ? { [result]: request.resultId } : {}),
    // The user recorded it with changes: the transaction has the final values.
    ...(request.edited ? { edited_by_user: true } : {}),
    ...(request.error ? { error: request.error } : {}),
    action: actionView(request.payload),
    ...(request.reason ? { reason: request.reason } : {}),
    book_id: request.bookId,
    created_at: request.createdAt,
    ...(request.decidedAt ? { decided_at: request.decidedAt } : {}),
  };
}

function getBook(review: boolean) {
  const book = portfolio();
  const amount = (value: number) => decimalText(value, book.totals.scale);
  return {
    id: book.bookId,
    name: book.bookName,
    today: today(),
    base_currency: book.baseCurrency,
    writable: canWrite(),
    writes_need_review: review,
    pending_reviews: pendingRequests().length,
    net_worth: amount(book.totals.netWorthMinor),
    assets: amount(book.totals.assetsMinor),
    liabilities: amount(book.totals.liabilitiesMinor),
    // Amounts without a rate or price are left out of the totals.
    totals_incomplete: book.totals.missingFx || book.totals.missingPrices,
    currencies: book.currencies.map((currency) => ({ code: currency.code, decimals: currency.scale })),
    events: book.events
      .filter((event) => !event.archived)
      .map((event) => ({ id: event.id, name: event.name, start: event.startOn, end: event.endOn })),
  };
}

function listAccounts() {
  return {
    accounts: portfolio()
      .accounts.filter((account) => !account.archived)
      .map((account) => ({
        id: account.id,
        name: account.name,
        type: account.kind,
        ...(account.institution ? { institution: account.institution } : {}),
        main_currency: account.primaryCurrency,
        currencies: account.currencies,
        balances: account.balances.map((balance) => ({
          currency: balance.currency,
          amount: decimalText(balance.amountMinor, balance.scale),
        })),
      })),
  };
}

function listCategories(args: Arguments) {
  const kind = choice(args, "type", ["expense", "income"]);
  return {
    categories: portfolio()
      .categories.filter((category) => !category.archived && (kind ? category.kind === kind : category.kind !== "adjustment"))
      .map((category) => ({
        id: category.id,
        name: categoryLabel(category),
        type: category.kind,
        ...(category.parentId ? { parent_id: category.parentId } : {}),
      })),
  };
}

function listTransactions(args: Arguments) {
  const limit = Math.max(1, count(args, "limit", 50, 200));
  const offset = count(args, "offset", 0, 10_000_000);
  const bound = (name: string) => (decimal(args, name) === "" ? null : Number(decimal(args, name)));
  const rows = filterTransactions(portfolio().transactions, {
    ...EMPTY_FILTER,
    query: text(args, "query"),
    kind: choice(args, "type", ["expense", "income", "transfer", "trade", "adjustment"]) || "all",
    accountId: text(args, "account_id"),
    categoryId: text(args, "category_id"),
    payee: text(args, "payee"),
    eventId: text(args, "event_id"),
    from: day(args, "from"),
    to: day(args, "to"),
    minAmount: bound("min_amount"),
    maxAmount: bound("max_amount"),
  });
  return {
    total: rows.length,
    transactions: rows.slice(offset, offset + limit).map(transactionView),
    ...(offset + limit < rows.length ? { next_offset: offset + limit } : {}),
  };
}

function getSummary(args: Arguments) {
  const to = day(args, "to") || today();
  const from = day(args, "from") || `${to.slice(0, 7)}-01`;
  const period = from <= to ? customPeriod(from, to) : null;
  if (!period) throw invalid("from must not be after to.");
  const report = consumptionReport(portfolio(), period, today());
  const amount = (value: number) => decimalText(value, report.scale);
  const categories = (list: typeof report.categories) =>
    list.map((category) => ({ category_id: category.id, category: category.name, amount: amount(category.minor) }));
  return {
    from,
    to,
    currency: report.currency,
    income: amount(report.incomeMinor),
    // After refunds and reimbursements.
    expense: amount(report.expenseMinor),
    net: amount(report.netMinor),
    expense_by_category: categories(report.categories),
    income_by_category: categories(report.incomeCategories),
    // Entries without an exchange rate are left out.
    incomplete: report.missingFx,
  };
}

function listBudgets() {
  return {
    budgets: portfolio().budgets.map((budget) => ({
      id: budget.id,
      name: budget.name,
      period: budget.periodKey,
      currency: budget.currency,
      budgeted: decimalText(budget.totalBudgetMinor, budget.scale),
      spent: decimalText(budget.totalActualMinor, budget.scale),
      remaining: decimalText(budget.totalRemainingMinor, budget.scale),
      incomplete: budget.missingFx,
    })),
  };
}

function listRequests(args: Arguments) {
  const id = text(args, "request_id");
  const status = choice(args, "status", ["pending_review", "recorded", "rejected", "failed"]);
  const limit = Math.max(1, count(args, "limit", 50, 200));
  const found = agentRequests().filter(
    (request) => (id === "" || request.id === id) && (status === "" || requestView(request).status === status),
  );
  if (id !== "" && found.length === 0) throw new Refusal(404, "not_found", `There is no request ${id}.`);
  return { total: found.length, requests: found.slice(0, limit).map(requestView) };
}

// ---------- what agents ask to write ----------

function entryPayload(args: Arguments): AgentPayload {
  const type = choice(args, "type", ["expense", "income", "transfer"]);
  if (type === "") throw invalid("type is required.");
  const refuse = (names: string[], kind: string) => {
    const given = names.filter((name) => args[name] !== undefined && args[name] !== null);
    if (given.length > 0) throw invalid(`${given.join(", ")} cannot be used for ${kind}.`);
  };
  const when = { occurred_on: day(args, "date") || today(), occurred_time: time(args), description: text(args, "description") };
  const accountId = text(args, "account_id");
  if (type !== "transfer") {
    refuse(["to_account_id", "to_currency", "to_amount", "fee"], type);
    const account = accountOf(accountId || NO_ACCOUNT, "account_id");
    const currency = currencyIn(account, text(args, "currency").toUpperCase());
    const amount = minor(args, "amount", currency);
    if (!amount) throw invalid("amount must be greater than zero.");
    const categoryId = text(args, "category_id");
    if (categoryId === "") throw invalid("category_id is required for expense and income. See list_categories.");
    return {
      type: type === "expense" ? "post_expense" : "post_income",
      account_id: account.id,
      category_id: categoryOf(categoryId, type),
      amount_minor: amount,
      currency,
      ...when,
      payee: text(args, "payee", 80),
      event_id: eventOf(text(args, "event_id")),
    };
  }
  refuse(["category_id", "payee", "event_id"], type);
  const toId = text(args, "to_account_id");
  if (accountId === "" || toId === "") throw invalid("A transfer needs account_id and to_account_id.");
  const from = accountOf(accountId, "account_id");
  const to = accountOf(toId, "to_account_id");
  const currency = currencyIn(from, text(args, "currency").toUpperCase());
  const toCurrency = currencyIn(to, text(args, "to_currency").toUpperCase() || (to.currencies.includes(currency) ? currency : ""));
  if (from.id === to.id && currency === toCurrency) throw invalid("A transfer needs two different accounts.");
  const amount = minor(args, "amount", currency);
  if (!amount) throw invalid("amount must be greater than zero.");
  const received = minor(args, "to_amount", toCurrency) ?? (currency === toCurrency ? amount : null);
  if (!received) throw invalid(`to_amount is required: ${currency} goes out and ${toCurrency} comes in.`);
  if (currency === toCurrency && received !== amount) throw invalid("to_amount must equal amount in the same currency. Use fee for a fee.");
  return {
    type: "post_transfer",
    from_account_id: from.id,
    to_account_id: to.id,
    amount_minor: amount,
    currency,
    to_currency: toCurrency,
    to_amount_minor: received,
    fee_minor: minor(args, "fee", currency) ?? 0,
    ...when,
  };
}

function transactionOf(args: Arguments): Transaction {
  const id = text(args, "transaction_id");
  if (id === "") throw invalid("transaction_id is required.");
  const found = portfolio().transactions.find((transaction) => transaction.id === id);
  if (!found) throw new Refusal(404, "not_found", `There is no transaction ${id}.`);
  if (found.reversedBy || found.reverses) throw invalid(`The transaction ${id} was reversed or is itself a reversal.`);
  return found;
}

function updatePayload(args: Arguments): AgentPayload {
  const transaction = transactionOf(args);
  if (transaction.primitive !== "expense" && transaction.primitive !== "income") {
    throw invalid("Only expense and income can be changed. Reverse this one and record it again.");
  }
  const change: UpdatePayload = { type: "update_transaction", transaction_id: transaction.id };
  const amount = minor(args, "amount", transaction.currency);
  if (amount === 0) throw invalid("amount must be greater than zero.");
  if (amount !== null && amount !== transaction.amountMinor) change.amount_minor = amount;
  const categoryId = text(args, "category_id");
  if (categoryId && categoryId !== transaction.categoryId) change.category_id = categoryOf(categoryId, transaction.primitive);
  const date = day(args, "date");
  if (date && date !== transaction.occurredOn) change.occurred_on = date;
  const description = text(args, "description");
  if (description && description !== transaction.description) change.description = description;
  // An empty string clears these; one left out keeps what is there.
  if (args.time !== undefined && time(args) !== transaction.occurredTime) change.occurred_time = time(args);
  if (args.payee !== undefined && text(args, "payee", 80) !== transaction.payee) change.payee = text(args, "payee", 80);
  if (args.event_id !== undefined && text(args, "event_id") !== transaction.eventId) change.event_id = eventOf(text(args, "event_id"));
  if (Object.keys(change).length === 2) throw invalid("Nothing would change.");
  return change;
}

function reversePayload(args: Arguments): AgentPayload {
  const transaction = transactionOf(args);
  if (!["expense", "income", "transfer"].includes(transaction.primitive) || transaction.crossBookGroupId) {
    throw invalid("Only expense, income and transfers within the book can be reversed here.");
  }
  return {
    type: "reverse_transaction",
    transaction_id: transaction.id,
    occurred_on: today(),
  };
}

function categoryPayload(args: Arguments): AgentPayload {
  const name = text(args, "name", 40);
  if (name === "") throw invalid("name is required.");
  const kind = choice(args, "type", ["expense", "income"]);
  if (kind === "") throw invalid("type is required.");
  const parentId = text(args, "parent_id");
  if (parentId !== "") {
    categoryOf(parentId, kind);
    if (portfolio().categories.find((category) => category.id === parentId)?.parentId) {
      throw invalid("A subcategory cannot have subcategories.");
    }
  }
  const same = portfolio().categories.find(
    (category) => !category.archived && category.kind === kind && category.parentId === parentId && categoryLabel(category) === name,
  );
  if (same) throw new Refusal(409, "already_exists", `The category exists: ${same.id}.`);
  return { type: "create_category", name, kind, parent_id: parentId };
}

async function write(tool: string, args: Arguments, client: string, review: boolean): Promise<Answer> {
  if (!canWrite()) throw new Refusal(403, "read_only", "The user can only view this book.");
  await loadRequests();
  const reason = text(args, "reason", 300);
  const key = text(args, "idempotency_key");
  const { idempotency_key: _key, ...asked } = args;
  const fingerprint = key === "" ? "" : JSON.stringify([tool, portfolio().bookId, asked]);
  const earlier = key === "" ? [] : agentRequests().filter((request) => request.key === key).reverse();
  if (earlier.length > 0) {
    if (earlier[0].fingerprint !== fingerprint) {
      throw new Refusal(409, "key_reused", "This idempotency_key was used for a different call.");
    }
    return written(earlier);
  }
  const payloads: AgentPayload[] = [];
  if (tool === "record_transactions") {
    const list = args.transactions;
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_BATCH) {
      throw invalid(`transactions must be a list of 1 to ${MAX_BATCH}.`);
    }
    list.forEach((item: unknown, index) => {
      try {
        if (typeof item !== "object" || item === null || Array.isArray(item)) throw invalid("It must be an object.");
        checkNames(item as Arguments, ENTRY);
        payloads.push(entryPayload(item as Arguments));
      } catch (problem) {
        if (!(problem instanceof Refusal)) throw problem;
        throw new Refusal(problem.status, problem.code, `transactions[${index}]: ${problem.message} Nothing was recorded.`);
      }
    });
  } else if (tool === "update_transaction") payloads.push(updatePayload(args));
  else if (tool === "reverse_transaction") payloads.push(reversePayload(args));
  else payloads.push(categoryPayload(args));
  if (review && pendingRequests().length + payloads.length > MAX_PENDING) {
    throw new Refusal(409, "too_many_pending", `${pendingRequests().length} requests already wait for the user's review.`);
  }
  return written(await addRequests(payloads.map((payload) => ({ payload, client, reason, key, fingerprint })), review));
}

function written(requests: AgentRequest[]): Answer {
  const waiting = requests.some((request) => request.status === "pending");
  const failed = requests.every((request) => request.status === "failed");
  return {
    status: failed ? 409 : waiting ? 202 : 200,
    body: {
      message: waiting
        ? "Not in the ledger yet: the user reviews this in Pennygrid. Tell the user it is waiting for their approval, and do not send it again."
        : failed
          ? "The ledger refused this. Nothing was recorded."
          : "See the status of each request.",
      requests: requests.map(requestView),
    },
  };
}

// ---------- the list ----------

const TOOLS: Tool[] = [
  {
    name: "get_book",
    title: "Book overview",
    description:
      "The open book: today's date, currencies, totals, events, and whether writes wait for the user's review. Call this first.",
    properties: {},
    run: () => getBook(true),
  },
  {
    name: "list_accounts",
    title: "Accounts",
    description: "Accounts in use, with their ids, currencies and balances. Debts are negative.",
    properties: {},
    run: listAccounts,
  },
  {
    name: "list_categories",
    title: "Categories",
    description: "Expense and income categories in use. Those with a parent_id are subcategories; prefer the most specific one.",
    properties: { type: { type: "string", enum: ["expense", "income"] } },
    run: listCategories,
  },
  {
    name: "list_transactions",
    title: "Transactions",
    description: "Transactions, newest first. All filters combine. Use this to look for an entry before recording it again.",
    properties: {
      query: { type: "string", description: "Text in the description, payee, event, account, category, date or amount." },
      type: { type: "string", enum: ["expense", "income", "transfer", "trade", "adjustment"] },
      account_id: { type: "string" },
      category_id: { type: "string", description: "Includes its subcategories." },
      payee: { type: "string", description: "The payee's exact name." },
      event_id: { type: "string" },
      from: { ...DATE, description: "First day, YYYY-MM-DD." },
      to: { ...DATE, description: "Last day, YYYY-MM-DD, included." },
      min_amount: AMOUNT,
      max_amount: AMOUNT,
      limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      offset: { type: "integer", minimum: 0, default: 0 },
    },
    run: listTransactions,
  },
  {
    name: "get_summary",
    title: "Income and spending",
    description: "Income, spending and their categories between two days, in the book's base currency. Defaults to this month so far.",
    properties: { from: { ...DATE, description: "First day, YYYY-MM-DD." }, to: { ...DATE, description: "Last day, YYYY-MM-DD, included." } },
    run: getSummary,
  },
  {
    name: "list_budgets",
    title: "Budgets",
    description: "Budgets with what was spent and what remains.",
    properties: {},
    run: listBudgets,
  },
  {
    name: "list_requests",
    title: "Requests",
    description: "What agents asked to write and its status: pending_review, recorded, rejected or failed.",
    properties: {
      request_id: { type: "string" },
      status: { type: "string", enum: ["pending_review", "recorded", "rejected", "failed"] },
      limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
    },
    run: listRequests,
  },
  {
    name: "record_transactions",
    title: "Record transactions",
    description:
      "Records expenses, income and transfers. If one of them is not valid, none is recorded. Usually the user must approve them in Pennygrid first; the answer says so.",
    writes: true,
    properties: {
      transactions: {
        type: "array",
        minItems: 1,
        maxItems: MAX_BATCH,
        items: { type: "object", properties: ENTRY, required: ["type", "amount"], additionalProperties: false },
      },
      reason: REASON,
      idempotency_key: KEY,
    },
    required: ["transactions"],
    run: () => null,
  },
  {
    name: "update_transaction",
    title: "Change a transaction",
    description: "Changes an expense or income. Leave out what stays as it is.",
    writes: true,
    destructive: true,
    properties: {
      transaction_id: { type: "string" },
      amount: { ...AMOUNT, description: "The new amount, in the transaction's currency." },
      category_id: { type: "string" },
      date: DATE,
      time: { ...TIME, description: "HH:MM, or an empty string to remove the time." },
      description: { type: "string", maxLength: 200 },
      payee: { type: "string", maxLength: 80, description: "An empty string removes it." },
      event_id: { type: "string", description: "An empty string removes it." },
      reason: REASON,
      idempotency_key: KEY,
    },
    required: ["transaction_id"],
    run: () => null,
  },
  {
    name: "reverse_transaction",
    title: "Reverse a transaction",
    description:
      "Cancels an expense, income or transfer by recording its opposite. The original stays in the history. Use it for an entry that should not exist.",
    writes: true,
    destructive: true,
    properties: { transaction_id: { type: "string" }, reason: REASON, idempotency_key: KEY },
    required: ["transaction_id"],
    run: () => null,
  },
  {
    name: "create_category",
    title: "Create a category",
    description: "Adds an expense or income category, top-level or under a top-level one of the same type.",
    writes: true,
    properties: {
      name: { type: "string", maxLength: 40 },
      type: { type: "string", enum: ["expense", "income"] },
      parent_id: { type: "string" },
      reason: REASON,
      idempotency_key: KEY,
    },
    required: ["name", "type"],
    run: () => null,
  },
];

/** The tools as MCP's `tools/list` gives them. */
export const TOOL_DEFINITIONS = TOOLS.map((tool) => ({
  name: tool.name,
  title: tool.title,
  description: tool.description,
  inputSchema: {
    type: "object",
    properties: tool.properties,
    ...(tool.required ? { required: tool.required } : {}),
    additionalProperties: false,
  },
  annotations: {
    title: tool.title,
    readOnlyHint: !tool.writes,
    ...(tool.writes ? { destructiveHint: tool.destructive === true, idempotentHint: false } : {}),
    openWorldHint: false,
  },
}));

export const INSTRUCTIONS =
  "Pennygrid is the user's personal ledger. Call get_book first, then list_accounts and list_categories for the ids to use. " +
  "Amounts are decimal strings. Never guess an amount, account or category: ask the user, or leave out an unknown account. " +
  "Look in list_transactions before recording something that may already be there. " +
  "Writes usually wait until the user approves them in Pennygrid: a pending_review request is not in the ledger yet, so say so and do not send it again.";

/** Runs a tool. Never throws: what goes wrong is in the answer. */
export async function runTool(name: string, argumentsJson: string, client: string, review: boolean): Promise<Answer> {
  try {
    // Brings the ledger's day up to date at midnight.
    shown();
    const tool = TOOLS.find((item) => item.name === name);
    if (!tool) throw new Refusal(404, "not_found", `There is no tool ${name}.`);
    const args: unknown = JSON.parse(argumentsJson);
    if (typeof args !== "object" || args === null || Array.isArray(args)) throw invalid("The arguments must be an object.");
    checkNames(args as Arguments, tool.properties);
    if (tool.writes) return await write(name, args as Arguments, client, review);
    await loadRequests();
    const body = name === "get_book" ? getBook(review) : tool.run(args as Arguments, client);
    return { status: 200, body };
  } catch (reason) {
    const refusal = reason instanceof Refusal ? reason : new Refusal(500, "failed", String(reason));
    return { status: refusal.status, body: { error: { code: refusal.code, message: refusal.message } } };
  }
}
