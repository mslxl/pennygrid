// The data health card: one read-only pass over the active book. It surfaces
// dangling references, unbalanced postings, missing rates and prices, and ACL
// states that prevent signing, and gives each issue a concrete repair.

import { signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import type { HealthIssue, HealthReport } from "wealth-native";
import { errorText, lt } from "../i18n/runtime";
import { runDataHealth } from "../data/state";
import { Button, Card } from "../ui/ui";

const CATEGORY_LABELS: Record<string, string> = {
  reference: "health.category.reference",
  balance: "health.category.balance",
  fx: "health.category.fx",
  price: "health.category.price",
  acl: "health.category.acl",
};

const CATEGORY_ORDER = ["reference", "balance", "fx", "price", "acl"];

const report = signal<HealthReport | null>(null);
const message = signal<string | null>(null);
const running = signal(false);

function run() {
  running.set(true);
  try {
    report.set(runDataHealth());
    message.set(null);
  } catch (reason) {
    report.set(null);
    message.set(errorText(reason));
  } finally {
    running.set(false);
  }
}

function IssueRow(props: { issue: HealthIssue }) {
  const issue = props.issue;
  return (
    <View
      testID={`health-issue-${issue.id}`}
      class="gap-1 border-t border-border px-4 py-3"
    >
      <View class="flex-row items-center justify-between gap-2">
        <Text class="flex-1 text-sm font-medium text-foreground">{lt(issue.title)}</Text>
        <Text
          class="text-xs font-medium"
          classList={{
            "text-down": issue.severity === "error",
            "text-muted-foreground": issue.severity !== "error",
          }}
        >
          {t(issue.severity === "error" ? "health.severity.error" : "health.severity.warning")}
        </Text>
      </View>
      <Text class="text-xs text-muted-foreground">{lt(issue.detail)}</Text>
      <Text class="text-xs text-foreground">
        {t("health.issue.suggestion", { suggestion: lt(issue.suggestion) })}
      </Text>
    </View>
  );
}

function CategoryGroup(props: { category: string; issues: HealthIssue[] }) {
  return (
    <View class="gap-2">
      <Text class="px-4 text-xs font-medium tracking-wider text-muted-foreground">
        {t(CATEGORY_LABELS[props.category] ?? props.category)}
      </Text>
      <View class="rounded-(--radius) border border-border bg-background">
        <Each of={props.issues} key={(issue) => issue.id}>
          {(issue) => <IssueRow issue={issue()} />}
        </Each>
      </View>
    </View>
  );
}

export function HealthCard() {
  const groups = () => {
    const current = report();
    if (!current) return [];
    return CATEGORY_ORDER.map((category) => ({
      category,
      issues: current.issues.filter((issue) => issue.category === category),
    })).filter((group) => group.issues.length > 0);
  };

  return (
    <Card testID="health-card" class="gap-4">
      <View class="gap-1">
        <Text class="text-base font-semibold text-foreground">{t("health.title")}</Text>
        <Text class="text-sm text-muted-foreground">{t("health.description")}</Text>
      </View>
      <Button
        label={running() ? t("health.run.running") : t("health.run.idle")}
        testID="health-run"
        disabled={running()}
        onPress={run}
      />
      <If when={message() !== null}>
        <Text testID="health-message" class="text-xs text-down">
          {message() ?? ""}
        </Text>
      </If>
      <If when={report() !== null}>
        <View class="gap-3">
          <View class="flex-row items-center justify-between">
            <Text testID="health-summary" class="text-sm font-medium text-foreground">
              {report()?.healthy
                ? t("health.summary.healthy")
                : t("health.summary.counts", {
                    errors: report()?.errors ?? 0,
                    warnings: report()?.warnings ?? 0,
                  })}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {t("health.summary.checkedAt", { date: report()?.checkedAt ?? "" })}
            </Text>
          </View>
          <If when={(report()?.issues.length ?? 0) === 0}>
            <Text class="text-xs text-muted-foreground">{t("health.empty")}</Text>
          </If>
          <Each of={groups()} key={(group) => group.category}>
            {(group) => (
              <CategoryGroup category={group().category} issues={group().issues} />
            )}
          </Each>
        </View>
      </If>
    </Card>
  );
}
