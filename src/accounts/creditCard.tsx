// A credit card's bills and settings.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Account } from "wealth-native";
import { apply, canWrite, money, nextCommandId, shown } from "../data/state";
import { Button, Card } from "../ui/ui";

function BillLines(props: { accountId: string }) {
  const bill = () => shown().creditCards.find((item) => item.accountId === props.accountId) ?? null;
  const dates = () => {
    const current = bill();
    return current === null
      ? ""
      : t("overview.bill.dates", {
          statement: current.statementOn,
          due: current.dueOn,
          grace: current.graceUntil,
        });
  };
  const status = () => bill()?.status ?? "";
  const amount = (minor: number) => {
    const current = bill();
    return current === null ? "" : money(minor, current.scale, current.currency);
  };
  return (
    <View class="gap-2">
      <Text testID="cc-dates" class="text-xs text-muted-foreground">{dates()}</Text>
      <Text testID="cc-status" class="text-sm font-medium text-foreground">{status()}</Text>
      <View class="flex-row items-center justify-between">
        <Text class="text-xs text-muted-foreground">{t("overview.bill.billed")}</Text>
        <Text testID="cc-billed" class="text-sm text-foreground">
          {amount(bill()?.billedMinor ?? 0)}
        </Text>
      </View>
      <View class="flex-row items-center justify-between">
        <Text class="text-xs text-muted-foreground">{t("overview.bill.unbilled")}</Text>
        <Text testID="cc-unbilled" class="text-sm text-foreground">
          {amount(bill()?.unbilledMinor ?? 0)}
        </Text>
      </View>
      <View class="flex-row items-center justify-between">
        <Text class="text-xs text-muted-foreground">{t("overview.bill.paid")}</Text>
        <Text testID="cc-paid" class="text-sm text-foreground">
          {amount(bill()?.paidMinor ?? 0)}
        </Text>
      </View>
      <View class="flex-row items-center justify-between">
        <Text class="text-xs text-muted-foreground">{t("overview.bill.remaining")}</Text>
        <Text testID="cc-remaining" class="text-sm font-medium text-foreground">
          {amount(bill()?.remainingMinor ?? 0)}
        </Text>
      </View>
    </View>
  );
}

export function CreditCardCard(props: { account: Account }) {
  const account = () =>
    shown().accounts.find((item) => item.id === props.account.id) ?? props.account;
  const bill = () => shown().creditCards.find((item) => item.accountId === props.account.id);
  const statementDay = signal(String(account().statementDay || 5));
  const dueDay = signal(String(account().dueDay || 25));
  const graceDays = signal(String(account().graceDays));
  const notice = signal<string | null>(null);

  const save = () => {
    const statement = Number.parseInt(statementDay(), 10);
    const due = Number.parseInt(dueDay(), 10);
    const grace = graceDays().trim() === "" ? 0 : Number.parseInt(graceDays(), 10);
    if (!Number.isInteger(statement) || statement < 1 || statement > 31) {
      notice.set(t("overview.creditCard.error.statementDay"));
      return;
    }
    if (!Number.isInteger(due) || due < 1 || due > 31) {
      notice.set(t("overview.creditCard.error.dueDay"));
      return;
    }
    if (!Number.isInteger(grace) || grace < 0 || grace > 30) {
      notice.set(t("overview.creditCard.error.graceDays"));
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
          type: "configure_credit_card",
          account_id: account().id,
          statement_day: statement,
          due_day: due,
          grace_days: grace,
        },
      }),
    );
    notice.set(ok ? t("overview.creditCard.saved") : t("overview.creditCard.saveFailed"));
  };

  return (
    <Card testID="cc-card" class="gap-3">
      <If when={bill()} else={<Text class="text-sm text-muted-foreground">{t("overview.creditCard.empty")}</Text>}>
        <BillLines accountId={props.account.id} />
      </If>
      <View class="flex-row flex-wrap gap-2">
        <View class="flex-1 gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">{t("overview.creditCard.statementDay")}</Text>
          <Input
            testID="cc-statement-day"
            value={statementDay()}
            keyboardType="number-pad"
            onChange={(event) => statementDay.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
        <View class="flex-1 gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">{t("overview.creditCard.dueDay")}</Text>
          <Input
            testID="cc-due-day"
            value={dueDay()}
            keyboardType="number-pad"
            onChange={(event) => dueDay.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
        <View class="flex-1 gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">{t("overview.creditCard.graceDays")}</Text>
          <Input
            testID="cc-grace"
            value={graceDays()}
            keyboardType="number-pad"
            onChange={(event) => graceDays.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </View>
      </View>
      <Button label={t("overview.creditCard.save")} testID="cc-save" disabled={!canWrite()} onPress={save} />
      <If when={notice() !== null}>
        <Text testID="cc-message" class="text-xs text-muted-foreground">{notice() ?? ""}</Text>
      </If>
    </Card>
  );
}
