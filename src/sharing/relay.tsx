// The relay devices meet through when they share no network.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { lt } from "../i18n/runtime";
import { configureRelay, shown, syncStatus } from "../data/state";
import { Button, Card } from "../ui/ui";

const relayProviderDraft = signal<string | null>(null);
const relayUrlDraft = signal<string | null>(null);
const relayMessage = signal<string | null>(null);

export function RelayCard() {
  const relay = () => shown().relay;
  const provider = () => relayProviderDraft() ?? relay().provider;
  const url = () => relayUrlDraft() ?? relay().url;
  const message = () => {
    const failure = relayMessage();
    if (failure !== null) return failure;
    if (!relay().enabled) return t("overview.relay.off");
    return lt(syncStatus()?.relayMessage ?? "") || t("overview.relay.ready");
  };
  const save = (enabled: boolean) => {
    const failure = configureRelay(provider(), url(), enabled);
    relayMessage.set(failure);
    if (failure === null) {
      relayProviderDraft.set(null);
      relayUrlDraft.set(null);
    }
  };
  return (
    <View testID="relay-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("overview.relay.title")}</Text>
          <Text testID="relay-message" class="text-sm text-foreground">
            {message()}
          </Text>
          <Text class="text-xs text-muted-foreground">{t("overview.relay.detail")}</Text>
        </View>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("overview.relay.provider")}</Text>
        <View class="flex-row flex-wrap gap-2">
          <Button
            testID="relay-provider-official"
            label={t("overview.relay.official")}
            variant={provider() === "official" ? "primary" : "ghost"}
            onPress={() => {
              relayProviderDraft.set("official");
              relayUrlDraft.set("");
            }}
          />
          <Button
            testID="relay-provider-self-hosted"
            label={t("overview.relay.selfHosted")}
            variant={provider() === "self-hosted" ? "primary" : "ghost"}
            onPress={() => {
              relayProviderDraft.set("self-hosted");
              relayUrlDraft.set("");
            }}
          />
          <Button
            testID="relay-provider-custom"
            label={t("overview.relay.custom")}
            variant={provider() === "custom" ? "primary" : "ghost"}
            onPress={() => relayProviderDraft.set("custom")}
          />
        </View>
        <Input
          testID="relay-url"
          value={url()}
          placeholder={t("overview.relay.urlPlaceholder")}
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(event) => relayUrlDraft.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />

        <View class="flex-row flex-wrap gap-2">
          <Button
            testID="relay-save"
            label={t("overview.relay.save")}
            variant="ghost"
            disabled={url().trim() === "" && provider() !== "official"}
            onPress={() => save(relay().enabled)}
          />
          <If when={!relay().enabled}>
            <Button
              testID="relay-enable"
              label={t("overview.relay.enable")}
              onPress={() => save(true)}
            />
          </If>
          <If when={relay().enabled}>
            <Button
              testID="relay-disable"
              label={t("overview.relay.disable")}
              variant="ghost"
              onPress={() => save(false)}
            />
          </If>
        </View>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("overview.relay.privacyTitle")}</Text>
        <Text testID="relay-eye" class="text-xs text-muted-foreground">
          {t("overview.relay.visibility")}
        </Text>
      </Card>
    </View>
  );
}
