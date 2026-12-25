// Events: what entries were spent on across categories, such as a trip.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Event } from "wealth-native";
import { spendingBy } from "../analytics/reports";
import { applyPayload, canWrite, money, shown, validDate } from "../data/state";
import { AppSwitch } from "../ui/pickers";
import { Button, Card, Chip } from "../ui/ui";
import { showEntries } from "./activity";
import { eventExpenses, startReimbursement } from "./reimburse";

const FIELD = "rounded-(--radius) border border-input bg-background px-3 py-2.5 text-sm text-foreground";

/** `2026-12-01 – 2026-12-07`, one of the days, or empty. */
export function eventDays(event: Event): string {
  return [event.startOn, event.endOn].filter((day, index, days) => day && days.indexOf(day) === index).join(" – ");
}

/** The events on offer, and `value`'s own even once it is archived. */
export function liveEvents(value = ""): Event[] {
  return shown().events.filter((event) => !event.archived || event.id === value);
}

/** Picks one event; pressing it again takes it off. */
export function EventPicker(props: { value: string; onPick: (id: string) => void; testID: string }) {
  return (
    <View class="flex-row flex-wrap gap-1.5">
      <Each of={liveEvents(props.value)} key={(event) => event.id}>
        {(event) => (
          <Chip
            label={event().name}
            selected={props.value === event().id}
            testID={`${props.testID}-${event().name}`}
            onPress={() => props.onPick(props.value === event().id ? "" : event().id)}
          />
        )}
      </Each>
    </View>
  );
}

function EventForm(props: { event?: Event; onDone: () => void }) {
  const name = signal(props.event?.name ?? "");
  const startOn = signal(props.event?.startOn ?? "");
  const endOn = signal(props.event?.endOn ?? "");
  const archived = signal(props.event?.archived ?? false);
  const message = signal<string | null>(null);
  const save = () => {
    const [from, to] = [startOn().trim(), endOn().trim()];
    if (!name().trim()) return message.set(t("events.error.name"));
    if ([from, to].some((day) => day && !validDate(day)) || (from && to && to < from)) return message.set(t("events.error.days"));
    const fields = { name: name().trim(), start_on: from, end_on: to };
    const ok = applyPayload(
      props.event
        ? { type: "update_event", event_id: props.event.id, archived: archived(), ...fields }
        : { type: "create_event", ...fields },
    );
    if (ok) props.onDone();
    else message.set(t("events.error.save"));
  };
  return (
    <View class="gap-2 pb-3">
      <Input testID="event-name" value={name()} placeholder={t("events.name")} onChange={(event) => name.set(event.value)} class={FIELD} />
      <View class="flex-row gap-2">
        <Input testID="event-start" value={startOn()} placeholder={t("events.start")} onChange={(event) => startOn.set(event.value)} class={`min-w-0 flex-1 ${FIELD}`} />
        <Input testID="event-end" value={endOn()} placeholder={t("events.end")} onChange={(event) => endOn.set(event.value)} class={`min-w-0 flex-1 ${FIELD}`} />
      </View>
      <If when={props.event !== undefined}>
        <View class="flex-row items-center justify-between gap-3">
          <Text class="flex-1 text-sm text-foreground">{t("events.archive")}</Text>
          <AppSwitch testID="event-archived" label={t("events.archive")} checked={archived()} onChange={(next) => archived.set(next)} />
        </View>
      </If>
      <If when={message() !== null}>
        <Text class="text-xs text-down">{message() ?? ""}</Text>
      </If>
      <View class="flex-row gap-2">
        <Button testID="event-save" label={t(props.event ? "events.save" : "events.create")} onPress={save} />
        <If when={props.event}>
          {(event) => <Button testID="event-entries" variant="ghost" label={t("events.entries")} onPress={() => showEntries({ eventId: event().id })} />}
        </If>
        <If when={props.event && eventExpenses(props.event.id).length > 0 ? props.event : undefined}>
          {(event) => (
            <Button
              testID="event-reimburse"
              variant="ghost"
              label={t("reimburse.action")}
              onPress={() => {
                showEntries({ eventId: event().id });
                startReimbursement(eventExpenses(event().id), event().id);
              }}
            />
          )}
        </If>
      </View>
    </View>
  );
}

/** Settings: the events with what each cost, and a form for a new one. */
export function EventManager() {
  const opened = signal<string | null>(null);
  const spent = (id: string) => spendingBy(shown(), "", "9999-12-31", "eventId").find((group) => group.id === id)?.minor ?? 0;
  return (
    <Card testID="event-manager" class="gap-3">
      <Text class="text-xs text-muted-foreground">{t("events.hint")}</Text>
      <If when={shown().events.length > 0} else={<Text class="text-sm text-muted-foreground">{t("events.empty")}</Text>}>
        <View>
          <Each of={shown().events} key={(event) => event.id}>
            {(event) => (
              <View class="border-b border-border">
                <View
                  role="button"
                  testID={`event-${event().name}`}
                  accessibilityState={{ expanded: opened() === event().id }}
                  onPress={() => opened.set(opened() === event().id ? null : event().id)}
                  class="flex-row items-center gap-3 py-2.5 active:opacity-70"
                >
                  <View class="flex-1 gap-0.5">
                    <Text class="text-sm text-foreground">{event().name}</Text>
                    <Text class="text-xs text-muted-foreground">
                      {[eventDays(event()), event().archived ? t("events.archived") : ""].filter(Boolean).join(" · ")}
                    </Text>
                  </View>
                  <Text testID={`event-spent-${event().name}`} class="text-sm text-foreground">
                    {money(spent(event().id), shown().baseScale, shown().baseCurrency)}
                  </Text>
                </View>
                <If when={opened() === event().id && canWrite()}>
                  <EventForm event={event()} onDone={() => opened.set(null)} />
                </If>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={canWrite()}>
        <If
          when={opened() === ""}
          else={<Button testID="event-new" variant="ghost" label={t("events.new")} onPress={() => opened.set("")} />}
        >
          <EventForm onDone={() => opened.set(null)} />
        </If>
      </If>
    </Card>
  );
}
