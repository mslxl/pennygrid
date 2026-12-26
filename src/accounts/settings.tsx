// An account's balances, settings and removal.

import { signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Account } from "wealth-native";
import {
  apply,
  applyPayload,
  money,
  nextCommandId,
  parseMinor,
  shown,
  today,
  validDate,
} from "../data/state";
import { Icon } from "../ui/icons";
import { AppSwitch } from "../ui/pickers";
import { AppWindow, Button, Card, ConfirmDialog } from "../ui/ui";

const VALUED_KINDS = ["property", "vehicle", "collectible"];

/** An account's settings: its group, hiding and archiving, and a valuation for
 * manually valued kinds. */
export function AccountSettings(props: { account: Account }) {
  // The detail stays open while commands change the account, so read it from
  // the latest snapshot instead of the object captured when it opened.
  const account = () =>
    shown().accounts.find((item) => item.id === props.account.id) ?? props.account;
  const groupName = signal("");
  const groupWindow = signal(false);
  const valuation = signal("");
  const valuationDate = signal(today());
  const notice = signal<string | null>(null);
  const primaryBalance = () =>
    account().balances.find((balance) => balance.currency === account().primaryCurrency);

  const updateAccount = (body: { group_id?: string; outside_net_worth?: boolean }) => {
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: { type: "update_account", account_id: account().id, ...body },
      }),
    );
    notice.set(ok ? t("overview.accountDetail.updated") : t("overview.accountDetail.error.updateFailed"));
  };

  const createGroup = () => {
    const name = groupName().trim();
    if (!name) {
      notice.set(t("overview.accountDetail.error.groupNameRequired"));
      return;
    }
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: { type: "create_account_group", name },
      }),
    );
    if (ok) {
      groupName.set("");
      notice.set(null);
      // The new group takes the account at once.
      const made = shown().groups.find((group) => group.name === name);
      if (made) updateAccount({ group_id: made.id });
      groupWindow.set(false);
    } else {
      notice.set(t("overview.accountDetail.error.groupCreateFailed"));
    }
  };

  const saveValuation = () => {
    const minor = parseMinor(valuation(), primaryBalance()?.scale ?? account().primaryScale);
    if (minor === null || minor < 0) {
      notice.set(t("overview.accountDetail.error.invalidValuation"));
      return;
    }
    if (!validDate(valuationDate())) {
      notice.set(t("overview.common.error.invalidDate"));
      return;
    }
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: {
          type: "post_valuation",
          account_id: account().id,
          amount_minor: minor,
          currency: account().primaryCurrency,
          occurred_on: valuationDate(),
          description: t("overview.defaults.valuation"),
        },
      }),
    );
    if (ok) {
      valuation.set("");
      notice.set(null);
    } else {
      notice.set(t("overview.accountDetail.error.valuationSaveFailed"));
    }
  };

  return (
    <View testID="account-detail" class="gap-5">
        <Card class="gap-0 p-0">
          <View
            role="button"
            testID="account-group-open"
            onPress={() => groupWindow.set(true)}
            class="flex-row items-center gap-3 px-5 py-4 active:opacity-70"
          >
            <Text class="flex-1 text-sm font-medium text-foreground">{t("overview.accountDetail.groupTitle")}</Text>
            <Text testID="account-group-current" class="text-sm text-muted-foreground">
              {shown().groups.find((group) => group.id === account().groupId)?.name ?? t("overview.accountDetail.noGroup")}
            </Text>
            <Icon size="sm" name="forward" color={token("muted-foreground")} />
          </View>
          <View class="flex-row items-center gap-3 border-t border-border px-5 py-4">
            <View class="min-w-0 flex-1 gap-0.5">
              <Text class="text-sm font-medium text-foreground">{t("overview.accountDetail.outside")}</Text>
              <Text class="text-xs text-muted-foreground">{t("overview.accountDetail.outsideDetail")}</Text>
            </View>
            <AppSwitch
              testID="account-outside"
              label={t("overview.accountDetail.outside")}
              checked={account().outsideNetWorth}
              onChange={(next) => updateAccount({ outside_net_worth: next })}
            />
          </View>
        {/* Inside the card, so its closed placeholder takes no gap in the page. */}
        <AppWindow
          testID="group-window"
          closeTestID="group-window-close"
          title={t("overview.accountDetail.pickGroup")}
          open={groupWindow()}
          onClose={() => groupWindow.set(false)}
          width={400}
          height={480}
          content={() => (
            <View class="gap-4 p-4">
              <View class="overflow-hidden rounded-(--radius) border border-border">
                <Each of={[{ id: "", name: t("overview.accountDetail.noGroup") }, ...shown().groups]} key={(group) => group.id || "none"}>
                  {(group) => (
                    <View
                      role="radio"
                      testID={`account-group-${group().id || "none"}`}
                      accessibilityState={{ checked: account().groupId === group().id }}
                      onPress={() => {
                        updateAccount({ group_id: group().id });
                        groupWindow.set(false);
                      }}
                      class="flex-row items-center gap-3 border-b border-border px-4 py-3 active:bg-muted"
                    >
                      <Text class="flex-1 text-sm text-foreground">{group().name}</Text>
                      <If when={account().groupId === group().id}>
                        <Icon size="sm" name="check" color={token("primary")} />
                      </If>
                    </View>
                  )}
                </Each>
              </View>
              <View class="gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">{t("overview.accountDetail.newGroup")}</Text>
                <View class="flex-row items-center gap-2">
                  <Input
                    testID="group-name"
                    value={groupName()}
                    placeholder={t("overview.accountDetail.groupNamePlaceholder")}
                    onChange={(event) => groupName.set(event.value)}
                    class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
                  />
                  <Button label={t("overview.accountDetail.createGroup")} testID="create-group" variant="ghost" onPress={createGroup} />
                </View>
              </View>
            </View>
          )}
        />
        </Card>

        <If when={(VALUED_KINDS.includes(account().kind) || account().subtype === "insurance") && !account().archived}>
          <Card class="gap-3">
            <Text class="text-base font-semibold text-foreground">{t(account().subtype === "insurance" ? "portfolio.cashValue" : "overview.accountDetail.valuationTitle")}</Text>
            <View class="flex-col gap-3 sm:flex-row">
              <View class="flex-1 gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">
                  {t("overview.accountDetail.valuationAmountLabel", {
                    currency: account().primaryCurrency,
                  })}
                </Text>
                <Input
                  testID="valuation-amount"
                  value={valuation()}
                  placeholder={t("overview.accountDetail.valuationPlaceholder")}
                  keyboardType="decimal-pad"
                  onChange={(event) => valuation.set(event.value)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
                />
              </View>
              <View class="flex-1 gap-1.5">
                <Text class="text-xs font-medium text-muted-foreground">{t("overview.common.date")}</Text>
                <Input
                  testID="valuation-date"
                  value={valuationDate()}
                  onChange={(event) => valuationDate.set(event.value)}
                  class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
                />
              </View>
            </View>
            <Button label={t("overview.accountDetail.saveValuation")} testID="save-valuation" onPress={saveValuation} />
          </Card>
        </If>

        <If when={notice() !== null}>
          <Text testID="account-notice" class="text-xs text-muted-foreground">
            {notice() ?? ""}
          </Text>
        </If>
    </View>
  );
}

/** Hiding and archiving an account: last on its settings, in red, each
 * asked again before it happens. */
export function AccountDangerZone(props: { account: Account }) {
  const account = () => shown().accounts.find((item) => item.id === props.account.id) ?? props.account;
  const asking = signal<"hide" | "archive" | null>(null);
  const error = signal<string | null>(null);
  const hasBalance = () => account().balances.some((balance) => balance.amountMinor !== 0);
  const update = (body: { hidden?: boolean; archived?: boolean }) => {
    const ok = applyPayload({ type: "update_account", account_id: account().id, ...body });
    error.set(ok ? null : t("overview.accountDetail.error.updateFailed"));
  };
  const Row = (row: { testID: string; label: string; detail?: string; disabled?: boolean; onPress: () => void }) => (
    <View
      role="button"
      testID={row.testID}
      disabled={row.disabled}
      onPress={row.onPress}
      class="gap-0.5 border-t border-border px-5 py-3.5 active:opacity-70"
      classList={{ "opacity-50": row.disabled === true }}
    >
      <Text class="text-sm font-medium text-down">{row.label}</Text>
      <If when={row.detail}>
        <Text class="text-xs text-muted-foreground">{row.detail ?? ""}</Text>
      </If>
    </View>
  );
  return (
    <View class="gap-2">
      <Text class="px-1 text-xs font-medium text-down">{t("overview.accountDetail.danger")}</Text>
      <Card class="gap-0 overflow-hidden p-0">
        <View class="-mt-px">
          {Row({
            testID: "toggle-hidden",
            label: account().hidden ? t("overview.accountDetail.unhide") : t("overview.accountDetail.hide"),
            onPress: () => (account().hidden ? update({ hidden: false }) : asking.set("hide")),
          })}
          {Row({
            testID: "archive-account",
            label: account().archived ? t("overview.accountDetail.unarchive") : t("overview.accountDetail.archive"),
            // Says why it is greyed out; the confirmation explains the rest.
            detail: !account().archived && hasBalance() ? t("overview.accountDetail.archiveBlocked") : undefined,
            disabled: !account().archived && hasBalance(),
            onPress: () => (account().archived ? update({ archived: false }) : asking.set("archive")),
          })}
        </View>
      </Card>
      <If when={error()}>
        <Text class="text-xs text-down">{error() ?? ""}</Text>
      </If>
      <ConfirmDialog
        open={asking() !== null}
        title={t(asking() === "archive" ? "overview.accountDetail.archiveAsk" : "overview.accountDetail.hideAsk", { name: account().name })}
        message={t(asking() === "archive" ? "overview.accountDetail.archiveDetail" : "overview.accountDetail.hideDetail")}
        confirmLabel={t(asking() === "archive" ? "overview.accountDetail.archive" : "overview.accountDetail.hide")}
        onCancel={() => asking.set(null)}
        onConfirm={() => {
          const what = asking();
          asking.set(null);
          if (what === "archive") update({ archived: true });
          else if (what === "hide") update({ hidden: true });
        }}
      />
    </View>
  );
}

/** An account's balance per currency, and whether it is an asset or a debt. */
export function AccountBalances(props: { account: Account }) {
  return (
    <Card class="gap-3">
          <Each of={props.account.balances} key={(balance) => balance.currency}>
            {(balance) => (
              <View class="flex-row items-center justify-between">
                <Text class="text-sm text-muted-foreground">{balance().currency}</Text>
                <Text
                  testID={`account-balance-${balance().currency}`}
                  class="text-xl font-semibold"
                  classList={{ "text-down": balance().amountMinor < 0, "text-foreground": balance().amountMinor >= 0 }}
                >
                  {money(balance().amountMinor, balance().scale, balance().currency)}
                </Text>
              </View>
            )}
          </Each>
        </Card>
  );
}
