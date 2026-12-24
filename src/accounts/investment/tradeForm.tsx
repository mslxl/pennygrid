// Recording a trade, paid in cash or in another crypto asset.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { defaultPairPrice, refreshCryptoQuotes } from "../../quotes/cryptoQuotes";
import {
  apply,
  decimalText,
  error as ledgerError,
  money,
  nextCommandId,
  parseMinor,
  shown,
  today,
  validDate,
} from "../../data/state";
import { Button, Chip } from "../../ui/ui";
import { QUANTITY_SCALE, formatScaledTrim, valueCurrencyOf, accountInstruments, type InvestmentFormProps } from "./shared";

export function tradeForm(props: InvestmentFormProps) {
  const { holdings, heldSet, sortedInstruments, instrumentChipLabel } = accountInstruments(props);
  const tradePaid = signal("");
  const tradePaidCustom = signal(false);
  const tradeNote = signal("");
  const tradeMoreOpen = signal(false);
  const showAllTradeInstruments = signal(false);
  const sellAllFilled = signal<{ key: string; qty: string } | null>(null);
  const settlementId = signal("");
  const settlementAmount = signal("");
  const tradePairPrice = signal("");
  const tradeInstrument = signal("");
  const tradeSide = signal("buy");
  const tradeQuantity = signal("");
  const tradePrice = signal("");
  const tradeFee = signal("");
  const tradeDate = signal(today());
  const tradeMessage = signal<string | null>(null);
  const selectedTrade = () =>
    shown().instruments.find((instrument) => instrument.id === tradeInstrument()) ?? null;
  const tradeHoldingQuantity = () => {
    const id = selectedTrade()?.id;
    if (!id) return 0;
    return holdings().find((h) => h.instrumentId === id)?.quantityScaled ?? 0;
  };
  const clearStaleSellAll = (nextKey: string) => {
    const filled = sellAllFilled();
    if (!filled) return;
    if (filled.key !== nextKey) {
      if (tradeQuantity() === filled.qty) tradeQuantity.set("");
      sellAllFilled.set(null);
    }
  };
  const chooseTrade = (id: string) => {
    tradeMessage.set(null);
    clearStaleSellAll(`${props.account.id}:${id}:${tradeSide()}`);
    tradeInstrument.set(id);
    tradePaid.set("");
    tradePaidCustom.set(false);
    settlementId.set("");
    settlementAmount.set("");
    tradePairPrice.set("");
  };
  const fundPurchase = () => selectedTrade()?.instrumentType === "fund" && tradeSide() === "buy";
  const tokens = () =>
    selectedTrade()?.instrumentType === "crypto"
      ? shown().instruments.filter(
          item => item.instrumentType === "crypto" && item.id !== tradeInstrument(),
        )
      : [];
  const settlement = () => tokens().find(item => item.id === settlementId());
  const calculatedTradeTotalMinor = (): number | null => {
    const inst = selectedTrade();
    if (!inst || settlement()) return null;
    const qty = parseMinor(tradeQuantity(), QUANTITY_SCALE);
    const priceText = tradePrice().trim();
    if (qty === null || qty <= 0 || !priceText) return null;
    const price = parseMinor(priceText, inst.priceScale);
    if (price === null || price < 0) return null;
    const fee = tradeFee().trim() === "" ? 0 : parseMinor(tradeFee(), inst.scale);
    if (fee === null || fee < 0) return null;
    const gross = Math.round((qty / 1e8) * Math.max(1, inst.multiplier) * (price / 10 ** (inst.priceScale - inst.scale)));
    if (!Number.isFinite(gross) || gross < 0) return null;
    return tradeSide() === "buy" ? gross + fee : Math.max(0, gross - fee);
  };
  const calculatedTokenUnits = (): number | null => {
    if (!settlement()) return null;
    const qty = parseMinor(tradeQuantity(), QUANTITY_SCALE);
    const pair = tradePairPrice().trim() ? parseMinor(tradePairPrice(), QUANTITY_SCALE) : null;
    if (qty === null || qty <= 0 || pair === null || pair <= 0) return null;
    return Math.round((qty * pair) / 1e8);
  };
  const tradeTotalDisplay = () => {
    if (tradePaidCustom()) return tradePaid();
    const calc = calculatedTradeTotalMinor();
    const inst = selectedTrade();
    return calc !== null && inst ? decimalText(calc, inst.scale) : tradePaid();
  };
  const tradeSubmitLabel = () => {
    const inst = selectedTrade();
    if (!inst) return t("overview.investment.trade.submit");
    const qty = tradeQuantity().trim();
    const parts: string[] = [];
    if (qty) parts.push(`${qty} ${inst.ticker}`);
    else parts.push(inst.ticker);
    if (!settlement()) {
      const total = tradePaidCustom()
        ? parseMinor(tradePaid(), inst.scale)
        : calculatedTradeTotalMinor();
      if (total !== null && total > 0) parts.push(money(total, inst.scale, valueCurrencyOf(inst)));
    } else {
      const units = settlementAmount().trim() || (calculatedTokenUnits() !== null ? formatScaledTrim(calculatedTokenUnits()! / 1e8) : "");
      if (units) parts.push(`${units} ${settlement()!.ticker}`);
    }
    const summary = parts.join(" · ");
    return t(tradeSide() === "buy" ? "portfolio.buyAction" : "portfolio.sellAction", { summary });
  };
  const overselling = () => {
    if (tradeSide() !== "sell" || !selectedTrade()) return null;
    const qty = parseMinor(tradeQuantity(), QUANTITY_SCALE);
    const avail = tradeHoldingQuantity();
    if (qty === null || qty <= 0 || qty <= avail) return null;
    return {
      selling: formatScaledTrim(qty / 1e8),
      available: formatScaledTrim(avail / 1e8),
    };
  };
  const allTradeInstruments = () => sortedInstruments();
  const isAccountMatchedInstrument = (item: { id: string; instrumentType: string }) => {
    if (heldSet().has(item.id) || item.id === tradeInstrument()) return true;
    if (props.account.subtype === "crypto") return item.instrumentType === "crypto";
    return item.instrumentType !== "crypto";
  };
  const matchedTradeInstruments = () => allTradeInstruments().filter(isAccountMatchedInstrument);
  const canFilterTradeInstruments = () => {
    const all = allTradeInstruments();
    const matched = matchedTradeInstruments();
    return matched.length > 0 && matched.length < all.length;
  };
  const visibleTradeInstruments = () =>
    !canFilterTradeInstruments() || showAllTradeInstruments()
      ? allTradeInstruments()
      : matchedTradeInstruments();
  const availableCashMinor = () => {
    const inst = selectedTrade();
    if (!inst) return 0;
    const latestAccount = shown().accounts.find((a) => a.id === props.account.id) ?? props.account;
    const cashCurrency = inst.instrumentType === "crypto" ? shown().baseCurrency : inst.currency;
    return latestAccount.balances.find((b) => b.currency === cashCurrency)?.amountMinor ?? 0;
  };
  const cashShortInfo = () => {
    const inst = selectedTrade();
    if (tradeSide() !== "buy" || !inst || settlement()) return null;
    const need = tradePaidCustom()
      ? parseMinor(tradePaid(), inst.scale)
      : calculatedTradeTotalMinor();
    if (need === null || need <= 0) return null;
    const avail = availableCashMinor();
    if (need <= avail) return null;
    return {
      need: money(need, inst.scale, inst.instrumentType === "crypto" ? shown().baseCurrency : inst.currency),
      available: money(avail, inst.scale, inst.instrumentType === "crypto" ? shown().baseCurrency : inst.currency),
      currency: inst.instrumentType === "crypto" ? shown().baseCurrency : inst.currency,
    };
  };
  const settlementHoldingQuantity = () => {
    const token = settlement();
    if (!token) return 0;
    return holdings().find((h) => h.instrumentId === token.id)?.quantityScaled ?? 0;
  };
  const tokenShortInfo = () => {
    const token = settlement();
    if (tradeSide() !== "buy" || !token) return null;
    const typed = settlementAmount().trim() ? parseMinor(settlementAmount(), QUANTITY_SCALE) : null;
    const need = typed !== null ? typed : calculatedTokenUnits();
    if (need === null || need <= 0) return null;
    const avail = settlementHoldingQuantity();
    if (need <= avail) return null;
    return {
      need: formatScaledTrim(need / 1e8),
      available: formatScaledTrim(avail / 1e8),
      ticker: token.ticker,
    };
  };
  const tradePricePlaceholder = () => {
    const inst = selectedTrade();
    if (!inst || inst.missingPrice || inst.priceScaled <= 0) return "0";
    const text = decimalText(inst.priceScaled, inst.priceScale).replace(/\.?0+$/, "");
    return t("portfolio.refPrice", { price: text });
  };
  const tradeInput = (field: string, value: typeof tradeQuantity, label: () => string, placeholder?: () => string) => (
    <View class="flex-row items-center gap-2 border-b border-border py-1.5 last:border-b-0">
      <Text class="text-sm text-muted-foreground">{label()}</Text>
      <Input testID={`trade-${field}`} value={value()} placeholder={placeholder ? placeholder() : (field === "date" ? "YYYY-MM-DD" : "0")}
        keyboardType={field === "date" ? "default" : "decimal-pad"}
        onChange={event => { value.set(event.value); tradeMessage.set(null); }}
        class="min-w-24 flex-1 py-2 text-right text-base text-foreground" />
    </View>
  );

  const saveTrade = () => {
    const instrument = selectedTrade();
    if (!instrument) {
      tradeMessage.set(t("overview.investment.error.selectInstrument"));
      return;
    }
    const quantity = parseMinor(tradeQuantity(), QUANTITY_SCALE);
    const activeSettlement = settlement();
    const customTotal = !activeSettlement && tradePaidCustom() && tradePaid().trim() !== "";
    const paid = customTotal ? parseMinor(tradePaid(), instrument.scale) : null;
    const pairPrice =
      activeSettlement && tradePairPrice().trim() !== ""
        ? parseMinor(tradePairPrice(), QUANTITY_SCALE)
        : null;
    const priceText = tradePrice().trim();
    const price =
      priceText === "" && (customTotal || (activeSettlement && pairPrice !== null && pairPrice > 0))
        ? 0
        : parseMinor(priceText, instrument.priceScale);
    const fee = tradeFee().trim() === "" ? 0 : parseMinor(tradeFee(), instrument.scale);
    if (quantity === null || quantity <= 0) {
      tradeMessage.set(t("overview.investment.error.invalidQuantity"));
      return;
    }
    if (activeSettlement && tradePairPrice().trim() !== "" && (pairPrice === null || pairPrice <= 0)) {
      tradeMessage.set(t("overview.investment.error.invalidPrice"));
      return;
    }
    if (price === null || price < 0) {
      tradeMessage.set(t("overview.investment.error.invalidPrice"));
      return;
    }
    if (fee === null || fee < 0) {
      tradeMessage.set(t("overview.investment.error.invalidFee"));
      return;
    }
    if (customTotal) {
      if (paid === null || paid < 0 || (tradeSide() === "buy" && paid < fee)) {
        tradeMessage.set(t("portfolio.paidError"));
        return;
      }
      if (fundPurchase() && paid <= fee) {
        tradeMessage.set(t("portfolio.paidError"));
        return;
      }
    }
    const typedUnits = settlementAmount().trim() ? parseMinor(settlementAmount(), QUANTITY_SCALE) : null;
    const units =
      typedUnits !== null
        ? typedUnits
        : activeSettlement && pairPrice !== null && pairPrice > 0
          ? Math.round((quantity * pairPrice) / 1e8)
          : null;
    if (activeSettlement && (units === null || units <= 0)) {
      tradeMessage.set(t("overview.investment.error.invalidQuantity"));
      return;
    }
    if (!validDate(tradeDate())) {
      tradeMessage.set(t("overview.common.error.invalidDate"));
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
          type: "record_trade",
          account_id: props.account.id,
          instrument_id: instrument.id,
          side: tradeSide(),
          quantity_scaled: quantity,
          price_scaled: price,
          fee_minor: fee,
          paid_minor: paid,
          settlement: activeSettlement ? { instrument_id: settlementId(), quantity_scaled: units } : null,
          pair_price_scaled: pairPrice,
          occurred_on: tradeDate(),
          description: tradeNote().trim(),
        },
      }),
    );
    if (ok) {
      tradeQuantity.set("");
      tradePrice.set("");
      tradeFee.set("");
      tradePaid.set("");
      tradePaidCustom.set(false);
      tradeNote.set("");
      sellAllFilled.set(null);
      settlementAmount.set("");
      tradePairPrice.set("");
      tradeMessage.set(tradeSide() === "buy" ? t("overview.investment.tradeBuyRecorded") : t("overview.investment.tradeSellRecorded"));
      props.onSaved?.();
    } else {
      tradeMessage.set(ledgerError() ?? t("overview.investment.error.tradeSaveFailed"));
    }
  };

  const Form = () => (
    <View class="gap-2.5">
      <Text class="text-sm font-semibold text-foreground">{t("overview.investment.trade.title")}</Text>
      <View class="flex-row flex-wrap items-center gap-2">
        <Each of={visibleTradeInstruments()} key={(instrument) => instrument.id}>
          {(instrument) => (
            <View
              role="button"
              testID={`trade-instrument-${instrument().id}`}
              onPress={() => {
                chooseTrade(instrument().id);
              }}
              class="rounded-full border px-3 py-1.5 active:opacity-70"
              classList={{
                "border-primary bg-muted": tradeInstrument() === instrument().id,
                "border-input": tradeInstrument() !== instrument().id,
              }}
            >
              <Text class="text-sm text-foreground">{instrumentChipLabel(instrument())}</Text>
            </View>
          )}
        </Each>
        <If when={canFilterTradeInstruments()}>
          <View
            role="button"
            testID="trade-show-all-instruments"
            onPress={() => showAllTradeInstruments.set(!showAllTradeInstruments())}
            class="rounded-full border border-dashed border-input px-2.5 py-1.5 active:opacity-70"
          >
            <Text class="text-xs text-primary">
              {showAllTradeInstruments()
                ? t("portfolio.showAccountInstruments")
                : t("portfolio.showAllInstruments", { count: allTradeInstruments().length })}
            </Text>
          </View>
        </If>
      </View>
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row gap-2">
          <View
            role="button"
            testID="trade-side-buy"
            onPress={() => {
              clearStaleSellAll(`${props.account.id}:${tradeInstrument()}:buy`);
              tradeSide.set("buy");
              settlementAmount.set("");
              tradeMessage.set(null);
            }}
            class="rounded-full border px-3 py-1.5 active:opacity-70"
            classList={{
              "border-primary bg-muted": tradeSide() === "buy",
              "border-input": tradeSide() !== "buy",
            }}
          >
            <Text class="text-sm text-foreground">{t("overview.investment.trade.buy")}</Text>
          </View>
          <View
            role="button"
            testID="trade-side-sell"
            onPress={() => {
              clearStaleSellAll(`${props.account.id}:${tradeInstrument()}:sell`);
              tradeSide.set("sell");
              settlementAmount.set("");
              tradeMessage.set(null);
            }}
            class="rounded-full border px-3 py-1.5 active:opacity-70"
            classList={{
              "border-primary bg-muted": tradeSide() === "sell",
              "border-input": tradeSide() !== "sell",
            }}
          >
            <Text class="text-sm text-foreground">{t("overview.investment.trade.sell")}</Text>
          </View>
        </View>
        <If when={tradeSide() === "buy" && selectedTrade() !== null && !settlement()}>
          <Text testID="trade-available-cash" class="text-xs text-muted-foreground">
            {t("portfolio.availableCash", {
              amount: money(availableCashMinor(), selectedTrade()!.scale, selectedTrade()!.currency),
            })}
          </Text>
        </If>
        <If when={tradeSide() === "buy" && settlement() !== undefined}>
          <Text testID="trade-available-token" class="text-xs text-muted-foreground">
            {t("portfolio.availableToken", {
              ticker: settlement()!.ticker,
              qty: formatScaledTrim(settlementHoldingQuantity() / 1e8),
            })}
          </Text>
        </If>
        <If when={tradeSide() === "sell" && selectedTrade() !== null && tradeHoldingQuantity() > 0}>
          <View class="flex-row items-center gap-2">
            <Text testID="trade-available" class="text-xs text-muted-foreground">
              {t("portfolio.availableQty", { qty: formatScaledTrim(tradeHoldingQuantity() / 1e8) })}
            </Text>
            <View
              role="button"
              testID="trade-sell-all"
              onPress={() => {
                const qty = formatScaledTrim(tradeHoldingQuantity() / 1e8);
                tradeQuantity.set(qty);
                sellAllFilled.set({ key: `${props.account.id}:${tradeInstrument()}:sell`, qty });
                tradeMessage.set(null);
              }}
              class="rounded-full border border-primary/50 bg-muted px-2.5 py-1 active:opacity-70"
            >
              <Text class="text-xs font-medium text-primary">{t("portfolio.sellAll")}</Text>
            </View>
          </View>
        </If>
      </View>
      <If when={selectedTrade()?.instrumentType === "crypto"}>
        <If
          when={tokens().length > 0}
          else={
            <Text class="text-xs text-muted-foreground">{t("portfolio.noOtherCryptoHint")}</Text>
          }
        >
          <View class="gap-1.5">
            <Text class="text-xs font-medium text-muted-foreground">{t("portfolio.settle")}</Text>
            <View class="flex-row flex-wrap gap-1.5">
              <Chip testID="settle-cash" label={valueCurrencyOf(selectedTrade()!) } selected={!settlement()} onPress={() => { settlementId.set(""); tradePairPrice.set(""); }} />
              <Each of={tokens()} key={item => item.id}>
                {item => <Chip testID={`settle-${item().ticker}`} label={item().ticker} selected={settlementId() === item().id}
                  onPress={() => {
                    settlementId.set(item().id);
                    settlementAmount.set("");
                    const base = selectedTrade()?.ticker ?? "";
                    const live = defaultPairPrice(base, item().ticker);
                    tradePairPrice.set(live !== null ? formatScaledTrim(live) : "");
                    if (live === null) void refreshCryptoQuotes();
                  }} />}
              </Each>
            </View>
          </View>
        </If>
      </If>
      <View class="rounded-(--radius) border border-border bg-card px-3">
        {tradeInput("quantity", tradeQuantity,
          () => t(fundPurchase() ? "portfolio.units" : "overview.investment.trade.quantity"))}
        <If when={settlement()}>
          {tradeInput("pair-price", tradePairPrice,
            () => t("portfolio.pairPrice", { pair: `${selectedTrade()?.ticker ?? ""}/${settlement()?.ticker ?? ""}` }))}
          <View class="flex-row items-center gap-2 border-b border-border py-1.5">
            <Text class="text-sm text-muted-foreground">
              {t(tradeSide() === "buy" ? "portfolio.tokenPaid" : "portfolio.tokenReceived", { ticker: settlement()?.ticker ?? "" })}
            </Text>
            <Input
              testID="trade-token-amount"
              value={settlementAmount()}
              placeholder={calculatedTokenUnits() !== null ? formatScaledTrim(calculatedTokenUnits()! / 1e8) : "0"}
              keyboardType="decimal-pad"
              onChange={(event) => {
                settlementAmount.set(event.value);
                tradeMessage.set(null);
              }}
              class="min-w-24 flex-1 py-2 text-right text-base text-foreground"
            />
          </View>
        </If>
        <If when={!(settlement() && (shown().cryptoFiatRates.some(r => r.ticker === settlement()!.ticker) || (!settlement()!.missingPrice && settlement()!.priceScaled > 0)))}>
          {tradeInput(
            "price",
            tradePrice,
            () => selectedTrade()
              ? t("overview.investment.trade.priceWithCurrency", { currency: valueCurrencyOf(selectedTrade()!) })
              : t("overview.investment.trade.price"),
            tradePricePlaceholder,
          )}
        </If>
        {tradeInput("fee", tradeFee, () => t("portfolio.fees"))}
        <If when={!settlement()}>
          <View class="gap-1 border-b border-border py-1.5">
            <View class="flex-row items-center gap-2">
              <Text class="text-sm text-muted-foreground">
                {fundPurchase()
                  ? t("portfolio.paid")
                  : t(tradeSide() === "buy" ? "portfolio.totalDebit" : "portfolio.totalCredit", {
                      currency: selectedTrade() ? valueCurrencyOf(selectedTrade()!) : props.account.primaryCurrency,
                    })}
              </Text>
              <Input
                testID="trade-paid"
                value={tradeTotalDisplay()}
                placeholder="0"
                keyboardType="decimal-pad"
                onChange={(event) => {
                  tradePaid.set(event.value);
                  tradePaidCustom.set(event.value.trim() !== "");
                  tradeMessage.set(null);
                }}
                class="min-w-24 flex-1 py-2 text-right text-base text-foreground"
              />
            </View>
            <If when={tradePaidCustom() && calculatedTradeTotalMinor() !== null && selectedTrade() !== null}>
              <View
                role="button"
                testID="trade-use-calculated"
                onPress={() => {
                  tradePaidCustom.set(false);
                  tradePaid.set("");
                }}
                class="self-end pb-1 active:opacity-70"
              >
                <Text class="text-xs text-primary">
                  {t("portfolio.useCalculated", {
                    amount: money(
                      calculatedTradeTotalMinor() ?? 0,
                      selectedTrade()?.scale ?? props.account.primaryScale,
                      selectedTrade() ? valueCurrencyOf(selectedTrade()!) : props.account.primaryCurrency,
                    ),
                  })}
                </Text>
              </View>
            </If>
          </View>
        </If>
        {tradeInput("date", tradeDate, () => t("portfolio.date"))}
      </View>
      <If when={cashShortInfo() !== null}>
        <Text testID="trade-cash-short-warn" class="rounded-(--radius) border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
          {t("portfolio.cashShortWarn", cashShortInfo()!)}
        </Text>
      </If>
      <If when={tokenShortInfo() !== null}>
        <Text testID="trade-token-short-warn" class="rounded-(--radius) border border-down/30 bg-muted px-3 py-2 text-xs text-down">
          {t("portfolio.tokenShortWarn", tokenShortInfo()!)}
        </Text>
      </If>
      <If when={overselling() !== null}>
        <Text testID="trade-oversell-warn" class="rounded-(--radius) border border-down/30 bg-muted px-3 py-2 text-xs text-down">
          {t("portfolio.oversellWarn", overselling()!)}
        </Text>
      </If>
      <View
        role="button"
        testID="trade-more-toggle"
        onPress={() => tradeMoreOpen.set(!tradeMoreOpen())}
        class="self-start py-1 active:opacity-70"
      >
        <Text class="text-xs text-primary">
          {`${tradeMoreOpen() ? "− " : "+ "}${t("portfolio.moreOptions")}`}
        </Text>
      </View>
      <If when={tradeMoreOpen()}>
        <Input
          testID="trade-note"
          value={tradeNote()}
          placeholder={t("portfolio.noteOptional")}
          onChange={(event) => tradeNote.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
        />
      </If>
      <Button label={tradeSubmitLabel()} testID="trade-save" onPress={saveTrade} />
      <If when={tradeMessage() !== null}>
        <Text testID="trade-message" class="text-xs text-muted-foreground">
          {tradeMessage() ?? ""}
        </Text>
      </If>
    </View>
  );

  return { Form, select: chooseTrade };
}
