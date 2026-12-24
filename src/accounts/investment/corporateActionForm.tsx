// Recording a corporate action: a split, bonus, rights issue or conversion.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { apply, nextCommandId, parseMinor, shown, today, validDate } from "../../data/state";
import { Button, Chip } from "../../ui/ui";
import { QUANTITY_SCALE, formatScaledTrim, accountInstruments, type InvestmentFormProps } from "./shared";

const CORPORATE_ACTION_KINDS = [
  { value: "split", label: "overview.actionKind.split" },
  { value: "bonus", label: "overview.actionKind.bonus" },
  { value: "rights", label: "overview.actionKind.rights" },
  { value: "conversion", label: "overview.actionKind.conversion" },
];

export function corporateActionForm(props: InvestmentFormProps) {
  const { holdings, sortedInstruments, instrumentChipLabel, pickOrHolding } = accountInstruments(props);
  const actionKind = signal("split");
  const actionInstrument = signal("");
  const actionTarget = signal("");
  const actionRatioNum = signal("2");
  const actionRatioDen = signal("1");
  const actionConvertMode = signal<"amount" | "ratio">("ratio");
  const actionOutQty = signal("");
  const actionInQty = signal("");
  const actionQuantity = signal("");
  const actionPrice = signal("");
  const actionDate = signal(today());
  const actionMessage = signal<string | null>(null);
  const selectedActionInstrument = () => pickOrHolding(actionInstrument());
  const gcd = (a: number, b: number): number => {
    let x = Math.abs(Math.round(a));
    let y = Math.abs(Math.round(b));
    while (y !== 0) {
      const t = x % y;
      x = y;
      y = t;
    }
    return x || 1;
  };

  const actionHoldingQuantity = () => {
    const id = selectedActionInstrument()?.id;
    if (!id) return 0;
    return holdings().find((h) => h.instrumentId === id)?.quantityScaled ?? 0;
  };
  const overConverting = () => {
    if (actionKind() !== "conversion" || actionConvertMode() !== "amount") return null;
    const out = parseMinor(actionOutQty(), QUANTITY_SCALE);
    const avail = actionHoldingQuantity();
    if (out === null || out <= 0 || out <= avail) return null;
    return {
      converting: formatScaledTrim(out / 1e8),
      available: formatScaledTrim(avail / 1e8),
    };
  };

  const saveCorporateAction = () => {
    const kind = actionKind();
    const instrument = selectedActionInstrument();
    if (!instrument) {
      actionMessage.set(t("overview.investment.error.selectInstrument"));
      return;
    }
    if (!validDate(actionDate())) {
      actionMessage.set(t("overview.common.error.invalidDate"));
      return;
    }
    let ratioNum = Number(actionRatioNum());
    let ratioDen = Number(actionRatioDen());
    const needsRatio = kind === "split" || kind === "conversion";
    if (kind === "conversion" && actionConvertMode() === "amount") {
      const out = parseMinor(actionOutQty(), QUANTITY_SCALE);
      const incoming = parseMinor(actionInQty(), QUANTITY_SCALE);
      if (out === null || out <= 0 || incoming === null || incoming <= 0) {
        actionMessage.set(t("overview.investment.error.invalidQuantity"));
        return;
      }
      const g = gcd(incoming, out);
      ratioNum = Math.round(incoming / g);
      ratioDen = Math.round(out / g);
    }
    if (
      needsRatio &&
      (!Number.isInteger(ratioNum) || ratioNum <= 0 || !Number.isInteger(ratioDen) || ratioDen <= 0)
    ) {
      actionMessage.set(t("overview.investment.error.ratioPositive"));
      return;
    }
    if (kind === "split" && ratioNum === ratioDen) {
      actionMessage.set(t("overview.investment.error.splitRatioOne"));
      return;
    }
    if (kind === "conversion") {
      if (!actionTarget()) {
        actionMessage.set(t("overview.investment.error.conversionTarget"));
        return;
      }
      if (actionTarget() === instrument.id) {
        actionMessage.set(t("overview.investment.error.conversionSame"));
        return;
      }
    }
    let quantity = 0;
    if (kind === "bonus" || kind === "rights") {
      const parsed = parseMinor(actionQuantity(), QUANTITY_SCALE);
      if (parsed === null || parsed <= 0) {
        actionMessage.set(t("overview.investment.error.invalidQuantity"));
        return;
      }
      quantity = parsed;
    }
    let price = 0;
    if (kind === "rights") {
      const parsed = parseMinor(actionPrice(), instrument.priceScale);
      if (parsed === null || parsed <= 0) {
        actionMessage.set(t("overview.investment.error.invalidRightsPrice"));
        return;
      }
      price = parsed;
    }
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: {
          type: "record_corporate_action",
          account_id: props.account.id,
          instrument_id: instrument.id,
          kind,
          to_instrument_id: kind === "conversion" ? actionTarget() : "",
          ratio_num: needsRatio ? ratioNum : 0,
          ratio_den: needsRatio ? ratioDen : 0,
          quantity_scaled: quantity,
          price_scaled: price,
          occurred_on: actionDate(),
        },
      }),
    );
    if (ok) {
      actionQuantity.set("");
      actionPrice.set("");
      actionMessage.set(t("overview.investment.actionRecorded"));
      props.onSaved?.();
    } else {
      actionMessage.set(t("overview.investment.error.actionSaveFailed"));
    }
  };

  const Form = () => (
    <View class="gap-2">
      <Text class="text-sm font-semibold text-foreground">{t("overview.investment.action.title")}</Text>
      <View class="flex-row flex-wrap gap-2">
        <Each of={CORPORATE_ACTION_KINDS} key={(item) => item.value}>
          {(item) => (
            <View
              role="button"
              testID={`action-kind-${item().value}`}
              onPress={() => {
                actionKind.set(item().value);
                actionMessage.set(null);
              }}
              class="rounded-full border px-3 py-1.5 active:opacity-70"
              classList={{
                "border-primary bg-muted": actionKind() === item().value,
                "border-input": actionKind() !== item().value,
              }}
            >
              <Text class="text-sm text-foreground">{t(item().label)}</Text>
            </View>
          )}
        </Each>
      </View>
      <View class="flex-row flex-wrap gap-2">
        <Each of={sortedInstruments()} key={(instrument) => instrument.id}>
          {(instrument) => (
            <View
              role="button"
              testID={`action-instrument-${instrument().id}`}
              onPress={() => {
                actionInstrument.set(instrument().id);
                if (actionTarget() === instrument().id) actionTarget.set("");
                actionMessage.set(null);
              }}
              class="rounded-full border px-3 py-1.5 active:opacity-70"
              classList={{
                "border-primary bg-muted": selectedActionInstrument()?.id === instrument().id,
                "border-input": selectedActionInstrument()?.id !== instrument().id,
              }}
            >
              <Text class="text-sm text-foreground">{instrumentChipLabel(instrument())}</Text>
            </View>
          )}
        </Each>
      </View>
      <If when={actionKind() === "conversion"}>
        <Text class="text-xs text-muted-foreground">{t("overview.investment.action.conversionTarget")}</Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={sortedInstruments()} key={(instrument) => instrument.id}>
            {(instrument) => (
              <View
                role="button"
                testID={`action-target-${instrument().id}`}
                onPress={() => {
                  actionTarget.set(instrument().id);
                  actionMessage.set(null);
                }}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": actionTarget() === instrument().id,
                  "border-input": actionTarget() !== instrument().id,
                }}
              >
                <Text class="text-sm text-foreground">{instrumentChipLabel(instrument())}</Text>
              </View>
            )}
          </Each>
        </View>
        <View class="flex-row gap-2">
          <Chip
            testID="action-mode-ratio"
            label={t("portfolio.convertByRatio")}
            selected={actionConvertMode() === "ratio"}
            onPress={() => actionConvertMode.set("ratio")}
          />
          <Chip
            testID="action-mode-amount"
            label={t("portfolio.convertByAmount")}
            selected={actionConvertMode() === "amount"}
            onPress={() => {
              actionConvertMode.set("amount");
              if (!actionOutQty() && actionHoldingQuantity() > 0) {
                actionOutQty.set(formatScaledTrim(actionHoldingQuantity() / 1e8));
              }
            }}
          />
        </View>
      </If>
      <View class="flex-col gap-2 sm:flex-row">
        <If when={actionKind() === "split" || (actionKind() === "conversion" && actionConvertMode() === "ratio")}>
          <Input
            testID="action-ratio-num"
            value={actionRatioNum()}
            placeholder={t("overview.investment.action.ratioNum")}
            keyboardType="number-pad"
            onChange={(event) => actionRatioNum.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
          <Input
            testID="action-ratio-den"
            value={actionRatioDen()}
            placeholder={t("overview.investment.action.ratioDen")}
            keyboardType="number-pad"
            onChange={(event) => actionRatioDen.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </If>
        <If when={actionKind() === "conversion" && actionConvertMode() === "amount"}>
          <Input
            testID="action-out-qty"
            value={actionOutQty()}
            placeholder={t("portfolio.convertOutQty", { ticker: selectedActionInstrument()?.ticker ?? "" })}
            keyboardType="decimal-pad"
            onChange={(event) => actionOutQty.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
          <Input
            testID="action-in-qty"
            value={actionInQty()}
            placeholder={t("portfolio.convertInQty", {
              ticker: shown().instruments.find((i) => i.id === actionTarget())?.ticker ?? "",
            })}
            keyboardType="decimal-pad"
            onChange={(event) => actionInQty.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </If>
        <If when={actionKind() === "bonus" || actionKind() === "rights"}>
          <Input
            testID="action-quantity"
            value={actionQuantity()}
            placeholder={t("overview.investment.action.quantity")}
            keyboardType="decimal-pad"
            onChange={(event) => actionQuantity.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </If>
        <If when={actionKind() === "rights"}>
          <Input
            testID="action-price"
            value={actionPrice()}
            placeholder={t("overview.investment.action.rightsPrice")}
            keyboardType="decimal-pad"
            onChange={(event) => actionPrice.set(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </If>
        <Input
          testID="action-date"
          value={actionDate()}
          onChange={(event) => actionDate.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <If when={overConverting() !== null}>
        <Text testID="action-overconvert-warn" class="rounded-(--radius) border border-down/30 bg-muted px-3 py-2 text-xs text-down">
          {t("portfolio.overConvertWarn", overConverting()!)}
        </Text>
      </If>
      <Button label={t("overview.investment.action.submit")} testID="action-save" onPress={saveCorporateAction} />
      <If when={actionMessage() !== null}>
        <Text testID="action-message" class="text-xs text-muted-foreground">
          {actionMessage() ?? ""}
        </Text>
      </If>
    </View>
  );

  return { Form, select: actionInstrument.set };
}
