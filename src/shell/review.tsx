// The review page: all that waits for the user before it enters the ledger.
// Automatic capture guesses, so each of its records is checked in the record
// form; what agents ask for is complete and can be approved here; what came or
// went in a synced account is written once the user says from or to where.

import { Scroll, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Wealth } from "wealth-native";
import { pendingRequests } from "../agent/requests";
import { AgentQueue, approveAll, readyRequests, RecentRequests } from "../agent/review";
import { amountsMasked } from "../settings/security";
import { captureNotice, CaptureQueue, pendingCaptures, pickScreenshots } from "../transactions/capture";
import { aiSees } from "../transactions/captureAi";
import { MovementQueue } from "../brokers/review";
import { pendingMovements } from "../brokers/movements";
import { Quiet } from "../ui/reviewRow";
import { Action, pad } from "../ui/ui";
import { openSetting } from "./links";

/** How many things wait for the user. */
export const waitingCount = () => pendingCaptures().length + pendingRequests().length + pendingMovements().length;

export function ReviewPage() {
  return (
    <Scroll testID="review-page" class="flex-1">
      <View class={`gap-5 ${pad()}`}>
        <View class="flex-row items-center gap-1">
          <Text class="flex-1 text-xl font-semibold text-foreground">{t("app.nav.review")}</Text>
          <Quiet
            label={t("app.nav.settings")}
            testID="review-settings"
            onPress={() => openSetting(Wealth.agentSupported() ? "agent" : "capture")}
          />
          <If when={aiSees()}>
            <Action icon="capture" label={t("capture.ai.pick")} testID="capture-pick" onPress={() => void pickScreenshots()} />
          </If>
          <If when={readyRequests().length > 1 && !amountsMasked()}>
            <Action
              primary
              label={t(pendingCaptures().length > 0 ? "agent.review.approveAgents" : "agent.review.approveAll", { count: readyRequests().length })}
              testID="agent-approve-all"
              onPress={approveAll}
            />
          </If>
        </View>
        <If when={captureNotice() !== null}>
          <Text testID="capture-notice" class="text-sm text-muted-foreground">{captureNotice() ?? ""}</Text>
        </If>
        <If when={waitingCount() === 0}>
          <Text testID="review-empty" class="text-sm text-muted-foreground">{t("app.review.none")}</Text>
        </If>
        <MovementQueue />
        <CaptureQueue />
        <AgentQueue />
        <RecentRequests />
      </View>
    </Scroll>
  );
}
