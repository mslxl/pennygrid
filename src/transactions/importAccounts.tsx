// The first step: every account of the file on the left, and on the right the
// account of the app it goes to. Several can go to the same one, which is all
// there is to putting accounts together.

import { cleanup, computed, Scroll, signal, Text, token, View } from "nsh";
import { Input, Popover } from "nsh/base";
import { t } from "nsh/i18n";
import type { ImportAccount, ImportPreview } from "wealth-native";
import { typeName } from "../accounts/accountTypes";
import { accountLabel, NO_ACCOUNT } from "../accounts/noAccount";
import { AccountTypeGrid } from "../accounts/typeGrid";
import { glassOn, GlassLayer } from "../ui/appearance";
import { Icon } from "../ui/icons";
import { AccountBadge, allCurrencyCodes, AppSwitch, currencyName, OptionPicker } from "../ui/pickers";
import { Chip, layout } from "../ui/ui";
import { ChoiceRow, INPUT } from "./importParts";
import { chooseSourceBook, joinNames, openedAccount, preview, setAccount } from "./importState";

/** Coins an investment account can hold instead of their value in money. */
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

const NO_LOOK = { kind: "none", subtype: "", institution: "", website: "" };
const month = (day: string) => day.slice(0, 7).replace("-", ".");
const period = (source: ImportAccount) =>
  month(source.firstOn) === month(source.lastOn) ? month(source.firstOn) : `${month(source.firstOn)} – ${month(source.lastOn)}`;

/** What an account's badge is drawn from: one of the book keeps its bank's. */
function lookOf(account: ImportAccount) {
  if (account.accountId === NO_ACCOUNT) return NO_LOOK;
  const existing = preview()?.availableAccounts.find((option) => option.id === account.accountId);
  return existing ?? { kind: account.kind, subtype: account.subtype, institution: "", website: "" };
}

const all = computed(() => (preview() ? destinationsOf(preview() as ImportPreview) : []));
const destinationOf = (source: ImportAccount) => all().find((item) => item.id === source.accountId);
const nameOf = (item: Destination) => accountLabel(item.id, item.owner.accountName);

/** The names it had in the file, when they tell more than its own. */
const originOf = (item: Destination) => {
  const names = item.sources.map((source) => accountLabel(source.sourceId, source.label));
  return names.length > 1 || names[0] !== nameOf(item) ? joinNames(names) : "";
};

/** A new account has settings; one that holds investments, how the file's
 * amounts are kept in it. */
const canEdit = (item: Destination) => item.id !== NO_ACCOUNT && (item.owner.createNew || lookOf(item.owner).kind === "investment");

interface Section {
  id: "check" | "rest";
  sources: string[];
}

/** The rows keep the order they came in: one that moved away while its target
 * is being changed would be lost. Those sent to one account stand together,
 * the ones the app put together by itself first. */
let order: { of: string; sections: Section[] } = { of: "", sections: [] };
function sections(): Section[] {
  const current = preview();
  if (!current) return [];
  const of = `${current.batchId}|${current.sourceBookId}`;
  if (order.of !== of) {
    const guessed = (item: Destination) => item.sources.some((source) => (source.hint && source.hint !== "remembered") || source.coin);
    const rows = (items: Destination[]) =>
      items.flatMap((item) => [...item.sources].sort((left, right) => right.rows - left.rows).map((source) => source.sourceId));
    const named = all().filter((item) => item.id !== NO_ACCOUNT);
    const check: Section = { id: "check", sources: rows(named.filter(guessed)) };
    const rest: Section = { id: "rest", sources: rows([...named.filter((item) => !guessed(item)), ...all().filter((item) => item.id === NO_ACCOUNT)]) };
    order = { of, sections: [check, rest].filter((section) => section.sources.length > 0) };
  }
  return order.sections;
}

/** The app's account a source account goes to, and the list to pick another
 * from: the user's, the new ones of this import, or one more. */
function TargetPicker(props: { source: ImportAccount }) {
  const source = () => props.source;
  const id = () => `import-target-of-${source().sourceId}`;
  const target = () => destinationOf(source());
  const open = signal(false);
  const query = signal("");
  const found = (name: string) => name.toLocaleLowerCase().includes(query().trim().toLocaleLowerCase());
  // A coin needs an account that can hold one.
  const fits = (kind: string) => !source().coin || kind === "investment";
  const existing = () => (preview()?.availableAccounts ?? []).filter((option) => fits(option.kind) && found(option.name));
  const created = () => all().filter((item) => item.owner.createNew && item.id !== NO_ACCOUNT && fits(item.owner.kind) && found(nameOf(item)));
  const alone = () => source().mode === "new" && target()?.sources.length === 1;
  const pick = (choice: Parameters<typeof setAccount>[1] | null) => {
    open.set(false);
    query.set("");
    if (choice) setAccount(source().sourceId, choice);
  };
  const state = () => {
    const item = target();
    if (!item || item.id === NO_ACCOUNT) return t("import.accounts.noneDetail");
    return [
      t(item.owner.createNew ? "import.accounts.isNew" : "import.accounts.isExisting"),
      source().coin ? t("import.accounts.asCoin", { coin: source().coin }) : item.owner.createNew ? typeName(item.owner.subtype) : "",
      item.sources.length > 1 ? t("import.accounts.shared", { count: item.sources.length }) : "",
    ].filter(Boolean).join(" · ");
  };
  return (
    <Popover
      open={open()}
      onOpenChange={(event) => {
        open.set(event.open);
        if (!event.open) query.set("");
      }}
      align="start"
      offset={4}
      margin={8}
      trigger={
        <View
          role="button"
          testID={id()}
          accessibilityLabel={t("import.accounts.pickFor", { name: accountLabel(source().sourceId, source().label) })}
          class="w-full flex-row items-center gap-2.5 rounded-(--radius) border border-input bg-card px-3 py-2 active:opacity-70"
        >
          <AccountBadge size="sm" account={target() ? lookOf(target()!.owner) : NO_LOOK} />
          <View class="min-w-0 flex-1">
            <Text testID={`${id()}-name`} class="truncate text-sm font-medium text-foreground">{target() ? nameOf(target()!) : ""}</Text>
            <Text class="truncate text-xs text-muted-foreground">{state()}</Text>
          </View>
          <Text class="text-xs text-muted-foreground">▾</Text>
        </View>
      }
    >
      <View class="w-80 rounded-(--radius) p-2" classList={{ "border border-border bg-card": !glassOn() }}>
        <GlassLayer round="rounded-(--radius)" />
        <Input
          testID="import-target-search"
          value={query()}
          placeholder={t("import.accounts.search")}
          onChange={(event) => query.set(event.value)}
          class={INPUT}
        />
        <Scroll style={{ maxHeight: 340, flexGrow: 0 }}>
          <View class="gap-3 pt-2">
            <If when={existing().length > 0}>
              <View>
                <Text class="px-2 pb-1 text-xs text-muted-foreground">{t("import.accounts.yours")}</Text>
                <Each of={existing()} key={(option) => option.id}>
                  {(option) => (
                    <ChoiceRow
                      testID={`import-pick-${option().id}`}
                      selected={source().accountId === option().id}
                      onPress={() => pick({ mode: "existing", target: option().id })}
                      badge={<AccountBadge size="sm" account={option()} />}
                      label={option().name}
                      detail={option().currency}
                    />
                  )}
                </Each>
              </View>
            </If>
            <View>
              <Text class="px-2 pb-1 text-xs text-muted-foreground">{t("import.accounts.newOnes")}</Text>
              <If when={!alone() && query().trim() === ""}>
                <ChoiceRow
                  testID="import-pick-new"
                  selected={false}
                  onPress={() => pick({ mode: "new", target: "" })}
                  badge={<View class="h-7 w-7 items-center justify-center rounded-full bg-muted"><Icon size="sm" name="record" color={token("foreground")} /></View>}
                  label={t("import.accounts.createOwn")}
                  detail={source().sourceId === NO_ACCOUNT ? undefined : source().label}
                />
              </If>
              <Each of={created()} key={(item) => item.id}>
                {(item) => (
                  <ChoiceRow
                    testID={`import-pick-${nameOf(item())}`}
                    selected={source().accountId === item().id}
                    onPress={() => pick(source().accountId === item().id ? null : { mode: "merge", target: item().owner.sourceId })}
                    badge={<AccountBadge size="sm" account={lookOf(item().owner)} />}
                    label={nameOf(item())}
                    detail={originOf(item()) || typeName(item().owner.subtype)}
                  />
                )}
              </Each>
            </View>
            <If when={query().trim() === ""}>
              <ChoiceRow
                testID="import-pick-none"
                selected={source().accountId === NO_ACCOUNT}
                onPress={() => pick({ mode: "existing", target: NO_ACCOUNT, coin: "" })}
                badge={<AccountBadge size="sm" account={NO_LOOK} />}
                label={accountLabel(NO_ACCOUNT, "")}
                detail={t("import.accounts.noneDetail")}
              />
            </If>
          </View>
        </Scroll>
      </View>
    </Popover>
  );
}

/** Reasons for a target worth a word; the others show in the target itself. */
const HINTS = ["currencies", "remembered"];

/** One line of the mapping: the file's account, an arrow, the app's. */
function MappingRow(props: { source: ImportAccount }) {
  const source = () => props.source;
  const compact = () => layout() === "compact";
  const target = () => destinationOf(source());
  const detail = () =>
    // An account of the file is in one currency; that is told, not chosen.
    [source().currency, t("import.review.entries", { count: source().rows }), period(source()), HINTS.includes(source().hint) ? t(`import.account.hint.${source().hint}`) : ""]
      .filter(Boolean)
      .join(" · ");
  const editable = () => target() !== undefined && canEdit(target()!);
  return (
    <View
      testID={`import-map-row-${source().sourceId}`}
      class="border-b border-border py-3 last:border-b-0"
      classList={{ "gap-2": compact(), "flex-row items-center gap-4": !compact() }}
    >
      <View class="min-w-0 flex-row items-center gap-3" classList={{ "flex-1": !compact() }}>
        <View class="min-w-0 flex-1 gap-0.5">
          <Text class="text-sm font-medium text-foreground">{accountLabel(source().sourceId, source().label)}</Text>
          <Text class="text-xs text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>{detail()}</Text>
        </View>
      </View>
      <View class="min-w-0 flex-row items-center gap-3" classList={{ "flex-1": !compact() }}>
        <Text class="text-base text-muted-foreground">{compact() ? "↳" : "→"}</Text>
        <View class="min-w-0 flex-1"><TargetPicker source={source()} /></View>
        {/* Kept when there is nothing to edit, so the targets line up. */}
        <View classList={{ invisible: !editable() }}>
          <View
            role="button"
            testID={`import-edit-${source().sourceId}`}
            accessibilityLabel={t("import.accounts.edit", { name: target() ? nameOf(target()!) : "" })}
            disabled={!editable()}
            hitSlop={8}
            onPress={() => openedAccount.set(target()?.owner.sourceId ?? "")}
            class="h-9 w-9 items-center justify-center rounded-full active:bg-muted"
          >
            <Icon size="sm" name="edit" color={token("muted-foreground")} />
          </View>
        </View>
      </View>
    </View>
  );
}

/** The currency of a new account. Source accounts in several make it a
 * multi-currency one, so then there is none to choose. */
function CurrencyField(props: { item: Destination }) {
  const money = () => props.item.sources.filter((source) => !source.coin);
  const codes = () => [...new Set(money().map((source) => source.currency))];
  return (
    <If when={money().length > 0}>
      <View class="flex-row items-center gap-3">
        <Text class="min-w-0 flex-1 text-sm text-foreground">{t("import.accounts.currency")}</Text>
        <If when={codes().length === 1} else={<Text class="text-sm text-muted-foreground">{t("import.accounts.multiCurrency", { codes: codes().join(" · ") })}</Text>}>
          <OptionPicker
            testID="import-account-currency"
            label={`${codes()[0]} · ${currencyName(codes()[0])}`}
            value={codes()[0]}
            options={allCurrencyCodes().map((code) => ({ id: code, label: `${code} · ${currencyName(code)}` }))}
            onPick={(currency) => {
              for (const source of money()) setAccount(source.sourceId, { currency });
            }}
          />
        </If>
      </View>
    </If>
  );
}

/** Whether what the file keeps as money is held as a coin's quantity. */
function CoinFields(props: { item: Destination }) {
  return (
    <View class="gap-1">
      <Text class="text-xs font-medium text-muted-foreground">{t("import.accounts.keptAs")}</Text>
      <Each of={props.item.sources} key={(source) => source.sourceId}>
        {(source) => (
          <View class="flex-row items-center gap-3 border-b border-border py-2.5 last:border-b-0">
            <Text class="min-w-0 flex-1 text-sm text-foreground">{source().label}</Text>
            <OptionPicker
              testID={`import-coin-${source().sourceId}`}
              label={source().coin ? t("import.accounts.coinUnit", { coin: source().coin }) : t("import.accounts.asMoney", { code: source().currency })}
              value={source().coin}
              options={[
                { id: "", label: t("import.accounts.asMoney", { code: source().currency }) },
                ...COINS.map((coin) => ({ id: coin, label: t("import.accounts.coinUnit", { coin }) })),
              ]}
              onPick={(coin) => setAccount(source().sourceId, { coin })}
            />
          </View>
        )}
      </Each>
      <Text class="pt-1 text-xs text-muted-foreground">{t("import.accounts.coinHint")}</Text>
    </View>
  );
}

/** A new account's own settings: what it is called and what it is. */
function Editor(props: { item: Destination }) {
  const owner = () => props.item.owner;
  const set = (target: Parameters<typeof setAccount>[1]) => setAccount(owner().sourceId, target);
  const typesOpen = signal(false);
  const { sourceId, name: before } = owner();
  const name = signal(before);
  let saved = before;
  const rename = () => {
    const next = name().trim();
    if (!next || next === saved) return;
    saved = next;
    setAccount(sourceId, { name: next });
  };
  // "Done" takes the page away while the name still has the focus.
  cleanup(rename);
  return (
    <Scroll testID="import-detail" class="flex-1" keyboardShouldPersistTaps="handled">
      <View class="w-full gap-5 self-center p-5" style={{ maxWidth: 560 }}>
        <View class="flex-row items-center gap-3">
          <AccountBadge account={lookOf(owner())} />
          <View class="min-w-0 flex-1">
            <Text testID="import-account-title" class="text-lg font-semibold text-foreground">{nameOf(props.item)}</Text>
            <Text class="text-xs text-muted-foreground">
              {t("import.review.from", { names: joinNames(props.item.sources.map((source) => accountLabel(source.sourceId, source.label))) })}
            </Text>
          </View>
        </View>
        <If when={owner().createNew}>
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
            <AccountBadge size="sm" account={lookOf(owner())} />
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
        <CurrencyField item={props.item} />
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
        </If>
        <If when={lookOf(owner()).kind === "investment"}><CoinFields item={props.item} /></If>
      </View>
    </Scroll>
  );
}

/** The account being edited, while there still is one. */
export const editedAccount = () => all().find((item) => item.owner.sourceId === openedAccount() && canEdit(item));

function Mapping() {
  const sourceOf = (id: string) => preview()?.accounts.find((account) => account.sourceId === id);
  return (
    <Scroll testID="import-list" class="flex-1" keyboardShouldPersistTaps="handled">
      <View class="gap-6 p-5">
        {/* An export may hold several books; one is imported at a time. */}
        <If when={(preview()?.sourceBooks.length ?? 0) > 1}>
          <View class="gap-1.5">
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
        <Text class="text-sm text-muted-foreground">{t("import.accounts.intro")}</Text>
        <Each of={sections()} key={(section) => section.id}>
          {(section) => (
            <View>
              <Text class="text-sm font-semibold text-foreground">{t(`import.accounts.group.${section().id}`, { count: section().sources.length })}</Text>
              <If when={section().id === "check"}>
                <Text class="pt-0.5 text-xs text-muted-foreground">{t("import.accounts.checkHint")}</Text>
              </If>
              <If when={layout() !== "compact"}>
                {/* Laid out as a row is, so each title stands over its column. */}
                <View class="flex-row items-center gap-4 border-b border-border pb-2 pt-3">
                  <View class="min-w-0 flex-1 flex-row"><Text class="text-xs text-muted-foreground">{t("import.accounts.left")}</Text></View>
                  <View class="min-w-0 flex-1 flex-row items-center gap-3">
                    <Text class="text-base text-muted-foreground">→</Text>
                    <Text class="text-xs text-muted-foreground">{t("import.accounts.right")}</Text>
                  </View>
                </View>
              </If>
              <Each of={section().sources.filter((id) => sourceOf(id) !== undefined)} key={(id) => id}>
                {(id) => <MappingRow source={sourceOf(id()) as ImportAccount} />}
              </Each>
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}

export function AccountsStep() {
  return (
    <View class="min-h-0 flex-1">
      {/* Under the editor, not gone: it keeps its place in the list. */}
      <View class="min-h-0 flex-1" classList={{ "absolute invisible inset-0": editedAccount() !== undefined }}><Mapping /></View>
      <Each of={editedAccount() ? [editedAccount() as Destination] : []} key={(item) => item.id}>{(item) => <Editor item={item()} />}</Each>
    </View>
  );
}
