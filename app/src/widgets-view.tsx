// The widget gallery, reminder settings and shortcut entries. Everything on
// this screen is app-side and read-only: a preview opens the sealed snapshot,
// a reminder only opens a confirm page or finishes a local-only action, and a
// shortcut is the same `wealth://` link on every platform.

import { effect, locale, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { lt } from "./i18n-runtime";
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
          <SectionLabel>{t("widgets.card.title")}</SectionLabel>
          <Text class="text-xs text-muted-foreground">
            {t("widgets.card.detail")}
          </Text>
        </View>
        <Button
          label={widgetsOpen() ? t("widgets.card.collapse") : t("widgets.card.open")}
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
      ? t("widgets.reminder.permission.granted")
      : notificationPermission() === "denied"
        ? t("widgets.reminder.permission.denied")
        : notificationPermission() === "unavailable"
          ? t("widgets.reminder.permission.unavailable")
          : t("widgets.reminder.permission.unknown");
  const statusText = () => {
    const detail = reminderStatus();
    return detail
      ? t("widgets.reminder.statusDetail", { permission: permissionText(), detail })
      : permissionText();
  };
  const objects = () => {
    const book = shown();
    const rows: { key: string; label: string }[] = [];
    for (const plan of book.plans) {
      if (plan.loanMethod !== "") {
        rows.push({ key: `loan:${plan.id}`, label: t("widgets.reminder.object.loan", { name: plan.name }) });
      } else if (!plan.autoPost && plan.pausedOn === "") {
        rows.push({ key: `plan:${plan.id}`, label: t("widgets.reminder.object.plan", { name: plan.name }) });
      }
    }
    for (const card of book.creditCards) {
      rows.push({ key: `card:${card.accountId}`, label: t("widgets.reminder.object.card", { name: card.accountName }) });
    }
    for (const budget of book.budgets) {
      rows.push({ key: `budget:${budget.id}`, label: t("widgets.reminder.object.budget", { name: budget.name }) });
    }
    return rows;
  };
  return (
    <View testID="reminder-settings" class="gap-3 rounded-(--radius) border border-border bg-muted/20 p-3">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-sm font-semibold text-foreground">{t("widgets.reminder.title")}</Text>
        <Chip
          label={settings().enabled ? t("widgets.reminder.enabled") : t("widgets.reminder.disabled")}
          selected={settings().enabled}
          testID="reminder-master"
          onPress={() => (settings().enabled ? disableReminders() : void enableReminders())}
        />
      </View>
      <Text class="text-xs text-muted-foreground">
        {t("widgets.reminder.detail")}
      </Text>
      <Text testID="reminder-status" class="text-xs text-muted-foreground">
        {statusText()}
      </Text>
      <View class="flex-row flex-wrap gap-1.5">
        <Each of={REMINDER_KINDS} key={(kind) => kind.id}>
          {(kind) => (
            <Chip
              label={t(`widgets.reminder.kind.${kind().id}`)}
              selected={settings().types[kind().id]}
              testID={`reminder-type-${kind().id}`}
              onPress={() => toggleReminderType(kind().id)}
            />
          )}
        </Each>
      </View>
      <View class="flex-row flex-wrap items-center gap-2">
        <Text class="text-xs text-muted-foreground">{t("widgets.reminder.dailyTime")}</Text>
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
          label={t("widgets.reminder.showAmounts")}
          selected={settings().showAmounts}
          testID="reminder-show-amounts"
          onPress={() => updateReminderSettings({ showAmounts: !settings().showAmounts })}
        />
      </View>
      <View class="flex-row flex-wrap items-center gap-2">
        <Chip
          label={t("widgets.reminder.quiet.label")}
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
        <Text class="text-xs text-muted-foreground">{t("widgets.reminder.quiet.until")}</Text>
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
        {t("widgets.reminder.quiet.detail")}
      </Text>
      <View class="flex-row flex-wrap gap-2">
        <Button label={t("widgets.reminder.action.check")} variant="ghost" testID="reminder-check" onPress={() => void evaluateReminders()} />
        <Button label={t("widgets.reminder.action.test")} variant="ghost" testID="reminder-test" onPress={() => void sendTestNotification()} />
        <Button
          label={t("widgets.reminder.action.hideAmounts")}
          variant="quiet"
          testID="widget-hide-amounts"
          onPress={() => {
            hideAllWidgetAmounts();
            reminderStatus.set(t("widgets.reminder.action.hiddenAll"));
          }}
        />
      </View>
      <If when={reminderInbox().length > 0} else={<Text testID="reminder-inbox-empty" class="text-xs text-muted-foreground">{t("widgets.reminder.inboxEmpty")}</Text>}>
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
          <Text class="text-xs text-muted-foreground">{t("widgets.reminder.perObject")}</Text>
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
        <Text class="text-xs text-muted-foreground">{t("widgets.reminder.loading")}</Text>
      </If>
    </View>
  );
}

export function ReminderActionSheet() {
  const reminder = () => reminderAction();
  return (
    <If when={reminder() !== null}>
      <View testID="reminder-action" class="gap-2 rounded-(--radius) border border-primary bg-card p-3">
        <Text class="text-sm font-semibold text-foreground">
          {t("widgets.reminder.sheet.heading", { title: reminder()?.title ?? "" })}
        </Text>
        <Text class="text-xs text-muted-foreground">{reminder()?.body ?? ""}</Text>
        <Text class="text-xs text-muted-foreground">
          {t("widgets.reminder.sheet.detail")}
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <Button label={t("widgets.reminder.sheet.open")} testID="reminder-action-open" onPress={openReminderAction} />
          <If when={reminder()?.localAction === "daily-skip"}>
            <Button
              label={t("widgets.reminder.sheet.skip")}
              variant="ghost"
              testID="reminder-action-skip"
              onPress={() => resolveReminderAction("skip")}
            />
          </If>
          <If when={reminder()?.localAction === "budget-mute"}>
            <Button
              label={t("widgets.reminder.sheet.mute")}
              variant="ghost"
              testID="reminder-action-mute"
              onPress={() => resolveReminderAction("mute")}
            />
          </If>
          <Button
            label={t("widgets.reminder.sheet.snooze")}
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
      <Text class="text-sm font-semibold text-foreground">{t("widgets.shortcut.title")}</Text>
      <Text class="text-xs text-muted-foreground">
        {t("widgets.shortcut.detail")}
      </Text>
      <View class="flex-row flex-wrap gap-2">
        <Button label={t("widgets.shortcut.add")} variant="ghost" testID="link-add" onPress={() => routeUrl("wealth://add")} />
        <Button label={t("widgets.shortcut.screenshot")} variant="ghost" testID="link-screenshot" onPress={() => routeUrl("wealth://screenshot")} />
        <Button label={t("widgets.shortcut.search")} variant="ghost" testID="link-search" onPress={() => routeUrl("wealth://search")} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- snapshots

function SnapshotCard() {
  const status = () => widgetRefreshStatus();
  const statusText = () => {
    const current = status();
    if (!current) return t("widgets.snapshot.empty");
    if (current.error) return t("widgets.snapshot.error", { error: current.error });
    return t("widgets.snapshot.status", {
      book: current.bookId,
      time: new Date(current.generatedAt).toLocaleString(locale()),
      bytes: current.bytes,
    });
  };
  return (
    <View testID="snapshot-card" class="gap-2 rounded-(--radius) border border-border bg-muted/20 p-3">
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-sm font-semibold text-foreground">{t("widgets.snapshot.title")}</Text>
        <Button
          label={t("widgets.snapshot.refresh")}
          variant="ghost"
          testID="snapshot-refresh"
          onPress={() => void refreshWidgetSnapshot()}
        />
      </View>
      <Text testID="snapshot-status" class="text-xs text-muted-foreground">
        {statusText()}
      </Text>
      <Text class="text-xs text-muted-foreground">
        {t("widgets.snapshot.detail")}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- gallery

function WidgetCatalog() {
  return (
    <View testID="widget-gallery" class="gap-3">
      <Text class="text-sm font-semibold text-foreground">{t("widgets.catalog.title")}</Text>
      <If when={!widgetConfigsLoaded()}>
        <Text class="text-xs text-muted-foreground">{t("widgets.catalog.loading")}</Text>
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
          <Text class="text-xs text-muted-foreground">
            {t("widgets.section.meta", { note: props.definition.note, sizes: props.definition.sizes })}
          </Text>
        </View>
        <Button
          label={t("widgets.section.add")}
          variant="ghost"
          testID={`widget-add-${slug()}`}
          onPress={() => {
            addWidget(props.definition.id);
            void loadWidgetSnapshot(shown().bookId);
          }}
        />
      </View>
      <If when={instances().length === 0}>
        <Text class="text-xs text-muted-foreground">{t("widgets.section.empty")}</Text>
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
        <Text class="text-xs text-muted-foreground">
          {t("widgets.instance.book", { name: label() })}
        </Text>
        <View class="flex-row flex-wrap gap-1.5">
          <Chip
            label={t("widgets.instance.showAmounts")}
            selected={props.config.showAmounts}
            testID={`widget-amount-${props.config.instanceId}`}
            onPress={() =>
              updateWidget(props.config.instanceId, { showAmounts: !props.config.showAmounts })
            }
          />
          <If when={props.definition.lockScreen}>
            <Chip
              label={t("widgets.instance.lockScreen")}
              selected={props.config.lockScreen}
              testID={`widget-lock-${props.config.instanceId}`}
              onPress={() =>
                updateWidget(props.config.instanceId, { lockScreen: !props.config.lockScreen })
              }
            />
            <If when={props.config.lockScreen}>
              <Chip
                label={t("widgets.instance.lockScreenAmounts")}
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
            label={t("widgets.instance.remove")}
            variant="quiet"
            testID={`widget-remove-${props.config.instanceId}`}
            onPress={() => removeWidget(props.config.instanceId)}
          />
        </View>
      </View>
      <If when={props.config.lockScreen && !props.config.lockScreenAmounts}>
        <Text class="text-xs text-muted-foreground">{t("widgets.instance.lockHidden")}</Text>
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
        return [7, 15, 30].map((days) => ({ key: "days" as const, id: String(days), label: t("widgets.scope.days", { count: days }) }));
      case "widget.heatmap":
        return [3, 6, 12].map((months) => ({
          key: "months" as const,
          id: String(months),
          label: t("widgets.scope.months", { count: months }),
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
          {t("widgets.preview.missing")}
        </Text>
      </If>
      <If when={data() !== null && !show()}>
        <Text class="text-xs text-muted-foreground">{t("widgets.preview.hidden")}</Text>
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
          <Text class="text-xs text-muted-foreground">
            {t("widgets.preview.networth.change", { change })}
          </Text>
          <Sparkline values={nw.sparkline.slice(-30)} />
        </View>
      );
    }
    case "widget.daily": {
      const todayData = data.today;
      return (
        <View class="gap-1">
          <Text class="text-sm text-foreground">
            {t("widgets.preview.daily.today", {
              amount: moneyOr(todayData.expenseMinor, todayData.scale, todayData.currency, t("widgets.preview.fallback.recorded")),
            })}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {t("widgets.preview.daily.month", {
              expense: moneyOr(data.month.expenseMinor, data.month.scale, data.month.currency, t("widgets.preview.fallback.recorded")),
              income: moneyOr(data.month.incomeMinor, data.month.scale, data.month.currency, t("widgets.preview.fallback.recorded")),
            })}
          </Text>
        </View>
      );
    }
    case "widget.month": {
      return (
        <View class="gap-1">
          <Text class="text-sm text-foreground">
            {t("widgets.preview.month.balance", {
              month: data.month.key,
              amount: moneyOr(data.month.balanceMinor, data.month.scale, data.month.currency, t("widgets.preview.fallback.recorded")),
            })}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {t("widgets.preview.month.detail", {
              income: moneyOr(data.month.incomeMinor, data.month.scale, data.month.currency, "—"),
              expense: moneyOr(data.month.expenseMinor, data.month.scale, data.month.currency, "—"),
            })}
          </Text>
        </View>
      );
    }
    case "widget.budget": {
      const budget = data.budgets.find((entry) => entry.id === scope.budgetId) ?? data.budgets[0];
      if (!budget) return <Text class="text-xs text-muted-foreground">{t("widgets.preview.budget.empty")}</Text>;
      const days = Math.max(0, daysBetween(today(), budget.periodEnd));
      return (
        <View class="gap-1">
          <Text class="text-sm text-foreground">
            {t("widgets.preview.budget.used", { name: budget.name, percent: budget.usedPercent })}
          </Text>
          <Progress percent={budget.usedPercent} />
          <Text class="text-xs text-muted-foreground">
            {t("widgets.preview.budget.detail", {
              used: moneyOr(budget.actualMinor, budget.scale, budget.currency, t("widgets.preview.fallback.used")),
              limit: moneyOr(budget.budgetMinor, budget.scale, budget.currency, "—"),
              days,
            })}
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
            {t("widgets.preview.recent.total", {
              days,
              total: moneyOr(total, data.month.scale, data.month.currency, t("widgets.preview.fallback.recorded")),
            })}
          </Text>
        </View>
      );
    }
    case "widget.monthbars": {
      return (
        <View class="gap-1">
          <Bars values={data.monthDaily.map((row) => row.expenseMinor)} />
          <Text class="text-xs text-muted-foreground">
            {t("widgets.preview.monthbars.title", { month: data.month.key })}
          </Text>
        </View>
      );
    }
    case "widget.card": {
      const card = data.cards.find((entry) => entry.accountId === scope.cardAccountId) ?? data.cards[0];
      if (!card) return <Text class="text-xs text-muted-foreground">{t("widgets.preview.card.empty")}</Text>;
      const days = daysBetween(today(), card.dueOn);
      return (
        <View class="gap-0.5">
          <Text class="text-sm text-foreground">
            {days >= 0
              ? t("widgets.preview.card.dueIn", { name: card.name, days })
              : t("widgets.preview.card.overdue", { name: card.name })}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {t("widgets.preview.card.detail", {
              status: lt(card.status),
              amount: moneyOr(card.remainingMinor, card.scale, card.currency, t("widgets.preview.fallback.hidden")),
              date: card.graceUntil,
            })}
          </Text>
        </View>
      );
    }
    case "widget.invest": {
      const portfolio = data.portfolios.find((entry) => entry.accountId === scope.portfolioId) ?? data.portfolios[0];
      if (!portfolio) return <Text class="text-xs text-muted-foreground">{t("widgets.preview.invest.empty")}</Text>;
      return (
        <View class="gap-0.5">
          <Text class="text-sm text-foreground">
            {t("widgets.preview.invest.value", {
              name: portfolio.name,
              value: moneyOr(portfolio.marketValueMinor, portfolio.scale, portfolio.currency, t("widgets.preview.fallback.hidden")),
            })}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {t("widgets.preview.invest.detail", {
              amount: moneyOr(portfolio.unrealizedMinor, portfolio.scale, portfolio.currency, "—"),
              holdings: portfolio.top.map((holding) => holding.ticker).join(" / ") || t("widgets.preview.noHoldings"),
            })}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {t("widgets.preview.invest.priceAsOf", { date: data.priceAsOf || "—" })}
          </Text>
        </View>
      );
    }
    case "widget.goal": {
      const goal = data.goals.find((entry) => entry.id === scope.goalId) ?? data.goals[0];
      if (!goal) return <Text class="text-xs text-muted-foreground">{t("widgets.preview.goal.empty")}</Text>;
      return (
        <View class="gap-1">
          <Text class="text-sm text-foreground">
            {t("widgets.preview.goal.progress", { name: goal.name, percent: goal.progressPercent })}
          </Text>
          <Progress percent={goal.progressPercent} />
          <Text class="text-xs text-muted-foreground">
            {t("widgets.preview.goal.detail", {
              current: moneyOr(goal.currentMinor, goal.scale, goal.currency, t("widgets.preview.fallback.saved")),
              target: moneyOr(goal.targetMinor, goal.scale, goal.currency, "—"),
              months: goal.monthsLeft,
            })}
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
