// Payees: who an entry paid or was paid by. A payee is its name, so there is
// nothing to create; giving one the name of another merges the two.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { spendingBy } from "../analytics/reports";
import { applyPayload, canWrite, money, shown } from "../data/state";
import { Button, Card, Chip } from "../ui/ui";
import { showEntries } from "./activity";
import { keptTransactions } from "./search";

const SUGGESTIONS = 5;
const FIELD = "rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground";

/** Every payee in use and how many entries it has, most used first. */
export function payees(): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const transaction of keptTransactions()) {
    if (transaction.payee) counts.set(transaction.payee, (counts.get(transaction.payee) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));
}

/** The payees that contain what was typed; none once it names one. */
export function PayeeSuggestions(props: { value: string; onPick: (name: string) => void; testID: string }) {
  const matches = () => {
    const typed = props.value.trim().toLocaleLowerCase();
    if (!typed) return [];
    const found = payees().filter((payee) => payee.name.toLocaleLowerCase().includes(typed));
    return found.some((payee) => payee.name === props.value.trim()) ? [] : found.slice(0, SUGGESTIONS);
  };
  return (
    <If when={matches().length > 0}>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={matches()} key={(payee) => payee.name}>
          {(payee) => (
            <Chip label={payee().name} selected={false} testID={`${props.testID}-${payee().name}`} onPress={() => props.onPick(payee().name)} />
          )}
        </Each>
      </View>
    </If>
  );
}

/** Settings: every payee with what it was paid; one opens to be renamed,
 * merged into another or removed. */
export function PayeeManager() {
  const query = signal("");
  const opened = signal("");
  const name = signal("");
  const message = signal<string | null>(null);
  const limit = signal(100);
  const rows = () => {
    const spent = new Map(spendingBy(shown(), "", "9999-12-31", "payee").map((group) => [group.id, group]));
    const typed = query().trim().toLocaleLowerCase();
    return payees()
      .filter((payee) => payee.name.toLocaleLowerCase().includes(typed))
      .map((payee) => ({ ...payee, spent: spent.get(payee.name) ?? null }));
  };
  const merges = () => name().trim() !== opened() && payees().some((payee) => payee.name === name().trim());
  const rename = (to: string) => {
    const from = opened();
    if (!applyPayload({ type: "rename_payee", from, to })) {
      message.set(t("payees.error"));
      return;
    }
    message.set(t(to ? "payees.renamed" : "payees.removed", { from, to }));
    opened.set("");
  };
  return (
    <Card testID="payee-manager" class="gap-3">
      <Text class="text-xs text-muted-foreground">{t("payees.hint")}</Text>
      <Input testID="payee-query" value={query()} placeholder={t("payees.search")} onChange={(event) => query.set(event.value)} class={FIELD} />
      <If when={message() !== null}>
        <Text testID="payee-message" class="text-xs text-foreground">{message() ?? ""}</Text>
      </If>
      <If when={rows().length > 0} else={<Text class="text-sm text-muted-foreground">{t("payees.empty")}</Text>}>
        <View>
          <Each of={rows().slice(0, limit())} key={(row) => row.name}>
            {(row) => (
              <View class="border-b border-border">
                <View
                  role="button"
                  testID={`payee-${row().name}`}
                  accessibilityState={{ expanded: opened() === row().name }}
                  onPress={() => {
                    opened.set(opened() === row().name ? "" : row().name);
                    name.set(row().name);
                    message.set(null);
                  }}
                  class="flex-row items-center gap-3 py-2.5 active:opacity-70"
                >
                  <View class="flex-1 gap-0.5">
                    <Text class="text-sm text-foreground">{row().name}</Text>
                    <Text class="text-xs text-muted-foreground">{t("payees.count", { count: row().count })}</Text>
                  </View>
                  <Text class="text-sm text-foreground">
                    {row().spent ? money(row().spent!.minor, shown().baseScale, shown().baseCurrency) : ""}
                  </Text>
                </View>
                <If when={opened() === row().name}>
                  <View class="gap-2 pb-3">
                    <If when={canWrite()}>
                      <Input testID="payee-name" value={name()} accessibilityLabel={t("payees.name")} onChange={(event) => name.set(event.value)} class={FIELD} />
                      <PayeeSuggestions testID="payee-merge" value={name() === opened() ? "" : name()} onPick={(picked) => name.set(picked)} />
                    </If>
                    <View class="flex-row flex-wrap gap-2">
                      <If when={canWrite()}>
                        <Button
                          testID="payee-rename"
                          label={t(merges() ? "payees.merge" : "payees.rename")}
                          disabled={!name().trim() || name().trim() === opened()}
                          onPress={() => rename(name().trim())}
                        />
                        <Button testID="payee-remove" variant="ghost" label={t("payees.remove")} onPress={() => rename("")} />
                      </If>
                      <Button testID="payee-entries" variant="ghost" label={t("payees.entries")} onPress={() => showEntries({ payee: row().name })} />
                    </View>
                  </View>
                </If>
              </View>
            )}
          </Each>
        </View>
        <If when={rows().length > limit()}>
          <Button testID="payee-more" variant="ghost" label={t("payees.more", { count: rows().length - limit() })} onPress={() => limit.set(limit() + 100)} />
        </If>
      </If>
    </Card>
  );
}
