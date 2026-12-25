// Recording dividends, interest, reinvestment and fees.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { apply, decimalText, nextCommandId, parseMinor, shown, today, validDate } from "../../data/state";
import { Button, Chip } from "../../ui/ui";
import { QUANTITY_SCALE, formatScaledTrim, accountInstruments, type InvestmentFormProps } from "./shared";

export function incomeForm(props: InvestmentFormProps) {
  const { sortedInstruments, instrumentChipLabel, pickOrHolding } = accountInstruments(props);
  const incomeKind = signal("dividend");
  const incomeInstrument = signal("");
  const incomeCurrencyPick = signal<{ accountId: string; code: string } | null>(null);
  const incomeGross = signal("");
  const incomeTax = signal("");
  const incomeNet = signal("");
  const incomeLastTyped = signal<"gross" | "net">("gross");
  const incomePrice = signal("");
  const incomeUnits = signal("");
  const incomeNote = signal("");
  const incomeMoreOpen = signal(false);
  const incomeDate = signal(today());
  const incomeMessage = signal<string | null>(null);
  const cashIncomeCurrency = () => {
    const picked = incomeCurrencyPick()?.accountId === props.account.id ? incomeCurrencyPick()!.code : "";
    return picked && props.account.currencies.includes(picked) ? picked : props.account.primaryCurrency;
  };
  const incomeCurrencyCode = () => {
    const kind = incomeKind();
    if (kind === "fee" || kind === "interest") return cashIncomeCurrency();
    return selectedIncomeInstrument()?.currency ?? props.account.primaryCurrency;
  };
  const incomeScale = () =>
    shown().currencies.find((c) => c.code === incomeCurrencyCode())?.scale ?? props.account.primaryScale;
  const onIncomeGrossChange = (raw: string) => {
    incomeGross.set(raw);
    incomeLastTyped.set("gross");
    incomeMessage.set(null);
    const s = incomeScale();
    const g = raw.trim() ? parseMinor(raw, s) : null;
    const tx = incomeTax().trim() ? (parseMinor(incomeTax(), s) ?? 0) : 0;
    if (g !== null && g >= 0) {
      incomeNet.set(decimalText(Math.max(0, g - tx), s));
    } else if (!raw.trim()) {
      incomeNet.set("");
    }
  };
  const onIncomeNetChange = (raw: string) => {
    incomeNet.set(raw);
    incomeLastTyped.set("net");
    incomeMessage.set(null);
    const s = incomeScale();
    const n = raw.trim() ? parseMinor(raw, s) : null;
    const tx = incomeTax().trim() ? (parseMinor(incomeTax(), s) ?? 0) : 0;
    if (n !== null && n >= 0) {
      incomeGross.set(decimalText(n + tx, s));
    } else if (!raw.trim()) {
      incomeGross.set("");
    }
  };
  const onIncomeTaxChange = (raw: string) => {
    incomeTax.set(raw);
    incomeMessage.set(null);
    const s = incomeScale();
    const tx = raw.trim() ? parseMinor(raw, s) : 0;
    if (tx === null || tx < 0) return;
    if (incomeLastTyped() === "net") {
      const n = incomeNet().trim() ? parseMinor(incomeNet(), s) : null;
      if (n !== null && n >= 0) incomeGross.set(decimalText(n + tx, s));
    } else {
      const g = incomeGross().trim() ? parseMinor(incomeGross(), s) : null;
      if (g !== null && g >= 0) incomeNet.set(decimalText(Math.max(0, g - tx), s));
    }
  };
  const reinvestNetMinor = () => {
    const s = incomeScale();
    const g = incomeGross().trim() ? parseMinor(incomeGross(), s) : null;
    const tx = incomeTax().trim() ? (parseMinor(incomeTax(), s) ?? 0) : 0;
    if (g === null || g <= 0 || tx < 0 || tx > g) return null;
    return g - tx;
  };
  const reinvestPreviewUnits = () => {
    if (incomeKind() !== "reinvest") return null;
    const inst = selectedIncomeInstrument();
    const net = reinvestNetMinor();
    if (!inst || net === null || net <= 0) return null;
    const p = incomePrice().trim() ? parseMinor(incomePrice(), inst.priceScale) : null;
    if (p !== null && p > 0) {
      const units = (net / 10 ** inst.scale) / (p / 10 ** inst.priceScale);
      return Number.isFinite(units) && units > 0 ? formatScaledTrim(units) : null;
    }
    return null;
  };
  const onReinvestUnitsChange = (raw: string) => {
    incomeUnits.set(raw);
    incomeMessage.set(null);
    const inst = selectedIncomeInstrument();
    const net = reinvestNetMinor();
    const units = raw.trim() ? parseMinor(raw, QUANTITY_SCALE) : null;
    if (inst && net !== null && net > 0 && units !== null && units > 0) {
      const derivedPrice = (net / 10 ** inst.scale) / (units / 1e8);
      if (Number.isFinite(derivedPrice) && derivedPrice > 0) {
        incomePrice.set(formatScaledTrim(derivedPrice));
      }
    }
  };
  const selectedIncomeInstrument = () => pickOrHolding(incomeInstrument());
  const saveIncome = () => {
    const kind = incomeKind();
    const date = incomeDate();
    if (!validDate(date)) {
      incomeMessage.set(t("overview.common.error.invalidDate"));
      return;
    }
    if (kind === "fee") {
      const currency = cashIncomeCurrency();
      const scale = incomeScale();
      const amount = parseMinor(incomeGross(), scale);
      if (amount === null || amount <= 0) {
        incomeMessage.set(t("overview.investment.error.invalidFee"));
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
            type: "record_investment_fee",
            account_id: props.account.id,
            amount_minor: amount,
            currency,
            occurred_on: date,
            description: incomeNote().trim(),
          },
        }),
      );
      if (ok) {
        incomeGross.set("");
        incomeNet.set("");
        incomeNote.set("");
        incomeMessage.set(t("overview.investment.feeRecorded"));
        props.onSaved?.();
      } else {
        incomeMessage.set(t("overview.investment.error.feeSaveFailed"));
      }
      return;
    }
    const instrument = selectedIncomeInstrument();
    if (kind !== "interest" && !instrument) {
      incomeMessage.set(t("overview.investment.error.selectInstrument"));
      return;
    }
    const currency = incomeCurrencyCode();
    const scale = incomeScale();
    const gross = parseMinor(incomeGross(), scale);
    const tax = incomeTax().trim() === "" ? 0 : parseMinor(incomeTax(), scale);
    if (gross === null || gross <= 0) {
      incomeMessage.set(t("overview.investment.error.invalidIncome"));
      return;
    }
    if (tax === null || tax < 0 || tax > gross) {
      incomeMessage.set(t("overview.investment.error.taxRange"));
      return;
    }
    const price =
      kind === "reinvest" && instrument
        ? parseMinor(incomePrice(), instrument.priceScale)
        : 0;
    if (kind === "reinvest" && (price === null || price <= 0)) {
      incomeMessage.set(t("overview.investment.error.invalidReinvestPrice"));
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
          type: "record_investment_income",
          account_id: props.account.id,
          instrument_id: kind === "interest" ? "" : instrument?.id ?? "",
          kind,
          gross_minor: gross,
          tax_minor: tax,
          price_scaled: price ?? 0,
          currency,
          occurred_on: date,
          description: incomeNote().trim(),
        },
      }),
    );
    if (ok) {
      incomeGross.set("");
      incomeTax.set("");
      incomeNet.set("");
      incomePrice.set("");
      incomeUnits.set("");
      incomeNote.set("");
      incomeLastTyped.set("gross");
      incomeMessage.set(t("overview.investment.incomeRecorded"));
      props.onSaved?.();
    } else {
      incomeMessage.set(t("overview.investment.error.incomeSaveFailed"));
    }
  };

  const Form = () => (
    <View class="gap-2">
      <Text class="text-sm font-semibold text-foreground">{t("overview.investment.income.title")}</Text>
      <View class="flex-row flex-wrap gap-2">
        <Each
          of={[
            { value: "dividend", label: "overview.investment.income.dividend" },
            { value: "reinvest", label: "overview.investment.income.reinvest" },
            { value: "interest", label: "overview.investment.income.interest" },
            { value: "fee", label: "overview.investment.income.fee" },
          ]}
          key={(item) => item.value}
        >
          {(item) => (
            <View
              role="button"
              testID={`income-kind-${item().value}`}
              onPress={() => {
                incomeKind.set(item().value);
                incomeMessage.set(null);
              }}
              class="rounded-full border px-3 py-1.5 active:opacity-70"
              classList={{
                "border-primary bg-muted": incomeKind() === item().value,
                "border-input": incomeKind() !== item().value,
              }}
            >
              <Text class="text-sm text-foreground">{t(item().label)}</Text>
            </View>
          )}
        </Each>
      </View>
      <If when={incomeKind() === "dividend" || incomeKind() === "reinvest"}>
        <View class="flex-row flex-wrap gap-2">
          <Each of={sortedInstruments()} key={(instrument) => instrument.id}>
            {(instrument) => (
              <View
                role="button"
                testID={`income-instrument-${instrument().id}`}
                onPress={() => {
                  incomeInstrument.set(instrument().id);
                  incomeMessage.set(null);
                }}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": selectedIncomeInstrument()?.id === instrument().id,
                  "border-input": selectedIncomeInstrument()?.id !== instrument().id,
                }}
              >
                <Text class="text-sm text-foreground">{instrumentChipLabel(instrument())}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={(incomeKind() === "interest" || incomeKind() === "fee") && props.account.currencies.length > 1}>
        <View class="flex-row flex-wrap items-center gap-2">
          <Text class="text-xs text-muted-foreground">{t("portfolio.currency")}</Text>
          <Each of={props.account.currencies} key={(code) => code}>
            {(code) => (
              <Chip
                testID={`income-currency-${code()}`}
                label={code()}
                selected={cashIncomeCurrency() === code()}
                onPress={() => incomeCurrencyPick.set({ accountId: props.account.id, code: code() })}
              />
            )}
          </Each>
        </View>
      </If>
      <View class="flex-col gap-2 sm:flex-row">
        <Input
          testID="income-gross"
          value={incomeGross()}
          placeholder={incomeKind() === "fee" ? t("overview.investment.income.feeAmount") : t("overview.investment.income.gross")}
          keyboardType="decimal-pad"
          onChange={(event) => onIncomeGrossChange(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <If when={incomeKind() !== "fee"}>
          <Input
            testID="income-tax"
            value={incomeTax()}
            placeholder={t("overview.investment.income.tax")}
            keyboardType="decimal-pad"
            onChange={(event) => onIncomeTaxChange(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </If>
        <If when={incomeKind() === "dividend" || incomeKind() === "interest"}>
          <Input
            testID="income-net"
            value={incomeNet()}
            placeholder={t("portfolio.netReceived", { currency: incomeCurrencyCode() })}
            keyboardType="decimal-pad"
            onChange={(event) => onIncomeNetChange(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </If>
        <If when={incomeKind() === "reinvest"}>
          <Input
            testID="income-price"
            value={incomePrice()}
            placeholder={t("overview.investment.income.reinvestPrice")}
            keyboardType="decimal-pad"
            onChange={(event) => {
              incomePrice.set(event.value);
              incomeUnits.set("");
              incomeMessage.set(null);
            }}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
          <Input
            testID="income-units"
            value={incomeUnits()}
            placeholder={t("portfolio.reinvestUnits")}
            keyboardType="decimal-pad"
            onChange={(event) => onReinvestUnitsChange(event.value)}
            class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
          />
        </If>
        <Input
          testID="income-date"
          value={incomeDate()}
          onChange={(event) => incomeDate.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <If when={reinvestPreviewUnits() !== null}>
        <Text testID="income-reinvest-preview" class="text-xs text-muted-foreground">
          {t("portfolio.reinvestPreview", { units: reinvestPreviewUnits()! })}
        </Text>
      </If>
      <View
        role="button"
        testID="income-more-toggle"
        onPress={() => incomeMoreOpen.set(!incomeMoreOpen())}
        class="self-start py-1 active:opacity-70"
      >
        <Text class="text-xs text-primary">
          {`${incomeMoreOpen() ? "− " : "+ "}${t("portfolio.moreOptions")}`}
        </Text>
      </View>
      <If when={incomeMoreOpen()}>
        <Input
          testID="income-note"
          value={incomeNote()}
          placeholder={t("portfolio.noteOptional")}
          onChange={(event) => incomeNote.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </If>
      <Button label={t("overview.investment.income.submit")} testID="income-save" onPress={saveIncome} />
      <If when={incomeMessage() !== null}>
        <Text testID="income-message" class="text-xs text-muted-foreground">
          {incomeMessage() ?? ""}
        </Text>
      </If>
    </View>
  );

  return { Form, select: incomeInstrument.set };
}
