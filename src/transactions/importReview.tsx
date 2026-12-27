// The two confirmations before an import writes anything: first the accounts
// it creates or changes and what goes into each, then the categories and the
// entries. Both show the same review, and only that review can be committed.

import { Text, View } from "nsh";
import type { JSX } from "nsh";
import { t } from "nsh/i18n";
import type { ImportAccountChange, ImportCategory, ImportReview } from "wealth-native";
import { DEBT_KINDS, typeName } from "../accounts/accountTypes";
import { shown } from "../data/state";
import { AccountBadge, categoryLabel } from "../ui/pickers";
import { AppWindow, Button, Card, SectionLabel } from "../ui/ui";
import { balanceText } from "./importBalances";

export type ReviewStep = "accounts" | "contents";

/** What a confirmation counts first; the rest follows. */
const KINDS = ["expense", "income", "to_reimburse", "reimbursement", "refund", "transfer", "repayment", "debt", "trade"];

function AccountChange(props: { account: ImportAccountChange }) {
  const existing = () => shown().accounts.find((item) => item.id === props.account.id);
  const holds = () => [...new Set([props.account.currency, ...props.account.currencies, ...props.account.coins])].join(" · ");
  const detail = () =>
    [
      props.account.createNew ? typeName(props.account.subtype) : "",
      holds(),
      props.account.outsideNetWorth ? t("pages.accounts.outside") : "",
    ].filter(Boolean).join(" · ");
  // An account of the same name says nothing new about where it comes from.
  const origin = () =>
    props.account.sources.length > 1 || props.account.sources[0] !== props.account.name
      ? t("import.review.from", { names: props.account.sources.join(t("import.mapping.listSeparator")) })
      : "";
  return (
    <View testID={`import-change-${props.account.name}`} class="flex-row items-center gap-3 border-b border-border py-2.5 last:border-b-0">
      <AccountBadge account={existing() ?? { kind: props.account.kind, subtype: props.account.subtype, institution: "", website: "" }} />
      <View class="min-w-0 flex-1 gap-0.5">
        <Text class="text-sm font-medium text-foreground">{props.account.name}</Text>
        <Text class="text-xs text-muted-foreground">{detail()}</Text>
        <If when={origin() !== ""}>
          <Text class="text-xs text-foreground">{origin()}</Text>
        </If>
        <If when={props.account.balances.length > 0}>
          <Text class="text-xs text-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {t(DEBT_KINDS.includes(props.account.kind) ? "import.review.owedAfter" : "import.review.balanceAfter", {
              amounts: props.account.balances.map((balance) => balanceText(balance, balance.afterMinor, props.account.kind)).join(t("import.mapping.listSeparator")),
            })}
          </Text>
        </If>
        <If when={props.account.addedCurrencies.length > 0}>
          <Text class="text-xs text-down">
            {t("import.review.addsCurrencies", { codes: props.account.addedCurrencies.join(t("import.mapping.listSeparator")) })}
          </Text>
        </If>
      </View>
      <Text class="text-xs text-muted-foreground">{t("import.review.entries", { count: props.account.rows })}</Text>
    </View>
  );
}

function AccountChanges(props: { title: string; accounts: ImportAccountChange[] }) {
  return (
    <If when={props.accounts.length > 0}>
      <Card class="gap-1">
        <SectionLabel>{props.title}</SectionLabel>
        <Each of={props.accounts} key={(account) => account.id}>{(account) => <AccountChange account={account()} />}</Each>
      </Card>
    </If>
  );
}

/** Where a source category goes, in the app's language. */
export function importCategoryTarget(category: ImportCategory): string {
  const parent = category.mappedParentId
    ? categoryLabel({ id: category.mappedParentId, name: category.mappedParentName })
    : "";
  const own = categoryLabel({ id: category.mappedCategoryId || "cat-imp-new", name: category.mappedCategoryName });
  return [parent, own].filter(Boolean).join(" · ");
}

function CategoryLine(props: { category: ImportCategory }) {
  return (
    <View class="flex-row items-center justify-between gap-2 py-1">
      <Text class="min-w-0 flex-1 text-sm text-foreground">
        {props.category.createNew
          ? importCategoryTarget(props.category)
          : `${[props.category.parent, props.category.name].filter(Boolean).join(" · ")} → ${importCategoryTarget(props.category)}`}
      </Text>
      <If when={props.category.includedRows > 0}>
        <Text class="text-xs text-muted-foreground">{t("import.review.entries", { count: props.category.includedRows })}</Text>
      </If>
    </View>
  );
}

function Contents(props: { review: ImportReview }) {
  const created = () => props.review.categories.filter((category) => category.createNew);
  const matched = () => props.review.categories.filter((category) => !category.createNew);
  const notes = () =>
    [
      props.review.estimatedRows > 0 ? t("import.review.estimated", { count: props.review.estimatedRows }) : "",
      props.review.unlinkedRows > 0 ? t("import.review.unlinked", { count: props.review.unlinkedRows }) : "",
      props.review.openingHoldings > 0 ? t("import.review.openings", { count: props.review.openingHoldings }) : "",
      props.review.skippedRows > 0 ? t("import.review.skipped", { count: props.review.skippedRows }) : "",
      props.review.duplicateRows > 0 ? t("import.review.duplicates", { count: props.review.duplicateRows }) : "",
    ].filter(Boolean);
  return (
    <>
      <Card class="gap-1">
        <Text testID="import-review-total" class="text-base font-semibold text-foreground">
          {t("import.review.total", { count: props.review.rows, from: props.review.firstOn, to: props.review.lastOn })}
        </Text>
        <Each of={[...props.review.kinds].sort((left, right) => KINDS.indexOf(left.kind) - KINDS.indexOf(right.kind))} key={(item) => item.kind}>
          {(item) => (
            <View class="flex-row justify-between gap-2 py-0.5">
              <Text class="text-sm text-foreground">{t(`import.review.kind.${item().kind}`)}</Text>
              <Text testID={`import-kind-${item().kind}`} class="text-sm text-foreground">{String(item().rows)}</Text>
            </View>
          )}
        </Each>
        <If when={notes().length > 0}>
          <View class="gap-1 border-t border-border pt-3">
            <Each of={notes()} key={(note) => note}>{(note) => <Text class="text-xs text-muted-foreground">{note()}</Text>}</Each>
          </View>
        </If>
      </Card>
      <Each of={[{ id: "new", rows: created() }, { id: "matched", rows: matched() }].filter((group) => group.rows.length > 0)} key={(group) => group.id}>
        {(group) => (
          <Card class="gap-1">
            <SectionLabel>{t(`import.review.categories.${group().id}`, { count: group().rows.length })}</SectionLabel>
            <Each of={group().rows} key={(category) => `${category.kind}|${category.parent}|${category.name}`}>
              {(category) => <CategoryLine category={category()} />}
            </Each>
          </Card>
        )}
      </Each>
    </>
  );
}

export function ImportConfirmation(props: {
  review: ImportReview | null;
  step: ReviewStep | null;
  /** Percent written, once confirmed. */
  progress: number | null;
  onStep: (step: ReviewStep | null) => void;
  onConfirm: () => void;
}) {
  const accounts = (createNew: boolean) => (props.review?.accounts ?? []).filter((account) => account.createNew === createNew);
  const page = (step: ReviewStep, body: () => JSX.Element, actions: () => JSX.Element) => (
    <AppWindow
      testID={`import-review-${step}`}
      closeTestID={`import-review-${step}-close`}
      title={t(`import.review.title.${step}`)}
      open={props.step === step}
      onClose={() => props.onStep(null)}
      width={640}
      height={720}
      fill
      content={() => (
        <View class="gap-4 p-5">
          <Text class="text-sm text-muted-foreground">{t(`import.review.hint.${step}`)}</Text>
          {body()}
        </View>
      )}
      footer={() => <View class="flex-row flex-wrap justify-end gap-2 px-5 py-3">{actions()}</View>}
    />
  );
  return (
    <>
      {page(
        "accounts",
        () => (
          <>
            <AccountChanges title={t("import.review.changed", { count: accounts(false).length })} accounts={accounts(false)} />
            <AccountChanges title={t("import.review.created", { count: accounts(true).length })} accounts={accounts(true)} />
            <If when={(props.review?.unassignedRows ?? 0) > 0}>
              <Text class="text-xs text-muted-foreground">{t("import.review.unassigned", { count: props.review?.unassignedRows ?? 0 })}</Text>
            </If>
          </>
        ),
        () => (
          <>
            <Button variant="ghost" label={t("import.review.back")} testID="import-confirm-cancel" onPress={() => props.onStep(null)} />
            <Button label={t("import.review.next")} testID="import-confirm-accounts" onPress={() => props.onStep("contents")} />
          </>
        ),
      )}
      {page(
        "contents",
        () => <If when={props.review}>{(review) => <Contents review={review()} />}</If>,
        () => (
          <>
            <Button variant="ghost" label={t("import.review.previous")} testID="import-confirm-previous" disabled={props.progress !== null} onPress={() => props.onStep("accounts")} />
            <Button
              label={
                props.progress === null
                  ? t("import.review.commit", { count: props.review?.rows ?? 0 })
                  : t("import.review.writing", { percent: props.progress })
              }
              testID="import-confirm-contents"
              disabled={props.progress !== null}
              onPress={props.onConfirm}
            />
          </>
        ),
      )}
    </>
  );
}
