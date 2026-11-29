// The Accounts screen: every account with its holdings, and the forms that
// add an account or a holding. A press goes straight to the Loro document, and
// the screen follows the snapshot the module returns.

import { Scroll, signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { Wealth, type Account } from "wealth-native";
import { ACCOUNT_KINDS, apply, currency, kindLabel, percent, shown } from "./state";
import { Button, Card, kindColor, kindTint, Pill } from "./ui";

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

function Chip(props: { label: string; selected: boolean; onPress: () => void; testID?: string; color?: string }) {
  return (
    <View
      role="button"
      testID={props.testID}
      onPress={props.onPress}
      class="rounded-full border px-3 py-1.5 active:opacity-70"
      classList={{ "border-input": !props.selected }}
      style={{
        borderColor: props.selected ? props.color : undefined,
        backgroundColor: props.selected ? `${(props.color ?? kindColor("brokerage")).slice(0, 7)}22` : "transparent",
      }}
    >
      <Text class="text-sm text-foreground">{props.label}</Text>
    </View>
  );
}

function AddAccount() {
  const name = signal("");
  const kind = signal("brokerage");
  const open = signal(false);

  return (
    <If when={open()} else={<Button label="+ Add account" variant="ghost" onPress={() => open.set(true)} testID="add-account" />}>
      <Card class="gap-3">
        <Text class="text-base font-semibold text-foreground">New account</Text>
        <Field label="Name" value={name()} placeholder="Travel fund" testID="account-name" onChange={name.set} />
        <View class="gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">Kind</Text>
          <View class="flex-row flex-wrap gap-2">
            <Each of={ACCOUNT_KINDS} key={(value) => value}>
              {(option) => (
                <Chip
                  label={kindLabel(option())}
                  selected={kind() === option()}
                  color={kindColor(option())}
                  testID={`kind-${option()}`}
                  onPress={() => kind.set(option())}
                />
              )}
            </Each>
          </View>
        </View>
        <View class="flex-row gap-2">
          <Button
            label="Create"
            testID="create-account"
            disabled={name().trim().length === 0}
            onPress={() => {
              if (apply(() => Wealth.addAccount(name().trim(), kind(), "USD"))) {
                name.set("");
                open.set(false);
              }
            }}
          />
          <Button label="Cancel" variant="quiet" onPress={() => open.set(false)} />
        </View>
      </Card>
    </If>
  );
}

function AddHolding(props: { account: string }) {
  const symbol = signal("");
  const name = signal("");
  const quantity = signal("");
  const cost = signal("");
  const price = signal("");
  const open = signal(false);

  return (
    <If when={open()} else={<Button label="+ Add holding" variant="quiet" onPress={() => open.set(true)} testID="add-holding" />}>
      <Card class="gap-3">
        <Text class="text-base font-semibold text-foreground">New holding</Text>
        <View class="flex-col gap-3 sm:flex-row">
          <Field label="Ticker" value={symbol()} placeholder="AAPL" onChange={symbol.set} />
          <Field label="Name" value={name()} placeholder="Apple Inc." onChange={name.set} />
        </View>
        <View class="flex-col gap-3 sm:flex-row">
          <Field label="Units" value={quantity()} placeholder="10" numeric onChange={quantity.set} />
          <Field label="Cost / unit" value={cost()} placeholder="180.00" numeric onChange={cost.set} />
          <Field label="Price / unit" value={price()} placeholder="195.50" numeric onChange={price.set} />
        </View>
        <View class="flex-row gap-2">
          <Button
            label="Add"
            testID="create-holding"
            disabled={symbol().trim().length === 0}
            onPress={() => {
              const units = Number.parseFloat(quantity()) || 0;
              const paid = Number.parseFloat(cost()) || 0;
              const latest = Number.parseFloat(price()) || paid;
              if (apply(() => Wealth.addHolding(props.account, symbol(), name(), units, paid, "USD", latest))) {
                symbol.set("");
                name.set("");
                quantity.set("");
                cost.set("");
                price.set("");
                open.set(false);
              }
            }}
          />
          <Button label="Cancel" variant="quiet" onPress={() => open.set(false)} />
        </View>
      </Card>
    </If>
  );
}

function HoldingRow(props: { symbol: string; name: string; quantity: number; value: number; pnl: number }) {
  const newPrice = signal("");
  const editing = signal(false);
  return (
    <View class="gap-3 border-border px-4 py-3.5">
      <View class="flex-row items-center gap-3">
        <View class="w-16">
          <Text class="text-sm font-semibold text-foreground">{props.symbol}</Text>
        </View>
        <View class="flex-1">
          <Text class="text-sm text-foreground">{props.name}</Text>
          <Text class="text-xs text-muted-foreground">
            {`${props.quantity} units · ${currency(props.value)}`}
          </Text>
        </View>
        <Text class="text-sm font-medium" style={{ color: props.pnl >= 0 ? token("up") : token("down") }}>
          {`${props.pnl >= 0 ? "+" : "−"}${currency(Math.abs(props.pnl))}`}
        </Text>
      </View>
      <If
        when={editing()}
        else={
          <View role="button" testID={`price-${props.symbol}`} onPress={() => editing.set(true)} class="active:opacity-60">
            <Text class="text-xs font-medium text-primary">Update price</Text>
          </View>
        }
      >
        <View class="flex-row items-end gap-2">
          <Field label="Price / unit" value={newPrice()} numeric onChange={newPrice.set} />
          <Button
            label="Save"
            onPress={() => {
              const latest = Number.parseFloat(newPrice()) || 0;
              if (apply(() => Wealth.setPrice(props.symbol, latest))) {
                newPrice.set("");
                editing.set(false);
              }
            }}
          />
          <Button label="Cancel" variant="quiet" onPress={() => editing.set(false)} />
        </View>
      </If>
    </View>
  );
}

function AccountCard(props: { account: Account }) {
  return (
    <Card class="gap-4 p-0">
      <View class="flex-row items-center gap-3 p-5 pb-3">
        <View
          class="h-9 w-9 items-center justify-center rounded-full"
          style={{ backgroundColor: kindTint(props.account.kind) }}
        >
          <Text class="text-xs font-semibold" style={{ color: kindColor(props.account.kind) }}>
            {props.account.name.slice(0, 2).toUpperCase()}
          </Text>
        </View>
        <View class="flex-1 gap-1">
          <Text class="text-base font-semibold text-foreground">{props.account.name}</Text>
          <View class="flex-row items-center gap-2">
            <Pill kind={props.account.kind} label={kindLabel(props.account.kind)} />
            <Text class="text-xs text-muted-foreground">
              {percent(props.account.value, shown().totals.value)}
            </Text>
          </View>
        </View>
        <Text class="text-lg font-semibold text-foreground">{currency(props.account.value)}</Text>
      </View>
      <View class="border-t border-border">
        <Each of={props.account.holdings} key={(holding) => holding.symbol}>
          {(holding) => (
            <HoldingRow
              symbol={holding().symbol}
              name={holding().name}
              quantity={holding().quantity}
              value={holding().value}
              pnl={holding().pnl}
            />
          )}
        </Each>
        <View class="px-4 py-3">
          <AddHolding account={props.account.id} />
        </View>
      </View>
    </Card>
  );
}

export function Accounts() {
  return (
    <Scroll testID="accounts-scroll" class="flex-1">
      <View class="gap-1 px-5 pt-6 pb-4">
        <Text class="text-2xl font-semibold text-foreground">Accounts</Text>
        <Text class="text-sm text-muted-foreground">
          {`${shown().accounts.length} accounts · ${currency(shown().totals.value)}`}
        </Text>
      </View>
      <View class="gap-4 px-5 pb-8">
        <Each of={shown().accounts} key={(account) => account.id}>
          {(account) => <AccountCard account={account()} />}
        </Each>
        <AddAccount />
      </View>
    </Scroll>
  );
}
