// Recording a bond's coupon, maturity or conversion.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { apply, nextCommandId, shown, today, validDate } from "../../data/state";
import { Button } from "../../ui/ui";
import { accountInstruments, type InvestmentFormProps } from "./shared";

export function bondForm(props: InvestmentFormProps) {
  const { pickOrHolding } = accountInstruments(props);
  const bondActionKind = signal("coupon");
  const bondActionInstrument = signal("");
  const bondActionDate = signal(today());
  const bondActionMessage = signal<string | null>(null);

  const selectedBondActionInstrument = () => pickOrHolding(bondActionInstrument(), "bond");
  const saveBondAction = () => {
    const instrument = selectedBondActionInstrument();
    if (!instrument) {
      bondActionMessage.set(t("overview.investment.error.selectBond"));
      return;
    }
    if (!validDate(bondActionDate())) {
      bondActionMessage.set(t("overview.common.error.invalidDate"));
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
          type: "record_bond_action",
          account_id: props.account.id,
          instrument_id: instrument.id,
          kind: bondActionKind(),
          occurred_on: bondActionDate(),
        },
      }),
    );
    if (ok) {
      bondActionMessage.set(t("overview.investment.bondActionRecorded"));
      props.onSaved?.();
    } else {
      bondActionMessage.set(t("overview.investment.error.bondActionSaveFailed"));
    }
  };

  const Form = () => (
    <View class="gap-2">
      <Text class="text-sm font-semibold text-foreground">{t("overview.investment.bond.title")}</Text>
      <View class="flex-row flex-wrap gap-2">
        <Each
          of={[
            { value: "coupon", label: "overview.investment.bond.coupon" },
            { value: "maturity", label: "overview.investment.bond.maturity" },
            { value: "conversion", label: "overview.investment.bond.conversion" },
          ]}
          key={(item) => item.value}
        >
          {(item) => (
            <View
              role="button"
              testID={`bond-action-${item().value}`}
              onPress={() => bondActionKind.set(item().value)}
              class="rounded-full border px-3 py-1.5 active:opacity-70"
              classList={{
                "border-primary bg-muted": bondActionKind() === item().value,
                "border-input": bondActionKind() !== item().value,
              }}
            >
              <Text class="text-sm text-foreground">{t(item().label)}</Text>
            </View>
          )}
        </Each>
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Each
          of={shown().instruments.filter((instrument) => instrument.instrumentType === "bond")}
          key={(instrument) => instrument.id}
        >
          {(instrument) => (
            <View
              role="button"
              testID={`bond-action-instrument-${instrument().id}`}
              onPress={() => bondActionInstrument.set(instrument().id)}
              class="rounded-full border px-3 py-1.5 active:opacity-70"
              classList={{
                "border-primary bg-muted": selectedBondActionInstrument()?.id === instrument().id,
                "border-input": selectedBondActionInstrument()?.id !== instrument().id,
              }}
            >
              <Text class="text-sm text-foreground">{instrument().ticker}</Text>
            </View>
          )}
        </Each>
      </View>
      <Input
        testID="bond-action-date"
        value={bondActionDate()}
        onChange={(event) => bondActionDate.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Button label={t("overview.investment.bond.submit")} testID="bond-action-save" onPress={saveBondAction} />
      <If when={bondActionMessage() !== null}>
        <Text testID="bond-action-message" class="text-xs text-muted-foreground">
          {bondActionMessage() ?? ""}
        </Text>
      </If>
    </View>
  );

  return { Form, select: bondActionInstrument.set };
}
