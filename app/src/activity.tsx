// The Activity screen: the transaction log, and the form that records a trade.
// Each record is one Loro change, so it appears in the History screen with a
// message of its own.

import { signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { Wealth, type Transaction } from "wealth-native";
import { apply, currency, shown } from "./state";
import { Button, Card } from "./ui";

const KINDS = ["buy", "sell", "dividend", "deposit"] as const;

function Field(props: {
  label: string;
  value: string;
  placeholder?: string;
  numeric?: boolean;
  testID?: string;
  onChange: (value: string) => void;
}) {
  return (
    <View class="flex-1 gap-1.5">
      <Text class="text-xs font-medium text-muted-foreground">{props.label}</Text>
      <Input
        testID={props.testID}
        value={props.value}
        placeholder={props.placeholder}
        keyboardType={props.numeric ? "decimal-pad" : "default"}
        onChange={(event) => props.onChange(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
      />
    </View>
  );
}

function Chip(props: { label: string; selected: boolean; onPress: () => void; testID?: string }) {
  return (
    <View
      role="button"
      testID={props.testID}
      onPress={props.onPress}
      class="rounded-full border px-3 py-1.5 active:opacity-70"
      classList={{ "border-primary bg-muted": props.selected, "border-input": !props.selected }}
    >
      <Text class="text-sm text-foreground">{props.label}</Text>
    </View>
  );
}

function RecordForm() {
  const account = signal("");
  const kind = signal<string>("buy");
  const symbol = signal("");
  const quantity = signal("");
  const price = signal("");
  const fee = signal("");
  const date = signal(new Date().toISOString().slice(0, 10));

  const chosen = () => account() || shown().accounts[0]?.id || "";

  return (
    <Card class="gap-3">
      <Text class="text-base font-semibold text-foreground">Record a transaction</Text>
      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">Account</Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={shown().accounts} key={(item) => item.id}>
            {(item) => (
              <Chip
                label={item().name}
                selected={chosen() === item().id}
                testID={`tx-account-${item().id}`}
                onPress={() => account.set(item().id)}
              />
            )}
          </Each>
        </View>
      </View>
      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">Kind</Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={KINDS} key={(value) => value}>
            {(option) => (
              <Chip
                label={option()[0].toUpperCase() + option().slice(1)}
                selected={kind() === option()}
                testID={`tx-kind-${option()}`}
                onPress={() => kind.set(option())}
              />
            )}
          </Each>
        </View>
      </View>
      <View class="flex-col gap-3 sm:flex-row">
        <Field label="Ticker" value={symbol()} placeholder="VTI" testID="tx-symbol" onChange={symbol.set} />
        <Field label="Date" value={date()} placeholder="2026-11-29" onChange={date.set} />
      </View>
      <View class="flex-col gap-3 sm:flex-row">
        <Field label="Units" value={quantity()} placeholder="10" numeric onChange={quantity.set} />
        <Field label="Price" value={price()} placeholder="268.30" numeric testID="tx-price" onChange={price.set} />
        <Field label="Fee" value={fee()} placeholder="0" numeric onChange={fee.set} />
      </View>
      <Button
        label="Record"
        testID="record-transaction"
        disabled={chosen().length === 0}
        onPress={() => {
          apply(() =>
            Wealth.addTransaction(
              chosen(),
              kind(),
              symbol(),
              Number.parseFloat(quantity()) || 0,
              Number.parseFloat(price()) || 0,
              Number.parseFloat(fee()) || 0,
              date(),
            ),
          );
          quantity.set("");
          price.set("");
          fee.set("");
        }}
      />
    </Card>
  );
}

function TransactionRow(props: { transaction: Transaction; accountName: string }) {
  const incoming =
    props.transaction.kind === "sell" ||
    props.transaction.kind === "dividend" ||
    props.transaction.kind === "deposit";
  return (
    <View class="flex-row items-center gap-3 border-border px-4 py-3.5">
      <View class="flex-1 gap-1">
        <Text class="text-sm font-medium text-foreground">
          {`${props.transaction.kind[0].toUpperCase() + props.transaction.kind.slice(1)} ${props.transaction.symbol}`.trim()}
        </Text>
        <Text class="text-xs text-muted-foreground">{`${props.accountName} · ${props.transaction.date}`}</Text>
      </View>
      <View class="items-end gap-1">
        <Text class="text-sm font-semibold text-foreground">
          {props.transaction.amount > 0 ? currency(props.transaction.amount) : "—"}
        </Text>
        <Text class="text-xs" style={{ color: incoming ? token("up") : token("muted-foreground") }}>
          {props.transaction.quantity > 0
            ? `${props.transaction.quantity} @ ${currency(props.transaction.price)}`
            : props.transaction.kind}
        </Text>
      </View>
    </View>
  );
}

export function Activity() {
  const nameOf = (id: string) =>
    shown().accounts.find((account) => account.id === id)?.name ?? id;
  return (
    <View class="flex-1">
      <View class="gap-1 px-5 pt-6 pb-4">
        <Text class="text-2xl font-semibold text-foreground">Activity</Text>
        <Text class="text-sm text-muted-foreground">
          {`${shown().transactions.length} transactions`}
        </Text>
      </View>
      <View class="gap-4 px-5 pb-8">
        <RecordForm />
        <View class="gap-3">
          <Text class="text-xs font-medium tracking-wider text-muted-foreground">HISTORY</Text>
          <View class="rounded-(--radius) border border-border bg-card">
            <Each of={shown().transactions} key={(transaction) => transaction.id}>
              {(transaction) => (
                <TransactionRow transaction={transaction()} accountName={nameOf(transaction().account)} />
              )}
            </Each>
          </View>
        </View>
      </View>
    </View>
  );
}
