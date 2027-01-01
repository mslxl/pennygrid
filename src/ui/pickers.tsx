// The pieces entry forms share: category and currency pickers with their
// badges, the badge of an account's bank or website, and the amount keypad.

import { Canvas, effect, Image, Scroll, Share, signal, Text, windowSize, token, View } from "nsh";
import { dataDir, readDataFile, Storage } from "../data/storage";
import type { ImageAsset, JSX, ScrollRef } from "nsh";
import type { CalendarEntry } from "nsh/base";
import { Calendar, Input, Popover, Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { language } from "../i18n";
import type { Account, Attachment, Category } from "wealth-native";
import { BANKS } from "../accounts/banks";
import { hasInstitutionIcon, InstitutionIconBadge } from "../accounts/institutionIcons";
import { CURRENCY_FLAGS } from "./flags";
import { syncBookRates } from "../quotes/rates";
import { accountType } from "../accounts/accountTypes";
import type { AccountType } from "../accounts/accountTypes";
import { accountColor, accountIcon, categoryColor, categoryIcon, Icon, IconBadge } from "./icons";
import { applyPayload, CURRENCIES, currencySymbol, shown } from "../data/state";
import { glassOn, GlassLayer } from "./appearance";
import { AppWindow } from "./ui";
import clothes from "../../assets/categories/cateic_yifu.png";
import digital from "../../assets/categories/cateic_shuma.png";
import drinks from "../../assets/categories/cateic_yanjiu.png";
import family from "../../assets/categories/cateic_haizi.png";
import fuel from "../../assets/categories/cateic_jiayou.png";
import gift from "../../assets/categories/cateic_qingke.png";
import health from "../../assets/categories/cateic_yiliao.png";
import home from "../../assets/categories/cateic_zhufang.png";
import learning from "../../assets/categories/cateic_xuexi.png";
import leisure from "../../assets/categories/cateic_yule.png";
import living from "../../assets/categories/cateic_shenghuofei.png";
import makeup from "../../assets/categories/cateic_meizhuang.png";
import meals from "../../assets/categories/cateic_yinshi.png";
import other from "../../assets/categories/cateic_other.png";
import pets from "../../assets/categories/cateic_pet.png";
import phone from "../../assets/categories/cateic_dianhua.png";
import redIn from "../../assets/categories/cateic_hongbao.png";
import redOut from "../../assets/categories/cateic_fahongbao.png";
import salary from "../../assets/categories/cateic_gongzi.png";
import side from "../../assets/categories/cateic_waikuai.png";
import snacks from "../../assets/categories/cateic_lingshi.png";
import sports from "../../assets/categories/cateic_yundong.png";
import stocks from "../../assets/categories/cateic_gupiao.png";
import supplies from "../../assets/categories/cateic_riyongpin.png";
import transit from "../../assets/categories/cateic_jiaotong.png";
import travel from "../../assets/categories/cateic_lvxing.png";
import utilities from "../../assets/categories/ic_cate2_shuidianmei.png";

// ---------- categories ----------

const CATEGORY_IMAGES: Record<string, ImageAsset> = {
  "cat-food": meals,
  // Bank and transfer fees: a living cost.
  "cat-transfer-fee": living,
  "cat-food-meals": meals,
  "cat-food-snacks": snacks,
  "cat-food-drinks": drinks,
  "cat-transport": transit,
  "cat-transport-transit": transit,
  "cat-transport-fuel": fuel,
  "cat-transport-travel": travel,
  "cat-shopping": supplies,
  "cat-shopping-daily": supplies,
  "cat-shopping-clothes": clothes,
  "cat-shopping-digital": digital,
  "cat-shopping-beauty": makeup,
  "cat-housing": home,
  "cat-housing-rent": home,
  "cat-housing-utilities": utilities,
  "cat-housing-phone": phone,
  "cat-entertainment": leisure,
  "cat-entertainment-leisure": leisure,
  "cat-entertainment-sports": sports,
  "cat-entertainment-learning": learning,
  "cat-health": health,
  "cat-social": gift,
  "cat-social-gifts": gift,
  "cat-social-red-packet": redOut,
  "cat-family": family,
  "cat-family-kids": family,
  "cat-family-pets": pets,
  "cat-other-expense": other,
  "cat-salary": salary,
  "cat-bonus": redIn,
  "cat-interest": stocks,
  "cat-other-income": other,
  "cat-other-income-allowance": living,
  "cat-other-income-red-packet": redIn,
  "cat-other-income-side": side,
  "cat-investment-gain": stocks,
  "cat-dividend-income": stocks,
};

/** The icons a category can be given, by key; the order the icon picker
 * shows them in (spending first, then income). */
export const CATEGORY_ICONS: Record<string, ImageAsset> = {
  meals,
  snacks,
  drinks,
  transit,
  fuel,
  travel,
  supplies,
  clothes,
  digital,
  makeup,
  home,
  utilities,
  phone,
  leisure,
  sports,
  learning,
  health,
  gift,
  "red-out": redOut,
  family,
  pets,
  other,
  salary,
  "red-in": redIn,
  living,
  side,
  stocks,
};

// Imported categories by their names.
const CATEGORY_WORDS: [RegExp, ImageAsset][] = [
  [/零食|水果|snack|fruit/i, snacks],
  [/烟|酒|饮料|drink|alcohol/i, drinks],
  [/餐|饭|食|吃|咖啡|外卖|food|meal|dining|coffee/i, meals],
  [/油|fuel|gas/i, fuel],
  [/旅|travel|trip/i, travel],
  [/交通|车|地铁|公交|打车|transport|taxi|transit/i, transit],
  [/衣|鞋|cloth|shoe/i, clothes],
  [/数码|电器|digital|electronic/i, digital],
  [/美妆|化妆|护肤|beauty|cosmetic/i, makeup],
  [/日用|超市|购物|shop|grocer/i, supplies],
  [/水电|燃气|utilit/i, utilities],
  [/话费|网费|电话|phone|internet/i, phone],
  [/房|租|居|物业|rent|hous/i, home],
  [/运动|健身|sport|fitness|gym/i, sports],
  [/学习|教育|书|learn|educat|book/i, learning],
  [/娱乐|游戏|电影|entertain|game|movie/i, leisure],
  [/医|药|健康|health|medic/i, health],
  [/发红包/i, redOut],
  [/红包|奖|bonus|red packet/i, redIn],
  [/礼|请客|gift|treat/i, gift],
  [/孩子|育儿|kid|child/i, family],
  [/宠物|pet/i, pets],
  [/工资|薪|salary|wage/i, salary],
  [/生活费|allowance/i, living],
  [/外快|兼职|副业|side/i, side],
  [/股|基金|利息|理财|stock|fund|interest|invest/i, stocks],
];

const BADGE_COLORS = ["#F59E0B", "#3B82F6", "#EC4899", "#10B981", "#8B5CF6", "#EF4444", "#14B8A6", "#F97316"];

/** The colors a category can be given. */
export const CATEGORY_COLORS = [
  "#EF4444", "#F97316", "#F59E0B", "#84CC16", "#10B981", "#14B8A6",
  "#06B6D4", "#3B82F6", "#6366F1", "#8B5CF6", "#EC4899", "#64748B",
];

function hashColor(text: string): string {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return BADGE_COLORS[hash % BADGE_COLORS.length];
}

/** The category with this id. */
export function categoryById(id: string): Category | undefined {
  return shown().categories.find((category) => category.id === id);
}

/** The top-level category a category belongs to (itself when it is one). */
export function topCategoryId(id: string): string {
  return categoryById(id)?.parentId || id;
}

/** A category's name in the app's language: built-in ones are translated. */
export function categoryLabel(category: { id: string; name: string } | undefined): string {
  if (!category) return "";
  // Built-in names are translated until the user renames them; the user's
  // own and imported categories (`cat-user-…`, `cat-imp-…`) keep theirs.
  if (/^cat-(user|imp)-/.test(category.id)) return category.name;
  const key = `categories.builtin.${category.id}`;
  if (t(key, { locale: "zh" }) !== category.name) return category.name;
  return t(key);
}

/** "Food · Snacks" for a subcategory, the name alone for a top-level one. */
export function categoryPath(id: string, fallback = ""): string {
  const category = categoryById(id);
  if (!category) return fallback;
  const parent = category.parentId ? categoryById(category.parentId) : undefined;
  return parent ? `${categoryLabel(parent)} · ${categoryLabel(category)}` : categoryLabel(category);
}

function categoryImage(id: string, name: string, icon?: string): ImageAsset | undefined {
  const chosen = icon ?? categoryById(id)?.icon;
  if (chosen && CATEGORY_ICONS[chosen]) return CATEGORY_ICONS[chosen];
  if (CATEGORY_IMAGES[id]) return CATEGORY_IMAGES[id];
  for (const [pattern, image] of CATEGORY_WORDS) if (pattern.test(name)) return image;
  return undefined;
}

/** A category's color: the one chosen for it, else its parent's, else one
 * the app picks from its top-level category's id. */
export function categoryColorOf(id: string): string {
  const category = categoryById(id);
  const parent = category?.parentId ? categoryById(category.parentId) : undefined;
  return category?.color || parent?.color || hashColor(topCategoryId(id));
}

/** The key of the icon a category shows now: the one chosen, else the one
 * its id or name gives; empty for a line icon. */
export function categoryIconKey(category: { id: string; name: string }): string {
  const image = categoryImage(category.id, category.name);
  return Object.keys(CATEGORY_ICONS).find((key) => CATEGORY_ICONS[key] === image) ?? "";
}

/** A category's icon on a round tile in its top-level category's color.
 * `icon` shows another icon (an unsaved choice); `colorOf` names the
 * category whose color it takes (a new category's parent). */
export function CategoryBadge(props: {
  id: string;
  name: string;
  primitive?: string;
  size?: "sm" | "md" | "lg";
  icon?: string;
  /** Another color (an unsaved choice). */
  color?: string;
  testID?: string;
  colorOf?: string;
}) {
  const image = () =>
    props.primitive === "transfer" || props.primitive === "trade" ? undefined : categoryImage(props.id, props.name, props.icon);
  const color = () => props.color || categoryColorOf(props.colorOf ?? props.id);
  const small = props.size === "sm";
  const large = props.size === "lg";
  return (
    <If
      when={image()}
      else={
        <IconBadge
          name={categoryIcon(props.id, props.name, props.primitive)}
          color={categoryColor(categoryIcon(props.id, props.name, props.primitive))}
        />
      }
    >
      <View
        testID={props.testID}
        class="items-center justify-center rounded-full"
        classList={{ "h-9 w-9": !small && !large, "h-7 w-7": small, "h-14 w-14": large }}
        style={{ backgroundColor: color() }}
      >
        <Image src={image()!} class={small ? "h-4 w-4" : large ? "h-8 w-8" : "h-5 w-5"} style={{ tintColor: "#ffffff" }} />
      </View>
    </If>
  );
}

// Categories the app posts itself (exchange and investment results): left
// out of the picker unless one is already chosen.
const SYSTEM = /^cat-(fx-|investment-|dividend-)/;
const CATCH_ALL = /^cat-other-(expense|income)$/;

/** A kind's top-level categories to pick from, the catch-all last. */
export function topCategories(categories: Category[], selected = ""): Category[] {
  const top = categories.filter((category) => !category.parentId && (!SYSTEM.test(category.id) || category.id === selected));
  return [...top.filter((category) => !CATCH_ALL.test(category.id)), ...top.filter((category) => CATCH_ALL.test(category.id))];
}

const COLUMNS = 5;

/** A category's tile: its badge over its name. */
function CategoryTile(props: { category: Category; testID: string; selected: boolean; small?: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      testID={`${props.testID}-${props.category.id}`}
      accessibilityLabel={categoryLabel(props.category)}
      onPress={props.onPress}
      class="items-center gap-0.5 px-0.5 py-1 active:opacity-70"
      // A hair under a fifth: five always fit on a row.
      style={{ width: "19.9%" }}
    >
      <View class="rounded-full p-0.5" style={{ borderWidth: 2, borderColor: props.selected ? token("primary") : "transparent" }}>
        <CategoryBadge size={props.small ? "sm" : "md"} id={props.category.id} name={props.category.name} />
      </View>
      {/* One line, so every row of tiles is as tall as the next. */}
      <Text
        class="line-clamp-1 text-center"
        classList={{ "font-semibold text-foreground": props.selected, "text-muted-foreground": !props.selected }}
        style={{ fontSize: 11 }}
      >
        {categoryLabel(props.category)}
      </Text>
    </View>
  );
}

/** The categories still offered: not removed, nor under a removed one (the
 * chosen one always shows). */
export function liveCategories(categories: Category[], selected = ""): Category[] {
  return categories.filter((category) => {
    if (category.id === selected) return true;
    if (category.archived) return false;
    const parent = category.parentId ? categories.find((item) => item.id === category.parentId) : undefined;
    return !parent?.archived;
  });
}

/** Picks a category in two steps: a top-level one, then (optionally) one of
 * its subcategories, which open on the row under it, on the same columns,
 * pointed at it. Each option's test id is `${testID}-${category id}`;
 * `onManage` adds Manage, which opens the category manager. */
export function CategoryPicker(props: {
  categories: Category[];
  selected: string;
  onPick: (id: string) => void;
  testID: string;
  onManage?: () => void;
}) {
  const live = () => liveCategories(props.categories, props.selected);
  const top = () => topCategories(live(), props.selected);
  const selected = () => props.categories.find((category) => category.id === props.selected);
  const openTop = () => selected()?.parentId || selected()?.id || "";
  const children = () => live().filter((category) => category.parentId !== "" && category.parentId === openTop());
  const rows = () => {
    const tiles = top();
    const out: Category[][] = [];
    for (let index = 0; index < tiles.length; index += COLUMNS) out.push(tiles.slice(index, index + COLUMNS));
    return out;
  };
  return (
    <View>
      <View class="flex-row items-center justify-between pb-1">
        <Text class="text-xs font-medium text-muted-foreground">{t("categories.title")}</Text>
        <If when={props.onManage}>
          <View
            role="button"
            testID={`${props.testID}-manage`}
            onPress={() => props.onManage?.()}
            class="flex-row items-center gap-1 rounded-full px-2 py-1 active:opacity-70"
          >
            <Icon size="sm" name="edit" color={token("muted-foreground")} />
            <Text class="text-xs text-muted-foreground">{t("categories.manage.open")}</Text>
          </View>
        </If>
      </View>
      <Each of={rows()} key={(row) => row.map((category) => category.id).join(",")}>
        {(row) => (
          <View>
            <View class="flex-row">
              <Each of={row()} key={(category) => category.id}>
                {(category) => (
                  <CategoryTile
                    category={category()}
                    testID={props.testID}
                    selected={openTop() === category().id}
                    onPress={() => props.onPick(category().id)}
                  />
                )}
              </Each>
            </View>
            <If when={row().some((category) => category.id === openTop()) && children().length > 0}>
              <View>
                {/* A caret under the category the subcategories belong to. */}
                <View class="flex-row">
                  <View style={{ width: `${row().findIndex((category) => category.id === openTop()) * 19.9}%` }} />
                  <View class="items-center" style={{ width: "19.9%" }}>
                    <Canvas
                      class="h-2 w-4"
                      draw={(cx, size) => {
                        cx.fillStyle = token("muted");
                        cx.beginPath();
                        cx.moveTo(0, size.height);
                        cx.lineTo(size.width / 2, 0);
                        cx.lineTo(size.width, size.height);
                        cx.closePath();
                        cx.fill();
                      }}
                    />
                  </View>
                </View>
                {/* On the same columns as the row above it. */}
                <View testID={`${props.testID}-children`} class="mb-1 flex-row flex-wrap rounded-(--radius) bg-muted py-1">
                  <Each of={children()} key={(category) => category.id}>
                    {(category) => (
                      <CategoryTile
                        small
                        category={category()}
                        testID={props.testID}
                        selected={props.selected === category().id}
                        onPress={() => props.onPick(props.selected === category().id ? openTop() : category().id)}
                      />
                    )}
                  </Each>
                </View>
              </View>
            </If>
          </View>
        )}
      </Each>
    </View>
  );
}

// ---------- currencies ----------

/** A currency's name in the app's language, or its code. */
export function currencyName(code: string): string {
  const key = `categories.currency.${code}`;
  const name = t(key);
  return name === key ? code : name;
}

const CURRENCY_COLORS: Record<string, string> = {
  CNY: "#DC2626",
  USD: "#16A34A",
  HKD: "#9333EA",
  EUR: "#2563EB",
  JPY: "#DB2777",
  GBP: "#0F766E",
};

/** The symbol a badge shows; one longer than two letters (HK$, CHF) gives way
 * to the code's first letter. */
function badgeSymbol(code: string): string {
  const symbol = currencySymbol(code);
  return symbol && symbol !== code && symbol.length <= 2 ? symbol : code.slice(0, 1);
}

/** A currency's flag in a circle; one without a flag (an imported code) shows
 * its symbol on a color of its own. */
export function CurrencyBadge(props: { code: string; size?: "sm" | "md" }) {
  const small = props.size === "sm";
  const flag = () => CURRENCY_FLAGS[props.code];
  return (
    <If when={flag()} else={<SymbolBadge code={props.code} small={small} />}>
      {(src) => (
        <Image
          src={src()}
          accessibilityLabel={currencyName(props.code)}
          class="rounded-full border border-border"
          classList={{ "h-6 w-6": small, "h-8 w-8": !small }}
        />
      )}
    </If>
  );
}

function SymbolBadge(props: { code: string; small: boolean }) {
  const small = props.small;
  return (
    <View
      class="items-center justify-center rounded-full"
      classList={{ "h-6 w-6": small, "h-8 w-8": !small }}
      style={{ backgroundColor: CURRENCY_COLORS[props.code] ?? hashColor(props.code) }}
    >
      <Text class={small ? "text-xs font-semibold" : "text-sm font-semibold"} style={{ color: "#ffffff" }}>
        {badgeSymbol(props.code)}
      </Text>
    </View>
  );
}

const COMMON_KEY = "wealth.currencies.common";

/** The currencies this device offers first, in its order; the rest open under
 * "more". Until the user picks them: the ones people in the app's language
 * use most. */
export const commonCurrencies = signal<string[]>(defaultCommonCurrencies());

function defaultCommonCurrencies(): string[] {
  return language() === "zh" ? ["CNY", "USD", "HKD", "JPY", "EUR"] : ["USD", "EUR", "GBP", "JPY", "CNY"];
}

export async function startCurrencies(): Promise<void> {
  const stored = await Storage.getItem(COMMON_KEY);
  if (!stored) return;
  try {
    const codes = JSON.parse(stored);
    if (Array.isArray(codes) && codes.every((code) => typeof code === "string")) commonCurrencies.set(codes);
  } catch {
    // A broken value keeps the defaults.
  }
}

/** Adds `code` to the common currencies, or takes it out. */
export function toggleCommonCurrency(code: string): void {
  const codes = commonCurrencies();
  const next = codes.includes(code) ? codes.filter((item) => item !== code) : [...codes, code];
  commonCurrencies.set(next);
  void Storage.setItem(COMMON_KEY, JSON.stringify(next));
}

/** Every currency there is to pick: the app's list, then any other the book
 * holds (from an import). */
export function allCurrencyCodes(): string[] {
  const codes = CURRENCIES.map((item) => item.code);
  for (const item of shown().currencies) if (!codes.includes(item.code)) codes.push(item.code);
  return codes;
}

/** Whether `query` names `code`: its code or its name, in any case. */
function currencyMatches(code: string, query: string): boolean {
  const text = query.trim().toLowerCase();
  return !text || code.toLowerCase().includes(text) || currencyName(code).toLowerCase().includes(text);
}

/** Makes sure the book holds `code` before an amount uses it. */
export function addBookCurrency(code: string): boolean {
  if (shown().currencies.some((item) => item.code === code)) return true;
  if (!applyPayload({ type: "add_currency", code })) return false;
  // Its rate from the day's market, when there is one.
  void syncBookRates([code]);
  return true;
}

/** An on/off switch in the app's look: a track the thumb slides along. */
export function AppSwitch(props: { checked: boolean; onChange: (checked: boolean) => void; testID: string; label: string }) {
  return (
    <Switch
      testID={props.testID}
      checked={props.checked}
      accessibilityLabel={props.label}
      hitSlop={8}
      onChange={(event) => props.onChange(event.checked)}
      trackClass="h-6 w-10 justify-center rounded-full bg-input px-0.5 transition-colors checked:bg-primary"
      thumbClass="h-5 w-5 rounded-full bg-background shadow-sm transition-transform checked:translate-x-4"
    />
  );
}

/** A currency in a list: its badge, code and name and a check when it is the
 * chosen one; with `onPick` a press picks it. `trailing` goes at the end. */
function CurrencyRow(props: {
  code: string;
  selected: boolean;
  testID: string;
  onPick?: () => void;
  trailing?: JSX.Element;
}) {
  return (
    <View
      role={props.onPick ? "button" : undefined}
      testID={props.testID}
      onPress={props.onPick}
      class="flex-row items-center gap-3 rounded-(--radius) px-2 py-2"
      classList={{ "bg-muted": props.selected, "active:opacity-70": props.onPick !== undefined }}
    >
      <CurrencyBadge code={props.code} />
      <View class="flex-1">
        <Text class="text-sm font-semibold text-foreground">{props.code}</Text>
        <Text class="text-xs text-muted-foreground">{currencyName(props.code)}</Text>
      </View>
      <If when={props.selected}>
        <Icon size="sm" name="check" color={token("primary")} />
      </If>
      {props.trailing}
    </View>
  );
}

/** Every currency with a search, each with a switch that makes it common.
 * With `onPick`, a press on a row picks it (the currency window); without,
 * the list only sets the common ones (settings). */
export function CurrencyList(props: { value?: string; onPick?: (code: string) => void; testID: string }) {
  const query = signal("");
  // In the list's own order, so a row stays where it is when it is switched.
  const codes = () => allCurrencyCodes().filter((code) => currencyMatches(code, query()));
  return (
    <View class="gap-3" testID={props.testID}>
      <Input
        testID={`${props.testID}-search`}
        value={query()}
        placeholder={t("categories.currencies.search")}
        onChange={(event) => query.set(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2 text-sm text-foreground"
      />
      <View class="flex-row items-center justify-end px-2">
        <Text class="text-xs text-muted-foreground">{t("categories.currencies.common")}</Text>
      </View>
      <View>
        <Each of={codes()} key={(code) => code}>
          {(code) => (
            <CurrencyRow
              code={code()}
              selected={props.value === code()}
              testID={`${props.testID}-${code()}`}
              onPick={props.onPick ? () => props.onPick?.(code()) : undefined}
              trailing={
                <AppSwitch
                  testID={`${props.testID}-${code()}-common`}
                  label={t("categories.currencies.star")}
                  checked={commonCurrencies().includes(code())}
                  onChange={() => toggleCommonCurrency(code())}
                />
              }
            />
          )}
        </Each>
      </View>
    </View>
  );
}

/** The currency window a picker opens for the currencies not in its list:
 * what is chosen now, and what to do with the pick; null: closed. */
const currencyWindow = signal<{ value: string; onPick: (code: string) => void } | null>(null);

/** Every currency in a window over the app (`AppWindow`). Mounted once, by
 * the shell or the first-run guide, whichever shows. */
export function CurrencyWindow() {
  const close = () => currencyWindow.set(null);
  return (
    <AppWindow
      testID="currency-window"
      closeTestID="currency-window-close"
      title={t("categories.currencies.title")}
      open={currencyWindow() !== null}
      onClose={close}
      width={440}
      height={640}
      fill
      content={() => (
        <View class="p-4">
          <If when={currencyWindow()}>
            {(request) => (
              <CurrencyList
                testID="currency-window-list"
                value={request().value}
                onPick={(code) => {
                  close();
                  request().onPick(code);
                }}
              />
            )}
          </If>
        </View>
      )}
    />
  );
}

/** The current currency as a compact button. It opens the common currencies
 * to pick in one press; "more currencies" opens every currency in a window.
 * The button is `testID`, each option `${testID}-${code}`. */
export function CurrencyPicker(props: {
  value: string;
  onPick: (code: string) => void;
  testID: string;
  /** The button reads "+ addLabel" instead of the current currency (to add
   * one to a list). */
  addLabel?: string;
  /** Only these (an account's currencies): no "more currencies"; with one,
   * the currency shows without a menu. */
  choices?: string[];
}) {
  const open = signal(false);
  const common = () => {
    if (props.choices) return props.choices;
    const codes = commonCurrencies().filter((code) => allCurrencyCodes().includes(code));
    return codes.includes(props.value) ? codes : [props.value, ...codes];
  };
  const fixed = () => props.choices !== undefined && props.choices.length <= 1;
  const pick = (code: string) => {
    if (!addBookCurrency(code)) return;
    open.set(false);
    props.onPick(code);
  };
  return (
    <Popover
      open={open() && !fixed()}
      onOpenChange={(event) => open.set(event.open && !fixed())}
      align="start"
      offset={4}
      margin={8}
      trigger={
        <View
          role="button"
          testID={props.testID}
          accessibilityLabel={props.addLabel ?? currencyName(props.value)}
          disabled={fixed()}
          class="flex-row items-center gap-1.5 self-start rounded-full border py-1 active:opacity-70"
          classList={{ "border-input pl-1 pr-2.5": !props.addLabel, "border-dashed border-input px-3": props.addLabel !== undefined }}
        >
          <If when={props.addLabel === undefined}>
            <CurrencyBadge size="sm" code={props.value} />
            <Text class="text-sm font-semibold text-foreground">{props.value}</Text>
            <If when={!fixed()}>
              <Text class="text-xs text-muted-foreground">▾</Text>
            </If>
          </If>
          <If when={props.addLabel !== undefined}>
            <Text class="py-0.5 text-sm text-foreground">{`+ ${props.addLabel ?? ""}`}</Text>
          </If>
        </View>
      }
    >
      <View class="w-64 rounded-(--radius) p-1" classList={{ "border border-border bg-card": !glassOn() }}>
        <GlassLayer round="rounded-(--radius)" />
        <Each of={common()} key={(code) => code}>
          {(code) => (
            <CurrencyRow
              code={code()}
              selected={props.value === code()}
              testID={`${props.testID}-${code()}`}
              onPick={() => pick(code())}
            />
          )}
        </Each>
        <If when={!props.choices}>
        <View class="mx-2 my-1 h-px bg-border" />
        <View
          role="button"
          testID={`${props.testID}-more`}
          onPress={() => {
            open.set(false);
            currencyWindow.set({ value: props.value, onPick: pick });
          }}
          class="flex-row items-center gap-3 rounded-(--radius) px-2 py-2 active:opacity-70"
        >
          <View class="h-8 w-8 items-center justify-center rounded-full bg-muted">
            <Icon size="sm" name="more" color={token("muted-foreground")} />
          </View>
          <Text class="flex-1 text-sm text-foreground">{t("categories.currencies.more")}</Text>
          <Text class="text-base text-muted-foreground">›</Text>
        </View>
        </If>
      </View>
    </Popover>
  );
}

/** A currency of a short list, with a × that takes it out (without
 * `onRemove`, it stays). */
export function CurrencyChip(props: { code: string; testID: string; onRemove?: () => void }) {
  return (
    <View testID={props.testID} class="flex-row items-center gap-1.5 rounded-full border border-input py-1 pl-1 pr-2">
      <CurrencyBadge size="sm" code={props.code} />
      <Text class="text-sm font-semibold text-foreground">{props.code}</Text>
      <If when={props.onRemove !== undefined}>
        <View
          role="button"
          testID={`${props.testID}-remove`}
          accessibilityLabel={t("accounts.remove", { code: props.code })}
          hitSlop={8}
          onPress={() => props.onRemove?.()}
          class="pl-0.5 active:opacity-70"
        >
          <Text class="text-sm text-muted-foreground">×</Text>
        </View>
      </If>
    </View>
  );
}

/** The common currencies alone, as chips: the first run's short form of
 * `CommonCurrencyChoices`. Adding one opens every currency in the window. */
export function CommonCurrencyChips() {
  const add = (code: string) => {
    if (!commonCurrencies().includes(code)) toggleCommonCurrency(code);
  };
  return (
    <View class="flex-row flex-wrap items-center gap-2">
      <Each of={commonCurrencies()} key={(code) => code}>
        {(code) => (
          <CurrencyChip testID={`common-currency-${code()}`} code={code()} onRemove={() => toggleCommonCurrency(code())} />
        )}
      </Each>
      <View
        role="button"
        testID="common-currency-add"
        onPress={() => currencyWindow.set({ value: "", onPick: add })}
        class="rounded-full border border-dashed border-input px-3 py-1 active:opacity-70"
      >
        <Text class="py-0.5 text-sm text-foreground">{`+ ${t("accounts.add")}`}</Text>
      </View>
    </View>
  );
}

/** Every currency with its common switch, in settings. */
export function CommonCurrencyChoices() {
  return (
    <View class="gap-3">
      <Text class="text-sm text-muted-foreground">{t("categories.currencies.commonHint")}</Text>
      <CurrencyList testID="common-currencies" />
    </View>
  );
}

// ---------- attachments ----------

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|heic|heif|bmp)$/i;

/** A file kept with a transaction (`attachments/…`), square: a photo shows
 * itself, any other file its type and name. Pressing it opens the system's
 * share sheet, from where it opens in the app that reads it. */
export function AttachmentTile(props: { attachment: Attachment; size: number; onPress?: () => void }) {
  const url = signal<string | null>(null);
  if (dataDir !== null && IMAGE_FILE.test(props.attachment.file)) {
    let found = false;
    effect(() => {
      // One recorded on another device may arrive after its transaction; the
      // ledger is shown again when it does.
      shown();
      if (found) return;
      void readDataFile(props.attachment.file)
        .then((bytes) => {
          if (!bytes || found) return;
          found = true;
          url.set(URL.createObjectURL(new Blob([bytes])));
        })
        .catch(() => {});
    });
  }
  const extension = () => /\.([a-z0-9]+)$/.exec(props.attachment.file)?.[1]?.toUpperCase() ?? "";
  const open = () => {
    if (props.onPress) return props.onPress();
    if (dataDir !== null) void Share.show({ title: props.attachment.name, files: [`${dataDir}/${props.attachment.file}`] }).catch(() => {});
  };
  return (
    <View
      role="button"
      testID={`attachment-${props.attachment.file}`}
      accessibilityLabel={props.attachment.name}
      onPress={open}
      class="items-center justify-center gap-0.5 overflow-hidden rounded-(--radius) border border-border bg-muted active:opacity-70"
      style={{ width: props.size, height: props.size }}
    >
      <If
        when={url()}
        else={
          <View class="items-center gap-0.5 px-1">
            <Icon size="sm" name="attach" color={token("muted-foreground")} />
            <Text class="text-xs font-semibold text-muted-foreground">{extension()}</Text>
            <If when={props.size >= 64}>
              <Text class="text-xs text-muted-foreground">{props.attachment.name.slice(0, 12)}</Text>
            </If>
          </View>
        }
      >
        <Image src={url() ?? ""} style={{ width: props.size, height: props.size, objectFit: "cover" }} />
      </If>
    </View>
  );
}

// ---------- banks and websites ----------

/** The bank in the app's list with this name or alias. */
export function findBank(name: string) {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return undefined;
  return BANKS.find((bank) => bank.name.toLowerCase() === wanted || bank.aliases.some((alias) => alias.toLowerCase() === wanted));
}

/** Banks whose name or alias contains the query. */
export function searchBanks(query: string, limit: number) {
  const wanted = query.trim().toLowerCase();
  const matches = wanted
    ? BANKS.filter((bank) => bank.name.toLowerCase().includes(wanted) || bank.aliases.some((alias) => alias.toLowerCase().includes(wanted)))
    : BANKS;
  return matches.slice(0, limit);
}

/** The host of what the user typed as a website (`https://www.cmbchina.com/x`
 * → `www.cmbchina.com`), or null when it is not a public host name. */
export function websiteHost(text: string): string | null {
  let host = text.trim().toLowerCase();
  if (!host) return null;
  host = host.replace(/^https?:\/\//, "");
  host = host.split(/[/?#]/)[0];
  if (/[@:]/.test(host)) return null;
  host = host.replace(/\.$/, "");
  const labels = host.split(".");
  if (host.length > 253 || labels.length < 2) return null;
  if (!labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  if (!/[a-z]/.test(labels[labels.length - 1])) return null;
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return null;
  return host;
}

/** A website's icon (its `/favicon.ico`); `fallback` while it loads and when
 * the site has none. */
export function FaviconBadge(props: { host: string; fallback: () => JSX.Element; size?: "sm" | "md"; testID?: string }) {
  const failed = signal<string | null>(null);
  return (
    <If when={failed() !== props.host} else={props.fallback()}>
      <View
        testID={props.testID}
        class="shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-card"
        classList={{ "h-6 w-6": props.size === "sm", "h-9 w-9": props.size !== "sm" }}
      >
        <Image
          src={`https://${props.host}/favicon.ico`}
          classList={{ "h-4 w-4": props.size === "sm", "h-6 w-6": props.size !== "sm" }}
          onError={() => failed.set(props.host)}
        />
      </View>
    </If>
  );
}

export function AccountTypeBadge(props: { icon: AccountType["icon"]; size?: "sm" | "md" }) {
  const badge = () => {
    const icon = props.icon;
    if ("url" in icon) {
      return <Image src={icon} class="h-full w-full" style={{ objectFit: "contain" }} />;
    }
    return (
      <View class="h-full w-full items-center justify-center" style={{ backgroundColor: icon.color }}>
        <Icon size="sm" name={icon.name} color="#ffffff" />
      </View>
    );
  };
  return (
    <View class="shrink-0 overflow-hidden rounded-full" classList={{ "h-6 w-6": props.size === "sm", "h-9 w-9": props.size !== "sm" }}>
      {badge()}
    </View>
  );
}

/** An explicit website, bank, or built-in institution icon takes precedence over the account type. */
export function AccountBadge(props: { account: Pick<Account, "kind" | "subtype" | "institution" | "website">; size?: "sm" | "md" }) {
  const icon = () => findBank(props.account.institution)?.icon ?? accountType(props.account.subtype)?.icon ?? {
    name: accountIcon(props.account.kind),
    color: accountColor(props.account.kind),
  };
  const badge = () => {
    const name = props.account.institution;
    if (name && !findBank(name) && (hasInstitutionIcon(name) || props.account.kind === "investment")) {
      return <InstitutionIconBadge name={name} size={props.size} />;
    }
    return <AccountTypeBadge size={props.size} icon={icon()} />;
  };
  return (
    <If when={props.account.website} else={badge()}>
      <FaviconBadge size={props.size} host={props.account.website} fallback={badge} />
    </If>
  );
}

// ---------- the date and time ----------

const pad2 = (value: number) => String(value).padStart(2, "0");

/** A day `offset` days from today on the device's clock, `YYYY-MM-DD`. */
function dayFromToday(offset: number): string {
  const day = new Date();
  day.setDate(day.getDate() + offset);
  return `${day.getFullYear()}-${pad2(day.getMonth() + 1)}-${pad2(day.getDate())}`;
}

/** This minute on the device's clock, `YYYY-MM-DD HH:MM`. */
export function nowMinute(): string {
  const now = new Date();
  return `${dayFromToday(0)} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
}

/** A day and its time from `YYYY-MM-DD HH:MM`, or just the day (`time` is
 * empty); null when the text is neither. */
export function splitDateTime(text: string): { date: string; time: string } | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2}))?$/.exec(text.trim());
  if (!match) return null;
  if (match[2] === undefined) return { date: match[1], time: "" };
  if (Number(match[2]) > 23 || Number(match[3]) > 59) return null;
  return { date: match[1], time: `${match[2]}:${match[3]}` };
}

/** The days the picker offers in one press, before today. */
const QUICK_DAYS = [
  { id: "today", offset: 0 },
  { id: "yesterday", offset: -1 },
  { id: "dayBefore", offset: -2 },
] as const;

/** How a moment reads on its button: Today 19:10, Yesterday 08:05, 12-11 08:05,
 * the year only when it is not this one. */
function momentLabel(date: string, time: string): string {
  const quick = QUICK_DAYS.find((day) => dayFromToday(day.offset) === date);
  const day = quick
    ? t(`categories.dateTime.${quick.id}`)
    : date.slice(0, 4) === dayFromToday(0).slice(0, 4)
      ? date.slice(5)
      : date;
  return time ? `${day} ${time}` : day;
}

/** The look of a calendar's items, drawn by `calendarItem`. */
export const CALENDAR_ITEM_CLASS =
  "group h-9 w-10 items-center justify-center rounded-(--radius) hover:bg-muted selected:bg-primary disabled:opacity-40";

/** What each item of the calendar shows; a day is `${testID}-YYYY-MM-DD`. */
export function calendarItem(item: CalendarEntry, testID: string) {
  const label = () => {
    switch (item.kind) {
      case "previous":
        return "‹";
      case "next":
        return "›";
      case "weekday":
        return t(`categories.dateTime.weekdays.${item.value}`);
      case "monthToggle":
      case "month":
        return t("categories.dateTime.month", { month: item.value });
      default:
        return String(item.value);
    }
  };
  const tone =
    item.kind === "weekday"
      ? "text-xs text-muted-foreground"
      : item.outside
        ? "text-sm text-muted-foreground group-selected:text-primary-foreground"
        : item.today
          ? "text-sm font-semibold text-primary group-selected:text-primary-foreground"
          : "text-sm text-foreground group-selected:text-primary-foreground";
  return (
    <Text testID={item.kind === "day" && item.date ? `${testID}-${item.date}` : undefined} class={tone}>
      {label()}
    </Text>
  );
}

/** The height of a row of a time wheel, and the rows it shows. */
const WHEEL_ROW = 36;
const WHEEL_ROWS = 5;

/** A column of numbers that scrolls and stops with one in the middle band:
 * the hours or the minutes. A press on a number brings it to the middle.
 * Each number is `${testID}-NN`. */
function TimeWheel(props: { count: number; value: number; testID: string; label: string; onPick: (value: number) => void }) {
  let scroll: ScrollRef | undefined;
  // Scrolls before the wheel is brought to its value (at offset 0 when it
  // first lays out) say nothing about the user's choice.
  let placed = false;
  const values = Array.from({ length: props.count }, (_, index) => index);
  const pad = WHEEL_ROW * Math.floor(WHEEL_ROWS / 2);
  const settle = (y: number) => {
    if (!placed) return;
    const index = Math.max(0, Math.min(props.count - 1, Math.round(y / WHEEL_ROW)));
    if (index !== props.value) props.onPick(index);
  };
  return (
    <Scroll
      ref={(node) => (scroll = node)}
      testID={props.testID}
      accessibilityLabel={props.label}
      scrollbar={false}
      snapToInterval={WHEEL_ROW}
      decelerationRate="fast"
      onLayout={() => {
        if (placed) return;
        scroll?.scrollTo({ y: props.value * WHEEL_ROW, animated: false });
        setTimeout(() => (placed = true), 0);
      }}
      scrollEventThrottle={16}
      onScroll={(event) => settle(event.offset.y)}
      onScrollEnd={(event) => {
        settle(event.offset.y);
        scroll?.scrollTo({ y: Math.round(event.offset.y / WHEEL_ROW) * WHEEL_ROW, animated: true });
      }}
      style={{ width: 64, height: WHEEL_ROW * WHEEL_ROWS }}
    >
      <View style={{ paddingTop: pad, paddingBottom: pad }}>
        <Each of={values} key={(value) => String(value)}>
          {(value) => (
            <View
              role="button"
              testID={`${props.testID}-${pad2(value())}`}
              accessibilityLabel={pad2(value())}
              onPress={() => {
                props.onPick(value());
                scroll?.scrollTo({ y: value() * WHEEL_ROW, animated: true });
              }}
              class="items-center justify-center"
              style={{ height: WHEEL_ROW }}
            >
              <Text
                style={{ fontVariant: ["tabular-nums"] }}
                classList={{
                  "text-xl font-semibold text-foreground": props.value === value(),
                  "text-base text-muted-foreground": props.value !== value(),
                }}
              >
                {pad2(value())}
              </Text>
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}

/** The hour and minute wheels side by side, the chosen time on a band
 * across their middle rows. */
function TimeWheels(props: { hour: number; minute: number; testID: string; onPick: (hour: number, minute: number) => void }) {
  const middle = WHEEL_ROW * Math.floor(WHEEL_ROWS / 2);
  return (
    <View class="flex-row items-center justify-center self-center" style={{ height: WHEEL_ROW * WHEEL_ROWS }}>
      <View
        class="absolute left-0 right-0 rounded-(--radius) bg-muted"
        style={{ top: middle, height: WHEEL_ROW, pointerEvents: "none" }}
      />
      <TimeWheel
        count={24}
        value={props.hour}
        testID={`${props.testID}-hour`}
        label={t("categories.dateTime.hour")}
        onPick={(hour) => props.onPick(hour, props.minute)}
      />
      <Text class="text-xl font-semibold text-foreground">:</Text>
      <TimeWheel
        count={60}
        value={props.minute}
        testID={`${props.testID}-minute`}
        label={t("categories.dateTime.minute")}
        onPick={(minute) => props.onPick(props.hour, minute)}
      />
    </View>
  );
}

/** When something happened, down to the minute, picked rather than typed: a
 * button with the moment opens today, yesterday and the day before in one
 * press, a calendar, and wheels of hours and minutes. */
export function DateTimeField(props: {
  testID: string;
  /** `YYYY-MM-DD HH:MM`, or a day alone for a transaction kept without a time. */
  value: string;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  onOpen?: () => void;
  /** Picks a day without a time; `onChange` gets `YYYY-MM-DD`. */
  dayOnly?: boolean;
  /** The look of the button. */
  class?: string;
}) {
  const open = signal(false);
  const parts = () => splitDateTime(props.value) ?? { date: dayFromToday(0), time: "" };
  const hour = () => Number((parts().time || "00:00").slice(0, 2));
  const minute = () => Number((parts().time || "00:00").slice(3));
  const set = (date: string, time: string) => props.onChange(props.dayOnly ? date : `${date} ${time || "00:00"}`);
  const wide = () => windowSize().width >= 600;
  const id = (part: string) => `${props.testID}-${part}`;

  const quickRow = () => (
    <View class="flex-row items-center" classList={{ "gap-2": wide(), "gap-1.5": !wide() }}>
      <Each of={[...QUICK_DAYS]} key={(day) => day.id}>
        {(day) => {
          const selected = () => parts().date === dayFromToday(day().offset);
          return (
            <View
              role="button"
              testID={id(day().id)}
              onPress={() => {
                set(dayFromToday(day().offset), parts().time);
                open.set(false);
              }}
              class="rounded-full border py-1.5 active:opacity-70"
              classList={{
                "border-primary bg-primary": selected(),
                "border-input": !selected(),
                "px-3.5": wide(),
                "px-2.5": !wide(),
              }}
            >
              <Text
                class="text-sm"
                classList={{ "text-primary-foreground font-medium": selected(), "text-foreground": !selected() }}
              >
                {t(`categories.dateTime.${day().id}`)}
              </Text>
            </View>
          );
        }}
      </Each>
      <If when={!props.dayOnly}>
        <View class="flex-1" />
        <View
          role="button"
          testID={id("now")}
          onPress={() => {
            props.onChange(nowMinute());
            open.set(false);
          }}
          class="rounded-full py-1.5 pl-2 active:opacity-70"
        >
          <Text class="text-sm font-medium text-primary">{t("categories.dateTime.now")}</Text>
        </View>
      </If>
    </View>
  );

  const calendar = () => (
    <Calendar
      testID={id("calendar")}
      value={parts().date}
      onChange={(event) => {
        if (typeof event.value !== "string") return;
        set(event.value.slice(0, 10), parts().time);
        if (props.dayOnly) open.set(false);
      }}
      previousAccessibilityLabel={t("categories.dateTime.previous")}
      nextAccessibilityLabel={t("categories.dateTime.next")}
      headerClass="flex-row items-center justify-between pb-1"
      rowClass="flex-row"
      itemClass={CALENDAR_ITEM_CLASS}
      renderItem={(item) => calendarItem(item, id("day"))}
    />
  );

  const timePanel = () => (
    <View class="gap-2" style={{ width: wide() ? 200 : undefined }}>
      <Text class="text-xs font-medium text-muted-foreground">{t("categories.dateTime.time")}</Text>
      <View class="flex-1 justify-center">
        <TimeWheels
          hour={hour()}
          minute={minute()}
          testID={props.testID}
          onPick={(nextHour, nextMinute) => set(parts().date, `${pad2(nextHour)}:${pad2(nextMinute)}`)}
        />
      </View>
    </View>
  );

  // The picker: under its button on computers, a sheet from the bottom on
  // phones (`panel(false)`), where a popup could not fit the screen.
  const panel = (floating: boolean) => (
    <View
      testID={id("popup")}
      class="gap-3"
      classList={{ "rounded-(--radius) border border-border bg-card p-4 shadow-lg": floating, "p-4": !floating }}
      style={floating ? { width: props.dayOnly ? 320 : 600 } : undefined}
    >
      {quickRow()}
      <View class={wide() ? "flex-row gap-5" : "gap-3"}>
        <View class="flex-1">{calendar()}</View>
        <If when={!props.dayOnly}>
          <If when={wide()}>
            <View class="w-px bg-border" />
          </If>
          {timePanel()}
        </If>
      </View>
      <If when={!props.dayOnly}>
        <View class="flex-row justify-end">
          <View
            role="button"
            testID={id("done")}
            onPress={() => open.set(false)}
            class="rounded-full bg-primary px-5 py-2 active:opacity-70"
          >
            <Text class="text-sm font-medium text-primary-foreground">{t("categories.dateTime.done")}</Text>
          </View>
        </View>
      </If>
    </View>
  );

  return (
    <>
    <Popover
      open={open() && wide()}
      onOpenChange={(event) => {
        open.set(event.open);
        if (event.open) props.onOpen?.();
      }}
      align="start"
      placement={props.dayOnly ? "bottom" : "top"}
      offset={6}
      margin={8}
      trigger={
        <View
          role="button"
          testID={props.testID}
          accessibilityLabel={`${props.accessibilityLabel} ${props.value}`}
          class={`flex-row items-center gap-1.5 active:opacity-70 ${props.class ?? ""}`}
        >
          <Icon size="sm" name="calendar" color={token("muted-foreground")} />
          <Text class="text-sm text-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {momentLabel(parts().date, parts().time)}
          </Text>
        </View>
      }
    >
      {panel(true)}
    </Popover>
    <AppWindow
      testID={id("sheet")}
      closeTestID={id("close")}
      title={props.accessibilityLabel}
      open={open() && !wide()}
      onClose={() => open.set(false)}
      width={600}
      height={560}
      content={() => panel(false)}
    />
    </>
  );
}

// ---------- the amount keypad ----------

const KEYPAD_KEY = "wealth.entry.keypad";

const WIDE_KEYPAD_KEY = `${KEYPAD_KEY}.wide`;
const narrowKeypad = signal(true);
const wideKeypad = signal(false);
const narrow = () => windowSize().width < 600;

/** Whether amounts are typed on the app's keypad: on by default on phone-width
 * windows, off on wide ones. Each width keeps its own choice on this device. */
export const keypadOn = () => (narrow() ? narrowKeypad() : wideKeypad());

export async function startKeypad(): Promise<void> {
  for (const [key, choice] of [[KEYPAD_KEY, narrowKeypad], [WIDE_KEYPAD_KEY, wideKeypad]] as const) {
    const stored = await Storage.getItem(key);
    if (stored === "on" || stored === "off") choice.set(stored === "on");
  }
}

export function setKeypad(on: boolean): void {
  (narrow() ? narrowKeypad : wideKeypad).set(on);
  void Storage.setItem(narrow() ? KEYPAD_KEY : WIDE_KEYPAD_KEY, on ? "on" : "off");
}

const OPERATORS = "+-×÷";

/** Whether an amount is a sum still to work out (`12+3`). */
export function hasOperator(text: string): boolean {
  return /\d\s*[-+×÷*/]/.test(text);
}

/** An amount after one key: digits up to `scale` decimals in each number,
 * one point per number, one operator between numbers. */
export function typeKey(text: string, key: string, scale: number): string {
  if (key === "back") return text.slice(0, -1);
  if (key === "clear") return "";
  const last = text.slice(-1);
  if (OPERATORS.includes(key)) {
    if (text === "" || text.endsWith(".")) return text;
    return OPERATORS.includes(last) ? text.slice(0, -1) + key : text + key;
  }
  const number = text.split(/[-+×÷]/).pop() ?? "";
  if (key === ".") {
    if (scale === 0 || number.includes(".")) return text;
    return number === "" ? `${text}0.` : `${text}.`;
  }
  const [whole, fraction] = number.split(".");
  if (fraction !== undefined) return fraction.length >= scale ? text : text + key;
  if (whole.length >= 12) return text;
  return whole === "0" ? text.slice(0, -1) + key : text + key;
}

/** A decimal as an exact fraction. */
function fraction(text: string): [bigint, bigint] | null {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(text);
  if (!match) return null;
  const decimals = match[2] ?? "";
  return [BigInt(match[1] + decimals), 10n ** BigInt(decimals.length)];
}

/** Works out an amount such as `12.5+3×2` (also `*` and `/`) exactly, × and ÷
 * first, and rounds the result half away from zero to `scale` decimals, in
 * minor units. A trailing operator is left out. Null when it is not a sum. */
export function evaluateAmount(text: string, scale: number): number | null {
  const cleaned = text.replace(/[,，\s¥$]/g, "").replace(/\*/g, "×").replace(/\//g, "÷").replace(/[-+×÷]$/, "");
  if (!cleaned) return null;
  const parts = cleaned.split(/([-+×÷])/);
  const terms: [bigint, bigint][] = [];
  const signs: bigint[] = [];
  let sign = 1n;
  let term: [bigint, bigint] | null = null;
  for (let index = 0; index < parts.length; index += 2) {
    const value = fraction(parts[index]);
    if (!value) return null;
    const operator = index === 0 ? "" : parts[index - 1];
    if (operator === "×" && term) term = [term[0] * value[0], term[1] * value[1]];
    else if (operator === "÷" && term) {
      if (value[0] === 0n) return null;
      term = [term[0] * value[1], term[1] * value[0]];
    } else {
      if (term) {
        terms.push(term);
        signs.push(sign);
      }
      sign = operator === "-" ? -1n : 1n;
      term = value;
    }
  }
  if (term) {
    terms.push(term);
    signs.push(sign);
  }
  let numerator = 0n;
  let denominator = 1n;
  terms.forEach(([n, d], index) => {
    numerator = numerator * d + signs[index] * n * denominator;
    denominator *= d;
  });
  const scaled = numerator * 10n ** BigInt(scale);
  const negative = scaled < 0n;
  const magnitude = negative ? -scaled : scaled;
  const rounded = (magnitude * 2n + denominator) / (denominator * 2n);
  const minor = Number(negative ? -rounded : rounded);
  return Number.isSafeInteger(minor) ? minor : null;
}

function Key(props: { label: string; testID: string; onPress: () => void; strong?: boolean; quiet?: boolean }) {
  return (
    <View
      role="button"
      testID={props.testID}
      onPress={props.onPress}
      class="flex-1 items-center justify-center rounded-(--radius) active:opacity-60"
      classList={{ "bg-primary": props.strong === true, "bg-card": !props.strong && !props.quiet, "bg-transparent": props.quiet === true }}
      style={{ minHeight: 44 }}
    >
      <Text
        class="px-1 text-center font-medium"
        classList={{
          "text-lg": props.label.length <= 2,
          "text-sm": props.label.length > 2,
          "text-primary-foreground": props.strong === true,
          "text-foreground": !props.strong,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

const KEY_IDS: Record<string, string> = { "+": "plus", "-": "minus", "×": "times", "÷": "divide", ".": "dot" };

/** Digits, a point, + − × ÷, delete, clear, hide and the main key: `=` while
 * there is a sum to work out, else `doneLabel`. Test ids `keypad-<key>`. */
export function Keypad(props: {
  onKey: (key: string) => void;
  onDone: () => void;
  onHide: () => void;
  pending: boolean;
  doneLabel: string;
}) {
  const key = (label: string, value = label) => (
    <Key label={label} testID={`keypad-${KEY_IDS[value] ?? value}`} onPress={() => props.onKey(value)} />
  );
  return (
    <View testID="keypad" class="flex-row gap-1.5 rounded-(--radius) bg-muted p-1.5">
      <View class="gap-1.5" style={{ flex: 4 }}>
        <View class="flex-row gap-1.5">{key("1")}{key("2")}{key("3")}{key("+")}</View>
        <View class="flex-row gap-1.5">{key("4")}{key("5")}{key("6")}{key("−", "-")}</View>
        <View class="flex-row gap-1.5">{key("7")}{key("8")}{key("9")}{key("×")}</View>
        <View class="flex-row gap-1.5">
          {key(".")}
          {key("0")}
          <Key quiet label="⌄" testID="keypad-hide" onPress={props.onHide} />
          {key("÷")}
        </View>
      </View>
      <View class="gap-1.5" style={{ flex: 1 }}>
        <Key label="⌫" testID="keypad-back" onPress={() => props.onKey("back")} />
        <Key label="C" testID="keypad-clear" onPress={() => props.onKey("clear")} />
        <View style={{ flex: 2 }}>
          <Key strong label={props.pending ? "=" : props.doneLabel} testID="keypad-done" onPress={props.onDone} />
        </View>
      </View>
    </View>
  );
}

// ---------- accounts ----------

/** Picks one of a list, long ones scrolled. It reads `label`, or the picked
 * option's when `selected` says it is one of these. */
export function OptionPicker(props: {
  options: { id: string; label: string }[];
  value: string;
  label: string;
  selected?: boolean;
  onPick: (id: string) => void;
  testID: string;
}) {
  const open = signal(false);
  const current = () => (props.selected ? props.options.find((option) => option.id === props.value)?.label : undefined);
  return (
    <Popover
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      align="start"
      offset={4}
      margin={8}
      trigger={
        <View
          role="button"
          testID={props.testID}
          class="max-w-full flex-row items-center gap-1.5 self-start rounded-full border px-3 py-1.5 active:opacity-70"
          classList={{ "border-primary bg-muted": props.selected === true, "border-input": !props.selected }}
        >
          <Text class="min-w-0 truncate text-xs text-foreground">{current() ? `${props.label} · ${current()}` : props.label}</Text>
          <Text class="text-xs text-muted-foreground">▾</Text>
        </View>
      }
    >
      <View class="w-64 rounded-(--radius) p-1" classList={{ "border border-border bg-card": !glassOn() }}>
        <GlassLayer round="rounded-(--radius)" />
        <Scroll style={{ maxHeight: 320, flexGrow: 0 }}>
          <Each of={props.options} key={(option) => option.id}>
            {(option) => (
              <View
                role="button"
                testID={`${props.testID}-${option().id}`}
                onPress={() => {
                  open.set(false);
                  props.onPick(option().id);
                }}
                class="flex-row items-center gap-2.5 rounded-(--radius) px-2 py-2 active:opacity-70"
                classList={{ "bg-muted": props.value === option().id }}
              >
                <Text class="min-w-0 flex-1 text-sm text-foreground">{option().label}</Text>
              </View>
            )}
          </Each>
        </Scroll>
      </View>
    </Popover>
  );
}

/** The chosen account as a chip; the accounts open beside it. The chip is
 * `testID`, each option `${testID}-${account id}`. */
export function AccountPicker(props: {
  accounts: Account[];
  value: Account | undefined;
  onPick: (id: string) => void;
  testID: string;
  label?: string;
  optionLabel?: (account: Account) => string;
}) {
  const open = signal(false);
  return (
    <Popover
      open={open()}
      onOpenChange={(event) => open.set(event.open)}
      align="start"
      offset={4}
      margin={8}
      trigger={
        <View
          role="button"
          testID={props.testID}
          accessibilityLabel={props.label}
          class="max-w-full min-w-0 flex-row items-center gap-1.5 rounded-full border border-input py-1 pl-1.5 pr-2.5 active:opacity-70"
        >
          <If when={props.value}>{(account) => <AccountBadge size="sm" account={account()} />}</If>
          <Text class="min-w-0 max-w-40 truncate text-sm text-foreground">{props.value?.name ?? props.label ?? ""}</Text>
          <Text class="text-xs text-muted-foreground">▾</Text>
        </View>
      }
    >
      <View class="w-60 rounded-(--radius) p-1" classList={{ "border border-border bg-card": !glassOn() }}>
        <GlassLayer round="rounded-(--radius)" />
        <Each of={props.accounts} key={(account) => account.id}>
          {(account) => (
            <View
              role="button"
              testID={`${props.testID}-${account().id}`}
              accessibilityLabel={props.optionLabel?.(account())}
              onPress={() => {
                open.set(false);
                props.onPick(account().id);
              }}
              class="flex-row items-center gap-2.5 rounded-(--radius) px-2 py-2 active:opacity-70"
              classList={{ "bg-muted": props.value?.id === account().id }}
            >
              <AccountBadge account={account()} />
              <Text class="flex-1 text-sm text-foreground">{account().name}</Text>
              <If when={props.value?.id === account().id}>
                <Icon size="sm" name="check" color={token("primary")} />
              </If>
            </View>
          )}
        </Each>
      </View>
    </Popover>
  );
}

/** A setting that is on or off, with what it does. */
export function SwitchRow(props: {
  title: string;
  detail: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  testID: string;
}) {
  return (
    <View class="flex-row items-center gap-4">
      <View class="min-w-0 flex-1 gap-0.5">
        <Text class="text-sm font-medium text-foreground">{props.title}</Text>
        <Text class="text-xs text-muted-foreground">{props.detail}</Text>
      </View>
      <AppSwitch checked={props.checked} onChange={props.onChange} testID={props.testID} label={props.title} />
    </View>
  );
}
