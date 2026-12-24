// Recording what became of an option.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { apply, nextCommandId, shown, today, validDate } from "../../data/state";
import { Button } from "../../ui/ui";
import { accountInstruments, type InvestmentFormProps } from "./shared";

export function optionForm(props: InvestmentFormProps) {
  const { pickOrHolding } = accountInstruments(props);
  const optionActionKind = signal("expire");
  const optionActionInstrument = signal("");
  const optionActionDate = signal(today());
  const optionActionMessage = signal<string | null>(null);
  const selectedOptionActionInstrument = () => pickOrHolding(optionActionInstrument(), "option");
  const saveOptionAction = () => {
    const instrument = selectedOptionActionInstrument();
    if (!instrument) {
      optionActionMessage.set(t("overview.investment.error.selectOption"));
      return;
    }
    if (!validDate(optionActionDate())) {
      optionActionMessage.set(t("overview.common.error.invalidDate"));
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
          type: "record_option_action",
          account_id: props.account.id,
          instrument_id: instrument.id,
          kind: optionActionKind(),
          occurred_on: optionActionDate(),
        },
      }),
    );
    if (ok) {
      optionActionMessage.set(t("overview.investment.optionActionRecorded"));
      props.onSaved?.();
    } else {
      optionActionMessage.set(t("overview.investment.error.optionActionSaveFailed"));
    }
  };

  const Form = () => (
    <View class="gap-2">
      <Text class="text-sm font-semibold text-foreground">{t("overview.investment.option.title")}</Text>
      <View class="flex-row flex-wrap gap-2">
        <Each
          of={[
            { value: "expire", label: "overview.investment.option.expire" },
            { value: "exercise", label: "overview.investment.option.exercise" },
            { value: "assign", label: "overview.investment.option.assign" },
          ]}
          key={(item) => item.value}
        >
          {(item) => (
            <View
              role="button"
              testID={`option-action-${item().value}`}
              onPress={() => optionActionKind.set(item().value)}
              class="rounded-full border px-3 py-1.5 active:opacity-70"
              classList={{
                "border-primary bg-muted": optionActionKind() === item().value,
                "border-input": optionActionKind() !== item().value,
              }}
            >
              <Text class="text-sm text-foreground">{t(item().label)}</Text>
            </View>
          )}
        </Each>
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Each
          of={shown().instruments.filter((instrument) => instrument.instrumentType === "option")}
          key={(instrument) => instrument.id}
        >
          {(instrument) => (
            <View
              role="button"
              testID={`option-action-instrument-${instrument().id}`}
              onPress={() => optionActionInstrument.set(instrument().id)}
              class="rounded-full border px-3 py-1.5 active:opacity-70"
              classList={{
                "border-primary bg-muted": selectedOptionActionInstrument()?.id === instrument().id,
                "border-input": selectedOptionActionInstrument()?.id !== instrument().id,
              }}
            >
              <Text class="text-sm text-foreground">{instrument().ticker}</Text>
            </View>
          )}
        </Each>
      </View>
      <Input
        testID="option-action-date"
        value={optionActionDate()}
        onChange={(event) => optionActionDate.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <Button label={t("overview.investment.option.submit")} testID="option-action-save" onPress={saveOptionAction} />
      <If when={optionActionMessage() !== null}>
        <Text testID="option-action-message" class="text-xs text-muted-foreground">
          {optionActionMessage() ?? ""}
        </Text>
      </If>
    </View>
  );

  return { Form, select: optionActionInstrument.set };
}
