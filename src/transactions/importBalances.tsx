// The last step, which may be left empty: what each account really holds
// now. The file only has what moved, so the difference is what was there
// before it starts.

import { Scroll, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { ImportBalance, ImportPreview } from "wealth-native";
import { money } from "../data/state";
import { AccountBadge } from "../ui/pickers";
import { Chip, layout } from "../ui/ui";
import { destinationsOf } from "./importAccounts";
import { INPUT } from "./importParts";
import { balanceKey, balances, cutoffOn, differenceMode, preview, setBalance } from "./importState";

/** One bucket of an account after the import, whatever sources fill it. */
interface Bucket {
  key: string;
  name: string;
  look: { kind: string; subtype: string; institution: string; website: string };
  balance: ImportBalance;
  /** What it comes to by the file alone. */
  after: number;
}

function bucketsOf(current: ImportPreview): Bucket[] {
  const buckets = new Map<string, Bucket>();
  const accounts = new Map(destinationsOf(current).map((item) => [item.id, item]));
  for (const balance of current.balances) {
    const id = `${balance.accountId}|${balance.currency}`;
    const known = buckets.get(id);
    if (known) {
      known.after += balance.flowMinor;
      continue;
    }
    const owner = accounts.get(balance.accountId)?.owner;
    const existing = current.availableAccounts.find((option) => option.id === balance.accountId);
    buckets.set(id, {
      key: balanceKey(balance.sourceId, balance.currency),
      name: owner?.accountName ?? balance.accountLabel,
      look: existing ?? { kind: owner?.kind ?? "", subtype: owner?.subtype ?? "", institution: "", website: "" },
      balance,
      after: balance.currentMinor + balance.flowMinor,
    });
  }
  return [...buckets.values()].sort((left, right) => left.name.localeCompare(right.name) || left.balance.currency.localeCompare(right.balance.currency));
}

function BucketRow(props: { bucket: Bucket }) {
  const balance = () => props.bucket.balance;
  const after = () =>
    balance().coin
      ? `${(props.bucket.after / 1e8).toFixed(8).replace(/\.?0+$/, "")} ${balance().currency}`
      : money(props.bucket.after, balance().scale, balance().currency);
  return (
    <View class="flex-row items-center gap-3 border-b border-border py-3 last:border-b-0">
      <AccountBadge account={props.bucket.look} />
      <View class="min-w-0 flex-1 gap-0.5">
        <Text class="text-sm font-medium text-foreground">{props.bucket.name}</Text>
        <Text class="text-xs text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>{t("import.balances.after", { amount: after() })}</Text>
      </View>
      <Text class="text-xs text-muted-foreground">{balance().currency}</Text>
      <Input
        testID={`import-balance-${balance().sourceId}-${balance().currency}`}
        value={balances()[props.bucket.key] ?? ""}
        placeholder={t(balance().coin ? "import.balances.quantity" : "import.balances.placeholder")}
        keyboardType="decimal-pad"
        onChange={(event) => setBalance(props.bucket.key, event.value)}
        class={`${layout() === "compact" ? "w-28" : "w-40"} text-right ${INPUT}`}
      />
    </View>
  );
}

export function BalancesStep() {
  const filled = () => Object.values(balances()).some((value) => value.trim() !== "");
  return (
    <Scroll testID="import-list" class="flex-1" keyboardShouldPersistTaps="handled">
      <View class="w-full gap-5 self-center p-5" style={{ maxWidth: 720 }}>
        <View class="gap-1">
          <Text class="text-lg font-semibold text-foreground">{t("import.balances.title")}</Text>
          <Text class="text-sm text-muted-foreground">{t("import.balances.hint")}</Text>
        </View>
        <View>
          <Each of={preview() ? bucketsOf(preview() as ImportPreview) : []} key={(bucket) => bucket.key}>
            {(bucket) => <BucketRow bucket={bucket()} />}
          </Each>
        </View>
        {/* Only what is typed has a day and can fail to add up. */}
        <If when={filled()}>
          <View class="gap-4 rounded-(--radius) bg-muted p-4">
            <View class="flex-row items-center gap-3">
              <Text class="min-w-0 flex-1 text-sm text-foreground">{t("import.balances.asOf")}</Text>
              <Input testID="import-cutoff" value={cutoffOn()} placeholder="2026-12-09" onChange={(event) => cutoffOn.set(event.value)} class={`w-36 ${INPUT}`} />
            </View>
            <View class="gap-2">
              <Text class="text-sm text-foreground">{t("import.balances.difference")}</Text>
              <View class="flex-row flex-wrap gap-1.5">
                <Each of={["suspense", "opening", "leave"]} key={(mode) => mode}>
                  {(mode) => (
                    <Chip
                      label={t(`import.reconcile.${mode()}`)}
                      selected={differenceMode() === mode()}
                      testID={`import-mode-${mode()}`}
                      onPress={() => differenceMode.set(mode())}
                    />
                  )}
                </Each>
              </View>
            </View>
          </View>
        </If>
      </View>
    </Scroll>
  );
}
