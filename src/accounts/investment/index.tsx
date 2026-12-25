// What an investment account records: trades, income, corporate actions and prices.

import { View } from "nsh";
import { Positions } from "../../investments/positions";
import { bondForm } from "./bondForm";
import { corporateActionForm } from "./corporateActionForm";
import { costBasisForm } from "./costBasisForm";
import { incomeForm } from "./incomeForm";
import { instrumentForm } from "./instrumentForm";
import { optionForm } from "./optionForm";
import { priceForm } from "./priceForm";
import { tradeForm } from "./tradeForm";
import type { InvestmentFormProps } from "./shared";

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

/** Every form is made with the card, not when it is shown: what was typed in
 * one stays while another is open, and a new security is selected in all. */
export function InvestmentCard(props: InvestmentFormProps & { section: InvestmentSection }) {
  const costBasis = costBasisForm(props);
  const trade = tradeForm(props);
  const action = corporateActionForm(props);
  const option = optionForm(props);
  const bond = bondForm(props);
  const income = incomeForm(props);
  const price = priceForm(props);
  const instrument = instrumentForm(props, (added) => {
    trade.select(added.id);
    income.select(added.id);
    price.select(added.id);
    action.select(added.id);
    if (added.instrumentType === "option") option.select(added.id);
    if (added.instrumentType === "bond") bond.select(added.id);
  });

  return (
    <View class="gap-4">
      <If when={props.section === "holdings"}>
        <Positions account={props.account} />
      </If>
      <If when={props.section === "costBasis"}>
        <costBasis.Form />
      </If>
      <If when={props.section === "instrument"}>
        <instrument.Form />
      </If>
      <If when={props.section === "trade"}>
        <trade.Form />
      </If>
      <If when={props.section === "action"}>
        <action.Form />
      </If>
      <If when={props.section === "option"}>
        <option.Form />
      </If>
      <If when={props.section === "bond"}>
        <bond.Form />
      </If>
      <If when={props.section === "income"}>
        <income.Form />
      </If>
      <If when={props.section === "price"}>
        <price.Form />
      </If>
    </View>
  );
}
