// Installments: a purchase or a card bill paid off over months.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import {
  apply,
  canWrite,
  catchUpPlans,
  nextCommandId,
  parseMinor,
  shown,
  today,
  validDate,
} from "../data/state";
import { Button, Card, Chip, SectionLabel } from "../ui/ui";
import { CategoryPicker } from "../ui/pickers";
import { cards, fundingAccounts } from "./shared";

const installName = signal("");
const installKind = signal<"merchant" | "bill">("merchant");
const installCardId = signal("");
const installFromId = signal("");
const installCategoryId = signal("");
const installPrincipal = signal("");
const installPeriods = signal("12");
const installFee = signal("0");
const installFeeMode = signal<"spread" | "first">("spread");
const installPurchaseOn = signal(today());
const installStartOn = signal(today());
const installMessage = signal<string | null>(null);

function installmentCategory() {
  return (
    shown().categories.find((item) => item.id === installCategoryId() && item.kind === "expense") ??
    shown().categories.find((item) => item.kind === "expense")
  );
}

function createInstallment() {
  installMessage.set(null);
  if (!canWrite()) {
    installMessage.set(t("plans.installment.error.readOnly"));
    return;
  }
  const card = cards().find((account) => account.id === installCardId()) ?? cards()[0];
  if (!card) {
    installMessage.set(t("plans.installment.error.card"));
    return;
  }
  const from = fundingAccounts().find((account) => account.id === installFromId()) ?? fundingAccounts()[0];
  if (!from) {
    installMessage.set(t("plans.installment.error.from"));
    return;
  }
  const principal = parseMinor(installPrincipal(), card.primaryScale);
  if (principal === null || principal <= 0) {
    installMessage.set(t("plans.error.principalPositive"));
    return;
  }
  const periods = Number.parseInt(installPeriods(), 10);
  if (!Number.isInteger(periods) || periods < 1 || periods > 120) {
    installMessage.set(t("plans.installment.error.periods"));
    return;
  }
  const fee = installFee().trim() === "" ? 0 : parseMinor(installFee(), card.primaryScale);
  if (fee === null || fee < 0) {
    installMessage.set(t("plans.installment.error.fee"));
    return;
  }
  if (!validDate(installStartOn())) {
    installMessage.set(t("plans.error.firstPeriodDate"));
    return;
  }
  if (installKind() === "merchant" && !validDate(installPurchaseOn())) {
    installMessage.set(t("plans.installment.error.purchaseDate"));
    return;
  }
  const category = installKind() === "merchant" ? installmentCategory() : undefined;
  if (installKind() === "merchant" && !category) {
    installMessage.set(t("plans.error.noExpenseCategories"));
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
        type: "create_installment",
        name:
          installName().trim() ||
          (installKind() === "merchant"
            ? t("plans.installment.kind.merchant")
            : t("plans.installment.kind.bill")),
        installment_kind: installKind(),
        account_id: card.id,
        from_account_id: from.id,
        category_id: category?.id ?? "",
        principal_minor: principal,
        periods,
        fee_minor: fee,
        fee_mode: installFeeMode(),
        currency: card.primaryCurrency,
        purchase_on: installKind() === "merchant" ? installPurchaseOn().trim() : "",
        start_on: installStartOn().trim(),
        auto_post: true,
      },
    }),
  );
  if (!ok) {
    installMessage.set(t("plans.installment.error.save"));
    return;
  }
  installName.set("");
  installPrincipal.set("");
  installFee.set("0");
  installMessage.set(catchUpPlans() ?? t("plans.installment.created"));
}

export function InstallmentForm() {
  const categories = () => shown().categories.filter((item) => item.kind === "expense");
  return (
    <Card testID="install-form" class="gap-3">
      <SectionLabel>{t("plans.installment.title")}</SectionLabel>
      <Input
        testID="install-name"
        value={installName()}
        placeholder={t("plans.installment.namePlaceholder")}
        onChange={(event) => installName.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label={t("plans.installment.kind.merchant")}
          selected={installKind() === "merchant"}
          testID="install-kind-merchant"
          onPress={() => installKind.set("merchant")}
        />
        <Chip
          label={t("plans.installment.kind.bill")}
          selected={installKind() === "bill"}
          testID="install-kind-bill"
          onPress={() => installKind.set("bill")}
        />
      </View>
      <Text class="text-xs text-muted-foreground">{t("plans.installment.label.card")}</Text>
      <If
        when={cards().length > 0}
        else={<Text class="text-xs text-down">{t("plans.installment.empty.card")}</Text>}
      >
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={cards()} key={(account) => account.id}>
            {(account) => (
              <Chip
                label={account().name}
                selected={(installCardId() || cards()[0]?.id) === account().id}
                testID={`install-card-${account().id}`}
                onPress={() => installCardId.set(account().id)}
              />
            )}
          </Each>
        </View>
      </If>
      <Text class="text-xs text-muted-foreground">{t("plans.installment.label.repayFrom")}</Text>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={fundingAccounts()} key={(account) => account.id}>
          {(account) => (
            <Chip
              label={account().name}
              selected={(installFromId() || fundingAccounts()[0]?.id) === account().id}
              testID={`install-from-${account().id}`}
              onPress={() => installFromId.set(account().id)}
            />
          )}
        </Each>
      </View>
      <If when={installKind() === "merchant"}>
        <Text class="text-xs text-muted-foreground">{t("plans.installment.label.purchaseCategory")}</Text>
        <CategoryPicker
          testID="install-category"
          categories={categories()}
          selected={installCategoryId() || categories()[0]?.id || ""}
          onPick={(id) => installCategoryId.set(id)}
        />
        <Input
          testID="install-purchase"
          value={installPurchaseOn()}
          placeholder={t("plans.installment.purchasePlaceholder")}
          onChange={(event) => installPurchaseOn.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </If>
      <View class="flex-row flex-wrap gap-2">
        <Input
          testID="install-principal"
          value={installPrincipal()}
          placeholder={t("plans.placeholder.principal")}
          keyboardType="decimal-pad"
          onChange={(event) => installPrincipal.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="install-periods"
          value={installPeriods()}
          placeholder={t("plans.placeholder.periods")}
          keyboardType="number-pad"
          onChange={(event) => installPeriods.set(event.value)}
          class="w-16 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="install-fee"
          value={installFee()}
          placeholder={t("plans.installment.feePlaceholder")}
          keyboardType="decimal-pad"
          onChange={(event) => installFee.set(event.value)}
          class="w-24 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <View class="flex-row flex-wrap gap-1.5">
        <Chip
          label={t("plans.installment.feeMode.spread")}
          selected={installFeeMode() === "spread"}
          testID="install-fee-spread"
          onPress={() => installFeeMode.set("spread")}
        />
        <Chip
          label={t("plans.installment.feeMode.first")}
          selected={installFeeMode() === "first"}
          testID="install-fee-first"
          onPress={() => installFeeMode.set("first")}
        />
      </View>
      <Input
        testID="install-start"
        value={installStartOn()}
        placeholder={t("plans.placeholder.startDate")}
        onChange={(event) => installStartOn.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Button
        label={t("plans.installment.save")}
        testID="install-save"
        disabled={!canWrite() || cards().length === 0}
        onPress={createInstallment}
      />
      <If when={installMessage() !== null}>
        <Text testID="install-message" class="text-sm text-muted-foreground">
          {installMessage() ?? ""}
        </Text>
      </If>
    </Card>
  );
}
