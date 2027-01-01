// Adding a security, from the catalog or by hand.

import { signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { allowedAssetTypes } from "../../investments/assetCatalog";
import { accountAssetNoun, openAssetWindow } from "../../investments/assetPicker";
import { inferInstrumentCurrency } from "../institutions";
import { instrumentName as instrumentTypeLabel } from "../../analytics/reports";
import { apply, nextCommandId, parseMinor, shown, validDate } from "../../data/state";
import { Icon } from "../../ui/icons";
import { addBookCurrency, CurrencyPicker } from "../../ui/pickers";
import { Button, Chip } from "../../ui/ui";
import type { InvestmentFormProps } from "./shared";

const INSTRUMENT_TYPES = [
  { value: "stock" },
  { value: "etf" },
  { value: "fund" },
  { value: "crypto" },
  { value: "metal_g" },
  { value: "metal_oz" },
  { value: "option" },
  { value: "bond" },
  { value: "perp" },
  { value: "event" },
];

/** Enough of a new security to select it in the other forms. */
export interface AddedInstrument {
  id: string;
  instrumentType: string;
}

export function instrumentForm(props: InvestmentFormProps, onAdded: (instrument: AddedInstrument) => void) {
  const ticker = signal("");
  const mic = signal("");
  const instrumentName = signal("");
  const allowedTypes = () => allowedAssetTypes(props.account.subtype, props.account.institution);
  const instrumentTypePick = signal<{ accountId: string; kind: string } | null>(null);
  const instrumentType = () => {
    const allowed = allowedTypes();
    const picked = instrumentTypePick()?.accountId === props.account.id ? instrumentTypePick()!.kind : "";
    return picked && allowed.includes(picked) ? picked : (allowed[0] ?? "stock");
  };
  const setInstrumentType = (kind: string) => instrumentTypePick.set({ accountId: props.account.id, kind });
  const instrumentCurrencyPick = signal<{ accountId: string; code: string } | null>(null);
  const instrumentCurrency = () => {
    if (instrumentType() === "crypto") return "";
    return (
      (instrumentCurrencyPick()?.accountId === props.account.id ? instrumentCurrencyPick()!.code : "") ||
      inferInstrumentCurrency(mic(), instrumentType(), props.account.primaryCurrency)
    );
  };
  const quickInstrumentCurrencies = () =>
    [...new Set([...props.account.currencies, shown().baseCurrency, "USD"])];
  const instrumentScale = () => shown().currencies.find(c => c.code === instrumentCurrency())?.scale ?? props.account.primaryScale;
  const instrumentMessage = signal<string | null>(null);
  const instrumentMultiplier = signal("1");
  const instrumentUnderlying = signal("");
  const instrumentOptionKind = signal("call");
  const instrumentStrike = signal("");
  const instrumentExpiry = signal("");
  const instrumentFaceValue = signal("");
  const instrumentCouponRate = signal("");
  const instrumentCouponFrequency = signal("2");
  const instrumentMaturity = signal("");
  const instrumentConversion = signal("");
  const instrumentConversionNum = signal("1");
  const instrumentConversionDen = signal("1");
  const manualEntryOpen = signal(false);
  const createInstrument = () => {
    const code = ticker().trim().toUpperCase();
    const market = mic().trim().toUpperCase();
    const kind = instrumentType();
    if (!code) {
      instrumentMessage.set(t("overview.investment.error.tickerRequired"));
      return;
    }
    const underlying =
      kind === "option"
        ? instrumentUnderlying() ||
          shown().instruments.find((instrument) => instrument.instrumentType !== "option")?.id ||
          ""
        : "";
    let multiplier = 1;
    let strike = 0;
    if (kind === "option") {
      const parsedMultiplier = Number(instrumentMultiplier());
      strike = parseMinor(instrumentStrike(), instrumentScale()) ?? 0;
      if (!underlying) {
        instrumentMessage.set(t("overview.investment.error.underlyingRequired"));
        return;
      }
      if (!Number.isInteger(parsedMultiplier) || parsedMultiplier <= 0) {
        instrumentMessage.set(t("overview.investment.error.multiplierPositive"));
        return;
      }
      if (strike <= 0) {
        instrumentMessage.set(t("overview.investment.error.invalidStrike"));
        return;
      }
      if (!validDate(instrumentExpiry())) {
        instrumentMessage.set(t("overview.investment.error.invalidExpiry"));
        return;
      }
      multiplier = parsedMultiplier;
    }
    let faceValue = 0;
    let couponRate = 0;
    let couponFrequency = 0;
    let conversionNum = 0;
    let conversionDen = 0;
    const conversionTarget = kind === "bond" ? instrumentConversion() : "";
    if (kind === "bond") {
      faceValue = parseMinor(instrumentFaceValue(), instrumentScale()) ?? 0;
      couponRate = parseMinor(instrumentCouponRate(), 2) ?? 0;
      couponFrequency = Number(instrumentCouponFrequency());
      conversionNum = Number(instrumentConversionNum());
      conversionDen = Number(instrumentConversionDen());
      if (faceValue <= 0) {
        instrumentMessage.set(t("overview.investment.error.invalidFaceValue"));
        return;
      }
      if (!Number.isInteger(couponFrequency) || couponFrequency < 0) {
        instrumentMessage.set(t("overview.investment.error.invalidCouponFrequency"));
        return;
      }
      if (couponRate > 0 && couponFrequency <= 0) {
        instrumentMessage.set(t("overview.investment.error.couponFrequencyPositive"));
        return;
      }
      if (!validDate(instrumentMaturity())) {
        instrumentMessage.set(t("overview.investment.error.invalidExpiry"));
        return;
      }
      if (
        conversionTarget &&
        (!Number.isInteger(conversionNum) ||
          conversionNum <= 0 ||
          !Number.isInteger(conversionDen) ||
          conversionDen <= 0)
      ) {
        instrumentMessage.set(t("overview.investment.error.invalidConversionRatio"));
        return;
      }
    }
    const ok = (kind === "crypto" || addBookCurrency(instrumentCurrency())) && apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: {
          type: "create_instrument",
          ticker: code,
          mic: market,
          name: instrumentName().trim(),
          instrument_type: kind,
          currency: instrumentCurrency(),
          multiplier,
          underlying_instrument_id: underlying,
          option_kind: kind === "option" ? instrumentOptionKind() : "",
          strike_minor: strike,
          expiry_on: kind === "option" ? instrumentExpiry() : "",
          face_value_minor: faceValue,
          coupon_rate_bps: couponRate,
          coupon_frequency: couponFrequency,
          maturity_on: kind === "bond" ? instrumentMaturity() : "",
          conversion_instrument_id: conversionTarget,
          conversion_ratio_num: conversionTarget ? conversionNum : 0,
          conversion_ratio_den: conversionTarget ? conversionDen : 0,
        },
      }),
    );
    if (!ok) {
      instrumentMessage.set(t("overview.investment.error.createFailed"));
      return;
    }
    const created = shown().instruments.find(
      (instrument) =>
        instrument.ticker === code &&
        instrument.mic === market &&
        instrument.instrumentType === kind,
    );
    if (created) {
      onAdded(created);
    }
    ticker.set("");
    mic.set("");
    instrumentName.set("");
    instrumentMessage.set(t("overview.investment.instrumentAdded"));
    props.onSaved?.();
  };

  const Form = () => (
    <View class="gap-3">
      <Text class="text-sm font-semibold text-foreground">
        {t("portfolio.addNoun", { noun: accountAssetNoun(props.account.subtype) })}
      </Text>
      <View
        role="button"
        testID="instrument-pick"
        onPress={() =>
          openAssetWindow({
            title: t("portfolio.addNoun", { noun: accountAssetNoun(props.account.subtype) }),
            account: props.account,
            onPickInstrument: (picked) => {
              onAdded(picked);
              instrumentMessage.set(t("overview.investment.instrumentAdded"));
              props.onSaved?.();
            },
          })
        }
        class="flex-row items-center gap-2 rounded-(--radius) border border-input bg-background px-3 py-2.5 active:opacity-70"
      >
        <Icon size="sm" name="search" color={token("muted-foreground")} />
        <Text class="flex-1 text-sm text-muted-foreground">{t("portfolio.catalogSearch")}</Text>
      </View>
      <View
        role="button"
        testID="instrument-manual-toggle"
        onPress={() => manualEntryOpen.set(!manualEntryOpen())}
        class="flex-row items-center justify-between rounded-(--radius) border border-dashed border-input px-3 py-2.5 active:opacity-70"
      >
        <View class="min-w-0 flex-1">
          <Text class="text-sm font-medium text-foreground">{t("portfolio.manualEntry")}</Text>
          <Text class="text-xs text-muted-foreground">{t("portfolio.manualEntryHint")}</Text>
        </View>
        <Text class="pl-3 text-sm text-primary">{manualEntryOpen() ? "⌃" : "⌄"}</Text>
      </View>
      <If when={manualEntryOpen()}>
      <View class="gap-3 rounded-(--radius) border border-border bg-muted/30 p-3">
      <View class="gap-2">
        <Input
          testID="instrument-ticker"
          value={ticker()}
          placeholder={t("overview.investment.instrument.tickerPlaceholder")}
          onChange={(event) => {
            ticker.set(event.value);
            instrumentMessage.set(null);
          }}
          class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <If when={!(["crypto", "metal_oz", "metal_g", "perp"].includes(instrumentType()))}>
        <Input
          testID="instrument-mic"
          value={mic()}
          placeholder={t("overview.investment.instrument.micPlaceholder")}
          onChange={(event) => mic.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        </If>
        <Input
          testID="instrument-name"
          value={instrumentName()}
          placeholder={t("overview.investment.instrument.namePlaceholder")}
          onChange={(event) => instrumentName.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <If when={allowedTypes().length > 1}>
        <View class="flex-row flex-wrap gap-2">
          <Each of={INSTRUMENT_TYPES.filter((item) => allowedTypes().includes(item.value))} key={(item) => item.value}>
            {(item) => (
              <View
                role="button"
                testID={`instrument-type-${item().value}`}
                onPress={() => {
                  setInstrumentType(item().value);
                  if (["crypto", "metal_oz", "metal_g", "perp"].includes(item().value)) mic.set("");
                  instrumentMultiplier.set(item().value === "option" ? "100" : "1");
                  instrumentMessage.set(null);
                }}
                class="rounded-full border px-3 py-1.5 active:opacity-70"
                classList={{
                  "border-primary bg-muted": instrumentType() === item().value,
                  "border-input": instrumentType() !== item().value,
                }}
              >
                <Text class="text-sm text-foreground">{instrumentTypeLabel(item().value)}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={instrumentType() === "option"}>
        <View class="gap-2 rounded-(--radius) border border-border px-3 py-2.5">
          <Text class="text-xs text-muted-foreground">{t("overview.investment.instrument.underlying")}</Text>
          <View class="flex-row flex-wrap gap-2">
            <Each
              of={shown().instruments.filter((instrument) => instrument.instrumentType !== "option")}
              key={(instrument) => instrument.id}
            >
              {(instrument) => (
                <View
                  role="button"
                  testID={`instrument-underlying-${instrument().id}`}
                  onPress={() => instrumentUnderlying.set(instrument().id)}
                  class="rounded-full border px-3 py-1.5 active:opacity-70"
                  classList={{
                    "border-primary bg-muted": instrumentUnderlying() === instrument().id,
                    "border-input": instrumentUnderlying() !== instrument().id,
                  }}
                >
                  <Text class="text-sm text-foreground">{instrument().ticker}</Text>
                </View>
              )}
            </Each>
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Each
              of={[
                { value: "call", label: "overview.instrumentOption.call" },
                { value: "put", label: "overview.instrumentOption.put" },
              ]}
              key={(item) => item.value}
            >
              {(item) => (
                <View
                  role="button"
                  testID={`instrument-option-kind-${item().value}`}
                  onPress={() => instrumentOptionKind.set(item().value)}
                  class="rounded-full border px-3 py-1.5 active:opacity-70"
                  classList={{
                    "border-primary bg-muted": instrumentOptionKind() === item().value,
                    "border-input": instrumentOptionKind() !== item().value,
                  }}
                >
                  <Text class="text-sm text-foreground">{t(item().label)}</Text>
                </View>
              )}
            </Each>
          </View>
          <View class="flex-col gap-2 sm:flex-row">
            <Input
              testID="instrument-strike"
              value={instrumentStrike()}
              placeholder={t("overview.investment.instrument.strike")}
              keyboardType="decimal-pad"
              onChange={(event) => instrumentStrike.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="instrument-multiplier"
              value={instrumentMultiplier()}
              placeholder={t("overview.investment.instrument.multiplier")}
              keyboardType="number-pad"
              onChange={(event) => instrumentMultiplier.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="instrument-expiry"
              value={instrumentExpiry()}
              placeholder={t("overview.investment.instrument.expiry")}
              onChange={(event) => instrumentExpiry.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
        </View>
      </If>
      <If when={instrumentType() === "bond"}>
        <View class="gap-2 rounded-(--radius) border border-border px-3 py-2.5">
          <View class="flex-col gap-2 sm:flex-row">
            <Input
              testID="instrument-face-value"
              value={instrumentFaceValue()}
              placeholder={t("overview.investment.instrument.faceValue")}
              keyboardType="decimal-pad"
              onChange={(event) => instrumentFaceValue.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="instrument-coupon-rate"
              value={instrumentCouponRate()}
              placeholder={t("overview.investment.instrument.couponRate")}
              keyboardType="decimal-pad"
              onChange={(event) => instrumentCouponRate.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="instrument-coupon-frequency"
              value={instrumentCouponFrequency()}
              placeholder={t("overview.investment.instrument.couponFrequency")}
              keyboardType="number-pad"
              onChange={(event) => instrumentCouponFrequency.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
            <Input
              testID="instrument-maturity"
              value={instrumentMaturity()}
              placeholder={t("overview.investment.instrument.expiry")}
              onChange={(event) => instrumentMaturity.set(event.value)}
              class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
            />
          </View>
          <Text class="text-xs text-muted-foreground">{t("overview.investment.instrument.conversionTarget")}</Text>
          <View class="flex-row flex-wrap gap-2">
            <Each
              of={shown().instruments.filter((instrument) => instrument.instrumentType !== "bond")}
              key={(instrument) => instrument.id}
            >
              {(instrument) => (
                <View
                  role="button"
                  testID={`instrument-conversion-${instrument().id}`}
                  onPress={() =>
                    instrumentConversion.set(
                      instrumentConversion() === instrument().id ? "" : instrument().id,
                    )
                  }
                  class="rounded-full border px-3 py-1.5 active:opacity-70"
                  classList={{
                    "border-primary bg-muted": instrumentConversion() === instrument().id,
                    "border-input": instrumentConversion() !== instrument().id,
                  }}
                >
                  <Text class="text-sm text-foreground">{instrument().ticker}</Text>
                </View>
              )}
            </Each>
          </View>
          <If when={instrumentConversion() !== ""}>
            <View class="flex-col gap-2 sm:flex-row">
              <Input
                testID="instrument-conversion-num"
                value={instrumentConversionNum()}
                placeholder={t("overview.investment.instrument.conversionNum")}
                keyboardType="number-pad"
                onChange={(event) => instrumentConversionNum.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
              <Input
                testID="instrument-conversion-den"
                value={instrumentConversionDen()}
                placeholder={t("overview.investment.instrument.conversionDen")}
                keyboardType="number-pad"
                onChange={(event) => instrumentConversionDen.set(event.value)}
                class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
              />
            </View>
          </If>
        </View>
      </If>
      <If when={instrumentType() !== "crypto"}>
        <View class="gap-2">
          <View class="flex-row items-center justify-between">
            <Text class="text-sm text-foreground">{t("portfolio.quote")}</Text>
            <CurrencyPicker
              testID="instrument-currency"
              value={instrumentCurrency()}
              onPick={(code) => instrumentCurrencyPick.set({ accountId: props.account.id, code })}
            />
          </View>
          <If when={quickInstrumentCurrencies().length > 1}>
            <View class="flex-row flex-wrap gap-1.5">
              <Each of={quickInstrumentCurrencies()} key={(code) => code}>
                {(code) => (
                  <Chip
                    testID={`instrument-currency-quick-${code()}`}
                    label={code()}
                    selected={instrumentCurrency() === code()}
                    onPress={() => {
                      if (addBookCurrency(code())) {
                        instrumentCurrencyPick.set({ accountId: props.account.id, code: code() });
                      }
                    }}
                  />
                )}
              </Each>
            </View>
          </If>
        </View>
      </If>
      <Button label={t("portfolio.addNoun", { noun: accountAssetNoun(props.account.subtype) })} testID="instrument-create" onPress={createInstrument} />
      </View>
      </If>
      <If when={instrumentMessage() !== null}>
        <Text testID="instrument-message" class="text-xs text-muted-foreground">
          {instrumentMessage() ?? ""}
        </Text>
      </If>
    </View>
  );

  return { Form };
}
