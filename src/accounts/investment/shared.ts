// What the record forms of an investment account share.

import type { Account } from "wealth-native";
import { decimalText, shown } from "../../data/state";

export interface InvestmentFormProps {
  account: Account;
  onSaved?: () => void;
}

export const QUANTITY_SCALE = 8;

export const valueCurrencyOf = (item: { instrumentType: string; currency: string }) =>
  item.instrumentType === "crypto" ? shown().baseCurrency : item.currency;

export const formatScaledTrim = (value: number) => decimalText(Math.round(value * 1e8), QUANTITY_SCALE).replace(/\.?0+$/, "");

/** The instruments a record form offers: those the account holds come first. */
export function accountInstruments(props: InvestmentFormProps) {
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
  return { holdings, heldSet, sortedInstruments, instrumentChipLabel, pickOrHolding };
}
