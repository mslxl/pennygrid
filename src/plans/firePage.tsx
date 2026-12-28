// The retirement plan and its Risk Lab: a page of its own over the plans.

import { Scroll, View } from "nsh";
import { t } from "nsh/i18n";
import { fireOpen } from "../shell/links";
import { pad, PushedPage } from "../ui/ui";
import { FirePlanSection } from "./fire";
import { RiskLabSection } from "./risk";

export function FirePage() {
  return (
    <PushedPage title={t("pages.plans.fire")} backTestID="fire-back" onBack={() => fireOpen.set(false)}>
      <Scroll testID="fire-page" class="flex-1">
        <View class={`gap-5 ${pad()}`}>
          <FirePlanSection />
          <RiskLabSection />
        </View>
      </Scroll>
    </PushedPage>
  );
}
