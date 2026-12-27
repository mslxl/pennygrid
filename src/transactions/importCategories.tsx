// The second step: where each category of the file goes. Subcategories stand
// under their category, as they will in the book.

import { signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import type { ImportCategory } from "wealth-native";
import { CategoryBadge, categoryLabel } from "../ui/pickers";
import { layout, Segmented } from "../ui/ui";
import { ChoiceRow, Group, ListRow, Split } from "./importParts";
import { importCategoryTarget } from "./importReview";
import { mapCategory, openedCategory, preview } from "./importState";

const kind = signal("expense");
const keyOf = (category: ImportCategory) => `${category.kind}|${category.parent}|${category.name}`;
const pathOf = (category: ImportCategory) => [category.parent, category.name].filter(Boolean).join("/");

function Badge(props: { category: ImportCategory }) {
  return (
    <CategoryBadge
      id={props.category.mappedCategoryId}
      name={props.category.mappedCategoryName}
      primitive={props.category.kind}
      // A subcategory has its category's color, a new one the color it will get.
      colorOf={props.category.mappedParentId || props.category.targetId}
    />
  );
}

function Editor(props: { category: ImportCategory }) {
  const options = () => {
    const all = (preview()?.availableCategories ?? []).filter((option) => option.kind === props.category.kind && !option.archived);
    return all
      .filter((option) => option.parentId === "")
      .flatMap((top) => [top, ...all.filter((option) => option.parentId === top.id)]);
  };
  return (
    <>
      <View class="flex-row items-center gap-3">
        <Badge category={props.category} />
        <View class="min-w-0 flex-1">
          <Text class="text-lg font-semibold text-foreground">{[props.category.parent, props.category.name].filter(Boolean).join(" · ")}</Text>
          <If when={props.category.rows > 0}>
            <Text class="text-xs text-muted-foreground">{t("import.categories.total", { count: props.category.rows })}</Text>
          </If>
        </View>
      </View>
      <View class="gap-1">
        <Text class="text-xs font-medium text-muted-foreground">{t("import.categories.goesTo")}</Text>
        <ChoiceRow
          testID="import-category-new"
          selected={props.category.createNew}
          onPress={() => mapCategory(props.category, "")}
          badge={<CategoryBadge size="sm" id="" name={props.category.name} primitive={props.category.kind} colorOf={props.category.mappedParentId || props.category.targetId} />}
          label={t("import.categories.new", { name: props.category.name })}
          detail={
            props.category.parent
              ? t("import.categories.newUnder", { parent: props.category.mappedParentName || props.category.parent })
              : undefined
          }
        />
        <Each of={options()} key={(option) => option.id}>
          {(option) => (
            <ChoiceRow
              testID={`import-category-${option().id}`}
              selected={props.category.mappedCategoryId === option().id}
              onPress={() => mapCategory(props.category, option().id)}
              badge={<CategoryBadge size="sm" id={option().id} name={option().name} primitive={option().kind} />}
              label={categoryLabel(option())}
              indent={option().parentId !== ""}
            />
          )}
        </Each>
      </View>
    </>
  );
}

export function CategoriesStep() {
  const all = () => (preview()?.categories ?? []).filter((category) => category.kind === kind());
  /** Each top-level category followed by its own, the most used first. */
  const ordered = (rows: ImportCategory[]) => {
    const own = (top: ImportCategory) => rows.filter((row) => row.parent === top.name).sort((left, right) => right.rows - left.rows);
    const total = (top: ImportCategory) => own(top).reduce((sum, row) => sum + row.rows, top.rows);
    return rows
      .filter((row) => row.parent === "")
      .sort((left, right) => total(right) - total(left))
      .flatMap((top) => [top, ...own(top)]);
  };
  const opened = () => all().find((category) => keyOf(category) === openedCategory());
  const current = () => opened() ?? (layout() === "compact" ? undefined : ordered(all())[0]);
  const matches = (category: ImportCategory) => {
    const target = importCategoryTarget(category);
    return category.createNew ? t("import.categories.isNew") : target === category.name ? t("import.categories.same") : `→ ${target}`;
  };
  return (
    <Split
      opened={current() !== undefined}
      list={
        <>
          <Segmented
            items={["expense", "income"].map((id) => ({
              id,
              label: t(`import.categories.${id}`, { count: (preview()?.categories ?? []).filter((category) => category.kind === id).length }),
            }))}
            value={kind()}
            onChange={(next) => {
              kind.set(next);
              openedCategory.set("");
            }}
          />
          <Group title={t("import.categories.title")} hint={t("import.categories.hint")}>
            <Each of={ordered(all())} key={keyOf}>
              {(category) => (
                <ListRow
                  testID={`import-category-row-${pathOf(category())}`}
                  selected={current() !== undefined && keyOf(current() as ImportCategory) === keyOf(category())}
                  onPress={() => openedCategory.set(keyOf(category()))}
                  badge={<Badge category={category()} />}
                  title={category().name}
                  detail={category().rows > 0 ? t("import.review.entries", { count: category().rows }) : undefined}
                  value={matches(category())}
                  indent={category().parent !== ""}
                />
              )}
            </Each>
          </Group>
        </>
      }
      detail={
        <Each of={current() ? [current() as ImportCategory] : []} key={keyOf}>{(category) => <Editor category={category()} />}</Each>
      }
    />
  );
}
