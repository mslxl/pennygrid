// What an investment account records: trades, income, corporate actions and prices.

import { signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Account } from "wealth-native";
import { allowedAssetTypes } from "../investments/assetCatalog";
import { accountAssetNoun, openAssetWindow } from "../investments/assetPicker";
import { inferInstrumentCurrency } from "./institutions";
import { Positions } from "../investments/positions";
import { defaultPairPrice, refreshCryptoQuotes } from "../quotes/cryptoQuotes";
import { instrumentName as instrumentTypeLabel } from "../analytics/reports";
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
} from "../data/state";
import { Icon } from "../ui/icons";
import { addBookCurrency, CurrencyPicker } from "../ui/pickers";
import { Button, Chip } from "../ui/ui";

const INSTRUMENT_TYPES = [
  { value: "stock" },
  { value: "etf" },
  { value: "fund" },
  { value: "crypto" },
  { value: "metal_g" },
  { value: "metal_oz" },
  { value: "option" },
  { value: "bond" },
];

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

const CORPORATE_ACTION_KINDS = [
  { value: "split", label: "overview.actionKind.split" },
  { value: "bonus", label: "overview.actionKind.bonus" },
  { value: "rights", label: "overview.actionKind.rights" },
  { value: "conversion", label: "overview.actionKind.conversion" },
];

const QUANTITY_SCALE = 8;

/** One part of an investment account: its holdings, its cost-basis method, a
 * new security, or one of the six records (trade, corporate action, option,
 * bond, income, price). Each part is shown on its own where it belongs. */
export type InvestmentSection =
  | "holdings"
  | "costBasis"
  | "instrument"
  | "trade"
  | "action"
  | "option"
  | "bond"
  | "income"
  | "price";

export function InvestmentCard(props: { account: Account; section: InvestmentSection; onSaved?: () => void }) {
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
  const tradePaid = signal("");
  const tradePaidCustom = signal(false);
  const tradeNote = signal("");
  const tradeMoreOpen = signal(false);
  const showAllTradeInstruments = signal(false);
  const sellAllFilled = signal<{ key: string; qty: string } | null>(null);
  const settlementId = signal("");
  const settlementAmount = signal("");
  const tradePairPrice = signal("");
  const priceQuoteTicker = signal("");
  const instrumentMessage = signal<string | null>(null);
  const tradeInstrument = signal("");
  const tradeSide = signal("buy");
  const tradeQuantity = signal("");
  const tradePrice = signal("");
  const tradeFee = signal("");
  const tradeDate = signal(today());
  const tradeMessage = signal<string | null>(null);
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
  const priceInstrument = signal("");
  const priceAmount = signal("");
  const priceDate = signal(today());
  const priceMessage = signal<string | null>(null);
  const costBasisPending = signal<string | null>(null);
  const costBasisMessage = signal<string | null>(null);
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
  const optionActionKind = signal("expire");
  const optionActionInstrument = signal("");
  const optionActionDate = signal(today());
  const optionActionMessage = signal<string | null>(null);
  const bondActionKind = signal("coupon");
  const bondActionInstrument = signal("");
  const bondActionDate = signal(today());
  const bondActionMessage = signal<string | null>(null);

  const holdings = () =>
    shown().holdings.filter((holding) => holding.accountId === props.account.id);
  const heldSet = () => new Set(holdings().map((holding) => holding.instrumentId));
  const sortedInstruments = (filter?: (item: typeof shown extends () => infer S ? S extends { instruments: (infer I)[] } ? I : never : never) => boolean) => {
    const held = heldSet();
    const items = filter ? shown().instruments.filter(filter) : [...shown().instruments];
    return items.sort((a, b) => {
      const ah = held.has(a.id) ? 0 : 1;
      const bh = held.has(b.id) ? 0 : 1;
      if (ah !== bh) return ah - bh;
      return a.ticker.localeCompare(b.ticker);
    });
  };
  const instrumentChipLabel = (item: { ticker: string; currency: string }) =>
    item.currency && item.currency !== props.account.primaryCurrency
      ? `${item.ticker} · ${item.currency}`
      : item.ticker;
  const valueCurrencyOf = (item: { instrumentType: string; currency: string }) =>
    item.instrumentType === "crypto" ? shown().baseCurrency : item.currency;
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
  const formatAmountTrim = (minor: number, scale: number) => decimalText(minor, scale);
  const onIncomeGrossChange = (raw: string) => {
    incomeGross.set(raw);
    incomeLastTyped.set("gross");
    incomeMessage.set(null);
    const s = incomeScale();
    const g = raw.trim() ? parseMinor(raw, s) : null;
    const tx = incomeTax().trim() ? (parseMinor(incomeTax(), s) ?? 0) : 0;
    if (g !== null && g >= 0) {
      incomeNet.set(formatAmountTrim(Math.max(0, g - tx), s));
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
      incomeGross.set(formatAmountTrim(n + tx, s));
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
      if (n !== null && n >= 0) incomeGross.set(formatAmountTrim(n + tx, s));
    } else {
      const g = incomeGross().trim() ? parseMinor(incomeGross(), s) : null;
      if (g !== null && g >= 0) incomeNet.set(formatAmountTrim(Math.max(0, g - tx), s));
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
  const pairQuoteOptions = () =>
    selectedPrice()?.instrumentType === "crypto"
      ? shown().instruments.filter(item => item.instrumentType === "crypto" && item.ticker !== selectedPrice()?.ticker)
      : [];
  const formatScaledTrim = (value: number) => decimalText(Math.round(value * 1e8), QUANTITY_SCALE).replace(/\.?0+$/, "");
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
  // Each record form opens on its own, so without a pick it defaults to the
  // account's first holding of a type the form takes.
  const pickOrHolding = (picked: string, type?: string) =>
    shown().instruments.find((instrument) => instrument.id === picked) ??
    shown().instruments.find((instrument) =>
      holdings().some(
        (holding) =>
          holding.instrumentId === instrument.id && (type === undefined || instrument.instrumentType === type),
      ),
    ) ??
    null;
  const selectedIncomeInstrument = () => pickOrHolding(incomeInstrument());
  const selectedActionInstrument = () => pickOrHolding(actionInstrument());
  const selectedOptionActionInstrument = () => pickOrHolding(optionActionInstrument(), "option");
  const selectedBondActionInstrument = () => pickOrHolding(bondActionInstrument(), "bond");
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
      chooseTrade(created.id);
      incomeInstrument.set(created.id);
      priceInstrument.set(created.id);
      actionInstrument.set(created.id);
      if (kind === "option") optionActionInstrument.set(created.id);
      if (kind === "bond") bondActionInstrument.set(created.id);
    }
    ticker.set("");
    mic.set("");
    instrumentName.set("");
    instrumentMessage.set(t("overview.investment.instrumentAdded"));
    props.onSaved?.();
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

  return (
    <View class="gap-4">
      <If when={props.section === "holdings"}>
        <Positions account={props.account} />
      </If>
      <If when={props.section === "costBasis"}>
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
      </If>
      <If when={props.section === "instrument"}>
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
                  chooseTrade(picked.id);
                  incomeInstrument.set(picked.id);
                  priceInstrument.set(picked.id);
                  actionInstrument.set(picked.id);
                  if (picked.instrumentType === "option") optionActionInstrument.set(picked.id);
                  if (picked.instrumentType === "bond") bondActionInstrument.set(picked.id);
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
            <If when={!(["crypto", "metal_oz", "metal_g"].includes(instrumentType()))}>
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
                      if (["crypto", "metal_oz", "metal_g"].includes(item().value)) mic.set("");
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
      </If>
      <If when={props.section === "trade"}>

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
      </If>
      <If when={props.section === "action"}>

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
      </If>
      <If when={props.section === "option"}>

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
      </If>
      <If when={props.section === "bond"}>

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
      </If>
      <If when={props.section === "income"}>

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
      </If>
      <If when={props.section === "price"}>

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
      </If>
    </View>
  );
}
