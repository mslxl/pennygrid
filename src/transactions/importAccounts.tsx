// The first step: the accounts there will be once the file is imported, each
// with the source accounts that go into it. What was put together by itself
// comes first, to be checked.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { ImportAccount, ImportPreview } from "wealth-native";
import { typeName } from "../accounts/accountTypes";
import { accountLabel, NO_ACCOUNT } from "../accounts/noAccount";
import { AccountTypeGrid } from "../accounts/typeGrid";
import { AccountBadge, allCurrencyCodes, AppSwitch, currencyName, OptionPicker } from "../ui/pickers";
import { Chip, layout, Segmented } from "../ui/ui";
import { ChoiceRow, Group, INPUT, ListRow, Split } from "./importParts";
import { chooseSourceBook, joinNames, openedAccount, preview, setAccount } from "./importState";

/** Coins offered as what a source account keeps the value of. */
const COINS = ["USDT", "BTC", "ETH", "USDC", "SOL", "BNB", "XRP", "DOGE", "LTC", "ETC"];

/** An account after the import, and the source accounts that make it up. */
export interface Destination {
  id: string;
  /** The one the others follow. */
  owner: ImportAccount;
  sources: ImportAccount[];
  rows: number;
}

export function destinationsOf(current: ImportPreview): Destination[] {
  const byId = new Map<string, ImportAccount[]>();
  for (const account of current.accounts) byId.set(account.accountId, [...(byId.get(account.accountId) ?? []), account]);
  return [...byId]
    .map(([id, sources]) => ({
      id,
      owner: sources.find((source) => source.mode !== "merge") ?? sources[0],
      sources,
      rows: sources.reduce((sum, source) => sum + source.rows, 0),
    }))
    .sort((left, right) => right.rows - left.rows);
}

/** Whether the app put its sources together, or read a coin into them. */
const guessed = (item: Destination) => item.owner.createNew && item.sources.some((source) => source.hint && source.hint !== "remembered" || source.coin);

const unitOf = (source: ImportAccount) => source.coin || source.currency;
const unitsOf = (item: Destination) => [...new Set(item.sources.map(unitOf))].join(" · ");
const month = (day: string) => day.slice(0, 7).replace("-", ".");
const period = (source: ImportAccount) =>
  month(source.firstOn) === month(source.lastOn) ? month(source.firstOn) : `${month(source.firstOn)} – ${month(source.lastOn)}`;

/** What its badge is drawn from: an account of the book keeps its bank's. */
function looks(account: ImportAccount) {
  const existing = preview()?.availableAccounts.find((option) => option.id === account.accountId);
  return existing ?? { kind: account.kind, subtype: account.subtype, institution: "", website: "" };
}

const nameOf = (item: Destination) => accountLabel(item.id, item.owner.accountName);
/** The names it had in the file, when they tell more than its own. */
const originOf = (item: Destination) => {
  const names = item.sources.map((source) => accountLabel(source.sourceId, source.label));
  return names.length > 1 || names[0] !== nameOf(item) ? joinNames(names) : "";
};

function DestinationRow(props: { item: Destination; selected: boolean }) {
  const item = () => props.item;
  const detail = () => {
    if (item().id === NO_ACCOUNT) return t("import.accounts.noneDetail");
    const type = item().owner.createNew ? typeName(item().owner.subtype) : "";
    return [type, unitsOf(item()), item().owner.outsideNetWorth ? t("pages.accounts.outside") : ""].filter(Boolean).join(" · ");
  };
  return (
    <ListRow
      testID={`import-to-${nameOf(item())}`}
      selected={props.selected}
      onPress={() => openedAccount.set(item().owner.sourceId)}
      badge={<AccountBadge account={item().id === NO_ACCOUNT ? { kind: "none", subtype: "", institution: "", website: "" } : looks(item().owner)} />}
      title={nameOf(item())}
      detail={detail()}
      origin={item().id === NO_ACCOUNT ? "" : originOf(item())}
      value={t("import.review.entries", { count: item().rows })}
    />
  );
}

/** One source account inside a destination: its unit, and the way out. */
function SourceRow(props: { source: ImportAccount; item: Destination }) {
  const source = () => props.source;
  const id = () => `import-source-account-${source().sourceId}`;
  const reason = () => (source().hint ? t(`import.account.hint.${source().hint}`) : "");
  const canLeave = () => props.item.sources.length > 1 && source().sourceId !== props.item.owner.sourceId;
  const setUnit = (unit: string) => {
    if (!unit.startsWith("coin:")) return setAccount(source().sourceId, { currency: unit, coin: "" });
    // A coin lives in an investment account, so a new one becomes one.
    const owner = props.item.owner;
    if (owner.mode === "new" && owner.kind !== "investment") setAccount(owner.sourceId, { kind: "investment", subtype: "crypto" });
    setAccount(source().sourceId, { coin: unit.slice("coin:".length) });
  };
  return (
    <View testID={id()} class="gap-2 border-b border-border py-3 last:border-b-0">
      <View class="flex-row items-center gap-2">
        <View class="min-w-0 flex-1 gap-0.5">
          <Text class="text-sm text-foreground">{accountLabel(source().sourceId, source().label)}</Text>
          <Text class="text-xs text-muted-foreground">
            {[t("import.review.entries", { count: source().rows }), period(source()), reason()].filter(Boolean).join(" · ")}
          </Text>
        </View>
        <View class="self-center"><OptionPicker
          testID={`${id()}-unit`}
          label={source().coin ? t("import.accounts.coinUnit", { coin: source().coin }) : source().currency}
          value={source().coin ? `coin:${source().coin}` : source().currency}
          options={[
            ...allCurrencyCodes().map((code) => ({ id: code, label: `${code} · ${currencyName(code)}` })),
            ...COINS.map((coin) => ({ id: `coin:${coin}`, label: t("import.accounts.coinUnit", { coin }) })),
          ]}
          onPick={setUnit}
        /></View>
        <If when={canLeave() || (props.item.id === NO_ACCOUNT)}>
          <Chip
            label={t("import.accounts.split")}
            selected={false}
            testID={`${id()}-split`}
            onPress={() => {
              setAccount(source().sourceId, { mode: "new", target: "" });
              openedAccount.set(source().sourceId);
            }}
          />
        </If>
      </View>
    </View>
  );
}

function Editor(props: { item: Destination; others: Destination[] }) {
  const item = () => props.item;
  const owner = () => item().owner;
  const set = (target: Parameters<typeof setAccount>[1]) => setAccount(owner().sourceId, target);
  const none = () => item().id === NO_ACCOUNT;
  const mode = () => (none() ? "none" : owner().createNew || owner().mode === "new" ? "new" : "existing");
  /** The list of the user's accounts, before one is picked. */
  const choosing = signal(false);
  const shownMode = () => (choosing() ? "existing" : mode());
  const typesOpen = signal(false);
  const name = signal(owner().name);
  const rename = () => {
    if (name().trim() && name().trim() !== owner().name) set({ name: name().trim() });
  };
  return (
    <>
      <View class="flex-row items-center gap-3">
        <AccountBadge account={none() ? { kind: "none", subtype: "", institution: "", website: "" } : looks(owner())} />
        <View class="min-w-0 flex-1">
          <Text testID="import-account-title" class="text-lg font-semibold text-foreground">{nameOf(item())}</Text>
          <Text class="text-xs text-muted-foreground">{t("import.accounts.total", { count: item().rows })}</Text>
        </View>
      </View>

      <Segmented
        items={[
          { id: "new", label: t("import.account.createNew") },
          ...(preview()?.availableAccounts.length ? [{ id: "existing", label: t("import.account.existing") }] : []),
          { id: "none", label: accountLabel(NO_ACCOUNT, "") },
        ]}
        value={shownMode()}
        onChange={(next) => {
          choosing.set(next === "existing" && mode() !== "existing");
          if (next === "new" && mode() !== "new") set({ mode: "new", target: "" });
          if (next === "none" && !none()) set({ mode: "existing", target: NO_ACCOUNT, coin: "" });
        }}
      />

      <If when={shownMode() === "new"}>
        <View class="gap-4">
          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">{t("import.account.name")}</Text>
            <Input testID="import-account-name" value={name()} onChange={(event) => name.set(event.value)} onBlur={rename} onSubmit={rename} class={INPUT} />
          </View>
          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">{t("import.account.type")}</Text>
            <View
              role="button"
              testID="import-account-type"
              accessibilityState={{ expanded: typesOpen() }}
              onPress={() => typesOpen.set(!typesOpen())}
              class="flex-row items-center gap-3 rounded-(--radius) border border-input px-3 py-2 active:opacity-70"
            >
              <AccountBadge size="sm" account={looks(owner())} />
              <Text class="flex-1 text-sm text-foreground">{typeName(owner().subtype)}</Text>
              <Text class="text-xs text-muted-foreground">{typesOpen() ? "⌃" : "⌄"}</Text>
            </View>
            <If when={typesOpen()}>
              <AccountTypeGrid
                testID="import-type"
                selected={owner().subtype}
                onPick={(type) => {
                  set({ kind: type.kind, subtype: type.id });
                  typesOpen.set(false);
                }}
              />
            </If>
          </View>
          <View class="flex-row items-center gap-3">
            <View class="min-w-0 flex-1 gap-0.5">
              <Text class="text-sm text-foreground">{t("pages.accounts.outside")}</Text>
              <Text class="text-xs text-muted-foreground">{t("import.accounts.outsideHint")}</Text>
            </View>
            <AppSwitch
              testID="import-account-outside"
              label={t("pages.accounts.outside")}
              checked={owner().outsideNetWorth}
              onChange={(next) => set({ outside_net_worth: next })}
            />
          </View>
        </View>
      </If>

      <If when={shownMode() === "existing"}>
        <View class="gap-1">
          <Text class="text-xs font-medium text-muted-foreground">{t("import.accounts.pickExisting")}</Text>
          <Each of={preview()?.availableAccounts ?? []} key={(option) => option.id}>
            {(option) => (
              <ChoiceRow
                testID={`import-existing-${option().id}`}
                selected={!choosing() && item().id === option().id}
                onPress={() => {
                  choosing.set(false);
                  set({ mode: "existing", target: option().id });
                }}
                badge={<AccountBadge account={option()} />}
                label={option().name}
                detail={option().currency}
              />
            )}
          </Each>
        </View>
      </If>

      <If when={shownMode() === "none"}>
        <Text class="text-sm text-muted-foreground">{t("import.accounts.noneHint")}</Text>
      </If>

      <View class="gap-1">
        <Text class="text-xs font-medium text-muted-foreground">{t("import.accounts.sources")}</Text>
        <Each of={item().sources} key={(source) => source.sourceId}>
          {(source) => <SourceRow source={source()} item={item()} />}
        </Each>
        <If when={item().sources.some((source) => source.coin)}>
          <Text class="pt-1 text-xs text-muted-foreground">{t("import.accounts.coinHint")}</Text>
        </If>
        <If when={!none() && props.others.length > 0}>
          <View class="pt-2">
            <OptionPicker
              testID="import-account-add"
              label={t("import.accounts.add")}
              value=""
              options={props.others.map((other) => ({ id: other.owner.sourceId, label: nameOf(other) }))}
              onPick={(sourceId) =>
                setAccount(
                  sourceId,
                  owner().mode === "existing" ? { mode: "existing", target: owner().target } : { mode: "merge", target: owner().sourceId },
                )
              }
            />
          </View>
        </If>
      </View>
    </>
  );
}

export function AccountsStep() {
  const all = () => (preview() ? destinationsOf(preview() as ImportPreview) : []);
  const groups = () => {
    const none = all().filter((item) => item.id === NO_ACCOUNT);
    const rest = all().filter((item) => item.id !== NO_ACCOUNT);
    return [
      { id: "check", items: rest.filter(guessed) },
      { id: "new", items: rest.filter((item) => item.owner.createNew && !guessed(item)) },
      { id: "existing", items: rest.filter((item) => !item.owner.createNew) },
      { id: "none", items: none },
    ].filter((group) => group.items.length > 0);
  };
  const opened = () => all().find((item) => item.sources.some((source) => source.sourceId === openedAccount()));
  // With room for both, something is always open.
  const current = () => opened() ?? (layout() === "compact" ? undefined : groups()[0]?.items[0]);
  return (
    <Split
      opened={current() !== undefined}
      list={
        <>
        {/* An export may hold several books; one is imported at a time. */}
        <If when={(preview()?.sourceBooks.length ?? 0) > 1}>
          <View class="gap-1.5 px-2">
            <Text class="text-xs font-semibold text-foreground">{t("import.sourceBook.section")}</Text>
            <View class="flex-row flex-wrap gap-1.5">
              <Each of={preview()?.sourceBooks ?? []} key={(book) => book.id}>
                {(book) => (
                  <Chip
                    label={t("import.sourceBook.chip", { name: book().name, count: book().rows })}
                    selected={preview()?.sourceBookId === book().id}
                    testID={`import-source-${book().id}`}
                    onPress={() => chooseSourceBook(book().id)}
                  />
                )}
              </Each>
            </View>
          </View>
        </If>
        <Each of={groups()} key={(group) => group.id}>
          {(group) => (
            <Group
              title={t(`import.accounts.group.${group().id}`, { count: group().items.length })}
              hint={group().id === "check" ? t("import.accounts.checkHint") : undefined}
            >
              <Each of={group().items} key={(item) => item.id}>
                {(item) => <DestinationRow item={item()} selected={current()?.id === item().id} />}
              </Each>
            </Group>
          )}
        </Each>
        </>
      }
      detail={
        // One editor per account: its open menus and typed name are its own.
        <Each of={current() ? [current() as Destination] : []} key={(item) => item.id}>
          {(item) => (
            <Editor item={item()} others={all().filter((other) => other.id !== item().id && other.id !== NO_ACCOUNT && other.owner.createNew)} />
          )}
        </Each>
      }
    />
  );
}
