// How the account's cost basis is worked out.

import { signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { apply, nextCommandId, shown } from "../../data/state";
import { Button } from "../../ui/ui";
import type { InvestmentFormProps } from "./shared";

const COST_BASIS_METHODS = [
  { value: "wac", label: "overview.costBasis.wac" },
  { value: "fifo", label: "overview.costBasis.fifo" },
  { value: "lifo", label: "overview.costBasis.lifo" },
  { value: "hifo", label: "overview.costBasis.hifo" },
];

/** Translates a cost-basis method at render time; falls back to the raw value. */
function costBasisLabel(method: string): string {
  const item = COST_BASIS_METHODS.find((entry) => entry.value === method);
  return item ? t(item.label) : method;
}

export function costBasisForm(props: InvestmentFormProps) {
  const costBasisPending = signal<string | null>(null);
  const costBasisMessage = signal<string | null>(null);
  const chooseCostBasis = (method: string) => {
    if (method === props.account.costBasis) {
      costBasisPending.set(null);
      return;
    }
    costBasisPending.set(method);
    costBasisMessage.set(null);
  };

  const confirmCostBasis = () => {
    const method = costBasisPending();
    if (method === null) return;
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: {
          type: "set_cost_basis",
          account_id: props.account.id,
          method,
          confirm: true,
        },
      }),
    );
    if (ok) {
      costBasisPending.set(null);
      costBasisMessage.set(t("overview.investment.costBasisChanged"));
      props.onSaved?.();
    } else {
      costBasisMessage.set(t("overview.investment.error.costBasisFailed"));
    }
  };

  const Form = () => (
    <View class="gap-2 rounded-(--radius) border border-border px-3 py-2.5">
      <Text class="text-sm font-semibold text-foreground">{t("overview.investment.costBasis.title")}</Text>
      <Text testID="cost-basis-current" class="text-xs text-muted-foreground">
        {t("overview.investment.costBasis.currentSummary", {
          method: costBasisLabel(props.account.costBasis),
        })}
      </Text>
      <View class="flex-row flex-wrap gap-2">
        <Each of={COST_BASIS_METHODS} key={(item) => item.value}>
          {(item) => (
            <View
              role="button"
              testID={`cost-basis-${item().value}`}
              onPress={() => chooseCostBasis(item().value)}
              class="rounded-full border px-3 py-1.5 active:opacity-70"
              classList={{
                "border-primary bg-muted": props.account.costBasis === item().value,
                "border-input": props.account.costBasis !== item().value,
              }}
            >
              <Text class="text-sm text-foreground">{t(item().label)}</Text>
            </View>
          )}
        </Each>
      </View>
      <If when={costBasisPending() !== null}>
        <Text testID="cost-basis-warning" class="text-xs text-down">
          {t("overview.investment.costBasis.confirm", {
            method: costBasisLabel(costBasisPending() ?? ""),
          })}
        </Text>
        <View class="flex-row gap-2">
          <Button label={t("overview.investment.costBasis.confirmAction")} testID="cost-basis-confirm" onPress={confirmCostBasis} />
          <Button
            label={t("overview.common.cancel")}
            testID="cost-basis-cancel"
            onPress={() => costBasisPending.set(null)}
          />
        </View>
      </If>
      <If when={costBasisMessage() !== null}>
        <Text testID="cost-basis-message" class="text-xs text-muted-foreground">
          {costBasisMessage() ?? ""}
        </Text>
      </If>
    </View>
  );

  return { Form };
}
