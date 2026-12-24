// The audit trail of a book's access list.

import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import { lt } from "../i18n/runtime";
import { shown } from "../data/state";
import { Card } from "../ui/ui";

const AUDIT_ACTION_LABELS: Record<string, string> = {
  member_added: "overview.audit.action.memberAdded",
  member_role_changed: "overview.audit.action.memberRoleChanged",
  member_revoked: "overview.audit.action.memberRevoked",
  device_added: "overview.audit.action.deviceAdded",
  device_revoked: "overview.audit.action.deviceRevoked",
  invite_created: "overview.audit.action.inviteCreated",
  invite_revoked: "overview.audit.action.inviteRevoked",
  epoch_rotated: "overview.audit.action.epochRotated",
};

function auditActionLabel(action: string): string {
  const key = AUDIT_ACTION_LABELS[action];
  return key ? t(key) : action;
}

export function AuditCard() {
  return (
    <View testID="audit-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("overview.audit.title")}</Text>
        </View>
        <If when={shown().audit.length === 0}>
          <Text class="text-xs text-muted-foreground">{t("overview.audit.empty")}</Text>
        </If>
        <Each
          of={shown().audit.slice(0, 20)}
          key={(entry) => `${entry.rev}-${entry.action}-${entry.target}-${entry.actorDeviceId}`}
        >
          {(entry) => (
            <View class="gap-0.5">
              <Text testID={`audit-${entry().rev}-${entry().action}`} class="text-xs text-foreground">
                {t("overview.audit.entry", {
                  rev: entry().rev,
                  action: auditActionLabel(entry().action),
                })}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {`${entry().actorName || entry().actorUserId || t("overview.audit.system")}${
                  entry().target ? ` → ${entry().target}` : ""
                }${entry().detail ? ` · ${lt(entry().detail)}` : ""} · ${entry().at}`}
              </Text>
            </View>
          )}
        </Each>
      </Card>
    </View>
  );
}
