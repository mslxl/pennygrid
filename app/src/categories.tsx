// Category management: the spending and income categories with their
// subcategories. Opening one edits it on its own page: its icon (each icon
// suggests a name, which stays editable), its name, its subcategories.
// Removing a category only stops offering it; its entries keep it.

import { Scroll, signal, Text, token, View, windowSize } from "nsh";
import { Dialog, Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { Category } from "wealth-native";
import { Icon } from "./icons";
import {
  CATEGORY_COLORS,
  CategoryBadge,
  categoryById,
  categoryColorOf,
  categoryIconKey,
  categoryLabel,
  liveCategories,
  topCategories,
} from "./pickers";
import { applyPayload, canWrite, shown } from "./state";
import { Card, layout, Segmented } from "./ui";

type Kind = "expense" | "income";
/** What the manager shows: the list, or one category (new when no `id`). */
type Page = { view: "list" } | { view: "edit"; id?: string; parentId: string };

/** The icons by what they are for; income's first when it is income. */
const ICON_GROUPS: { id: string; keys: string[] }[] = [
  { id: "food", keys: ["meals", "snacks", "drinks"] },
  { id: "transport", keys: ["transit", "fuel", "travel"] },
  { id: "shopping", keys: ["supplies", "clothes", "digital", "makeup"] },
  { id: "home", keys: ["home", "utilities", "phone"] },
  { id: "leisure", keys: ["leisure", "sports", "learning"] },
  { id: "family", keys: ["health", "family", "pets"] },
  { id: "social", keys: ["gift", "red-out", "red-in"] },
  { id: "income", keys: ["salary", "living", "side", "stocks"] },
  { id: "other", keys: ["other"] },
];

function iconGroups(kind: Kind) {
  if (kind === "expense") return ICON_GROUPS;
  const first = ["income", "social"];
  return [...ICON_GROUPS.filter((group) => first.includes(group.id)), ...ICON_GROUPS.filter((group) => !first.includes(group.id))];
}

/** Catch-all categories: always there to fall back on, so never removed. */
const KEPT = /^cat-other-(expense|income)$/;

function BackRow(props: { label: string; testID: string; onPress: () => void }) {
  return (
    <View role="button" testID={props.testID} onPress={props.onPress} class="flex-row items-center gap-1 self-start py-1 active:opacity-70">
      <Text class="text-sm text-primary">‹</Text>
      <Text class="text-sm text-primary">{props.label}</Text>
    </View>
  );
}

/** One category in a list: badge, name, how many subcategories, ›. */
function CategoryRow(props: {
  category: Category;
  children: number;
  selected?: boolean;
  /** A hairline above it: every row but the first. */
  divider?: boolean;
  onPress: () => void;
}) {
  return (
    <View>
      <If when={props.divider}>
        <Divider />
      </If>
    <View
      role="button"
      testID={`manage-category-${props.category.id}`}
      accessibilityLabel={categoryLabel(props.category)}
      onPress={props.onPress}
      class="flex-row items-center gap-3 rounded-(--radius) px-2 py-2.5 active:opacity-70"
      classList={{ "bg-muted": props.selected === true }}
    >
      <CategoryBadge id={props.category.id} name={props.category.name} />
      <Text class="flex-1 text-sm text-foreground">{categoryLabel(props.category)}</Text>
      <If when={props.children > 0}>
        <Text class="text-xs text-muted-foreground">{t("categories.manage.childCount", { count: props.children })}</Text>
      </If>
      <Text class="text-sm text-muted-foreground">›</Text>
    </View>
    </View>
  );
}

/** The line between two rows of a list, starting under the text. */
function Divider() {
  return <View class="h-px bg-border" style={{ marginLeft: 56 }} />;
}

/** Which kind's categories the category window shows; null: closed. */
export const categoryWindow = signal<Kind | null>(null);

/** The manager in a window of its own over the app: centered on computers,
 * the whole screen on phones. Open it with `categoryWindow.set(kind)`. */
export function CategoryWindow() {
  const compact = () => layout() === "compact";
  return (
    <Dialog
      testID="category-window"
      open={categoryWindow() !== null}
      animation={compact() ? "slide" : "fade"}
      accessibilityLabel={t("categories.manage.title")}
      onOpenChange={(event) => {
        if (!event.open) categoryWindow.set(null);
      }}
      backdropClass="bg-black/40"
      class={compact() ? "overflow-hidden bg-background" : "overflow-hidden rounded-(--radius) border border-border bg-background"}
      style={
        compact()
          ? { width: windowSize().width, height: windowSize().height }
          : (() => {
              // Centered in the window.
              const width = Math.min(880, windowSize().width - 64);
              const height = Math.min(680, windowSize().height - 64);
              return {
                width,
                height,
                marginLeft: (windowSize().width - width) / 2,
                marginTop: (windowSize().height - height) / 2,
              };
            })()
      }
    >
      <View class="flex-row items-center justify-between border-b border-border px-5 py-3">
        <Text class="text-base font-semibold text-foreground">{t("categories.manage.title")}</Text>
        <View role="button" testID="category-window-close" onPress={() => categoryWindow.set(null)} class="active:opacity-70">
          <Text class="text-sm text-muted-foreground">{t("app.sheet.close")}</Text>
        </View>
      </View>
      <Scroll class="flex-1">
        <View class="p-5" classList={{ "pb-16": compact() }}>
          <If when={categoryWindow()}>{(kind) => <CategoryManager kind={kind()} />}</If>
        </View>
      </Scroll>
    </Dialog>
  );
}

/** The manager: the kind's categories, and the one opened. Wide, the list
 * stays on the left and the category opens beside it; on phones one replaces
 * the other. */
export function CategoryManager(props: { kind?: Kind }) {
  const kind = signal<Kind>(props.kind ?? "expense");
  const page = signal<Page>({ view: "list" });
  const all = () => liveCategories(shown().categories.filter((category) => category.kind === kind()));
  const childrenOf = (id: string) => all().filter((category) => category.parentId === id);
  const split = () => layout() !== "compact";
  const openTop = () => {
    const current = page();
    return current.view === "edit" ? current.parentId || current.id || "" : "";
  };

  const list = () => (
    <View class="gap-4">
      <View class="flex-row items-center justify-between">
        <Segmented
          items={[
            { id: "expense", label: t("categories.manage.expense") },
            { id: "income", label: t("categories.manage.income") },
          ]}
          value={kind()}
          onChange={(id) => {
            kind.set(id as Kind);
            page.set({ view: "list" });
          }}
        />
        <If when={canWrite()}>
          <View
            role="button"
            testID="category-add"
            onPress={() => page.set({ view: "edit", parentId: "" })}
            class="flex-row items-center gap-1 rounded-full border border-input px-3 py-1.5 active:opacity-70"
          >
            <Icon size="sm" name="record" color={token("foreground")} />
            <Text class="text-sm text-foreground">{t("categories.manage.add")}</Text>
          </View>
        </If>
      </View>
      <Card class="gap-0" style={{ paddingVertical: 4, paddingHorizontal: 12 }}>
        <Each of={topCategories(all())} key={(category) => category.id}>
          {(category) => (
            <CategoryRow
              category={category()}
              children={childrenOf(category().id).length}
              divider={topCategories(all())[0]?.id !== category().id}
              selected={split() && openTop() === category().id}
              onPress={() => page.set({ view: "edit", id: category().id, parentId: "" })}
            />
          )}
        </Each>
      </Card>
    </View>
  );

  const form = () => (
    // Keyed by the page, so each category opens a fresh form.
    <Each
      of={page().view === "edit" ? [page() as Extract<Page, { view: "edit" }>] : []}
      key={(edit) => `${edit.id ?? "new"}|${edit.parentId}`}
    >
      {(edit) => (
        <CategoryForm
          kind={kind()}
          id={edit().id}
          parentId={edit().parentId}
          childrenOf={childrenOf}
          showBack={!split() || edit().parentId !== ""}
          onOpen={(next) => page.set(next)}
          onBack={() => {
            const parent = edit().parentId;
            page.set(parent ? { view: "edit", id: parent, parentId: "" } : { view: "list" });
          }}
        />
      )}
    </Each>
  );

  return (
    <View testID="category-manager">
      <If
        when={split()}
        else={<If when={page().view === "list"} else={form()}>{list()}</If>}
      >
        <View class="flex-row items-start gap-6">
          <View style={{ width: 280 }}>{list()}</View>
          <View class="flex-1">
            <If
              when={page().view === "edit"}
              else={
                <View class="items-center py-16">
                  <Text class="text-sm text-muted-foreground">{t("categories.manage.pick")}</Text>
                </View>
              }
            >
              {form()}
            </If>
          </View>
        </View>
      </If>
    </View>
  );
}

/** One category's page: icon, name, its subcategories; new when no `id`. */
function CategoryForm(props: {
  kind: Kind;
  id?: string;
  parentId: string;
  childrenOf: (id: string) => Category[];
  /** Whether it shows the way back (wide, the list beside it is the way back). */
  showBack: boolean;
  onOpen: (page: Page) => void;
  onBack: () => void;
}) {
  const existing = props.id ? categoryById(props.id) : undefined;
  const parent = props.parentId ? categoryById(props.parentId) : undefined;
  const icon = signal(existing ? categoryIconKey(existing) : "");
  // A top-level category always has a color (a new one takes the next color
  // of the palette); a subcategory may follow its parent's (empty).
  const color = signal(
    existing
      ? existing.parentId
        ? existing.color
        : existing.color || categoryColorOf(existing.id)
      : props.parentId
        ? ""
        : CATEGORY_COLORS[topCategories(liveCategories(shown().categories)).length % CATEGORY_COLORS.length],
  );
  const shownColor = () => color() || (props.parentId || existing?.parentId ? categoryColorOf(props.parentId || existing?.parentId || "") : "");
  const name = signal(existing ? categoryLabel(existing) : "");
  // The name an icon filled in: a later icon replaces it, a typed one stays.
  const suggested = signal(name());
  const message = signal<string | null>(null);
  // A new category starts by choosing its icon; an existing one shows its
  // icon and opens the grid on request.
  const choosing = signal(!existing);
  const iconName = (key: string) => t(`categories.icons.${key}`);
  const isTop = () => !props.parentId && !existing?.parentId;

  const pickIcon = (key: string) => {
    icon.set(key);
    if (existing) choosing.set(false);
    if (name().trim() === "" || name() === suggested()) {
      name.set(iconName(key));
      suggested.set(iconName(key));
    }
  };
  const save = () => {
    const trimmed = name().trim();
    if (!trimmed) {
      message.set(t("categories.manage.nameRequired"));
      return;
    }
    const ok = existing
      ? applyPayload({ type: "update_category", category_id: existing.id, name: trimmed, icon: icon(), color: color() })
      : applyPayload({ type: "create_category", name: trimmed, kind: props.kind, parent_id: props.parentId, icon: icon(), color: color() });
    if (!ok) {
      message.set(t("categories.edit.failed"));
      return;
    }
    props.onBack();
  };
  const remove = () => {
    if (!existing) return;
    if (applyPayload({ type: "update_category", category_id: existing.id, archived: true })) props.onBack();
    else message.set(t("categories.edit.failed"));
  };

  return (
    <View testID="category-form" class="gap-4">
      <View class="flex-row items-center justify-between">
        <If when={props.showBack} else={<View />}>
          <BackRow
            testID="category-form-back"
            label={parent ? categoryLabel(parent) : t("categories.manage.title")}
            onPress={props.onBack}
          />
        </If>
        <View
          role="button"
          testID="category-save"
          disabled={!canWrite()}
          onPress={save}
          class="rounded-full bg-primary px-4 py-1.5 active:opacity-80"
        >
          <Text class="text-sm font-medium text-primary-foreground">
            {t(existing ? "categories.manage.save" : "categories.manage.create")}
          </Text>
        </View>
      </View>
      <View class="items-center gap-2 py-2">
        <CategoryBadge
          testID="category-preview"
          size="lg"
          id={existing?.id ?? "new"}
          name={name()}
          icon={icon()}
          color={shownColor()}
        />
        <Text class="text-xs text-muted-foreground">
          {parent ? t("categories.manage.under", { name: categoryLabel(parent) }) : t(`categories.manage.${props.kind}`)}
        </Text>
      </View>

      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">{t("categories.manage.name")}</Text>
        <Input
          testID="category-name"
          value={name()}
          placeholder={t("categories.edit.newPlaceholder")}
          onChange={(event) => {
            name.set(event.value);
            message.set(null);
          }}
          onSubmit={save}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
      </View>

      <View class="gap-1.5">
        <Text class="text-xs font-medium text-muted-foreground">{t("categories.manage.color")}</Text>
        <View class="flex-row flex-wrap items-center gap-2">
          <If when={props.parentId || existing?.parentId}>
            <View
              role="button"
              testID="category-color-inherit"
              accessibilityLabel={t("categories.manage.colorInherit")}
              onPress={() => color.set("")}
              class="flex-row items-center gap-1.5 rounded-full border px-2.5 py-1 active:opacity-70"
              classList={{ "border-primary": color() === "", "border-input": color() !== "" }}
            >
              <View class="h-4 w-4 rounded-full" style={{ backgroundColor: categoryColorOf(props.parentId || existing?.parentId || "") }} />
              <Text class="text-xs text-foreground">{t("categories.manage.colorInherit")}</Text>
            </View>
          </If>
          <Each of={CATEGORY_COLORS} key={(hex) => hex}>
            {(hex) => (
              <View
                role="button"
                testID={`category-color-${hex().slice(1).toLowerCase()}`}
                accessibilityLabel={hex()}
                onPress={() => color.set(hex())}
                class="items-center justify-center rounded-full active:opacity-70"
                style={{
                  width: 30,
                  height: 30,
                  borderWidth: 2,
                  borderColor: color().toLowerCase() === hex().toLowerCase() ? token("foreground") : "transparent",
                }}
              >
                <View class="h-6 w-6 rounded-full" style={{ backgroundColor: hex() }} />
              </View>
            )}
          </Each>
        </View>
      </View>

      <View class="gap-1.5">
        <View class="flex-row items-center justify-between">
          <Text class="text-xs font-medium text-muted-foreground">{t("categories.manage.icon")}</Text>
          <If when={existing}>
            <View role="button" testID="category-icon-toggle" onPress={() => choosing.set(!choosing())} class="active:opacity-70">
              <Text class="text-xs text-primary">{t(choosing() ? "categories.manage.iconDone" : "categories.manage.iconChange")}</Text>
            </View>
          </If>
        </View>
        <View class="gap-3" classList={{ hidden: !choosing() }}>
          <Each of={iconGroups(props.kind)} key={(group) => group.id}>
            {(group) => (
              <View testID={`category-icon-group-${group().id}`} class="gap-1">
                <Text class="text-xs text-muted-foreground">{t(`categories.iconGroups.${group().id}`)}</Text>
                <View class="flex-row flex-wrap">
                  <Each of={group().keys} key={(key) => key}>
                    {(key) => (
                      <View
                        role="button"
                        testID={`category-icon-${key()}`}
                        accessibilityLabel={iconName(key())}
                        onPress={() => pickIcon(key())}
                        class="items-center gap-1 py-1.5 active:opacity-70"
                        classList={{ "w-1/5": layout() === "compact" }}
                        style={layout() === "compact" ? undefined : { width: 80 }}
                      >
                        <View
                          class="rounded-full p-0.5"
                          style={{ borderWidth: 2, borderColor: icon() === key() ? token("primary") : "transparent" }}
                        >
                          <CategoryBadge
                            id={existing?.id ?? "new"}
                            name=""
                            icon={key()}
                            color={shownColor()}
                          />
                        </View>
                        <Text
                          class="text-xs"
                          classList={{ "font-semibold text-foreground": icon() === key(), "text-muted-foreground": icon() !== key() }}
                        >
                          {iconName(key())}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </View>
            )}
          </Each>
        </View>
      </View>

      <If when={existing && isTop()}>
        <View class="gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">{t("categories.manage.children")}</Text>
          <Card class="gap-0" style={{ paddingVertical: 4, paddingHorizontal: 16 }}>
            <Each of={props.childrenOf(existing?.id ?? "")} key={(category) => category.id}>
              {(category) => (
                <CategoryRow
                  category={category()}
                  children={0}
                  divider={props.childrenOf(existing?.id ?? "")[0]?.id !== category().id}
                  onPress={() => props.onOpen({ view: "edit", id: category().id, parentId: existing?.id ?? "" })}
                />
              )}
            </Each>
            <If when={props.childrenOf(existing?.id ?? "").length > 0}>
              <Divider />
            </If>
            <View
              role="button"
              testID="category-add-child"
              onPress={() => props.onOpen({ view: "edit", parentId: existing?.id ?? "" })}
              class="flex-row items-center gap-3 px-2 py-2.5 active:opacity-70"
            >
              <View class="h-9 w-9 items-center justify-center rounded-full border border-dashed border-input">
                <Icon size="sm" name="record" color={token("muted-foreground")} />
              </View>
              <Text class="text-sm text-primary">{t("categories.manage.addChild")}</Text>
            </View>
          </Card>
        </View>
      </If>

      <If when={message() !== null}>
        <Text class="text-xs text-down">{message() ?? ""}</Text>
      </If>
      <If when={existing && !KEPT.test(existing.id) && canWrite()}>
        <View role="button" testID="category-delete" onPress={remove} class="items-center py-2.5 active:opacity-70">
          <Text class="text-sm font-medium text-down">{t("categories.manage.remove")}</Text>
        </View>
      </If>
    </View>
  );
}
