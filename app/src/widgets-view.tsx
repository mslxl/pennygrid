// The widget gallery, reminder settings and shortcut entries. Everything on
// this screen is app-side and read-only: a preview opens the sealed snapshot,
// a reminder only opens a confirm page or finishes a local-only action, and a
// shortcut is the same `wealth://` link on every platform.

import { effect, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Button, Card, Chip, SectionLabel } from "./ui";
import { routeUrl } from "./links";
import {
  REMINDER_KINDS,
  disableReminders,
  enableReminders,
  evaluateReminders,
  notificationPermission,
  objectReminderEnabled,
  openReminderAction,
  reminderAction,
  reminderInbox,
  reminderSettings,
  reminderSettingsLoaded,
  reminderStatus,
  resolveReminderAction,
  sendTestNotification,
  setObjectReminder,
  toggleReminderType,
  updateReminderSettings,
} from "./reminders";
import { shown, today } from "./state";
import {
  WIDGETS,
  addWidget,
  daysBetween,
  hideAllWidgetAmounts,
  loadWidgetSnapshot,
  previewSnapshot,
  refreshWidgetSnapshot,
  removeWidget,
  updateWidget,
  visibleMoney,
  widgetConfigs,
  widgetConfigsLoaded,
  widgetDefinition,
  widgetRefreshStatus,
  widgetSnapshots,
  type WidgetConfig,
  type WidgetDefinition,
  type WidgetScope,
  type WidgetSnapshot,
} from "./widgets";

export const widgetsOpen = signal(false);

export function WidgetsCard() {
  return (
    <Card testID="widgets-card" class="gap-3">
      <View class="flex-row items-start justify-between gap-2">
        <View class="flex-1 gap-1">
          <SectionLabel>组件、提醒与快捷方式</SectionLabel>
          <Text class="text-xs text-muted-foreground">
            10 个只读组件、五类纯本地提醒和双端快捷入口。组件只读主 App 加密后的快照，不打开 Loro、不联网、不写账本。
          </Text>
        </View>
        <Button
          label={widgetsOpen() ? "收起" : "打开"}
          variant="ghost"
          testID="widgets-open"
          onPress={() => widgetsOpen.set(!widgetsOpen())}
        />
      </View>
      <If when={widgetsOpen()}>
        <WidgetsPanel />
      </If>
    </Card>
  );
}

function WidgetsPanel() {
  effect(() => {
    for (const config of widgetConfigs()) {
      if (widgetSnapshots()[config.bookId]) continue;
      void loadWidgetSnapshot(config.bookId);
    }
  });
  return (
    <View class="gap-4">
      <ReminderSettingsCard />
      <ShortcutCard />
      <SnapshotCard />
      <WidgetCatalog />
    </View>
  );
}

// ---------------------------------------------------------------- reminders

function ReminderSettingsCard() {
  const settings = () => reminderSettings();
  const permissionText = () =>
    notificationPermission() === "granted"
      ? "系统通知已授权"
      : notificationPermission() === "denied"
        ? "系统通知被拒绝"
        : notificationPermission() === "unavailable"
          ? "当前平台不能显示通知"
          : "尚未请求通知权限";
  const objects = () => {
    const book = shown();
    const rows: { key: string; label: string }[] = [];
    for (const plan of book.plans) {
      if (plan.loanMethod !== "") {
        rows.push({ key: `loan:${plan.id}`, label: `贷款 · ${plan.name}` });
      } else if (!plan.autoPost && plan.pausedOn === "") {
        rows.push({ key: `plan:${plan.id}`, label: `待确认 · ${plan.name}` });
      }
    }
    for (const card of book.creditCards) {
      rows.push({ key: `card:${card.accountId}`, label: `信用卡 · ${card.accountName}` });
    }
    for (const budget of book.budgets) {
      rows.push({ key: `budget:${budget.id}`, label: `预算 · ${budget.name}` });
    }
    return rows;
  };
  return (
    <View testID="reminder-settings" class="gap-3 rounded-(--radius) border border-border bg-muted/20 p-3">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-sm font-semibold text-foreground">提醒</Text>
        <Chip
          label={settings().enabled ? "已开启" : "已关闭"}
          selected={settings().enabled}
          testID="reminder-master"
          onPress={() => (settings().enabled ? disableReminders() : void enableReminders())}
        />
      </View>
      <Text class="text-xs text-muted-foreground">
        全部为本地通知；基于最后一次同步到本机的数据。nsh 运行时不能预约系统闹钟，所以 App 打开或回到前台时检查并显示到期提醒。
      </Text>
      <Text testID="reminder-status" class="text-xs text-muted-foreground">
        {`${permissionText()}${reminderStatus() ? ` · ${reminderStatus()}` : ""}`}
      </Text>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={REMINDER_KINDS} key={(kind) => kind.id}>
          {(kind) => (
            <Chip
              label={kind().label}
              selected={settings().types[kind().id]}
              testID={`reminder-type-${kind().id}`}
              onPress={() => toggleReminderType(kind().id)}
            />
          )}
        </Each>
      </View>
      <View class="flex-row flex-wrap items-center gap-2">
        <Text class="text-xs text-muted-foreground">每日记账时间</Text>
        <Input
          testID="reminder-daily-time"
          value={settings().dailyTime}
          placeholder="21:00"
          onChange={(event) => {
            const value = event.value;
            if (/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
              updateReminderSettings({ dailyTime: value });
            }
          }}
          class="w-20 rounded-(--radius) border border-input bg-background px-2 py-1 text-xs text-foreground"
        />
        <Chip
          label="显示金额"
          selected={settings().showAmounts}
          testID="reminder-show-amounts"
          onPress={() => updateReminderSettings({ showAmounts: !settings().showAmounts })}
        />
      </View>
      <View class="flex-row flex-wrap items-center gap-2">
        <Chip
          label="免打扰"
          selected={settings().quiet.enabled}
          testID="reminder-quiet"
          onPress={() =>
            updateReminderSettings({
              quiet: { ...settings().quiet, enabled: !settings().quiet.enabled },
            })
          }
        />
        <Input
          testID="reminder-quiet-start"
          value={settings().quiet.start}
          placeholder="22:00"
          onChange={(event) => {
            const value = event.value;
            if (/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
              updateReminderSettings({ quiet: { ...settings().quiet, start: value } });
            }
          }}
          class="w-16 rounded-(--radius) border border-input bg-background px-2 py-1 text-xs text-foreground"
        />
        <Text class="text-xs text-muted-foreground">到</Text>
        <Input
          testID="reminder-quiet-end"
          value={settings().quiet.end}
          placeholder="08:00"
          onChange={(event) => {
            const value = event.value;
            if (/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
              updateReminderSettings({ quiet: { ...settings().quiet, end: value } });
            }
          }}
          class="w-16 rounded-(--radius) border border-input bg-background px-2 py-1 text-xs text-foreground"
        />
      </View>
      <Text class="text-xs text-muted-foreground">
        落在免打扰内的提醒顺延到结束时间；默认 22:00–08:00，按设备设置，不同步。通知默认不带金额。
      </Text>
      <View class="flex-row flex-wrap gap-2">
        <Button label="立即检查" variant="ghost" testID="reminder-check" onPress={() => void evaluateReminders()} />
        <Button label="测试通知" variant="ghost" testID="reminder-test" onPress={() => void sendTestNotification()} />
        <Button
          label="显示金额风险"
          variant="quiet"
          testID="widget-hide-amounts"
          onPress={() => {
            hideAllWidgetAmounts();
            reminderStatus.set("已把现有组件全部设为隐藏金额");
          }}
        />
      </View>
      <If when={reminderInbox().length > 0} else={<Text testID="reminder-inbox-empty" class="text-xs text-muted-foreground">这次运行还没有提醒。</Text>}>
        <View testID="reminder-inbox" class="gap-2">
          <Each of={reminderInbox()} key={(reminder) => reminder.id}>
            {(reminder) => (
              <View
                role="button"
                testID={`reminder-item-${reminder().kind}`}
                onPress={() => reminderAction.set(reminder())}
                class="gap-0.5 rounded-(--radius) border border-border bg-card px-3 py-2 active:opacity-70"
              >
                <Text class="text-xs font-medium text-foreground">{reminder().title}</Text>
                <Text class="text-xs text-muted-foreground">{reminder().body}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={objects().length > 0}>
        <View class="gap-2">
          <Text class="text-xs text-muted-foreground">按对象开关</Text>
          <View class="flex-row flex-wrap gap-1.5">
            <Each of={objects()} key={(object) => object.key}>
              {(object) => (
                <Chip
                  label={object().label}
                  selected={objectReminderEnabled(object().key)}
                  testID={`reminder-object-${object().key}`}
                  onPress={() =>
                    setObjectReminder(object().key, !objectReminderEnabled(object().key))
                  }
                />
              )}
            </Each>
          </View>
        </View>
      </If>
      <If when={!reminderSettingsLoaded()}>
        <Text class="text-xs text-muted-foreground">正在读取本机提醒设置…</Text>
      </If>
    </View>
  );
}

export function ReminderActionSheet() {
  const reminder = () => reminderAction();
  return (
    <If when={reminder() !== null}>
      <View testID="reminder-action" class="gap-2 rounded-(--radius) border border-primary bg-card p-3">
        <Text class="text-sm font-semibold text-foreground">通知动作 · {reminder()?.title ?? ""}</Text>
        <Text class="text-xs text-muted-foreground">{reminder()?.body ?? ""}</Text>
        <Text class="text-xs text-muted-foreground">
          写入账本的动作会打开确认页，不会从通知直接写入。
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <Button label="打开确认页" testID="reminder-action-open" onPress={openReminderAction} />
          <If when={reminder()?.localAction === "daily-skip"}>
            <Button
              label="今天跳过"
              variant="ghost"
              testID="reminder-action-skip"
              onPress={() => resolveReminderAction("skip")}
            />
          </If>
          <If when={reminder()?.localAction === "budget-mute"}>
            <Button
              label="本周期不再提醒"
              variant="ghost"
              testID="reminder-action-mute"
              onPress={() => resolveReminderAction("mute")}
            />
          </If>
          <Button
            label="稍后"
            variant="quiet"
            testID="reminder-action-snooze"
            onPress={() => resolveReminderAction("snooze")}
          />
        </View>
      </View>
    </If>
  );
}

// ---------------------------------------------------------------- shortcuts

function ShortcutCard() {
  return (
    <View testID="shortcut-card" class="gap-2 rounded-(--radius) border border-border bg-muted/20 p-3">
      <Text class="text-sm font-semibold text-foreground">快捷入口</Text>
      <Text class="text-xs text-muted-foreground">
        Android 长按图标有「记一笔 / 截图记账 / 搜索」静态快捷方式，快捷设置磁贴与图片分享目标也走同一组链接；iOS 用 App Intents / 快捷指令。所有入口都只打开确认页，不会静默抓屏或入账。
      </Text>
      <View class="flex-row flex-wrap gap-2">
        <Button label="记一笔" variant="ghost" testID="link-add" onPress={() => routeUrl("wealth://add")} />
        <Button label="截图记账" variant="ghost" testID="link-screenshot" onPress={() => routeUrl("wealth://screenshot")} />
        <Button label="搜索" variant="ghost" testID="link-search" onPress={() => routeUrl("wealth://search")} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- snapshots

function SnapshotCard() {
  const status = () => widgetRefreshStatus();
  const statusText = () => {
    const current = status();
    if (!current) return "尚未刷新；组件会显示占位。";
    if (current.error) return `刷新失败：${current.error}`;
    return `${current.bookId} · ${new Date(current.generatedAt).toLocaleString("zh-CN")} · ${current.bytes} 字节密文`;
  };
  return (
    <View testID="snapshot-card" class="gap-2 rounded-(--radius) border border-border bg-muted/20 p-3">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-sm font-semibold text-foreground">加密快照</Text>
        <Button
          label="刷新快照"
          variant="ghost"
          testID="snapshot-refresh"
          onPress={() => void refreshWidgetSnapshot()}
        />
      </View>
      <Text testID="snapshot-status" class="text-xs text-muted-foreground">
        {statusText()}
      </Text>
      <Text class="text-xs text-muted-foreground">
        快照按账本一份，用 AES-256-GCM 加密后写入本机 Storage。密钥只在本机；预览只解密快照，不读取账本或网络。nsh 0.7.2 没有 Keychain/Keystore 接口，密钥与本机数据同目录，ticket 59 会把它移入系统密钥库。
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- gallery

function WidgetCatalog() {
  return (
    <View testID="widget-gallery" class="gap-3">
      <Text class="text-sm font-semibold text-foreground">10 个只读组件</Text>
      <If when={!widgetConfigsLoaded()}>
        <Text class="text-xs text-muted-foreground">正在读取本机组件…</Text>
      </If>
      <Each of={WIDGETS} key={(widget) => widget.id}>
        {(widget) => <WidgetSection definition={widget()} />}
      </Each>
    </View>
  );
}

function WidgetSection(props: { definition: WidgetDefinition }) {
  const slug = () => props.definition.id.replace("widget.", "");
  const instances = () => widgetConfigs().filter((config) => config.widgetId === props.definition.id);
  return (
    <View testID={`widget-section-${slug()}`} class="gap-2 rounded-(--radius) border border-border p-3">
      <View class="flex-row items-start justify-between gap-2">
        <View class="flex-1 gap-0.5">
          <Text class="text-sm font-medium text-foreground">{props.definition.name}</Text>
          <Text class="text-xs text-muted-foreground">{`${props.definition.note} · ${props.definition.sizes}`}</Text>
        </View>
        <Button
          label="添加"
          variant="ghost"
          testID={`widget-add-${slug()}`}
          onPress={() => {
            addWidget(props.definition.id);
            void loadWidgetSnapshot(shown().bookId);
          }}
        />
      </View>
      <If when={instances().length === 0}>
        <Text class="text-xs text-muted-foreground">还没有实例；每个实例绑定一个账本。</Text>
      </If>
      <Each of={instances()} key={(config) => config.instanceId}>
        {(config) => <WidgetInstance config={config()} definition={props.definition} />}
      </Each>
    </View>
  );
}

function WidgetInstance(props: { config: WidgetConfig; definition: WidgetDefinition }) {
  const snapshot = () => previewSnapshot(props.config);
  const label = () =>
    snapshot()?.bookName ?? (props.config.bookId === shown().bookId ? shown().bookName : props.config.bookId);
  return (
    <View testID={`widget-instance-${props.config.instanceId}`} class="gap-2 rounded-(--radius) bg-muted/30 p-2.5">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Text class="text-xs text-muted-foreground">{`账本 · ${label()}`}</Text>
        <View class="flex-row flex-wrap gap-1.5">
          <Chip
            label="显示金额"
            selected={props.config.showAmounts}
            testID={`widget-amount-${props.config.instanceId}`}
            onPress={() =>
              updateWidget(props.config.instanceId, { showAmounts: !props.config.showAmounts })
            }
          />
          <If when={props.definition.lockScreen}>
            <Chip
              label="锁屏形态"
              selected={props.config.lockScreen}
              testID={`widget-lock-${props.config.instanceId}`}
              onPress={() =>
                updateWidget(props.config.instanceId, { lockScreen: !props.config.lockScreen })
              }
            />
            <If when={props.config.lockScreen}>
              <Chip
                label="锁屏显示金额"
                selected={props.config.lockScreenAmounts}
                testID={`widget-lock-amounts-${props.config.instanceId}`}
                onPress={() =>
                  updateWidget(props.config.instanceId, {
                    lockScreenAmounts: !props.config.lockScreenAmounts,
                  })
                }
              />
            </If>
          </If>
          <Button
            label="删除"
            variant="quiet"
            testID={`widget-remove-${props.config.instanceId}`}
            onPress={() => removeWidget(props.config.instanceId)}
          />
        </View>
      </View>
      <If when={props.config.lockScreen && !props.config.lockScreenAmounts}>
        <Text class="text-xs text-muted-foreground">锁屏默认隐藏金额，只显示百分比、天数或趋势。</Text>
      </If>
      <WidgetScopePicker config={props.config} definition={props.definition} snapshot={snapshot()} />
      <WidgetPreview config={props.config} snapshot={snapshot()} />
    </View>
  );
}

function WidgetScopePicker(props: {
  config: WidgetConfig;
  definition: WidgetDefinition;
  snapshot: WidgetSnapshot | null;
}) {
  const choices = (): { key: WidgetScopeKeyLike; id: string; label: string }[] => {
    const data = props.snapshot;
    if (!data) return [];
    switch (props.definition.id) {
      case "widget.budget":
        return data.budgets.map((budget) => ({ key: "budgetId", id: budget.id, label: budget.name }));
      case "widget.card":
        return data.cards.map((card) => ({ key: "cardAccountId", id: card.accountId, label: card.name }));
      case "widget.invest":
        return data.portfolios.map((portfolio) => ({
          key: "portfolioId",
          id: portfolio.accountId,
          label: portfolio.name,
        }));
      case "widget.goal":
        return data.goals.map((goal) => ({ key: "goalId", id: goal.id, label: goal.name }));
      case "widget.recent":
        return [7, 15, 30].map((days) => ({ key: "days" as const, id: String(days), label: `${days} 天` }));
      case "widget.heatmap":
        return [3, 6, 12].map((months) => ({
          key: "months" as const,
          id: String(months),
          label: `${months} 月`,
        }));
      default:
        return [];
    }
  };
  const selected = (choice: { key: WidgetScopeKeyLike; id: string }) => {
    const scope = props.config.scope;
    switch (choice.key) {
      case "budgetId":
        return scope.budgetId === choice.id;
      case "cardAccountId":
        return scope.cardAccountId === choice.id;
      case "portfolioId":
        return scope.portfolioId === choice.id;
      case "goalId":
        return scope.goalId === choice.id;
      case "days":
        return (scope.days ?? (props.definition.defaults.days ?? 7)) === Number(choice.id);
      case "months":
        return (scope.months ?? (props.definition.defaults.months ?? 6)) === Number(choice.id);
    }
  };
  const pick = (choice: { key: WidgetScopeKeyLike; id: string }) => {
    let scope: WidgetScope = {};
    switch (choice.key) {
      case "days":
        scope = { days: Number(choice.id) };
        break;
      case "months":
        scope = { months: Number(choice.id) };
        break;
      case "budgetId":
        scope = { budgetId: choice.id };
        break;
      case "cardAccountId":
        scope = { cardAccountId: choice.id };
        break;
      case "portfolioId":
        scope = { portfolioId: choice.id };
        break;
      case "goalId":
        scope = { goalId: choice.id };
        break;
    }
    updateWidget(props.config.instanceId, { scope });
  };
  const list = choices();
  if (list.length === 0) return null;
  return (
    <View class="flex-row flex-wrap gap-1.5">
      <Each of={list} key={(choice) => `${choice.key}:${choice.id}`}>
        {(choice) => (
          <Chip
            label={choice().label}
            selected={selected(choice())}
            testID={`widget-scope-${props.config.instanceId}-${choice().key}-${choice().id}`}
            onPress={() => pick(choice())}
          />
        )}
      </Each>
    </View>
  );
}

type WidgetScopeKeyLike = "budgetId" | "cardAccountId" | "portfolioId" | "goalId" | "days" | "months";

// ---------------------------------------------------------------- previews

function WidgetPreview(props: { config: WidgetConfig; snapshot: WidgetSnapshot | null }) {
  const data = () => props.snapshot;
  const show = () => props.config.showAmounts && (!props.config.lockScreen || props.config.lockScreenAmounts);
  return (
    <View testID={`widget-preview-${props.config.instanceId}`} class="gap-1.5 rounded-(--radius) border border-border bg-card p-3">
      <Text class="text-xs font-medium text-foreground">{widgetDefinition(props.config.widgetId).name}</Text>
      <If when={data() === null} else={<PreviewBody config={props.config} snapshot={data()} />}>
        <Text testID={`widget-missing-${props.config.instanceId}`} class="text-xs text-muted-foreground">
          还没有这个账本的加密快照；点「刷新快照」。
        </Text>
      </If>
      <If when={data() !== null && !show()}>
        <Text class="text-xs text-muted-foreground">金额已隐藏</Text>
      </If>
    </View>
  );
}

function PreviewBody(props: { config: WidgetConfig; snapshot: WidgetSnapshot | null }) {
  const data = props.snapshot;
  if (!data) return null;
  const scope = props.config.scope;
  const moneyOr = (minor: number, scale: number, currency: string, fallback: string) =>
    visibleMoney({ minor, scale, currency }, props.config) ?? fallback;
  switch (props.config.widgetId) {
    case "widget.networth": {
      const nw = data.netWorth;
      const change =
        nw.monthDeltaPct === null ? "—" : `${(nw.monthDeltaPct * 100).toFixed(1)}%`;
      return (
        <View class="gap-1">
          <Text class="text-lg font-semibold text-foreground">
            {visibleMoney({ minor: nw.totalMinor, scale: nw.scale, currency: nw.currency }, props.config) ?? "••••"}
          </Text>
          <Text class="text-xs text-muted-foreground">{`本月 ${change} · 近 90 日`}</Text>
          <Sparkline values={nw.sparkline.slice(-30)} />
        </View>
      );
    }
    case "widget.daily": {
      const todayData = data.today;
      return (
        <View class="gap-1">
          <Text class="text-sm text-foreground">
            {`今日支出 ${moneyOr(todayData.expenseMinor, todayData.scale, todayData.currency, "已记")}`}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {`本月支出 ${moneyOr(data.month.expenseMinor, data.month.scale, data.month.currency, "已记")} · 收入 ${moneyOr(data.month.incomeMinor, data.month.scale, data.month.currency, "已记")}`}
          </Text>
        </View>
      );
    }
    case "widget.month": {
      return (
        <View class="gap-1">
          <Text class="text-sm text-foreground">
            {`${data.month.key} · 结余 ${moneyOr(data.month.balanceMinor, data.month.scale, data.month.currency, "已记")}`}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {`收入 ${moneyOr(data.month.incomeMinor, data.month.scale, data.month.currency, "—")} · 支出 ${moneyOr(data.month.expenseMinor, data.month.scale, data.month.currency, "—")}`}
          </Text>
        </View>
      );
    }
    case "widget.budget": {
      const budget = data.budgets.find((entry) => entry.id === scope.budgetId) ?? data.budgets[0];
      if (!budget) return <Text class="text-xs text-muted-foreground">还没有预算。</Text>;
      const days = Math.max(0, daysBetween(today(), budget.periodEnd));
      return (
        <View class="gap-1">
          <Text class="text-sm text-foreground">{`${budget.name} · 已用 ${budget.usedPercent}%`}</Text>
          <Progress percent={budget.usedPercent} />
          <Text class="text-xs text-muted-foreground">
            {`${moneyOr(budget.actualMinor, budget.scale, budget.currency, "已用")} / ${moneyOr(budget.budgetMinor, budget.scale, budget.currency, "—")} · 剩 ${days} 天`}
          </Text>
        </View>
      );
    }
    case "widget.heatmap": {
      const months = scope.months ?? 6;
      const days = data.heatmap.slice(-(months * 31));
      return <Heatmap days={days} />;
    }
    case "widget.recent": {
      const days = scope.days ?? 7;
      const rows = data.recentDays.slice(-days);
      const total = rows.reduce((sum, row) => sum + row.expenseMinor, 0);
      return (
        <View class="gap-1">
          <Bars values={rows.map((row) => row.expenseMinor)} />
          <Text class="text-xs text-muted-foreground">
            {`近 ${days} 天 · ${moneyOr(total, data.month.scale, data.month.currency, "已记")}`}
          </Text>
        </View>
      );
    }
    case "widget.monthbars": {
      return (
        <View class="gap-1">
          <Bars values={data.monthDaily.map((row) => row.expenseMinor)} />
          <Text class="text-xs text-muted-foreground">{`${data.month.key} · 每日支出`}</Text>
        </View>
      );
    }
    case "widget.card": {
      const card = data.cards.find((entry) => entry.accountId === scope.cardAccountId) ?? data.cards[0];
      if (!card) return <Text class="text-xs text-muted-foreground">还没有信用卡账单。</Text>;
      const days = daysBetween(today(), card.dueOn);
      return (
        <View class="gap-0.5">
          <Text class="text-sm text-foreground">{`${card.name} · ${days >= 0 ? `还有 ${days} 天` : "已到期"}`}</Text>
          <Text class="text-xs text-muted-foreground">
            {`${card.status} · ${moneyOr(card.remainingMinor, card.scale, card.currency, "金额已隐藏")} · 免息至 ${card.graceUntil}`}
          </Text>
        </View>
      );
    }
    case "widget.invest": {
      const portfolio = data.portfolios.find((entry) => entry.accountId === scope.portfolioId) ?? data.portfolios[0];
      if (!portfolio) return <Text class="text-xs text-muted-foreground">还没有投资账户。</Text>;
      return (
        <View class="gap-0.5">
          <Text class="text-sm text-foreground">
            {`${portfolio.name} · ${moneyOr(portfolio.marketValueMinor, portfolio.scale, portfolio.currency, "金额已隐藏")}`}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {`未实现 ${moneyOr(portfolio.unrealizedMinor, portfolio.scale, portfolio.currency, "—")} · ${portfolio.top.map((holding) => holding.ticker).join(" / ") || "无持仓"}`}
          </Text>
          <Text class="text-xs text-muted-foreground">{`价格截至 ${data.priceAsOf || "—"}`}</Text>
        </View>
      );
    }
    case "widget.goal": {
      const goal = data.goals.find((entry) => entry.id === scope.goalId) ?? data.goals[0];
      if (!goal) return <Text class="text-xs text-muted-foreground">还没有目标。</Text>;
      return (
        <View class="gap-1">
          <Text class="text-sm text-foreground">{`${goal.name} · ${goal.progressPercent}%`}</Text>
          <Progress percent={goal.progressPercent} />
          <Text class="text-xs text-muted-foreground">
            {`${moneyOr(goal.currentMinor, goal.scale, goal.currency, "已存")} / ${moneyOr(goal.targetMinor, goal.scale, goal.currency, "—")} · ${goal.monthsLeft} 个月`}
          </Text>
        </View>
      );
    }
  }
}

function Sparkline(props: { values: number[] }) {
  return <Bars values={props.values} compact />;
}

function Bars(props: { values: number[]; compact?: boolean }) {
  const max = () => Math.max(1, ...props.values.map((value) => Math.abs(value)));
  return (
    <View class="h-10 flex-row items-end gap-0.5">
      <Each of={props.values} key="index">
        {(value) => (
          <View
            class="flex-1 rounded-sm bg-primary"
            style={{
              height: `${Math.max(props.compact ? 2 : 3, (Math.abs(value()) / max()) * 100)}%`,
              opacity: props.compact ? 0.7 : 0.9,
            }}
          />
        )}
      </Each>
    </View>
  );
}

function Heatmap(props: { days: { day: string; expenseMinor: number }[] }) {
  const max = () => Math.max(1, ...props.days.map((day) => day.expenseMinor));
  return (
    <View class="flex-row flex-wrap gap-0.5">
      <Each of={props.days} key={(day) => day.day}>
        {(day) => (
          <View
            class="h-2.5 w-2.5 rounded-sm bg-primary"
            style={{ opacity: day().expenseMinor > 0 ? 0.25 + (day().expenseMinor / max()) * 0.75 : 0.08 }}
          />
        )}
      </Each>
    </View>
  );
}

function Progress(props: { percent: number }) {
  return (
    <View class="h-1.5 overflow-hidden rounded-full bg-muted">
      <View
        class="h-full rounded-full"
        classList={{ "bg-down": props.percent >= 100, "bg-primary": props.percent < 100 }}
        style={{ width: `${Math.min(100, Math.max(0, props.percent))}%` }}
      />
    </View>
  );
}
