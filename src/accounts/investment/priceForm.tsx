// Setting a price by hand.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { defaultPairPrice } from "../../quotes/cryptoQuotes";
import {
  apply,
  error as ledgerError,
  nextCommandId,
  parseMinor,
  shown,
  today,
  validDate,
} from "../../data/state";
import { Button, Chip } from "../../ui/ui";
import { QUANTITY_SCALE, formatScaledTrim, valueCurrencyOf, accountInstruments, type InvestmentFormProps } from "./shared";

export function priceForm(props: InvestmentFormProps) {
  const { holdings, sortedInstruments, instrumentChipLabel } = accountInstruments(props);
  const priceQuoteTicker = signal("");
  const priceInstrument = signal("");
  const priceAmount = signal("");
  const priceDate = signal(today());
  const priceMessage = signal<string | null>(null);
  const pairQuoteOptions = () =>
    selectedPrice()?.instrumentType === "crypto"
      ? shown().instruments.filter(item => item.instrumentType === "crypto" && item.ticker !== selectedPrice()?.ticker)
      : [];
  const selectedPrice = () => {
    const explicit = shown().instruments.find(
      (instrument) => instrument.id === priceInstrument(),
    );
    if (explicit) return explicit;
    // Imported holdings arrive without the create flow that selects an
    // instrument, so default the price form to the account's first holding.
    const first = holdings()[0];
    return (
      shown().instruments.find((instrument) => instrument.id === first?.instrumentId) ?? null
    );
  };
  const savePrice = () => {
    const instrument = selectedPrice();
    if (!instrument) {
      priceMessage.set(t("overview.investment.error.selectInstrument"));
      return;
    }
    const quoteTicker = instrument.instrumentType === "crypto" ? priceQuoteTicker() : "";
    const amount = parseMinor(priceAmount(), quoteTicker ? QUANTITY_SCALE : instrument.priceScale);
    if (amount === null || (quoteTicker ? amount <= 0 : amount < 0)) {
      priceMessage.set(t("overview.investment.error.invalidPrice"));
      return;
    }
    if (!validDate(priceDate())) {
      priceMessage.set(t("overview.common.error.invalidDate"));
      return;
    }
    const ok = apply(
      JSON.stringify({
        command_id: nextCommandId(),
        book_id: shown().bookId,
        device_id: shown().deviceId,
        acl_rev: shown().acl.rev,
        issued_at: new Date().toISOString(),
        payload: quoteTicker
          ? {
              type: "set_pair_price",
              base_ticker: instrument.ticker,
              quote_ticker: quoteTicker,
              price_scaled: amount,
              occurred_on: priceDate(),
            }
          : {
              type: "set_manual_price",
              instrument_id: instrument.id,
              price_scaled: amount,
              currency: valueCurrencyOf(instrument),
              occurred_on: priceDate(),
            },
      }),
    );
    if (ok) {
      priceAmount.set("");
      priceMessage.set(t("overview.investment.priceSaved"));
      props.onSaved?.();
    } else {
      priceMessage.set(ledgerError() ?? t("overview.investment.error.priceSaveFailed"));
    }
  };

  const Form = () => (
    <View class="gap-2">
      <Text class="text-sm font-semibold text-foreground">{t("overview.investment.price.title")}</Text>
      <View class="flex-row flex-wrap gap-2">
        <Each of={sortedInstruments()} key={(instrument) => instrument.id}>
          {(instrument) => (
            <View
              role="button"
              testID={`price-instrument-${instrument().id}`}
              onPress={() => {
                priceInstrument.set(instrument().id);
                priceQuoteTicker.set("");
                priceMessage.set(null);
              }}
              class="rounded-full border px-3 py-1.5 active:opacity-70"
              classList={{
                "border-primary bg-muted": selectedPrice()?.id === instrument().id,
                "border-input": selectedPrice()?.id !== instrument().id,
              }}
            >
              <Text class="text-sm text-foreground">{instrumentChipLabel(instrument())}</Text>
            </View>
          )}
        </Each>
      </View>
      <If when={pairQuoteOptions().length > 0}>
        <Text class="text-xs text-muted-foreground">{t("portfolio.priceMode")}</Text>
        <View class="flex-row flex-wrap gap-2">
          <Chip testID="price-quote-fiat" label={selectedPrice()?.currency ?? ""} selected={!priceQuoteTicker()}
            onPress={() => { priceQuoteTicker.set(""); priceMessage.set(null); }} />
          <Each of={pairQuoteOptions()} key={item => item.id}>
            {item => <Chip testID={`price-quote-${item().ticker}`} label={item().ticker} selected={priceQuoteTicker() === item().ticker}
              onPress={() => {
                priceQuoteTicker.set(item().ticker);
                const live = defaultPairPrice(selectedPrice()?.ticker ?? "", item().ticker);
                if (live !== null) priceAmount.set(formatScaledTrim(live));
                priceMessage.set(null);
              }} />}
          </Each>
        </View>
      </If>
      <View class="flex-col gap-2 sm:flex-row">
        <Input
          testID="price-amount"
          value={priceAmount()}
          placeholder={
            priceQuoteTicker()
              ? t("portfolio.pairPrice", { pair: `${selectedPrice()?.ticker ?? ""}/${priceQuoteTicker()}` })
              : selectedPrice() === null
                ? t("overview.investment.price.price")
                : t("overview.investment.price.priceWithCurrency", {
                    currency: selectedPrice()?.currency ?? "",
                  })
          }
          keyboardType="decimal-pad"
          onChange={(event) => priceAmount.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
        <Input
          testID="price-date"
          value={priceDate()}
          onChange={(event) => priceDate.set(event.value)}
          class="flex-1 rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </View>
      <Button label={t("overview.investment.price.submit")} testID="price-save" onPress={savePrice} />
      <If when={priceMessage() !== null}>
        <Text testID="price-message" class="text-xs text-muted-foreground">
          {priceMessage() ?? ""}
        </Text>
      </If>
    </View>
  );

  return { Form, select: priceInstrument.set };
}
