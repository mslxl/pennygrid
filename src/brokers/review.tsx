// The accounts' part of the review page: coins and money that came or went
// without the venue saying from or to where. The user says it, and only then
// is anything written.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Account } from "wealth-native";
import { accountLabel } from "../accounts/noAccount";
import { FIAT } from "../adapters/coins";
import { fromScaled, toScaled } from "../adapters/http";
import { decimalText, money, parseMinor, shown } from "../data/state";
import { lt } from "../i18n/runtime";
import { amountsMasked } from "../settings/security";
import { AccountBadge, AccountPicker, CategoryPicker } from "../ui/pickers";
import { DetailLines, GroupLine, Quiet, ReviewRow, RowNote } from "../ui/reviewRow";
import { Action, Chip } from "../ui/ui";
import { answer, guess, heldBack, ignore, pendingMovements, type Answer, type Waiting } from "./movements";

type Choice = Answer["as"];

const field = "rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground";
const short = (text: string) => (text.length > 20 ? `${text.slice(0, 10)}…${text.slice(-6)}` : text);
const scaleOf = (code: string) => shown().currencies.find((item) => item.code === code)?.scale ?? 2;
const open = () => shown().accounts.filter((account) => !account.archived);

/** What it can have been, the likeliest first. */
function choicesFor({ movement, reason }: Waiting): Choice[] {
  const [leg] = movement.legs;
  // A contract does not move between accounts.
  if (leg.type === "perp") return ["outside"];
  if (movement.kind === "out") return FIAT.has(leg.code) ? ["money", "spent", "outside"] : ["account", "money", "spent", "outside"];
  if (FIAT.has(leg.code)) return reason === "opening" ? ["outside", "money", "income"] : ["money", "income", "outside"];
  return reason === "opening" ? ["outside", "account", "money", "income"] : ["account", "money", "income", "outside"];
}

function when(at: number): string {
  const date = new Date(at);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

function MovementRow(props: { accountId: string; item: Waiting }) {
  const { accountId, item } = props;
  const { movement, reason, valueMinor } = item;
  const [leg] = movement.legs;
  const into = movement.kind === "in";
  const cash = FIAT.has(leg.code) && !leg.type;
  const quantity = Math.abs(leg.amount);
  const fee = (movement.fees ?? []).reduce((sum, other) => sum + other.amount, 0);
  const guessed = guess(accountId, item);
  const choices = choicesFor(item);
  const choice = signal<Choice>(movement.paid ? "money" : guessed && !cash ? "account" : choices[0]);
  const other = signal(guessed ?? "");
  const currency = signal(movement.paid?.code ?? "");
  const paid = signal(movement.paid ? fromScaled(Math.abs(movement.paid.amount)) : "");
  const received = signal(fromScaled(quantity - (into ? 0 : fee)));
  const cost = signal(valueMinor === null ? "" : decimalText(valueMinor, shown().baseScale));
  const category = signal("");
  const failure = signal("");
  const busy = signal(false);

  const account = () => open().find((candidate) => candidate.id === accountId);
  const candidates = (): Account[] =>
    open().filter((candidate) => (choice() === "account" ? candidate.kind === "investment" && candidate.id !== accountId : candidate.id !== accountId || !cash));
  const target = () => candidates().find((candidate) => candidate.id === other());
  const held = () => {
    const at = target();
    if (!at) return [];
    return at.multiCurrency ? at.currencies : [at.primaryCurrency];
  };
  /** The money on the other side, the account's own where nothing else fits. */
  const moneyIn = () => (held().includes(currency()) ? currency() : cash && held().includes(leg.code) ? leg.code : held()[0] ?? "");
  const same = () => cash && moneyIn() === leg.code;

  const given = (): Answer | null => {
    switch (choice()) {
      case "account": {
        const arrived = toScaled(received());
        return target() && arrived !== null && arrived > 0 ? { as: "account", accountId: other(), received: into ? undefined : arrived } : null;
      }
      case "money": {
        const minor = same() ? parseMinor(fromScaled(quantity), scaleOf(leg.code)) : parseMinor(paid(), scaleOf(moneyIn()));
        return target() && minor !== null && minor > 0 ? { as: "money", accountId: other(), currency: moneyIn(), minor } : null;
      }
      case "income": return { as: "income" };
      case "spent": return category() ? { as: "spent", categoryId: category() } : null;
      case "outside": {
        if (cash || !into) return { as: "outside", costMinor: 0 };
        const minor = parseMinor(cost(), shown().baseScale);
        return minor !== null && minor >= 0 ? { as: "outside", costMinor: minor } : null;
      }
    }
  };
  const confirm = async () => {
    const said = given();
    if (!said || busy()) return;
    busy.set(true);
    const error = await answer(accountId, item, said);
    busy.set(false);
    if (error !== null) failure.set(error ? lt(error) : t("broker.review.noPrice"));
  };
  const amountText = () => (amountsMasked() ? "••••" : `${into ? "+" : "−"}${fromScaled(quantity)}`);
  const label = (id: Choice) => t(`broker.review.${into ? "in" : "out"}.${cash && id === "money" ? "cash" : id}`);
  return (
    <ReviewRow
      testID={`movement-${leg.code}`}
      badge={account() ? <AccountBadge account={account()!} /> : <View />}
      title={`${amountText()} ${leg.name ?? leg.code}`}
      subtitle={[accountLabel(accountId, account()?.name ?? ""), when(movement.at)].join(" · ")}
      details={() => (
        <DetailLines
          lines={[
            t(`broker.review.reason.${reason}${reason === "unknown" ? (into ? "In" : "Out") : ""}`),
            ...(movement.address ? [short(movement.address)] : []),
            ...(movement.note ? [movement.note] : []),
          ]}
        />
      )}
      amount={<Text class="text-sm text-muted-foreground">{valueMinor === null ? "" : `≈ ${money(valueMinor, shown().baseScale, shown().baseCurrency)}`}</Text>}
      decisions={
        <>
          <Quiet label={t("broker.review.ignore")} testID={`movement-ignore-${leg.code}`} onPress={() => ignore(accountId, item)} />
          <If when={given() !== null}>
            <Action primary label={t("broker.review.confirm")} testID={`movement-confirm-${leg.code}`} onPress={() => void confirm()} />
          </If>
        </>
      }
    >
      <View class="w-full gap-2 pl-12">
        <View class="flex-row flex-wrap gap-2">
          <Each of={choices} key={(id) => id}>
            {(id) => (
              <Chip testID={`movement-${leg.code}-${id()}`} label={label(id())} selected={choice() === id()} onPress={() => { choice.set(id()); failure.set(""); }} />
            )}
          </Each>
        </View>
        <If when={choice() === "account" || choice() === "money"}>
          <View class="flex-row">
            <AccountPicker
              testID={`movement-${leg.code}-other`}
              accounts={candidates()}
              value={target()}
              label={target() ? undefined : t("broker.review.pickAccount")}
              onPick={(id) => other.set(id)}
            />
          </View>
        </If>
        <If when={choice() === "account" && !into}>
          <View class="gap-1">
            <Text class="text-xs text-muted-foreground">{t("broker.review.received", { code: leg.code })}</Text>
            <Input testID={`movement-${leg.code}-received`} value={received()} onChange={(event) => received.set(event.value)} class={field} />
          </View>
        </If>
        <If when={choice() === "money" && target() !== undefined && !same()}>
          <View class="gap-1">
            <If when={held().length > 1}>
              <View class="flex-row flex-wrap gap-2">
                <Each of={held()} key={(code) => code}>
                  {(code) => <Chip testID={`movement-${leg.code}-in-${code()}`} label={code()} selected={moneyIn() === code()} onPress={() => currency.set(code())} />}
                </Each>
              </View>
            </If>
            <Text class="text-xs text-muted-foreground">{t(into ? "broker.review.paid" : "broker.review.got", { code: moneyIn() })}</Text>
            <Input testID={`movement-${leg.code}-paid`} value={paid()} onChange={(event) => paid.set(event.value)} class={field} />
          </View>
        </If>
        <If when={choice() === "spent"}>
          <CategoryPicker
            testID={`movement-${leg.code}-category`}
            categories={shown().categories.filter((item) => item.kind === "expense")}
            selected={category()}
            onPick={(id) => category.set(id)}
          />
        </If>
        <If when={choice() === "outside" && into && !cash}>
          <View class="gap-1">
            <Text class="text-xs text-muted-foreground">{t("broker.review.cost", { code: shown().baseCurrency })}</Text>
            <Input testID={`movement-${leg.code}-cost`} value={cost()} onChange={(event) => cost.set(event.value)} class={field} />
          </View>
        </If>
      </View>
      <If when={failure() !== ""}><RowNote alert testID={`movement-${leg.code}-error`} text={failure()} /></If>
    </ReviewRow>
  );
}

export function MovementQueue() {
  const openings = () => pendingMovements().filter(({ item }) => item.reason === "opening" && item.valueMinor !== null);
  const confirmOpenings = async () => {
    for (const { accountId, item } of openings()) await answer(accountId, item, { as: "outside", costMinor: item.valueMinor ?? 0 });
  };
  return (
    <If when={pendingMovements().length > 0}>
      <View testID="movement-queue" class="gap-1">
        <GroupLine left={t("broker.review.title")} right={t("broker.review.nothingYet")} />
        <If when={openings().length > 1}>
          <View class="flex-row items-center gap-3 py-2">
            <Text class="min-w-0 flex-1 text-xs text-muted-foreground">{t("broker.review.openingsDetail")}</Text>
            <Action label={t("broker.review.openings", { count: openings().length })} testID="movement-openings" onPress={() => void confirmOpenings()} />
          </View>
        </If>
        <If when={heldBack() > 0}>
          <Text testID="movement-held" class="py-1 text-xs text-muted-foreground">{t("broker.warning.heldBack", { count: heldBack() })}</Text>
        </If>
        <Each of={pendingMovements()} key={({ accountId, item }) => `${accountId}:${item.movement.id}`}>
          {(entry) => <MovementRow accountId={entry().accountId} item={entry().item} />}
        </Each>
      </View>
    </If>
  );
}
