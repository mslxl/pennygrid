// The Overview screen: what the portfolio is worth, how it got there, and the
// accounts it is spread over. Every figure is computed by the Rust side from
// the Loro document, so the desktop, the phone and the browser show the same.

import { Scroll, Text, View } from "nsh";
import type { Account } from "wealth-native";
import { currency, percent, shown, signedCurrency } from "./state";
import { Card, deltaColor, kindColor, kindTint, Pill } from "./ui";

function Label(props: { children: string }) {
  return <Text class="text-xs font-medium tracking-wider text-muted-foreground">{props.children}</Text>;
}

function Stat(props: { label: string; value: string; accent?: string }) {
  return (
    <View class="flex-1 gap-1.5">
      <Label>{props.label}</Label>
      <Text class="text-2xl font-semibold text-foreground" style={{ color: props.accent }}>
        {props.value}
      </Text>
    </View>
  );
}

function AccountRow(props: { account: Account; onPress: () => void }) {
  return (
    <View
      role="button"
      onPress={props.onPress}
      class="flex-row items-center gap-4 rounded-(--radius) border border-border bg-card px-4 py-3.5 active:opacity-80"
    >
      <View
        class="h-10 w-10 items-center justify-center rounded-full"
        style={{ backgroundColor: kindTint(props.account.kind) }}
      >
        <Text class="text-sm font-semibold" style={{ color: kindColor(props.account.kind) }}>
          {props.account.name.slice(0, 2).toUpperCase()}
        </Text>
      </View>
      <View class="flex-1 gap-1">
        <Text class="text-base font-medium text-foreground">{props.account.name}</Text>
        <View class="flex-row items-center gap-2">
          <Pill kind={props.account.kind} />
          <Text class="text-xs text-muted-foreground">
            {`${props.account.holdings.length} holdings · ${percent(props.account.value, shown().totals.value)}`}
          </Text>
        </View>
      </View>
      <View class="items-end gap-1">
        <Text class="text-base font-semibold text-foreground">{currency(props.account.value)}</Text>
        <Text class="text-xs font-medium" style={{ color: deltaColor(props.account.value - props.account.cost) }}>
          {signedCurrency(props.account.value - props.account.cost)}
        </Text>
      </View>
    </View>
  );
}

export function Overview(props: { onSeeActivity: () => void }) {
  return (
    <Scroll class="flex-1">
      <View class="gap-5 p-5 pt-6">
        <View class="gap-2">
          <Label>Net worth</Label>
          <Text class="text-4xl font-semibold tracking-tight text-foreground">
            {currency(shown().totals.value)}
          </Text>
          <View class="flex-row items-center gap-2">
            <Text class="text-sm font-medium" style={{ color: deltaColor(shown().totals.pnl) }}>
              {`${signedCurrency(shown().totals.pnl)} all time`}
            </Text>
            <Text class="text-sm text-muted-foreground">
              {`· ${percent(shown().totals.pnl, shown().totals.cost)} return`}
            </Text>
          </View>
        </View>

        <Card class="gap-4">
          <View class="flex-row gap-4">
            <Stat label="Invested" value={currency(shown().totals.cost)} />
            <Stat
              label="Gain"
              value={signedCurrency(shown().totals.pnl)}
              accent={deltaColor(shown().totals.pnl)}
            />
            <Stat label="Holdings" value={String(shown().totals.holdingCount)} />
          </View>
          <View class="h-px w-full bg-border" />
          <View class="flex-row items-center justify-between">
            <Text class="text-sm text-muted-foreground">
              {`Largest: ${shown().totals.topAccount ?? "—"} · ${shown().totals.accountCount} accounts`}
            </Text>
            <View role="button" onPress={props.onSeeActivity} class="active:opacity-60">
              <Text class="text-sm font-medium text-primary">Activity →</Text>
            </View>
          </View>
        </Card>

        <View class="gap-3">
          <View class="flex-row items-center justify-between">
            <Text class="text-base font-semibold text-foreground">Accounts</Text>
            <Text class="text-xs text-muted-foreground">{`${shown().accounts.length} total`}</Text>
          </View>
          <Each of={shown().accounts} key={(account) => account.id}>
            {(account) => <AccountRow account={account()} onPress={props.onSeeActivity} />}
          </Each>
        </View>

        <View class="gap-3">
          <Text class="text-base font-semibold text-foreground">Recent activity</Text>
          <View class="rounded-(--radius) border border-border bg-card">
            <Each of={shown().transactions.slice(0, 4)} key={(transaction) => transaction.id}>
              {(transaction) => (
                <View class="flex-row items-center gap-3 border-border px-4 py-3">
                  <View class="flex-1 gap-1">
                    <Text class="text-sm font-medium text-foreground">
                      {`${kindWord(transaction().kind)} ${transaction().symbol}`.trim()}
                    </Text>
                    <Text class="text-xs text-muted-foreground">{transaction().date}</Text>
                  </View>
                  <Text class="text-sm font-semibold text-foreground">
                    {transaction().amount > 0 ? currency(transaction().amount) : "—"}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </View>
    </Scroll>
  );
}

function kindWord(kind: string): string {
  switch (kind) {
    case "buy":
      return "Bought";
    case "sell":
      return "Sold";
    case "dividend":
      return "Dividend";
    case "deposit":
      return "Deposit";
    default:
      return kind;
  }
}
