// The local identity and its recovery code.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { confirmRecovery, recoverIdentity, shown } from "../data/state";
import { Button, Card } from "../ui/ui";

const recoveryCodeInput = signal("");
const recoveryMessage = signal<string | null>(null);
export function IdentityCard() {
  const identity = () => shown().identity;
  const needsBackup = () => identity().recoveryPhrase !== "";
  const deviceLabel = (device: { id: string; status: string }) =>
    device.status === "active" ? (device.id === identity().deviceId ? t("overview.identity.device.current") : t("overview.identity.device.online")) : t("overview.identity.device.replaced");

  return (
    <View testID="identity-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("overview.identity.title")}</Text>
          <Text testID="identity-user" class="text-xs text-muted-foreground">
            {t("overview.identity.user", { userId: identity().userId })}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {t("overview.identity.deviceSummary", {
              deviceId: identity().deviceId,
              deviceName: identity().deviceName,
            })}
          </Text>
        </View>

        <If when={needsBackup()}>
          <View class="gap-2 rounded-(--radius) border border-border bg-muted p-3">
            <Text class="text-sm font-medium text-foreground">{t("overview.identity.recoveryTitle")}</Text>
            <Text testID="recovery-phrase" class="text-sm leading-6 text-foreground">
              {identity().recoveryPhrase}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {t("overview.identity.recoveryDetail")}
            </Text>
            <Button
              testID="confirm-recovery"
              label={t("overview.identity.recoveryConfirm")}
              onPress={() => {
                recoveryMessage.set(confirmRecovery());
              }}
            />
          </View>
        </If>
        <If when={!needsBackup()}>
          <Text testID="recovery-confirmed" class="text-xs text-muted-foreground">
            {t("overview.identity.recoveryConfirmed")}
          </Text>
        </If>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("overview.identity.devices")}</Text>
        <Each of={identity().devices} key={(device) => device.id}>
          {(device) => (
            <View testID={`device-${device().id}`} class="gap-0.5 rounded-(--radius) border border-border px-3 py-2">
              <View class="flex-row items-center justify-between">
                <Text class="text-sm text-foreground">{device().name || device().id}</Text>
                <Text class="text-xs text-muted-foreground">{deviceLabel(device())}</Text>
              </View>
              <Text class="text-xs text-muted-foreground">{device().id}</Text>
              <If when={device().lastCommandAt !== ""}>
                <Text class="text-xs text-muted-foreground">
                  {t("overview.identity.lastSigned", { time: device().lastCommandAt })}
                </Text>
              </If>
              <If when={device().replacedAt !== ""}>
                <Text class="text-xs text-down">
                  {t("overview.identity.disabledAt", { time: device().replacedAt })}
                </Text>
              </If>
            </View>
          )}
        </Each>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("overview.identity.recentCommands")}</Text>
        <If when={shown().commands.length === 0}>
          <Text class="text-xs text-muted-foreground">{t("overview.identity.emptyCommands")}</Text>
        </If>
        <Each of={shown().commands.slice(0, 5)} key={(command) => command.id}>
          {(command) => (
            <View testID={`command-${command().id}`} class="gap-0.5">
              <Text class="text-xs text-foreground">{command().id}</Text>
              <Text class="text-xs text-muted-foreground">
                {`${command().kind} · ${command().deviceId} · ${command().issuedAt}`}
              </Text>
            </View>
          )}
        </Each>

        <View class="h-px w-full bg-border" />
        <View class="gap-2">
          <Text class="text-sm font-medium text-foreground">{t("overview.identity.recoverTitle")}</Text>
          <Text class="text-xs text-muted-foreground">
            {t("overview.identity.recoverDetail")}
          </Text>
          <Input
            testID="recovery-input"
            value={recoveryCodeInput()}
            placeholder={t("overview.identity.recoveryPlaceholder")}
            onChange={(event) => recoveryCodeInput.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
          />
          <Button
            testID="recover-identity"
            label={t("overview.identity.recoverAction")}
            onPress={() => {
              const message = recoverIdentity(recoveryCodeInput());
              recoveryMessage.set(message);
              if (message === null) recoveryCodeInput.set("");
            }}
          />
          <If when={recoveryMessage() !== null}>
            <Text testID="recovery-error" class="text-xs text-down">
              {recoveryMessage() ?? ""}
            </Text>
          </If>
        </View>
      </Card>
    </View>
  );
}
