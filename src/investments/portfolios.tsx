// Portfolios: investment accounts looked at together. The one chosen here
// narrows the holdings page and the investment panels that show amounts.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Portfolio, Snapshot } from "wealth-native";
import { applyPayload, canWrite, shown } from "../data/state";
import { AppWindow, Button, Chip } from "../ui/ui";

const chosen = signal("");
const managing = signal(false);

/** The chosen portfolio's id, or empty for every account. */
export const portfolioId = () => (shown().portfolios.some((item) => item.id === chosen()) ? chosen() : "");

/** The last view made, as many charts ask for the same one. */
let view: { of: Snapshot; id: string; snapshot: Snapshot } | null = null;

/** The ledger as the chosen portfolio sees it: its accounts, their holdings
 * and entries. Without one, all of it. */
export function scoped(): Snapshot {
  const snapshot = shown();
  const portfolio = snapshot.portfolios.find((item) => item.id === chosen());
  if (!portfolio) return snapshot;
  if (view?.of === snapshot && view.id === portfolio.id) return view.snapshot;
  const inside = new Set(portfolio.accountIds);
  view = {
    of: snapshot,
    id: portfolio.id,
    snapshot: {
      ...snapshot,
      accounts: snapshot.accounts.filter((item) => inside.has(item.id)),
      holdings: snapshot.holdings.filter((item) => inside.has(item.accountId)),
      lots: snapshot.lots.filter((item) => inside.has(item.accountId)),
      performance: snapshot.performance.filter((item) => inside.has(item.accountId)),
      transactions: snapshot.transactions.filter((item) => inside.has(item.accountId)),
    },
  };
  return view.snapshot;
}

const accounts = () => shown().accounts.filter((account) => account.kind === "investment");

/** All accounts or one portfolio; nothing for a book with one account. */
export function PortfolioChooser() {
  return (
    <If when={accounts().length > 1}>
      <View testID="portfolio-chooser" class="flex-row flex-wrap items-center gap-1.5">
        <Each of={[{ id: "", name: t("holdings.allAccounts") }, ...shown().portfolios]} key={(item) => item.id}>
          {(item) => (
            <Chip
              label={item().name}
              selected={portfolioId() === item().id}
              testID={`portfolio-${item().id ? item().name : "all"}`}
              onPress={() => chosen.set(item().id)}
            />
          )}
        </Each>
        <If when={canWrite()}>
          <Button testID="portfolio-manage" variant="quiet" label={t("holdings.manage")} onPress={() => managing.set(true)} />
        </If>
      </View>
    </If>
  );
}

function PortfolioForm(props: { portfolio?: Portfolio; onDone: () => void }) {
  const name = signal(props.portfolio?.name ?? "");
  const members = signal<string[]>(props.portfolio?.accountIds ?? []);
  const message = signal<string | null>(null);
  const send = (payload: object) => {
    if (applyPayload(payload)) props.onDone();
    else message.set(t("holdings.error.save"));
  };
  const save = () => {
    if (!name().trim()) return message.set(t("holdings.error.name"));
    if (members().length === 0) return message.set(t("holdings.error.accounts"));
    const fields = { name: name().trim(), account_ids: members() };
    send(props.portfolio
      ? { type: "update_portfolio", portfolio_id: props.portfolio.id, ...fields }
      : { type: "create_portfolio", ...fields });
  };
  return (
    <View class="gap-3 pb-3">
      <Input
        testID="portfolio-name"
        value={name()}
        placeholder={t("holdings.name")}
        onChange={(event) => name.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground"
      />
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={accounts()} key={(account) => account.id}>
          {(account) => (
            <Chip
              label={account().name}
              selected={members().includes(account().id)}
              testID={`portfolio-account-${account().name}`}
              onPress={() => members.set(members().includes(account().id)
                ? members().filter((id) => id !== account().id)
                : [...members(), account().id])}
            />
          )}
        </Each>
      </View>
      <If when={message() !== null}><Text class="text-xs text-down">{message() ?? ""}</Text></If>
      <View class="flex-row gap-2">
        <Button testID="portfolio-save" label={t("holdings.save")} onPress={save} />
        <If when={props.portfolio}>
          {(portfolio) => (
            <Button testID="portfolio-delete" variant="ghost" label={t("holdings.delete")} onPress={() => send({ type: "delete_portfolio", portfolio_id: portfolio().id })} />
          )}
        </If>
      </View>
    </View>
  );
}

/** Where portfolios are made and changed, over whichever screen asked. */
export function PortfolioWindow() {
  const opened = signal<string | null>(null);
  return (
    <AppWindow
      testID="portfolio-window"
      closeTestID="portfolio-window-close"
      title={t("holdings.portfolios")}
      open={managing()}
      onClose={() => {
        managing.set(false);
        opened.set(null);
      }}
      width={480}
      height={520}
      content={() => (
        <View class="gap-3 p-5">
          <Text class="text-xs text-muted-foreground">{t("holdings.portfoliosHint")}</Text>
          <Each of={shown().portfolios} key={(item) => item.id}>
            {(item) => (
              <View class="border-b border-border">
                <View
                  role="button"
                  testID={`portfolio-edit-${item().name}`}
                  onPress={() => opened.set(opened() === item().id ? null : item().id)}
                  class="gap-0.5 py-2.5 active:opacity-70"
                >
                  <Text class="text-sm text-foreground">{item().name}</Text>
                  <Text class="text-xs text-muted-foreground">
                    {accounts().filter((account) => item().accountIds.includes(account.id)).map((account) => account.name).join(" · ")}
                  </Text>
                </View>
                <If when={opened() === item().id}>
                  <PortfolioForm portfolio={item()} onDone={() => opened.set(null)} />
                </If>
              </View>
            )}
          </Each>
          <If
            when={opened() === ""}
            else={<Button testID="portfolio-new" variant="ghost" label={t("holdings.new")} onPress={() => opened.set("")} />}
          >
            <PortfolioForm onDone={() => opened.set(null)} />
          </If>
        </View>
      )}
    />
  );
}
