// The last step, which may be left empty: what each account really holds now,
// in every currency it has. The file only tells what moved.

import { Scroll, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { ImportBalance, ImportPreview } from "wealth-native";
import { DEBT_KINDS } from "../accounts/accountTypes";
import { money } from "../data/state";
import { positionQuantity } from "../investments/positions";
import { AccountBadge, currencyName } from "../ui/pickers";
import { layout } from "../ui/ui";
import { destinationsOf, lookOf, nameOf } from "./importAccounts";
import type { Destination } from "./importAccounts";
import { INPUT } from "./importParts";
import { balanceKey, balances, enteredBalance, preview, setBalance } from "./importState";

/** An amount of an account, a debt as what is owed. */
export function balanceText(balance: ImportBalance, minor: number, kind: string): string {
  if (balance.coin) return `${positionQuantity(minor)} ${balance.currency}`;
  return money(DEBT_KINDS.includes(kind) && minor !== 0 ? -minor : minor, balance.scale, balance.currency);
}

interface Holding {
  item: Destination;
  kind: string;
  balances: ImportBalance[];
}

const holdings = (current: ImportPreview): Holding[] =>
  destinationsOf(current)
    .map((item) => ({ item, kind: lookOf(item.owner).kind, balances: current.balances.filter((balance) => balance.accountId === item.id) }))
    .filter((holding) => holding.balances.length > 0);

function BalanceInput(props: { holding: Holding; balance: ImportBalance }) {
  const key = () => balanceKey(props.balance);
  const wrong = () => (balances()[key()] ?? "").trim() !== "" && enteredBalance(props.balance, props.holding.kind) === null;
  return (
    <Input
      testID={`import-balance-${nameOf(props.holding.item)}-${props.balance.currency}`}
      accessibilityLabel={`${nameOf(props.holding.item)} ${props.balance.currency}`}
      value={balances()[key()] ?? ""}
      placeholder={t("import.balances.optional")}
      keyboardType="decimal-pad"
      onChange={(event) => setBalance(key(), event.value)}
      class={`${layout() === "compact" ? "w-28" : "w-40"} text-right ${INPUT} ${wrong() ? "border-down" : ""}`}
    />
  );
}

function AccountBalances(props: { holding: Holding }) {
  const debt = () => DEBT_KINDS.includes(props.holding.kind);
  const byEntries = (balance: ImportBalance) =>
    t(debt() ? "import.balances.owedByEntries" : "import.balances.byEntries", { amount: balanceText(balance, balance.entriesMinor, props.holding.kind) });
  const single = () => props.holding.balances.length === 1;
  return (
    <View class="border-b border-border py-3 last:border-b-0">
      <View class="flex-row items-center gap-3">
        <AccountBadge size="sm" account={lookOf(props.holding.item.owner)} />
        <View class="min-w-0 flex-1 gap-0.5">
          <Text class="text-sm font-medium text-foreground">{nameOf(props.holding.item)}</Text>
          <If when={single()}>
            <Text class="text-xs text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
              {`${props.holding.balances[0].currency} · ${byEntries(props.holding.balances[0])}`}
            </Text>
          </If>
        </View>
        <If when={single()}><BalanceInput holding={props.holding} balance={props.holding.balances[0]} /></If>
      </View>
      <If when={!single()}>
        <View class="gap-2 pl-10 pt-2">
          <Each of={props.holding.balances} key={(balance) => balance.currency}>
            {(balance) => (
              <View class="flex-row items-center gap-3">
                <View class="min-w-0 flex-1 gap-0.5">
                  <Text class="text-sm text-foreground">
                    {balance().coin ? balance().currency : `${balance().currency} · ${currencyName(balance().currency)}`}
                  </Text>
                  <Text class="text-xs text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>{byEntries(balance())}</Text>
                </View>
                <BalanceInput holding={props.holding} balance={balance()} />
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

export function BalancesStep() {
  return (
    <Scroll testID="import-list" class="flex-1" keyboardShouldPersistTaps="handled">
      <View class="w-full gap-3 self-center p-5" style={{ maxWidth: 720 }}>
        <Text class="text-sm text-muted-foreground">{t("import.balances.hint")}</Text>
        <View>
          <Each of={preview() ? holdings(preview() as ImportPreview) : []} key={(holding) => holding.item.id}>
            {(holding) => <AccountBalances holding={holding()} />}
          </Each>
        </View>
      </View>
    </Scroll>
  );
}
