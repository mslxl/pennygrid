// What the ledger list is filtered by, the sheet that sets it, and the pills
// that show it over the list. A long choice (an account, a category, a payee,
// an event) is one row with its value; its options open as a list of their own.

import { signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { JSX } from "nsh";
import type { Transaction } from "wealth-native";
import { noAccount } from "../accounts/noAccount";
import { shown, today } from "../data/state";
import { exportCsv, ExportMessage, transactionsCsv } from "../settings/export";
import { Icon } from "../ui/icons";
import {
  AccountBadge,
  categoryById,
  CategoryBadge,
  categoryLabel,
  categoryPath,
  DateTimeField,
  SwitchRow,
} from "../ui/pickers";
import { Button, Chip, layout } from "../ui/ui";
import { liveEvents } from "./events";
import { payees } from "./payees";
import { eventName, filterTransactions, keptTransactions } from "./search";

const PAGE = 200;
/** Lists longer than this can be searched. */
const SEARCHED = 8;
const FIELD = "rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground";

export const query = signal("");
const kindFilter = signal("all");
const accountFilter = signal("");
const categoryFilter = signal("");
const payeeFilter = signal("");
const eventFilter = signal("");
export const awaitingFilter = signal(false);
const deletedShown = signal(false);
const fromFilter = signal("");
const toFilter = signal("");
const minFilter = signal("");
const maxFilter = signal("");

/** How many of the matching rows the list shows. */
export const limit = signal(PAGE);
export const resetPage = () => limit.set(PAGE);
export const showMore = () => limit.set(limit() + PAGE);

type Field = "account" | "category" | "payee" | "event";
const FIELDS: { id: Field; label: string }[] = [
  { id: "account", label: "activity.filter.account" },
  { id: "category", label: "activity.field.category" },
  { id: "payee", label: "activity.field.payee" },
  { id: "event", label: "activity.field.event" },
];
const CHOSEN = { account: accountFilter, category: categoryFilter, payee: payeeFilter, event: eventFilter };

export const filtersOpen = signal(false);
/** The field whose options are listed in the sheet. */
const picking = signal<Field | null>(null);
const optionQuery = signal("");
const customDates = signal(false);

export const pickingOption = () => picking() !== null;
export const leaveOptions = () => picking.set(null);

export function closeFilters(): void {
  filtersOpen.set(false);
  picking.set(null);
}

export function filtersTitle(): string {
  const field = FIELDS.find((item) => item.id === picking());
  return t(field?.label ?? "activity.sheet.filters");
}

export function clearFilters(): void {
  for (const filter of [query, accountFilter, categoryFilter, payeeFilter, eventFilter, fromFilter, toFilter, minFilter, maxFilter]) {
    filter.set("");
  }
  kindFilter.set("all");
  awaitingFilter.set(false);
  deletedShown.set(false);
  customDates.set(false);
  resetPage();
}

/** Leaves only the entries of one payee or event, or those waiting for
 * reimbursement. */
export function filterOnly(filter: { payee?: string; eventId?: string; awaiting?: boolean }): void {
  clearFilters();
  awaitingFilter.set(filter.awaiting ?? false);
  payeeFilter.set(filter.payee ?? "");
  eventFilter.set(filter.eventId ?? "");
}

function amountValue(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** What the filters choose from. */
export const listed = (): Transaction[] => (deletedShown() ? shown().transactions : keptTransactions());

export const filtered = (): Transaction[] =>
  filterTransactions(shown().transactions, {
    query: query(),
    kind: kindFilter(),
    accountId: accountFilter(),
    categoryId: categoryFilter(),
    payee: payeeFilter(),
    eventId: eventFilter(),
    awaiting: awaitingFilter(),
    hideDeleted: !deletedShown(),
    from: fromFilter(),
    to: toFilter(),
    minAmount: amountValue(minFilter()),
    maxAmount: amountValue(maxFilter()),
  });

// ---------- periods ----------

/** The first and last day of a run of months, `first` months from this one. */
function months(first: number, count: number): { from: string; to: string } {
  const [year, month] = today().split("-").map(Number);
  const iso = (day: Date) => day.toISOString().slice(0, 10);
  return {
    from: iso(new Date(Date.UTC(year, month - 1 + first, 1))),
    to: iso(new Date(Date.UTC(year, month - 1 + first + count, 0))),
  };
}

function periods(): { id: string; from: string; to: string }[] {
  const year = today().slice(0, 4);
  return [
    { id: "all", from: "", to: "" },
    { id: "thisMonth", ...months(0, 1) },
    { id: "lastMonth", ...months(-1, 1) },
    { id: "threeMonths", ...months(-2, 3) },
    { id: "thisYear", from: `${year}-01-01`, to: `${year}-12-31` },
  ];
}

/** The offered period that is chosen; none for days picked by hand. */
const period = () => (customDates() ? undefined : periods().find((item) => item.from === fromFilter() && item.to === toFilter()));

function setDays(from: string, to: string): void {
  fromFilter.set(from);
  toFilter.set(to);
  resetPage();
}

function PeriodField() {
  // An end past the other one takes it along.
  const ends = [
    {
      id: "from",
      label: "activity.filter.from",
      value: fromFilter,
      pick: (day: string) => setDays(day, toFilter() < day ? day : toFilter()),
    },
    {
      id: "to",
      label: "activity.filter.to",
      value: toFilter,
      pick: (day: string) => setDays(fromFilter() > day ? day : fromFilter(), day),
    },
  ];
  return (
    <View class="gap-2">
      <Text class="text-xs font-medium text-muted-foreground">{t("activity.field.date")}</Text>
      <View class="flex-row flex-wrap gap-2">
        <Each of={periods()} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={t(`activity.period.${item().id}`)}
              testID={`filter-period-${item().id}`}
              selected={period()?.id === item().id}
              onPress={() => {
                customDates.set(false);
                setDays(item().from, item().to);
              }}
            />
          )}
        </Each>
        <Chip
          label={t("activity.period.custom")}
          testID="filter-period-custom"
          selected={customDates()}
          onPress={() => {
            if (fromFilter() === "") setDays(months(0, 1).from, today());
            customDates.set(true);
          }}
        />
      </View>
      <If when={customDates()}>
        <View class="flex-row gap-2">
          <Each of={ends} key={(end) => end.id}>
            {(end) => (
              <View class="flex-1 gap-1">
                <Text class="text-xs text-muted-foreground">{t(end().label)}</Text>
                <DateTimeField
                  dayOnly
                  testID={`filter-${end().id}`}
                  value={end().value()}
                  onChange={end().pick}
                  accessibilityLabel={t(end().label)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5"
                />
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

// ---------- accounts, categories, payees and events ----------

interface Option {
  id: string;
  /** The part of its test id after the field's, when not its id. */
  key?: string;
  label: string;
  count: number;
  /** Under the option before it. */
  nested?: boolean;
  /** Also found by this. */
  group?: string;
  badge?: () => JSX.Element;
}

/** How many entries each of `ids` names. */
function tally(ids: (transaction: Transaction) => string[]): (id: string) => number {
  const counts = new Map<string, number>();
  for (const transaction of listed()) {
    for (const id of new Set(ids(transaction))) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return (id) => counts.get(id) ?? 0;
}

function accountOptions(): Option[] {
  const count = tally((transaction) => [transaction.accountId, transaction.toAccountId]);
  return [...shown().accounts.filter((account) => !account.archived || account.id === accountFilter()), noAccount()]
    .map((account) => ({
      id: account.id,
      label: account.name,
      count: count(account.id),
      badge: () => <AccountBadge size="sm" account={account} />,
    }))
    .filter((option) => option.count > 0 || option.id === accountFilter());
}

/** The categories in use, the most used first, each over its subcategories. */
function categoryOptions(): Option[] {
  const count = tally((transaction) => [transaction.categoryId, categoryById(transaction.categoryId)?.parentId ?? ""]);
  const used = shown()
    .categories.filter((category) => kindFilter() === "all" || category.kind === kindFilter())
    .filter((category) => count(category.id) > 0 || category.id === categoryFilter())
    .sort((left, right) => count(right.id) - count(left.id));
  const option = (category: (typeof used)[number]): Option => ({
    id: category.id,
    label: categoryLabel(category),
    count: count(category.id),
    nested: category.parentId !== "",
    group: categoryPath(category.id),
    badge: () => <CategoryBadge size="sm" id={category.id} name={category.name} />,
  });
  return used
    .filter((category) => !category.parentId)
    .flatMap((top) => [option(top), ...used.filter((category) => category.parentId === top.id).map(option)]);
}

function payeeOptions(): Option[] {
  const options = payees().map((payee) => ({ id: payee.name, label: payee.name, count: payee.count }));
  const chosen = payeeFilter();
  return !chosen || options.some((option) => option.id === chosen) ? options : [{ id: chosen, label: chosen, count: 0 }, ...options];
}

function eventOptions(): Option[] {
  const count = tally((transaction) => [transaction.eventId]);
  return liveEvents(eventFilter()).map((event) => ({ id: event.id, key: event.name, label: event.name, count: count(event.id) }));
}

const OPTIONS: Record<Field, () => Option[]> = {
  account: accountOptions,
  category: categoryOptions,
  payee: payeeOptions,
  event: eventOptions,
};

/** How a field's choice reads, or empty when all are shown. */
function chosenLabel(field: Field): string {
  const id = CHOSEN[field]();
  if (!id) return "";
  if (field === "account") return [...shown().accounts, noAccount()].find((account) => account.id === id)?.name ?? "";
  if (field === "category") return categoryPath(id);
  return field === "event" ? eventName(id) : id;
}

function FieldRows() {
  const fields = () => FIELDS.filter((field) => OPTIONS[field.id]().length > 0);
  return (
    <View class="rounded-(--radius) border border-border bg-card">
      <Each of={fields()} key={(field) => field.id}>
        {(field) => (
          <View
            role="button"
            testID={`filter-${field().id}`}
            onPress={() => {
              optionQuery.set("");
              picking.set(field().id);
            }}
            class="flex-row items-center gap-3 px-4 py-3 active:opacity-70"
            classList={{ "border-t border-border": fields()[0].id !== field().id }}
          >
            <Text class="text-sm text-foreground">{t(field().label)}</Text>
            <Text
              class="min-w-0 flex-1 truncate text-right text-sm"
              classList={{
                "font-medium text-primary": chosenLabel(field().id) !== "",
                "text-muted-foreground": chosenLabel(field().id) === "",
              }}
            >
              {chosenLabel(field().id) || t("activity.kind.all")}
            </Text>
            <Icon size="sm" name="forward" color={token("muted-foreground")} />
          </View>
        )}
      </Each>
    </View>
  );
}

function OptionRow(props: { option: Option; selected: boolean; testID: string; onPress: () => void }) {
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      class="flex-row items-center gap-3 rounded-(--radius) px-2 py-2.5 active:opacity-70"
      classList={{ "bg-muted": props.selected, "ml-10": props.option.nested === true }}
    >
      {props.option.badge?.()}
      <Text class="min-w-0 flex-1 truncate text-sm text-foreground">{props.option.label}</Text>
      <If when={props.selected}>
        <Icon size="sm" name="check" color={token("primary")} />
      </If>
      <Text class="text-xs text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>{String(props.option.count)}</Text>
    </View>
  );
}

/** One field's options; a press takes one and goes back to the filters. */
function FieldOptions(props: { field: Field }) {
  const options = OPTIONS[props.field]();
  const matching = () => {
    const typed = optionQuery().trim().toLocaleLowerCase();
    return options.filter((option) => `${option.label}\n${option.group ?? ""}`.toLocaleLowerCase().includes(typed));
  };
  const pick = (id: string) => {
    CHOSEN[props.field].set(id);
    resetPage();
    picking.set(null);
  };
  return (
    <View class="gap-3">
      <If when={options.length > SEARCHED}>
        <Input
          testID="filter-option-query"
          value={optionQuery()}
          placeholder={t("activity.filter.searchOptions")}
          onChange={(event) => optionQuery.set(event.value)}
          class={FIELD}
        />
      </If>
      <View class="gap-0.5">
        <If when={optionQuery().trim() === ""}>
          <OptionRow
            option={{ id: "", label: t("activity.kind.all"), count: listed().length }}
            testID={`filter-${props.field}-all`}
            selected={CHOSEN[props.field]() === ""}
            onPress={() => pick("")}
          />
        </If>
        <Each of={matching()} key={(option) => option.id}>
          {(option) => (
            <OptionRow
              option={option()}
              testID={`filter-${props.field}-${option().key ?? option().id}`}
              selected={CHOSEN[props.field]() === option().id}
              onPress={() => pick(option().id)}
            />
          )}
        </Each>
      </View>
      <If when={matching().length === 0}>
        <Text class="py-6 text-center text-sm text-muted-foreground">{t("activity.filter.noOptions")}</Text>
      </If>
    </View>
  );
}

// ---------- the sheet and the pills ----------

const KINDS = [
  { id: "all", label: "activity.kind.all" },
  { id: "expense", label: "activity.primitive.expense" },
  { id: "income", label: "activity.primitive.income" },
  { id: "transfer", label: "activity.primitive.transfer" },
  { id: "trade", label: "activity.kind.trade" },
  { id: "adjustment", label: "activity.primitive.adjustment" },
];

/** Every filter in force but the search text, and how to take each off. */
export function activeFilters(): { id: string; label: string; clear: () => void }[] {
  const active: { id: string; label: string; clear: () => void }[] = [];
  const kind = KINDS.find((item) => item.id === kindFilter());
  if (kind && kind.id !== "all") active.push({ id: "kind", label: t(kind.label), clear: () => kindFilter.set("all") });
  if (fromFilter() || toFilter()) {
    const chosen = period();
    active.push({
      id: "period",
      label: chosen ? t(`activity.period.${chosen.id}`) : `${fromFilter()} – ${toFilter()}`,
      clear: () => {
        customDates.set(false);
        setDays("", "");
      },
    });
  }
  for (const field of FIELDS) {
    const label = chosenLabel(field.id);
    if (label) active.push({ id: field.id, label, clear: () => CHOSEN[field.id].set("") });
  }
  const [min, max] = [minFilter().trim(), maxFilter().trim()];
  if (min || max) {
    active.push({
      id: "amount",
      label: min && max ? `${min} – ${max}` : min ? `≥ ${min}` : `≤ ${max}`,
      clear: () => {
        minFilter.set("");
        maxFilter.set("");
      },
    });
  }
  if (deletedShown()) active.push({ id: "deleted", label: t("activity.filter.deleted"), clear: () => deletedShown.set(false) });
  return active;
}

/** The filters in force, over the list; a press takes one off. */
export function FilterPills() {
  return (
    <If when={activeFilters().length > 0}>
      <View testID="filter-pills" class="flex-row flex-wrap items-center gap-2">
        <Each of={activeFilters()} key={(item) => item.id}>
          {(item) => (
            <View
              role="button"
              testID={`filter-pill-${item().id}`}
              accessibilityLabel={t("activity.filter.remove", { name: item().label })}
              onPress={() => {
                item().clear();
                resetPage();
              }}
              class="max-w-full flex-row items-center gap-1.5 rounded-full bg-muted py-1.5 pl-3 pr-2.5 active:opacity-70"
            >
              <Text class="min-w-0 truncate text-xs text-foreground">{item().label}</Text>
              <Icon size="sm" name="close" color={token("muted-foreground")} />
            </View>
          )}
        </Each>
        <View role="button" testID="filter-clear" onPress={clearFilters} class="px-1 py-1.5 active:opacity-70">
          <Text class="text-xs font-medium text-primary">{t("activity.filter.clear")}</Text>
        </View>
      </View>
    </If>
  );
}

export function FilterSheet() {
  const amounts = [
    { id: "min", label: "activity.filter.min", value: minFilter },
    { id: "max", label: "activity.filter.max", value: maxFilter },
  ];
  return (
    <If
      when={picking() === null}
      else={
        <Each of={picking() ? [picking()!] : []} key={(field) => field}>
          {(field) => <FieldOptions field={field()} />}
        </Each>
      }
    >
      <View class="gap-5">
        <View class="gap-2">
          <Text class="text-xs font-medium text-muted-foreground">{t("activity.filter.kind")}</Text>
          <View class="flex-row flex-wrap gap-2">
            <Each of={KINDS} key={(item) => item.id}>
              {(item) => (
                <Chip
                  label={t(item().label)}
                  testID={`filter-kind-${item().id}`}
                  selected={kindFilter() === item().id}
                  onPress={() => {
                    kindFilter.set(item().id);
                    categoryFilter.set("");
                    resetPage();
                  }}
                />
              )}
            </Each>
          </View>
        </View>
        <PeriodField />
        <FieldRows />
        <View class="gap-2">
          <Text class="text-xs font-medium text-muted-foreground">{t("activity.filter.amount")}</Text>
          <View class="flex-row items-center gap-2">
            <Each of={amounts} key={(item) => item.id}>
              {(item) => (
                <Input
                  testID={`filter-${item().id}`}
                  value={item().value()}
                  placeholder={t(item().label)}
                  accessibilityLabel={t(item().label)}
                  keyboardType="decimal-pad"
                  onChange={(event) => {
                    item().value.set(event.value);
                    resetPage();
                  }}
                  class={`min-w-0 flex-1 ${FIELD}`}
                />
              )}
            </Each>
          </View>
        </View>
        <SwitchRow
          testID="filter-deleted"
          title={t("activity.filter.deleted")}
          detail={t("activity.filter.deletedDetail")}
          checked={deletedShown()}
          onChange={(checked) => {
            deletedShown.set(checked);
            resetPage();
          }}
        />
        <View class="gap-2">
          {/* On phones the sheet covers the list. */}
          <If when={layout() === "compact"}>
            <Button label={t("activity.filter.view", { count: filtered().length })} testID="filter-done" onPress={closeFilters} />
          </If>
          <Button
            label={t("activity.filter.export", { count: filtered().length })}
            testID="filter-export"
            variant="ghost"
            disabled={filtered().length === 0}
            onPress={() => void exportCsv("transactions", transactionsCsv(filtered()))}
          />
          <ExportMessage />
        </View>
      </View>
    </If>
  );
}
