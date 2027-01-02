// What happened in the accounts that are synced, on its way into the ledger.
// Trades, interest and fees are written as the venue tells them, and so is a
// transfer whose two sides are both known to be the user's. Everything else
// waits for the user on the review page: nothing is written on a guess.

import { signal } from "nsh";
import type { Transaction } from "wealth-native";
import type { History, Leg, Movement } from "../adapters/adapter";
import { FIAT } from "../adapters/coins";
import { ensureCatalogInstrument } from "../investments/assetCatalog";
import { applyAll, shown } from "../data/state";
import { dollarPrice, refreshCryptoQuotes } from "../quotes/cryptoQuotes";
import { dollarHistory } from "../quotes/priceHistory";
import { marketRate, refreshLiveRates } from "../quotes/rates";
import { secureGet, secureSet } from "../settings/security";
import { addBookCurrency } from "../ui/pickers";

const UNIT = 100_000_000;
const DAY_MS = 86_400_000;
/** How far back a later sync looks again: a deposit may be credited late. */
const OVERLAP_MS = 3 * DAY_MS;
/** A difference worth less, in dollars, is not worth a question. */
const DUST = 1;
const BATCH = 50;

/** `unknown`: where it came from or went is not known; `opening`: there before
 * the venue's history begins; `difference`: nothing the venue told explains it. */
export type Reason = "unknown" | "opening" | "difference";

export interface Waiting {
  movement: Movement;
  reason: Reason;
  /** What it was worth then, in the book's base currency; null when unknown. */
  valueMinor: number | null;
}

interface Queue {
  /** Nothing before this is the sync's to write, in ms. */
  start: number;
  waiting: Waiting[];
  /** What the user said to leave out. */
  ignored: Movement[];
}

const EMPTY: Queue = { start: 0, waiting: [], ignored: [] };
/** By account, of the open book. */
const queues = signal<Record<string, Queue>>({});
let loadedBook = "";
let loading = Promise.resolve();
/** The accounts whose public address is known here, by the address. */
const addresses = new Map<string, Set<string>>();

const storageKey = (bookId: string) => `wealth.movements.${bookId}`;

/** Throws when they cannot be read: an empty list would be saved over them. */
export function loadMovements(bookId: string): Promise<void> {
  if (loadedBook === bookId) return loading;
  loadedBook = bookId;
  queues.set({});
  loading = secureGet(storageKey(bookId)).then(
    (raw) => {
      if (loadedBook === bookId && raw) queues.set(JSON.parse(raw) as Record<string, Queue>);
    },
    (reason) => {
      if (loadedBook === bookId) loadedBook = "";
      throw reason;
    },
  );
  return loading;
}

export function clearMovements(): void {
  loadedBook = "";
  queues.set({});
  addresses.clear();
}

function setQueue(accountId: string, queue: Queue): void {
  queues.set({ ...queues(), [accountId]: queue });
  void secureSet(storageKey(loadedBook), JSON.stringify(queues())).catch(() => undefined);
}

export function rememberAddress(address: string, accountId: string): void {
  if (!address) return;
  const key = address.toLowerCase();
  addresses.set(key, (addresses.get(key) ?? new Set()).add(accountId));
}

/** The one account besides `except` that has the address. A venue on a chain
 * knows its user by the wallet's own, so it may belong to several. */
function accountAt(address: string | undefined, except: string): string | undefined {
  const archived = new Set(shown().accounts.filter((account) => account.archived).map((account) => account.id));
  const others = [...(addresses.get(address?.toLowerCase() ?? "") ?? [])].filter((id) => id !== except && !archived.has(id));
  return others.length === 1 ? others[0] : undefined;
}

const legType = (leg: Leg) => leg.type ?? (FIAT.has(leg.code) ? "cash" : "crypto");
const asks = ({ movement }: Waiting) => movement.kind === "in" || movement.kind === "out";

/** What the user is asked about, latest first. */
export function pendingMovements(): { accountId: string; item: Waiting }[] {
  const accounts = new Set(shown().accounts.filter((account) => !account.archived).map((account) => account.id));
  return Object.entries(queues())
    .filter(([accountId]) => accounts.has(accountId))
    .flatMap(([accountId, queue]) => queue.waiting.filter(asks).map((item) => ({ accountId, item })))
    .sort((left, right) => right.item.movement.at - left.item.movement.at);
}

/** Trades and fees the ledger cannot take before what they used is confirmed. */
export const heldBack = (accountId?: string) =>
  Object.entries(queues())
    .filter(([id]) => accountId === undefined || id === accountId)
    .reduce((count, [, queue]) => count + queue.waiting.filter((item) => !asks(item)).length, 0);

// ---------- what the ledger has ----------

const refOf = (accountId: string, id: string) => `${accountId}:${id}`;
const hashRef = (hash: string) => `hash:${hash.toLowerCase()}`;
const addressRef = (address: string) => `address:${address.toLowerCase()}`;
/** In order within a day, which the ledger replays by id. */
const commandId = (accountId: string, movement: Movement) =>
  `venue-${String(movement.at).padStart(13, "0")}-${refOf(accountId, movement.id)}`;

interface Known {
  refs: Set<string>;
  /** The accounts on either side of a transaction on a chain. */
  hashes: Map<string, Set<string>>;
}

function knownMovements(): Known {
  const refs = new Set<string>();
  const hashes = new Map<string, Set<string>>();
  for (const entry of shown().transactions) {
    for (const ref of entry.refs) {
      refs.add(ref);
      if (!ref.startsWith("hash:")) continue;
      const accounts = hashes.get(ref) ?? new Set();
      hashes.set(ref, accounts.add(entry.accountId).add(entry.toAccountId));
    }
    if (entry.id.startsWith("tx-venue-")) refs.add(entry.id.slice("tx-venue-".length + 14));
  }
  return { refs, hashes };
}

function isKnown(known: Known, accountId: string, movement: Movement): boolean {
  if (known.refs.has(refOf(accountId, movement.id))) return true;
  if (!movement.hash || (movement.kind !== "in" && movement.kind !== "out")) return false;
  return known.hashes.get(hashRef(movement.hash))?.has(accountId) ?? false;
}

const dayOf = (at: number) => {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const timeOf = (at: number) => {
  const date = new Date(at);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
};

/** An entry the user made by hand for the same thing. */
function byHand(accountId: string, movement: Movement): Transaction | undefined {
  const [leg] = movement.legs;
  const cash = legType(leg) === "cash";
  const near = [-DAY_MS, 0, DAY_MS].map((shift) => dayOf(movement.at + shift));
  return shown().transactions.find((entry) => {
    if (entry.refs.length > 0 || entry.reversedBy || entry.reverses || entry.id.startsWith("tx-venue-")) return false;
    if (!near.includes(entry.occurredOn)) return false;
    if (movement.kind === "in" ? entry.toAccountId !== accountId && entry.accountId !== accountId : entry.accountId !== accountId) return false;
    if (cash) {
      const [currency, minor] = entry.toAccountId === accountId ? [entry.toCurrency, entry.toAmountMinor] : [entry.currency, entry.amountMinor];
      return entry.primitive === "transfer" && !entry.instrumentId && currency === leg.code && minor === Math.abs(minorOf(leg.amount, leg.code));
    }
    const item = shown().instruments.find((candidate) => candidate.id === entry.instrumentId);
    if (item?.ticker.toUpperCase() !== leg.code) return false;
    if (entry.primitive !== "transfer") return Math.abs(entry.securityQuantity) === Math.abs(leg.amount);
    const fee = Math.abs(entry.securityQuantity);
    return [entry.sentQuantity, entry.sentQuantity - fee].includes(Math.abs(leg.amount));
  });
}
const movementFee = (movement: Movement) => (movement.fees ?? []).reduce((sum, fee) => sum + fee.amount, 0);

// ---------- what things were worth ----------

const STABLE = new Set(["USDT", "USDC", "USD", "FDUSD", "TUSD", "BUSD", "DAI", "PYUSD", "USDE", "USDG"]);
const scaleOf = (code: string) => shown().currencies.find((item) => item.code === code)?.scale ?? 2;
/** A scaled amount of money in the currency's minor units. */
const minorOf = (amount: number, code: string) => Math.round(amount / 10 ** (8 - scaleOf(code)));

/** Dollars per unit, by day. */
type Path = [string, number][];
const paths = new Map<string, Path | null>();

/** Gets the past prices of all that `movements` are made of. */
export async function loadPrices(movements: Pick<Movement, "legs" | "paid">[], venue: string): Promise<void> {
  const codes = new Set([shown().baseCurrency]);
  for (const movement of movements) {
    for (const leg of [...movement.legs, ...(movement.paid ? [movement.paid] : [])]) {
      if (["cash", "crypto"].includes(legType(leg)) && !STABLE.has(leg.code)) codes.add(leg.code);
    }
  }
  await Promise.all([refreshLiveRates(), refreshCryptoQuotes(false, [...codes].filter((code) => !FIAT.has(code)))]);
  for (const code of codes) {
    if (paths.get(code) || code === "USD") continue;
    paths.set(code, await dollarHistory(`${FIAT.has(code) ? "fiat" : "coin"}:${code}`).catch(() => null));
  }
  currentVenue = venue;
}
let currentVenue = "";

function dollars(code: string, at: number): number | null {
  if (STABLE.has(code)) return 1;
  const day = new Date(at).toISOString().slice(0, 10);
  const path = paths.get(code);
  if (path && day < new Date().toISOString().slice(0, 10)) {
    let found: number | null = null;
    for (const [date, price] of path) {
      if (date > day) break;
      found = price;
    }
    if (found !== null) return found;
  }
  const rate = FIAT.has(code) ? marketRate(code) : null;
  return rate !== null ? 1 / rate : FIAT.has(code) ? null : dollarPrice(code, currentVenue);
}

/** A scaled amount's worth then, in minor units of `currency`. */
function worth(leg: { code: string; amount: number }, at: number, currency: string): number | null {
  const amount = Math.abs(leg.amount);
  if (leg.code === currency) return minorOf(amount, currency);
  const [from, to] = [dollars(leg.code, at), dollars(currency, at)];
  return from === null || to === null ? null : Math.round(((amount / UNIT) * from * 10 ** scaleOf(currency)) / to);
}

/** What a trade was worth: by the side whose price is least in doubt. */
export function tradeWorth(movement: Pick<Movement, "at" | "legs">, currency: string): number | null {
  const rank = (leg: Leg) => (leg.code === currency ? 0 : legType(leg) === "cash" ? 1 : STABLE.has(leg.code) ? 2 : 3);
  for (const leg of [...movement.legs].sort((left, right) => rank(left) - rank(right))) {
    const value = worth(leg, movement.at, currency);
    if (value !== null) return value;
  }
  return null;
}

// ---------- commands ----------

const valuedIn = (leg: Leg) => (legType(leg) === "crypto" ? shown().baseCurrency : leg.currency ?? "USD");

/** A share, a fund and the like: one code means one of them. */
const isSecurity = (type: string) => !["cash", "crypto", "perp", "event"].includes(type);

export function instrumentOf(leg: Leg): string | null {
  const type = legType(leg);
  const known = shown().instruments.find(
    (item) =>
      item.ticker.toUpperCase() === leg.code &&
      (item.instrumentType === type || (isSecurity(type) && isSecurity(item.instrumentType))) &&
      (!leg.mic || !item.mic || item.mic === leg.mic),
  );
  return (
    known?.id ??
    ensureCatalogInstrument({
      ticker: leg.code, name: leg.name ?? leg.code, instrumentType: type, mic: leg.mic ?? "", currency: type === "crypto" ? "" : valuedIn(leg),
    })?.id ?? null
  );
}

const marks = (accountId: string, movement: Movement, others: string[] = []) => ({
  refs: [...(movement.order ?? "").split("\n").filter(Boolean), refOf(accountId, movement.id), ...(movement.hash ? [hashRef(movement.hash)] : []), ...(movement.address ? [addressRef(movement.address)] : []), ...others],
  occurred_on: dayOf(movement.at),
  description: movement.note ?? "",
});
const atTime = (movement: Movement) => ({ at_time: timeOf(movement.at) });

type Command = { id: string; payload: object };

/** The entry of something that needs no one's word, or null while a price or
 * an instrument for it is not to be had. */
function commandFor(accountId: string, movement: Movement): Command | null {
  const id = commandId(accountId, movement);
  const common = { account_id: accountId, ...marks(accountId, movement), ...atTime(movement) };
  const [leg] = movement.legs;
  if (movement.kind === "reward" || movement.kind === "fee") {
    const currency = legType(leg) === "cash" ? leg.code : valuedIn(leg);
    const value = worth(leg, movement.at, currency);
    if (value === null) return null;
    if (legType(leg) === "cash") {
      addBookCurrency(currency);
      // Less than a cent of money is none.
      if (value === 0) return null;
      return movement.kind === "reward"
        ? { id, payload: { ...common, type: "record_investment_income", kind: "interest", gross_minor: value, currency } }
        : { id, payload: { ...common, type: "record_investment_fee", amount_minor: value, currency } };
    }
    const held = { instrument_id: instrumentOf(leg), quantity_scaled: Math.abs(leg.amount), currency };
    if (!held.instrument_id) return null;
    return movement.kind === "reward"
      ? { id, payload: { ...common, ...held, type: "record_investment_income", kind: "reward", gross_minor: value } }
      : { id, payload: { ...common, ...held, type: "record_investment_fee", amount_minor: value } };
  }
  const out = movement.legs.find((item) => item.amount < 0);
  // A lost bet gives nothing for it.
  const into = movement.legs.find((item) => item !== out && item.amount >= 0);
  if (movement.kind !== "trade" || !out || !into) return null;
  const [outCash, inCash] = [legType(out) === "cash", legType(into) === "cash"];
  if (outCash) addBookCurrency(out.code);
  if (inCash) addBookCurrency(into.code);
  if (outCash && inCash) {
    const { account_id: _, at_time: occurred_time, ...rest } = common;
    return {
      id,
      payload: {
        ...rest, type: "post_transfer", from_account_id: accountId, to_account_id: accountId, occurred_time,
        amount_minor: minorOf(-out.amount, out.code), currency: out.code,
        to_amount_minor: minorOf(into.amount, into.code), to_currency: into.code,
      },
    };
  }
  const asset = outCash || !inCash ? into : out;
  const currency = valuedIn(asset);
  const value = tradeWorth(movement, currency);
  const instrument = instrumentOf(asset);
  if (value === null || !instrument) return null;
  const trade = { ...common, type: "record_trade", instrument_id: instrument, price_scaled: 0, quantity_scaled: Math.abs(asset.amount) };
  if (!outCash && !inCash) {
    const given = instrumentOf(out);
    return given
      ? { id, payload: { ...trade, side: "buy", paid_minor: Math.max(1, value), settlement: { instrument_id: given, quantity_scaled: -out.amount } } }
      : null;
  }
  const cash = outCash ? out : into;
  return {
    id,
    payload: {
      ...trade, side: outCash ? "buy" : "sell", paid_minor: value,
      ...(cash.code === currency ? {} : { cash_currency: cash.code, cash_amount_minor: minorOf(Math.abs(cash.amount), cash.code) }),
    },
  };
}

/** Coins from one account to another, the fee being what did not arrive. */
function transferCommand(
  from: { accountId: string; movement: Movement },
  to: { accountId: string; movement?: Movement; received: number },
): Command | null {
  const [leg] = from.movement.legs;
  const sent = Math.abs(leg.amount);
  const others = to.movement ? [refOf(to.accountId, to.movement.id)] : [];
  const { description, ...marked } = marks(from.accountId, from.movement, others);
  const id = commandId(from.accountId, from.movement);
  const route = { from_account_id: from.accountId, to_account_id: to.accountId, description };
  if (legType(leg) === "cash") {
    return {
      id,
      payload: {
        ...marked, ...route, type: "post_transfer", amount_minor: minorOf(to.received, leg.code), currency: leg.code,
        fee_minor: minorOf(sent - to.received, leg.code), occurred_time: timeOf(from.movement.at),
      },
    };
  }
  const instrument = instrumentOf(leg);
  return instrument
    ? {
        id,
        payload: {
          ...marked, ...route, ...atTime(from.movement), type: "transfer_holding", instrument_id: instrument,
          quantity_scaled: sent, fee_quantity_scaled: sent - to.received,
        },
      }
    : null;
}

// ---------- what a venue told, made ready ----------

/** Puts the fills of an order together, and a fee into the leg of its own
 * coin; one in a third coin becomes an entry of its own. */
function ready(accountId: string, movements: Movement[]): Movement[] {
  const merged = new Map<string, Movement>();
  // Two spans of time that touch may both tell of the same thing.
  const once = new Map(movements.map((movement) => [movement.id, movement]));
  for (const movement of [...once.values()].sort((left, right) => left.at - right.at)) {
    const key = movement.kind === "trade" && movement.order ? `order:${movement.order}:${dayOf(movement.at)}` : movement.id;
    const first = merged.get(key);
    const ref = refOf(accountId, movement.id);
    if (!first) {
      merged.set(key, {
        ...movement, legs: movement.legs.map((leg) => ({ ...leg })), fees: (movement.fees ?? []).map((fee) => ({ ...fee })),
        order: movement.order ? ref : undefined,
      });
      continue;
    }
    first.order += `\n${ref}`;
    const add = (list: { code: string; amount: number }[], item: { code: string; amount: number }) => {
      const same = list.find((other) => other.code === item.code);
      if (same) same.amount += item.amount;
      else list.push({ ...item });
    };
    for (const leg of movement.legs) add(first.legs, leg);
    for (const fee of movement.fees ?? []) add(first.fees!, fee);
  }
  return [...merged.values()].flatMap((movement) => {
    if (movement.kind === "in" || movement.kind === "out") return [movement];
    const extra: Movement[] = [];
    for (const fee of movement.fees ?? []) {
      if (fee.amount === 0) continue;
      const leg = movement.legs.find((item) => item.code === fee.code);
      if (leg) leg.amount -= fee.amount;
      else {
        // A maker may be paid for it.
        extra.push({ id: `${movement.id}:fee`, at: movement.at, kind: fee.amount > 0 ? "fee" : "reward", legs: [{ code: fee.code, amount: -fee.amount }] });
      }
    }
    return [{ ...movement, fees: undefined }, ...extra];
  });
}

// ---------- a sync ----------

/** From when a venue is asked: the last it told of, or null for all it has. */
export function historySince(accountId: string): number | null {
  const times = venueTimes(accountId);
  const waiting = queues()[accountId]?.waiting.map((item) => item.movement.at) ?? [];
  const last = Math.max(...times, ...waiting, 0);
  return last > 0 ? last - OVERLAP_MS : null;
}

const venueTimes = (accountId: string) =>
  shown().transactions.flatMap(({ id, refs }) =>
    id.startsWith("tx-venue-") && (id.includes(`-${accountId}:`) || refs.some((ref) => ref.startsWith(`${accountId}:`)))
      ? [Number(id.slice("tx-venue-".length, "tx-venue-".length + 13))]
      : [],
  );

/** The first moment the sync may write of: after what the account has already. */
function startOf(accountId: string): number {
  const kept = queues()[accountId]?.start;
  if (kept) return kept;
  const times = venueTimes(accountId);
  if (times.length > 0) return Math.min(...times);
  const days = shown().transactions
    .filter((entry) => (entry.accountId === accountId || entry.toAccountId === accountId) && !entry.reversedBy && !entry.reverses)
    .map((entry) => entry.occurredOn);
  if (days.length === 0) return 1;
  const last = days.reduce((left, right) => (left > right ? left : right));
  return new Date(`${last}T00:00:00`).getTime() + DAY_MS;
}

/** What the account holds at the venue, or in the ledger, by asset. */
type Holdings = Map<string, { amount: number; leg: Omit<Leg, "amount">; cost: number }>;

/** Takes in what a venue told: its `history`, and what it `holds` now. */
export async function takeIn(
  accountId: string,
  venue: string,
  history: History,
  holds: { leg: Leg; cost: number }[],
  options: { dollars?: boolean; covers?: string[]; cash: boolean; start?: number; settled?: (symbol: string) => Promise<number | null> },
): Promise<void> {
  const book = loadedBook;
  const start = options.start ?? startOf(accountId);
  const before = queues()[accountId] ?? EMPTY;
  const firstTime = before.start === 0 && venueTimes(accountId).length === 0;
  const known = knownMovements();
  const have = new Set([...before.waiting.map((item) => item.movement), ...before.ignored].flatMap((movement) => [movement.id, ...(movement.order ?? "").split("\n").map((ref) => ref.slice(accountId.length + 1))]));
  const fresh = ready(
    accountId,
    history.movements.filter((movement) => movement.at >= start && !have.has(movement.id) && !isKnown(known, accountId, movement)),
  ).filter((movement) => !isKnown(known, accountId, movement) && !((movement.kind === "in" || movement.kind === "out") && byHand(accountId, movement)));
  await loadPrices([...fresh, ...holds.map(({ leg }) => ({ legs: [leg] }))], venue);
  const waiting: Waiting[] = [
    ...before.waiting.filter((item) => item.reason !== "difference" && !isKnown(known, accountId, item.movement)),
    ...fresh.map((movement): Waiting => ({ movement, reason: "unknown", valueMinor: movement.paid ? worth(movement.paid, movement.at, shown().baseCurrency) : worthOf(movement.legs[0], movement.at) })),
  ];
  // What neither the ledger, nor what waits, nor what was left out explains.
  const unexplained: Holdings = new Map();
  const keyOf = (leg: Omit<Leg, "amount">) => {
    if (options.dollars && leg.code === "USDC") return "cash:USD";
    const type = legType({ ...leg, amount: 0 });
    return `${isSecurity(type) ? "security" : type}:${leg.code}`;
  };
  const count = (leg: Leg, sign: number, cost = 0) => {
    const key = keyOf(leg);
    const entry = unexplained.get(key) ?? { amount: 0, leg, cost };
    entry.amount += sign * leg.amount;
    if (cost) entry.cost = cost;
    unexplained.set(key, entry);
  };
  for (const { leg, cost } of holds) count(leg, 1, cost);
  for (const held of shown().holdings) {
    const item = shown().instruments.find((candidate) => candidate.id === held.instrumentId);
    if (held.accountId !== accountId || !item || (options.covers && !options.covers.includes(item.ticker.toUpperCase()))) continue;
    count({ code: item.ticker.toUpperCase(), amount: held.quantityScaled, type: item.instrumentType, name: item.name, mic: item.mic, currency: item.currency }, -1);
  }
  if (options.cash) {
    for (const balance of shown().accounts.find((account) => account.id === accountId)?.balances ?? []) {
      count({ code: balance.currency, amount: balance.amountMinor * 10 ** (8 - balance.scale) }, -1);
    }
  }
  for (const movement of [...waiting.map((item) => item.movement), ...before.ignored]) for (const leg of movement.legs) count(leg, -1);
  if (!options.cash) for (const key of [...unexplained.keys()]) if (key.startsWith("cash:")) unexplained.delete(key);
  // A contract is held on credit: the dollars it takes come with its entry.
  for (const { leg, amount, cost } of [...unexplained.values()]) {
    if (leg.type === "perp" && amount !== 0) count({ code: "USD", amount: Math.round((amount / UNIT) * cost) }, 1);
  }
  const now = Date.now();
  // An outcome that is gone without a sale was paid for when it was decided.
  for (const [key, { leg, amount }] of [...unexplained]) {
    if (leg.type !== "event" || amount >= 0) continue;
    const price = await options.settled?.(leg.code).catch(() => null);
    if (typeof price !== "number") continue;
    const paid = Math.round(-amount * price);
    const legs = [{ ...leg, amount }, { code: "USD", amount: paid }];
    waiting.push({ movement: { id: `settled:${leg.code}:${now}`, at: now, kind: "trade", legs }, reason: "difference", valueMinor: null });
    unexplained.delete(key);
    count({ code: "USD", amount: paid }, -1);
  }
  const began = Math.min(now, Math.max(start, Math.min(history.from, ...fresh.map((movement) => movement.at - 1))));
  const add = (reason: Reason, leg: Omit<Leg, "amount">, amount: number, cost: number) => {
    const at = reason === "opening" ? began : now;
    const movement: Movement = { id: `${reason}:${keyOf(leg)}:${at}`, at, kind: amount > 0 ? "in" : "out", legs: [{ ...leg, amount }] };
    const valueMinor = cost > 0 && legType({ ...leg, amount }) !== "crypto" ? worth({ code: valuedIn({ ...leg, amount }), amount: Math.round((Math.abs(amount) * cost) / UNIT) }, at, shown().baseCurrency) : worthOf({ ...leg, amount }, at);
    waiting.push({ movement, reason, valueMinor });
  };
  for (const { amount, leg, cost } of unexplained.values()) {
    const type = legType({ ...leg, amount });
    const small = type === "cash" || type === "crypto" ? (Math.abs(amount) / UNIT) * (dollars(leg.code, now) ?? 1) < DUST : amount === 0;
    // A fee that was paid in it cannot be written without it.
    const used = waiting.some(({ movement }) => !asks({ movement } as Waiting) && movement.legs.some((other) => other.code === leg.code && other.amount < 0));
    if (amount !== 0 && (!small || (used && amount > 0))) add(firstTime && amount > 0 ? "opening" : "difference", leg, amount, cost);
  }
  if (loadedBook !== book) return;
  // The user may have answered some meanwhile.
  const current = queues()[accountId] ?? EMPTY;
  const open = new Set(current.waiting.map((item) => item.movement.id));
  const answered = new Set(before.waiting.map((item) => item.movement.id).filter((id) => !open.has(id)));
  setQueue(accountId, { start, waiting: waiting.filter((item) => !answered.has(item.movement.id)), ignored: current.ignored });
}

const worthOf = (leg: Leg, at: number) =>
  ["cash", "crypto"].includes(legType(leg)) ? worth(leg, at, shown().baseCurrency) : null;

/** Writes all that is certain, and says how many entries that made. */
export async function settle(): Promise<number> {
  const book = shown().bookId;
  let written = 0;
  // What is confirmed or arrives may let another entry through.
  for (let round = 0; round < 5; round += 1) {
    const commands = certain();
    let count = 0;
    for (let at = 0; at < commands.length; at += BATCH) {
      count += applyAll(commands.slice(at, at + BATCH)).filter((error) => error === "").length;
      // The page stays alive while years of trades come in.
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (shown().bookId !== book || loadedBook !== book) return written + count;
    }
    prune();
    written += count;
    if (count === 0) break;
  }
  return written;
}

function prune(): void {
  const known = knownMovements();
  for (const [accountId, queue] of Object.entries(queues())) {
    const waiting = queue.waiting.filter((item) => !isKnown(known, accountId, item.movement));
    if (waiting.length !== queue.waiting.length) setQueue(accountId, { ...queue, waiting });
  }
}

function certain(): Command[] {
  const all = Object.entries(queues()).flatMap(([accountId, queue]) => queue.waiting.map(({ movement }) => ({ accountId, movement })));
  const open = new Set(shown().accounts.filter((account) => !account.archived).map((account) => account.id));
  const commands: { at: number; command: Command | null }[] = [];
  const paired = new Set<Movement>();
  for (const out of all.filter((item) => item.movement.kind === "out")) {
    const { hash, address, legs: [leg] } = out.movement;
    const sent = Math.abs(leg.amount);
    const other = hash
      ? all.find(
          ({ accountId, movement }) =>
            movement.kind === "in" && !paired.has(movement) && accountId !== out.accountId && movement.hash?.toLowerCase() === hash.toLowerCase() &&
            movement.legs[0].code === leg.code && movement.legs[0].amount <= sent,
        )
      : undefined;
    const own = accountAt(address, out.accountId);
    const to = other
      ? { ...other, received: other.movement.legs[0].amount }
      : own && open.has(own) && legType(leg) === "crypto"
        ? { accountId: own, received: sent - movementFee(out.movement) }
        : null;
    if (!to) continue;
    paired.add(out.movement);
    if (other) paired.add(other.movement);
    commands.push({ at: out.movement.at, command: transferCommand(out, to) });
  }
  for (const item of all) {
    const { movement, accountId } = item;
    if (paired.has(movement) || !open.has(accountId)) continue;
    if (movement.kind === "in") {
      // Sent from an address of the user's own.
      const own = accountAt(movement.address, accountId);
      if (!own || !open.has(own) || legType(movement.legs[0]) !== "crypto") continue;
      const sent: Movement = { ...movement, kind: "out", legs: [{ ...movement.legs[0], amount: -movement.legs[0].amount }] };
      const command = transferCommand({ accountId: own, movement: sent }, { accountId, received: movement.legs[0].amount });
      if (command) commands.push({ at: movement.at, command: { ...command, payload: { ...command.payload, refs: [refOf(accountId, movement.id), ...(movement.hash ? [hashRef(movement.hash)] : [])] } } });
    } else if (movement.kind !== "out") commands.push({ at: movement.at, command: commandFor(accountId, movement) });
  }
  return commands.sort((left, right) => left.at - right.at).flatMap(({ command }) => (command ? [command] : []));
}

// ---------- the user's word ----------

/** What the user says it was. For `in`: from an account, bought with money of
 * one, a gift or interest, or there before; for `out`: to an account, sold for
 * money into one, spent, or gone to where the book does not follow. */
export type Answer =
  | { as: "account"; accountId: string; received?: number }
  | { as: "money"; accountId: string; currency: string; minor: number }
  | { as: "income" }
  | { as: "spent"; categoryId: string }
  | { as: "outside"; costMinor: number };

/** Writes it as the user says; what the ledger said against it, or null. */
export async function answer(accountId: string, item: Waiting, as: Answer): Promise<string | null> {
  const command = answerCommand(accountId, item, as);
  if (!command) return "";
  const [error] = applyAll([command]);
  if (error) return error;
  drop(accountId, item);
  await settle();
  return null;
}

function drop(accountId: string, item: Waiting): void {
  const queue = queues()[accountId] ?? EMPTY;
  setQueue(accountId, { ...queue, waiting: queue.waiting.filter((other) => other.movement.id !== item.movement.id) });
}

/** Leaves it out of the ledger for good. */
export function ignore(accountId: string, item: Waiting): void {
  drop(accountId, item);
  const queue = queues()[accountId] ?? EMPTY;
  setQueue(accountId, { ...queue, ignored: [...queue.ignored, item.movement] });
}

function answerCommand(accountId: string, { movement, valueMinor }: Waiting, as: Answer): Command | null {
  const [leg] = movement.legs;
  const into = movement.kind === "in";
  const quantity = Math.abs(leg.amount);
  const cash = legType(leg) === "cash";
  if (cash) addBookCurrency(leg.code);
  const id = commandId(accountId, movement);
  const common = { ...marks(accountId, movement), ...atTime(movement) };
  const instrument = cash ? null : instrumentOf(leg);
  if (!cash && !instrument) return null;
  switch (as.as) {
    case "account": {
      const received = as.received ?? quantity - (into ? 0 : movementFee(movement));
      const [from, to] = into ? [as.accountId, accountId] : [accountId, as.accountId];
      const command = transferCommand(
        { accountId: from, movement: { ...movement, legs: [{ ...leg, amount: -quantity }] } },
        { accountId: to, received },
      );
      return command && { id, payload: { ...command.payload, refs: common.refs } };
    }
    case "money": {
      if (cash) {
        const own = minorOf(quantity, leg.code);
        const { at_time: occurred_time, ...rest } = common;
        return {
          id,
          payload: {
            ...rest, occurred_time, type: "post_transfer",
            ...(into
              ? { from_account_id: as.accountId, to_account_id: accountId, amount_minor: as.minor, currency: as.currency, to_amount_minor: own, to_currency: leg.code }
              : { from_account_id: accountId, to_account_id: as.accountId, amount_minor: own, currency: leg.code, to_amount_minor: as.minor, to_currency: as.currency }),
          },
        };
      }
      const currency = valuedIn(leg);
      const value = worth({ code: as.currency, amount: as.minor * 10 ** (8 - scaleOf(as.currency)) }, movement.at, currency);
      if (value === null) return null;
      return {
        id,
        payload: {
          ...common, type: "record_trade", account_id: accountId, cash_account_id: as.accountId, instrument_id: instrument,
          side: into ? "buy" : "sell", quantity_scaled: quantity, price_scaled: 0, paid_minor: value,
          ...(as.currency === currency ? {} : { cash_currency: as.currency, cash_amount_minor: as.minor }),
        },
      };
    }
    case "income":
      return commandFor(accountId, { ...movement, kind: "reward" });
    case "spent": {
      const command = commandFor(accountId, { ...movement, kind: "fee" });
      return command && { id, payload: { ...command.payload, category_id: as.categoryId } };
    }
    case "outside": {
      if (cash) {
        return { id, payload: { type: "adjust_balance", account_id: accountId, amount_minor: minorOf(leg.amount, leg.code), currency: leg.code, occurred_on: dayOf(movement.at) } };
      }
      if (leg.type === "perp") {
        // Held on credit: what it cost is owed in the account's dollars.
        const entry = worth({ code: shown().baseCurrency, amount: (valueMinor ?? 0) * 10 ** (8 - scaleOf(shown().baseCurrency)) }, movement.at, "USD") ?? 0;
        return { id, payload: { ...common, type: "record_trade", account_id: accountId, instrument_id: instrument, side: into ? "buy" : "sell", quantity_scaled: quantity, price_scaled: 0, paid_minor: entry } };
      }
      const cost = worth({ code: shown().baseCurrency, amount: as.costMinor * 10 ** (8 - scaleOf(shown().baseCurrency)) }, movement.at, valuedIn(leg));
      return {
        id,
        payload: {
          ...common, type: "transfer_holding", instrument_id: instrument, quantity_scaled: quantity, cost_minor: into ? cost ?? 0 : 0,
          from_account_id: into ? "acc-none" : accountId, to_account_id: into ? accountId : "acc-none",
        },
      };
    }
  }
}

/** The account the user named for an earlier one with the same address: a
 * first guess for the form, never written by itself. */
export function guess(accountId: string, { movement }: Waiting): string | null {
  if (!movement.address) return null;
  const ref = addressRef(movement.address);
  const earlier = shown().transactions.find((entry) => entry.primitive === "transfer" && !entry.reversedBy && entry.refs.includes(ref));
  const other = earlier && (movement.kind === "in" ? earlier.accountId : earlier.toAccountId);
  return other && other !== accountId && other !== "acc-none" ? other : null;
}
