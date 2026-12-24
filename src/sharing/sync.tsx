// Pairing devices, inviting members and syncing.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { lt } from "../i18n/runtime";
import {
  inviteMemberSync,
  invitePreview,
  joinSync,
  previewSync,
  revokeSync,
  shown,
  startMemberDeviceSync,
  startSync,
  syncStatus,
} from "../data/state";
import { Button, Card } from "../ui/ui";
import { roleLabel } from "./permissions";

const inviteInput = signal("");
const inviteRole = signal("editor");
export const syncMessage = signal<string | null>(null);
function inviteKindLabel(kind: string): string {
  switch (kind) {
    case "member":
      return t("overview.sync.inviteKind.member");
    case "member-device":
      return t("overview.sync.inviteKind.memberDevice");
    case "device":
      return t("overview.sync.inviteKind.device");
    default:
      return t("overview.sync.inviteKind.default");
  }
}

/** Takes an invitation code, shows what it is for, and joins that book. */
export function JoinForm(props: { onJoined?: () => void }) {
  const preview = () => invitePreview();
  return (
    <View class="gap-3">
      <Input
        testID="sync-invite-input"
        value={inviteInput()}
        placeholder={t("overview.sync.invitePlaceholder")}
        autoCapitalize="characters"
        autoCorrect={false}
        onChange={(event) => {
          inviteInput.set(event.value);
          invitePreview.set(null);
          syncMessage.set(null);
        }}
        class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
      />
      <Button
        testID="sync-preview"
        label={t("overview.sync.previewInvite")}
        disabled={inviteInput().trim() === ""}
        onPress={() => {
          const message = previewSync(inviteInput());
          syncMessage.set(message);
        }}
      />
      <If when={preview() !== null}>
        <View testID="sync-preview-info" class="gap-2 rounded-(--radius) border border-border px-3 py-2">
          <Text class="text-sm font-medium text-foreground">
            {t("overview.sync.previewHeader", {
              kind: inviteKindLabel(preview()?.kind ?? ""),
              role: roleLabel(preview()?.role ?? ""),
            })}
          </Text>
          <Text class="text-sm text-foreground">
            {t("overview.sync.bookName", { name: preview()?.bookName ?? "" })}
          </Text>
          <If when={!(preview()?.canJoin ?? false)}>
            <Text testID="sync-preview-message" class="text-xs text-down">
              {lt(preview()?.message ?? "")}
            </Text>
          </If>
          <Button
            testID="sync-join"
            label={t("overview.sync.joinAction")}
            disabled={!(preview()?.canJoin ?? false)}
            onPress={() => {
              syncMessage.set(t("overview.sync.joining"));
              const message = joinSync(inviteInput());
              syncMessage.set(message ?? t("overview.sync.joined"));
              if (message === null) {
                inviteInput.set("");
                props.onJoined?.();
              }
            }}
          />
        </View>
      </If>
    </View>
  );
}

export function SyncCard() {
  const status = () => syncStatus();
  const role = () => shown().acl.role;
  const owner = () => role() === "owner";
  const member = () => role() === "editor" || role() === "viewer";
  return (
    <View testID="sync-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("overview.sync.title")}</Text>
          <Text testID="sync-transport" class="text-xs text-muted-foreground">
            {t("overview.sync.transport", { transport: status()?.transport ?? "LAN · libp2p" })}
          </Text>
          <Text testID="sync-message" class="text-sm text-foreground">
            {syncMessage() ?? (lt(status()?.message ?? "") || t("overview.sync.notStarted"))}
          </Text>
        </View>

        <If when={(status()?.invite ?? "") !== ""}>
          <View class="h-px w-full bg-border" />
          <Text testID="sync-invite-kind" class="text-sm font-medium text-foreground">
            {inviteKindLabel(status()?.inviteKind ?? "")}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {t("overview.sync.inviteDetail")}
          </Text>
          <View selectable>
            <Text testID="sync-invite-code" class="text-3xl font-semibold text-foreground">
              {status()?.invite ?? ""}
            </Text>
          </View>
          <View selectable>
            <Text testID="sync-invite-address" class="text-xs text-muted-foreground">
              {t("overview.sync.inviteAddress", { code: `${status()?.invite ?? ""}@${status()?.inviteAddress ?? ""}` })}
            </Text>
          </View>
          <Button
            testID="sync-revoke"
            label={t("overview.sync.revokeInvite")}
            variant="ghost"
            onPress={() => {
              const message = revokeSync();
              syncMessage.set(message);
            }}
          />
        </If>

        <If when={owner()}>
          <View class="h-px w-full bg-border" />
          <Text class="text-sm font-medium text-foreground">{t("overview.sync.inviteMemberTitle")}</Text>
          <View class="flex-row gap-2">
            <Button
              testID="sync-invite-role-editor"
              label={t("overview.role.editor")}
              variant={inviteRole() === "editor" ? "primary" : "ghost"}
              onPress={() => inviteRole.set("editor")}
            />
            <Button
              testID="sync-invite-role-viewer"
              label={t("overview.role.viewer")}
              variant={inviteRole() === "viewer" ? "primary" : "ghost"}
              onPress={() => inviteRole.set("viewer")}
            />
          </View>
          <Button
            testID="sync-invite-member"
            label={status()?.inviteKind === "member" ? t("overview.sync.regenerateMemberInvite") : t("overview.sync.generateMemberInvite")}
            onPress={() => {
              const message = inviteMemberSync(inviteRole());
              syncMessage.set(message);
            }}
          />
          <Button
            testID="sync-start"
            label={status()?.inviteKind === "device" ? t("overview.sync.regenerateDeviceInvite") : t("overview.sync.inviteOtherDevice")}
            variant="ghost"
            onPress={() => {
              const message = startSync();
              syncMessage.set(message);
            }}
          />
        </If>

        <If when={member()}>
          <View class="h-px w-full bg-border" />
          <Text class="text-sm font-medium text-foreground">{t("overview.sync.addMyDeviceTitle")}</Text>
          <Button
            testID="sync-start-member-device"
            label={status()?.inviteKind === "member-device" ? t("overview.sync.regenerateDeviceInvite") : t("overview.sync.generateDeviceInvite")}
            onPress={() => {
              const message = startMemberDeviceSync();
              syncMessage.set(message);
            }}
          />
        </If>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("overview.sync.joinTitle")}</Text>
        <Text class="text-xs text-muted-foreground">
          {t("overview.sync.joinDetail")}
        </Text>
        <JoinForm />

        <If when={(status()?.peers.length ?? 0) > 0}>
          <View class="h-px w-full bg-border" />
          <Text class="text-sm font-medium text-foreground">{t("overview.sync.peersTitle")}</Text>
          <Each of={status()?.peers ?? []} key={(peer) => peer.deviceId}>
            {(peer) => (
              <View testID={`sync-peer-${peer().deviceId}`} class="gap-0.5">
                <Text class="text-sm text-foreground">
                  {peer().connected
                    ? t("overview.sync.peerConnected", {
                        name: peer().name || peer().deviceId,
                      })
                    : t("overview.sync.peerDisconnected", {
                        name: peer().name || peer().deviceId,
                      })}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {peer().direction === "relay"
                    ? t("overview.sync.throughRelay")
                    : `${peer().direction} · ${peer().address}`}
                </Text>
              </View>
            )}
          </Each>
        </If>
      </Card>
    </View>
  );
}
