// Subscriptions and bills: what the plans take this month, what each costs a
// year, the card statements still open, and payments that come back regularly
// but have no plan yet.

import { computed, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import type { Plan, PlanOccurrence, Snapshot } from "wealth-native";
import { convertMinor } from "../analytics/reports";
import { canWrite, money, planSchedule, shown, today } from "../data/state";
import { secureGet, secureSet } from "../settings/security";
import { openAccountDetail } from "../shell/links";
import { Button, Card, SectionTitle } from "../ui/ui";
import { FREQUENCIES, frequencyLabel } from "./shared";

const IGNORED_KEY = "wealth.bills.ignored";
const PER_YEAR: Record<string, number> = { daily: 365, weekly: 52, monthly: 12, yearly: 1 };

const ignored = signal<string[]>([]);
let ignoredLoaded = false;

/** A plan that keeps costing money until it is stopped. */
function isSubscription(plan: Plan): boolean {
  return plan.planType === "recurring" && plan.kind === "expense";
}

function yearlyMinor(plan: Plan): number {
  return Math.round((plan.amountMinor * (PER_YEAR[plan.frequency] ?? 0)) / plan.interval);
}

const isBill = (plan: Plan | undefined): plan is Plan =>
  plan !== undefined && (isSubscription(plan) || plan.planType === "installment" || plan.planType === "loan");

function nextDay(day: string, frequency: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (frequency === "weekly") date.setUTCDate(date.getUTCDate() + 7);
  else {
    // The 31st becomes the shorter month's last day.
    const wanted = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + (frequency === "yearly" ? 12 : 1));
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(wanted, last));
  }
  return date.toISOString().slice(0, 10);
}

export interface RecurringGuess {
  payee: string;
  frequency: string;
  /** The latest payment. */
  amountMinor: number;
  currency: string;
  scale: number;
  accountId: string;
  categoryId: string;
  /** When the next one is expected. */
  nextOn: string;
}

/** Days between payments and how many it takes to call them regular. */
const RHYTHMS = [
  { frequency: "weekly", min: 6, max: 8, payments: 4 },
  { frequency: "monthly", min: 26, max: 35, payments: 3 },
  { frequency: "yearly", min: 355, max: 376, payments: 2 },
];

/** Payees paid about the same at a steady rhythm that no plan covers. One
 * whose next payment is well overdue has ended. */
export function recurringGuesses(snapshot: Snapshot, day: string): RecurringGuess[] {
  const covered = new Set(snapshot.plans.flatMap((plan) => [plan.payee, plan.name]));
  const byPayee = new Map<string, Snapshot["transactions"]>();
  for (const item of snapshot.transactions) {
    if (item.primitive !== "expense" || item.reversedBy || item.planId || !item.payee || covered.has(item.payee)) continue;
    const key = `${item.payee}|${item.currency}`;
    byPayee.set(key, [...(byPayee.get(key) ?? []), item]);
  }
  const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
  return [...byPayee.values()].flatMap((payments): RecurringGuess[] => {
    // Newest first, as the ledger lists them.
    const last = payments[0];
    const rhythm = RHYTHMS.find(({ min, max, payments: needed }) => {
      const recent = payments.slice(0, needed);
      const amounts = recent.map((item) => item.amountMinor);
      return recent.length === needed
        && recent.slice(1).every((item, index) => {
          const gap = days(item.occurredOn, recent[index].occurredOn);
          return gap >= min && gap <= max;
        })
        && Math.max(...amounts) <= Math.min(...amounts) * 1.25
        && days(last.occurredOn, day) <= max + 7;
    });
    if (!rhythm) return [];
    return [{
      payee: last.payee,
      frequency: rhythm.frequency,
      amountMinor: last.amountMinor,
      currency: last.currency,
      scale: last.scale,
      accountId: last.accountId,
      categoryId: last.categoryId,
      nextOn: nextDay(last.occurredOn, rhythm.frequency),
    }];
  });
}

function Figure(props: { label: string; value: string; testID: string }) {
  return (
    <View class="min-w-28 flex-1 gap-1">
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Text testID={props.testID} class="text-lg font-semibold text-foreground">{props.value}</Text>
    </View>
  );
}

export function BillsSection(props: { onPlan: (guess: RecurringGuess) => void }) {
  if (!ignoredLoaded) {
    ignoredLoaded = true;
    void secureGet(IGNORED_KEY).then((raw) => {
      if (raw) ignored.set(JSON.parse(raw) as string[]);
    }).catch(() => undefined);
  }
  const plans = computed(() => new Map(shown().plans.map((plan) => [plan.id, plan])));
  const month = computed((): PlanOccurrence[] => {
    const start = `${today().slice(0, 7)}-01`;
    const last = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0)).toISOString().slice(0, 10);
    return planSchedule(start, last).filter((item) => isBill(plans().get(item.planId)) && item.status !== "skipped");
  });
  const inBase = (minor: number, currency: string) =>
    convertMinor(minor, currency, shown().baseCurrency, shown().fxRates);
  const sum = (rows: { amountMinor: number; currency: string }[]) =>
    money(rows.reduce((total, row) => total + inBase(row.amountMinor, row.currency).minor, 0), shown().baseScale, shown().baseCurrency);
  const subscriptions = () =>
    shown().plans
      .filter((plan) => isSubscription(plan) && !plan.pausedOn && (!plan.endOn || plan.endOn >= today()))
      .map((plan) => ({ plan, currency: plan.currency, amountMinor: yearlyMinor(plan) }))
      .sort((left, right) => inBase(right.amountMinor, right.currency).minor - inBase(left.amountMinor, left.currency).minor);
  const cards = () => shown().creditCards.filter((card) => card.remainingMinor > 0);
  const guesses = computed(() => recurringGuesses(shown(), today()).filter((guess) => !ignored().includes(guess.payee)));
  const missingFx = () =>
    [...month(), ...subscriptions()].some((row) => inBase(row.amountMinor, row.currency).missing);
  const statusText = (item: PlanOccurrence) =>
    t(item.status === "posted" ? "bills.paid" : item.scheduledOn <= today() ? "bills.toConfirm" : "bills.upcoming");
  const ignore = (payee: string) => {
    const next = [...ignored(), payee];
    ignored.set(next);
    void secureSet(IGNORED_KEY, JSON.stringify(next));
  };
  return (
    <View testID="bills" class="gap-5">
      <Card class="gap-3">
        <View class="flex-row flex-wrap gap-4">
          <Figure testID="bills-due" label={t("bills.due")} value={sum(month().filter((item) => item.status === "planned"))} />
          <Figure testID="bills-paid" label={t("bills.paidThisMonth")} value={sum(month().filter((item) => item.status === "posted"))} />
          <Figure testID="bills-yearly" label={t("bills.yearly")} value={sum(subscriptions())} />
        </View>
        <If when={missingFx()}><Text class="text-xs text-down">{t("bills.missingFx")}</Text></If>
      </Card>

      <If when={guesses().length > 0}>
        <View testID="bills-guesses" class="gap-2">
          <SectionTitle>{t("bills.guesses")}</SectionTitle>
          <Text class="text-xs text-muted-foreground">{t("bills.guessesHint")}</Text>
          <View class="rounded-(--radius) border border-border bg-card px-4">
            <Each of={guesses()} key={(guess) => guess.payee}>
              {(guess) => (
                <View class="flex-row flex-wrap items-center gap-2 border-b border-border py-2.5">
                  <View class="min-w-48 flex-1 gap-0.5">
                    <Text class="text-sm text-foreground">{guess().payee}</Text>
                    <Text class="text-xs text-muted-foreground">
                      {t("bills.guess", {
                        frequency: t(FREQUENCIES.find((item) => item.id === guess().frequency)?.label ?? ""),
                        amount: money(guess().amountMinor, guess().scale, guess().currency),
                        day: guess().nextOn,
                      })}
                    </Text>
                  </View>
                  <View class="flex-row">
                    <Button testID={`bills-plan-${guess().payee}`} variant="quiet" label={t("bills.plan")} disabled={!canWrite()} onPress={() => props.onPlan(guess())} />
                    <Button testID={`bills-ignore-${guess().payee}`} variant="quiet" label={t("bills.ignore")} onPress={() => ignore(guess().payee)} />
                  </View>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>

      <View class="gap-2">
        <SectionTitle>{t("bills.month")}</SectionTitle>
        <If when={month().length > 0} else={<Text testID="bills-month-empty" class="text-sm text-muted-foreground">{t("bills.monthEmpty")}</Text>}>
          <View class="rounded-(--radius) border border-border bg-card px-4">
            <Each of={month()} key={(item) => item.id}>
              {(item) => (
                <View testID={`bill-${item().planName}-${item().scheduledOn}`} class="flex-row items-center gap-3 border-b border-border py-2.5" classList={{ "opacity-60": item().status === "posted" }}>
                  <View class="flex-1 gap-0.5">
                    <Text class="text-sm text-foreground">{item().planName}</Text>
                    <Text class="text-xs text-muted-foreground">{`${item().scheduledOn} · ${statusText(item())}`}</Text>
                  </View>
                  <Text class="text-sm font-medium text-foreground">{money(item().amountMinor, item().scale, item().currency)}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>

      <If when={cards().length > 0}>
        <View class="gap-2">
          <SectionTitle>{t("bills.cards")}</SectionTitle>
          <View class="rounded-(--radius) border border-border bg-card px-4">
            <Each of={cards()} key={(card) => card.accountId}>
              {(card) => (
                <View role="button" testID={`bill-card-${card().accountName}`} onPress={() => openAccountDetail(card().accountId)} class="flex-row items-center gap-3 border-b border-border py-2.5 active:opacity-70">
                  <View class="flex-1 gap-0.5">
                    <Text class="text-sm text-foreground">{card().accountName}</Text>
                    <Text class="text-xs text-muted-foreground">{t("bills.cardDue", { day: card().dueOn })}</Text>
                  </View>
                  <Text class="text-sm font-medium text-foreground">{money(card().remainingMinor, card().scale, card().currency)}</Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>

      <If when={subscriptions().length > 0}>
        <View class="gap-2">
          <SectionTitle>{t("bills.subscriptions")}</SectionTitle>
          <View class="rounded-(--radius) border border-border bg-card px-4">
            <Each of={subscriptions()} key={(row) => row.plan.id}>
              {(row) => (
                <View testID={`subscription-${row().plan.name}`} class="flex-row items-center gap-3 border-b border-border py-2.5">
                  <View class="flex-1 gap-0.5">
                    <Text class="text-sm text-foreground">{row().plan.name}</Text>
                    <Text class="text-xs text-muted-foreground">
                      {`${frequencyLabel(row().plan)} · ${money(row().plan.amountMinor, row().plan.scale, row().plan.currency)}`}
                    </Text>
                  </View>
                  <Text class="text-sm font-medium text-foreground">
                    {t("bills.perYear", { amount: money(row().amountMinor, row().plan.scale, row().plan.currency) })}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>
    </View>
  );
}
