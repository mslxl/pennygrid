// The members of a shared book and their roles.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { AclMember } from "wealth-native";
import {
  addLocalMember,
  revokeDevice,
  revokeMember,
  rotateEpoch,
  shown,
  switchDevice,
  transferOwner,
} from "../data/state";
import { Button, Card } from "../ui/ui";

const memberName = signal("");
const memberRole = signal("editor");
const aclMessage = signal<string | null>(null);
const transferRole = signal("editor");
const transferMessage = signal<string | null>(null);
const ROLE_LABELS: Record<string, string> = {
  owner: "overview.role.owner",
  editor: "overview.role.editor",
  viewer: "overview.role.viewer",
  none: "overview.role.none",
};

export function roleLabel(role: string): string {
  const key = ROLE_LABELS[role];
  return key ? t(key) : role;
}

function memberStatusLabel(status: string): string {
  if (status === "active") return t("overview.member.status.active");
  if (status === "revoked") return t("overview.member.status.revoked");
  return status;
}

function MemberRow(props: { member: AclMember }) {
  const member = () => props.member;
  return (
    <View testID={`member-${member().userId}`} class="gap-2 rounded-(--radius) border border-border px-3 py-2">
      <View class="flex-row items-center justify-between">
        <Text class="text-sm font-medium text-foreground">
          {t("overview.member.nameRole", {
            name: member().name || member().userId,
            role: roleLabel(member().role),
          })}
        </Text>
        <Text class="text-xs text-muted-foreground">{memberStatusLabel(member().status)}</Text>
      </View>
      <Each of={member().devices} key={(device) => device.id}>
        {(device) => (
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1">
              <Text class="text-xs text-foreground">{device().name || device().id}</Text>
              <Text class="text-xs text-muted-foreground">{device().id}</Text>
            </View>
            <If
              when={
                device().local &&
                device().status === "active" &&
                device().id !== shown().identity.deviceId
              }
            >
              <Button
                testID={`act-as-${member().role}`}
                label={t("overview.member.switchTo", { role: roleLabel(member().role) })}
                variant="ghost"
                onPress={() => {
                  aclMessage.set(switchDevice(device().id));
                }}
              />
            </If>
            <If
              when={
                shown().acl.role === "owner" &&
                member().role !== "owner" &&
                device().status === "active" &&
                device().id !== shown().identity.deviceId
              }
            >
              <Button
                testID={`device-revoke-${device().id}`}
                label={t("overview.member.revokeDevice")}
                variant="quiet"
                onPress={() => {
                  aclMessage.set(revokeDevice(device().id) ?? t("overview.member.deviceRevoked"));
                }}
              />
            </If>
          </View>
        )}
      </Each>
      <If when={shown().acl.role === "owner" && member().role !== "owner" && member().status === "active"}>
        <Button
          testID={`member-revoke-${member().userId}`}
          label={t("overview.member.revokeMember")}
          variant="ghost"
          onPress={() => {
            aclMessage.set(revokeMember(member().userId) ?? t("overview.member.memberRevoked"));
          }}
        />
      </If>
    </View>
  );
}

export function PermissionsCard() {
  const acl = () => shown().acl;
  const owner = () => acl().role === "owner";
  const editors = () =>
    acl().members.filter((member) => member.role === "editor" && member.status === "active");

  return (
    <View testID="permissions-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("overview.permissions.title")}</Text>
          <Text testID="acl-role" class="text-sm text-foreground">
            {t("overview.permissions.currentRole", { role: roleLabel(acl().role) })}
          </Text>
          <Text testID="cipher-header" class="text-xs text-muted-foreground">
            {`AES-256-GCM · epoch ${acl().epoch} · key ${acl().keyId.slice(0, 12)}`}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {t("overview.permissions.aclHeader", { rev: acl().rev })}
          </Text>
        </View>

        <View class="h-px w-full bg-border" />
        <Each of={acl().members} key={(member) => member.userId}>
          {(member) => <MemberRow member={member()} />}
        </Each>

        <If when={owner()}>
          <View class="h-px w-full bg-border" />
          <View class="gap-2">
            <Text class="text-sm font-medium text-foreground">{t("overview.permissions.transferTitle")}</Text>
            <View class="flex-row gap-2">
              <Button
                testID="transfer-old-editor"
                label={t("overview.permissions.oldOwnerEditor")}
                variant={transferRole() === "editor" ? "primary" : "ghost"}
                onPress={() => transferRole.set("editor")}
              />
              <Button
                testID="transfer-old-viewer"
                label={t("overview.permissions.oldOwnerViewer")}
                variant={transferRole() === "viewer" ? "primary" : "ghost"}
                onPress={() => transferRole.set("viewer")}
              />
              <Button
                testID="transfer-old-leave"
                label={t("overview.permissions.oldOwnerLeave")}
                variant={transferRole() === "leave" ? "primary" : "ghost"}
                onPress={() => transferRole.set("leave")}
              />
            </View>
            <If when={editors().length === 0}>
              <Text class="text-xs text-muted-foreground">{t("overview.permissions.noEditors")}</Text>
            </If>
            <Each of={editors()} key={(member) => member.userId}>
              {(member) => (
                <Button
                  testID={`transfer-owner-${member().userId}`}
                  label={t("overview.permissions.transferTo", {
                    name: member().name || member().userId,
                  })}
                  variant="quiet"
                  onPress={() => {
                    const failure = transferOwner(member().userId, transferRole());
                    transferMessage.set(failure ?? t("overview.permissions.transferred"));
                  }}
                />
              )}
            </Each>
          </View>

          <View class="h-px w-full bg-border" />
          <View class="gap-2">
            <Text class="text-sm font-medium text-foreground">{t("overview.permissions.addLocalTitle")}</Text>
            <Text class="text-xs text-muted-foreground">
              {t("overview.permissions.addLocalDetail")}
            </Text>
            <Input
              testID="member-name"
              value={memberName()}
              placeholder={t("overview.permissions.memberNamePlaceholder")}
              onChange={(event) => memberName.set(event.value)}
              class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
            />
            <View class="flex-row gap-2">
              <Button
                testID="member-role-editor"
                label={t("overview.role.editor")}
                variant={memberRole() === "editor" ? "primary" : "ghost"}
                onPress={() => memberRole.set("editor")}
              />
              <Button
                testID="member-role-viewer"
                label={t("overview.role.viewer")}
                variant={memberRole() === "viewer" ? "primary" : "ghost"}
                onPress={() => memberRole.set("viewer")}
              />
            </View>
            <Button
              testID="add-member"
              label={t("overview.permissions.addMember")}
              disabled={memberName().trim() === ""}
              onPress={() => {
                const message = addLocalMember(memberName(), memberRole());
                aclMessage.set(message ?? t("overview.permissions.memberAdded"));
                if (message === null) memberName.set("");
              }}
            />
            <Button
              testID="rotate-epoch"
              label={t("overview.permissions.rotateEpoch")}
              variant="ghost"
              onPress={() => {
                aclMessage.set(rotateEpoch() ?? t("overview.permissions.epochRotated"));
              }}
            />
          </View>
        </If>

        <If when={transferMessage() !== null}>
          <Text testID="transfer-message" class="text-xs text-muted-foreground">
            {transferMessage() ?? ""}
          </Text>
        </If>
        <If when={aclMessage() !== null}>
          <Text testID="acl-message" class="text-xs text-muted-foreground">
            {aclMessage() ?? ""}
          </Text>
        </If>
      </Card>
    </View>
  );
}
