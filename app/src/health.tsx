// The data health card: one read-only pass over the active book. It surfaces
// dangling references, unbalanced postings, missing rates and prices, and ACL
// states that prevent signing, and gives each issue a concrete repair.

import { signal, Text, View } from "nsh";
import type { HealthIssue, HealthReport } from "wealth-native";
import { runDataHealth } from "./state";
import { Button, Card } from "./ui";

const CATEGORY_LABELS: Record<string, string> = {
  reference: "引用",
  balance: "平衡",
  fx: "汇率",
  price: "价格",
  acl: "权限",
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
    message.set(String(reason).replace(/^Error: /, ""));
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
        <Text class="flex-1 text-sm font-medium text-foreground">{issue.title}</Text>
        <Text
          class="text-xs font-medium"
          classList={{
            "text-down": issue.severity === "error",
            "text-muted-foreground": issue.severity !== "error",
          }}
        >
          {issue.severity === "error" ? "错误" : "提醒"}
        </Text>
      </View>
      <Text class="text-xs text-muted-foreground">{issue.detail}</Text>
      <Text class="text-xs text-foreground">{`建议：${issue.suggestion}`}</Text>
    </View>
  );
}

function CategoryGroup(props: { category: string; issues: HealthIssue[] }) {
  return (
    <View class="gap-2">
      <Text class="px-4 text-xs font-medium tracking-wider text-muted-foreground">
        {CATEGORY_LABELS[props.category] ?? props.category}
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
        <Text class="text-base font-semibold text-foreground">数据健康</Text>
        <Text class="text-sm text-muted-foreground">
          检查引用、借贷平衡、汇率、价格和权限；只读取，不改动账本。
        </Text>
      </View>
      <Button
        label={running() ? "检查中…" : "运行检查"}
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
                ? "未发现问题"
                : `${report()?.errors ?? 0} 个错误 · ${report()?.warnings ?? 0} 个提醒`}
            </Text>
            <Text class="text-xs text-muted-foreground">{`检查于 ${report()?.checkedAt ?? ""}`}</Text>
          </View>
          <If when={(report()?.issues.length ?? 0) === 0}>
            <Text class="text-xs text-muted-foreground">
              引用、分录平衡、汇率、价格和权限都通过检查。
            </Text>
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
