// The pieces entry forms share: category and currency pickers with their
// badges, the badge of an account's bank or website, and the amount keypad.

import { Canvas, Image, Share, signal, Storage, Text, windowSize, token, View } from "nsh";
import type { ImageAsset, JSX } from "nsh";
import type { CalendarEntry } from "nsh/base";
import { Calendar, Popover } from "nsh/base";
import { readFile } from "fs/promises";
import process from "process";
import { t } from "nsh/i18n";
import type { Account, Attachment, Category } from "wealth-native";
import { BANKS } from "./banks";
import { accountColor, accountIcon, categoryColor, categoryIcon, Icon, IconBadge } from "./icons";
import { shown } from "./state";
import { glassOn, GlassLayer } from "./appearance";
import clothes from "../assets/categories/cateic_yifu.png";
import digital from "../assets/categories/cateic_shuma.png";
import drinks from "../assets/categories/cateic_yanjiu.png";
import family from "../assets/categories/cateic_haizi.png";
import fuel from "../assets/categories/cateic_jiayou.png";
import gift from "../assets/categories/cateic_qingke.png";
import health from "../assets/categories/cateic_yiliao.png";
import home from "../assets/categories/cateic_zhufang.png";
import learning from "../assets/categories/cateic_xuexi.png";
import leisure from "../assets/categories/cateic_yule.png";
import living from "../assets/categories/cateic_shenghuofei.png";
import makeup from "../assets/categories/cateic_meizhuang.png";
import meals from "../assets/categories/cateic_yinshi.png";
import other from "../assets/categories/cateic_other.png";
import pets from "../assets/categories/cateic_pet.png";
import phone from "../assets/categories/cateic_dianhua.png";
import redIn from "../assets/categories/cateic_hongbao.png";
import redOut from "../assets/categories/cateic_fahongbao.png";
import salary from "../assets/categories/cateic_gongzi.png";
import side from "../assets/categories/cateic_waikuai.png";
import snacks from "../assets/categories/cateic_lingshi.png";
import sports from "../assets/categories/cateic_yundong.png";
import stocks from "../assets/categories/cateic_gupiao.png";
import supplies from "../assets/categories/cateic_riyongpin.png";
import transit from "../assets/categories/cateic_jiaotong.png";
import travel from "../assets/categories/cateic_lvxing.png";
import utilities from "../assets/categories/ic_cate2_shuidianmei.png";

// ---------- categories ----------

const CATEGORY_IMAGES: Record<string, ImageAsset> = {
  "cat-food": meals,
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

const COLUMNS = 4;

/** A category's tile: its badge over its name. */
function CategoryTile(props: { category: Category; testID: string; selected: boolean; small?: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      testID={`${props.testID}-${props.category.id}`}
      accessibilityLabel={categoryLabel(props.category)}
      onPress={props.onPress}
      class="w-1/4 items-center gap-1 py-1.5 active:opacity-70"
    >
      <View class="rounded-full p-0.5" style={{ borderWidth: 2, borderColor: props.selected ? token("primary") : "transparent" }}>
        <CategoryBadge size={props.small ? "sm" : "md"} id={props.category.id} name={props.category.name} />
      </View>
      <Text
        class="text-xs"
        classList={{ "font-semibold text-foreground": props.selected, "text-muted-foreground": !props.selected }}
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
 * `onManage` adds 管理, which opens the category manager. */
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
    <View class="gap-1">
      <View class="flex-row items-center justify-between">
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
                  <View style={{ width: `${row().findIndex((category) => category.id === openTop()) * 25}%` }} />
                  <View class="w-1/4 items-center">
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
                <View testID={`${props.testID}-children`} class="flex-row flex-wrap rounded-(--radius) bg-muted px-1 py-1.5">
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

function currencySymbol(code: string): string {
  const symbol = shown().currencies.find((item) => item.code === code)?.symbol ?? "";
  return symbol && symbol !== code && symbol.length <= 2 ? symbol : code.slice(0, 1);
}

export function CurrencyBadge(props: { code: string; size?: "sm" | "md" }) {
  const small = props.size === "sm";
  return (
    <View
      class="items-center justify-center rounded-full"
      classList={{ "h-6 w-6": small, "h-8 w-8": !small }}
      style={{ backgroundColor: CURRENCY_COLORS[props.code] ?? hashColor(props.code) }}
    >
      <Text class={small ? "text-xs font-semibold" : "text-sm font-semibold"} style={{ color: "#ffffff" }}>
        {currencySymbol(props.code)}
      </Text>
    </View>
  );
}

/** The current currency as a compact button; the book's currencies open
 * beside it. The button is `testID`, each option `${testID}-${code}`. */
export function CurrencyPicker(props: { value: string; onPick: (code: string) => void; testID: string }) {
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
          accessibilityLabel={currencyName(props.value)}
          class="flex-row items-center gap-1.5 self-start rounded-full border border-input py-1 pl-1 pr-2.5 active:opacity-70"
        >
          <CurrencyBadge size="sm" code={props.value} />
          <Text class="text-sm font-semibold text-foreground">{props.value}</Text>
          <Text class="text-xs text-muted-foreground">▾</Text>
        </View>
      }
    >
      <View class="w-60 rounded-(--radius) p-1" classList={{ "border border-border bg-card": !glassOn() }}>
        <GlassLayer round="rounded-(--radius)" />
        <Each of={shown().currencies} key={(item) => item.code}>
          {(item) => (
            <View
              role="button"
              testID={`${props.testID}-${item().code}`}
              onPress={() => {
                open.set(false);
                props.onPick(item().code);
              }}
              class="flex-row items-center gap-2.5 rounded-(--radius) px-2 py-2 active:opacity-70"
              classList={{ "bg-muted": props.value === item().code }}
            >
              <CurrencyBadge code={item().code} />
              <View class="flex-1">
                <Text class="text-sm font-semibold text-foreground">{item().code}</Text>
                <Text class="text-xs text-muted-foreground">{currencyName(item().code)}</Text>
              </View>
              <If when={props.value === item().code}>
                <Icon size="sm" name="check" color={token("primary")} />
              </If>
            </View>
          )}
        </Each>
      </View>
    </Popover>
  );
}

// ---------- attachments ----------

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|heic|heif|bmp)$/i;

/** A file kept with a transaction (`attachments/…`), square: a photo shows
 * itself, any other file its type and name. Pressing it opens the system's
 * share sheet, from where it opens in the app that reads it. */
export function AttachmentTile(props: { attachment: Attachment; size: number; onPress?: () => void }) {
  const url = signal<string | null>(null);
  const dir = process.dataDir;
  if (dir !== null && IMAGE_FILE.test(props.attachment.file)) {
    void readFile(`${dir}/${props.attachment.file}`)
      .then((bytes) => url.set(URL.createObjectURL(new Blob([bytes]))))
      .catch(() => url.set(null));
  }
  const extension = () => /\.([a-z0-9]+)$/.exec(props.attachment.file)?.[1]?.toUpperCase() ?? "";
  const open = () => {
    if (props.onPress) return props.onPress();
    if (dir !== null) void Share.show({ title: props.attachment.name, files: [`${dir}/${props.attachment.file}`] }).catch(() => {});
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
export function FaviconBadge(props: { host: string; fallback: () => JSX.Element; testID?: string }) {
  const failed = signal<string | null>(null);
  return (
    <If when={failed() !== props.host} else={props.fallback()}>
      <View testID={props.testID} class="h-9 w-9 items-center justify-center overflow-hidden rounded-full border border-border bg-card">
        <Image
          src={`https://${props.host}/favicon.ico`}
          class="h-6 w-6"
          onError={() => failed.set(props.host)}
        />
      </View>
    </If>
  );
}

export function BankBadge(props: { icon: ImageAsset; size?: "sm" | "md" }) {
  return <Image src={props.icon} class={props.size === "sm" ? "h-6 w-6 rounded-full" : "h-9 w-9 rounded-full"} />;
}

/** An account's badge: its website's icon, else its bank's logo, else its
 * kind's icon. */
export function AccountBadge(props: { account: Pick<Account, "kind" | "institution" | "website">; size?: "sm" | "md" }) {
  const kindBadge = () =>
    props.size === "sm" ? (
      <Icon size="sm" name={accountIcon(props.account.kind)} color={accountColor(props.account.kind)} />
    ) : (
      <IconBadge name={accountIcon(props.account.kind)} color={accountColor(props.account.kind)} />
    );
  const bank = () => findBank(props.account.institution ?? "");
  const bankOrKind = () => (bank() ? <BankBadge size={props.size} icon={bank()!.icon} /> : kindBadge());
  return (
    <If when={props.account.website} else={bankOrKind()}>
      <FaviconBadge host={props.account.website} fallback={bankOrKind} />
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

/** How a moment reads on its button: 今天 19:10, 昨天 08:05, 12-11 08:05,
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

/** What each item of the calendar shows; a day is `${testID}-YYYY-MM-DD`. */
function calendarItem(item: CalendarEntry, testID: string) {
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

/** One cell of the hour or minute grid. */
function TimeCell(props: { label: string; selected: boolean; testID: string; onPress: () => void }) {
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      onPress={props.onPress}
      class="h-8 flex-1 items-center justify-center rounded-(--radius) active:opacity-70"
      classList={{ "bg-primary": props.selected, "hover:bg-muted": !props.selected }}
    >
      <Text
        class="text-sm"
        classList={{ "text-primary-foreground font-semibold": props.selected, "text-foreground": !props.selected }}
      >
        {props.label}
      </Text>
    </View>
  );
}

/** A grid of `values`, `columns` to a row. */
function TimeGrid(props: {
  values: number[];
  columns: number;
  selected: number;
  testID: string;
  onPick: (value: number) => void;
}) {
  const rows = () => {
    const out: number[][] = [];
    for (let index = 0; index < props.values.length; index += props.columns)
      out.push(props.values.slice(index, index + props.columns));
    return out;
  };
  return (
    <View class="gap-1">
      <Each of={rows()} key={(row) => String(row[0])}>
        {(row) => (
          <View class="flex-row gap-1">
            <Each of={row()} key={(value) => String(value)}>
              {(value) => (
                <TimeCell
                  label={pad2(value())}
                  selected={props.selected === value()}
                  testID={`${props.testID}-${pad2(value())}`}
                  onPress={() => props.onPick(value())}
                />
              )}
            </Each>
          </View>
        )}
      </Each>
    </View>
  );
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const MINUTES = Array.from({ length: 12 }, (_, step) => step * 5);

/** When something happened, down to the minute, picked rather than typed: a
 * button with the moment opens today, yesterday and the day before in one
 * press, a calendar, and the hours and minutes to tap. */
export function DateTimeField(props: {
  testID: string;
  /** `YYYY-MM-DD HH:MM`, or a day alone for a transaction kept without a time. */
  value: string;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  onOpen?: () => void;
  /** The look of the button. */
  class?: string;
}) {
  const open = signal(false);
  const parts = () => splitDateTime(props.value) ?? { date: dayFromToday(0), time: "" };
  const hour = () => Number((parts().time || "00:00").slice(0, 2));
  const minute = () => Number((parts().time || "00:00").slice(3));
  const set = (date: string, time: string) => props.onChange(`${date} ${time || "00:00"}`);
  const setTime = (nextHour: number, nextMinute: number) =>
    set(parts().date, `${pad2(nextHour)}:${pad2(((nextMinute % 60) + 60) % 60)}`);
  const wide = () => windowSize().width >= 600;
  const id = (part: string) => `${props.testID}-${part}`;

  const quickRow = (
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
    </View>
  );

  const calendar = (
    <Calendar
      testID={id("calendar")}
      value={parts().date}
      onChange={(event) => {
        if (typeof event.value === "string") set(event.value.slice(0, 10), parts().time);
      }}
      previousAccessibilityLabel={t("categories.dateTime.previous")}
      nextAccessibilityLabel={t("categories.dateTime.next")}
      headerClass="flex-row items-center justify-between pb-1"
      rowClass="flex-row"
      itemClass="group h-9 w-10 items-center justify-center rounded-(--radius) hover:bg-muted selected:bg-primary disabled:opacity-40"
      renderItem={(item) => calendarItem(item, id("day"))}
    />
  );

  const timePanel = (
    <View class="gap-2" style={{ width: wide() ? 248 : undefined }}>
      <View class="flex-row items-center justify-between">
        <Text class="text-xs font-medium text-muted-foreground">{t("categories.dateTime.time")}</Text>
        <View class="flex-row items-center gap-1">
          <View
            role="button"
            testID={id("minute-down")}
            accessibilityLabel={t("categories.dateTime.minuteDown")}
            onPress={() => setTime(minute() === 0 ? (hour() + 23) % 24 : hour(), minute() - 1)}
            class="h-7 w-7 items-center justify-center rounded-full active:opacity-70 hover:bg-muted"
          >
            <Text class="text-base text-muted-foreground">−</Text>
          </View>
          <Text testID={id("time")} class="text-lg font-semibold text-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {`${pad2(hour())}:${pad2(minute())}`}
          </Text>
          <View
            role="button"
            testID={id("minute-up")}
            accessibilityLabel={t("categories.dateTime.minuteUp")}
            onPress={() => setTime(minute() === 59 ? (hour() + 1) % 24 : hour(), minute() + 1)}
            class="h-7 w-7 items-center justify-center rounded-full active:opacity-70 hover:bg-muted"
          >
            <Text class="text-base text-muted-foreground">+</Text>
          </View>
        </View>
      </View>
      <Text class="text-xs text-muted-foreground">{t("categories.dateTime.hour")}</Text>
      <TimeGrid
        values={HOURS}
        columns={6}
        selected={hour()}
        testID={id("hour")}
        onPick={(value) => setTime(value, minute())}
      />
      <Text class="pt-1 text-xs text-muted-foreground">{t("categories.dateTime.minute")}</Text>
      <TimeGrid
        values={MINUTES}
        columns={6}
        selected={minute()}
        testID={id("minute")}
        onPick={(value) => setTime(hour(), value)}
      />
    </View>
  );

  return (
    <Popover
      open={open()}
      onOpenChange={(event) => {
        open.set(event.open);
        if (event.open) props.onOpen?.();
      }}
      align="start"
      placement="top"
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
      <View
        testID={id("popup")}
        class="gap-3 rounded-(--radius) border border-border bg-card p-4 shadow-lg"
        style={{ width: wide() ? 600 : Math.min(360, windowSize().width - 16) }}
      >
        {quickRow}
        <View class={wide() ? "flex-row gap-5" : "gap-3"}>
          <View class="flex-1">{calendar}</View>
          <If when={wide()}>
            <View class="w-px bg-border" />
          </If>
          {timePanel}
        </View>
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
      </View>
    </Popover>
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
        class="text-lg font-medium"
        classList={{ "text-primary-foreground": props.strong === true, "text-foreground": !props.strong }}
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
          class="flex-row items-center gap-1.5 rounded-full border border-input py-1 pl-1.5 pr-2.5 active:opacity-70"
        >
          <If when={props.value}>{(account) => <AccountBadge size="sm" account={account()} />}</If>
          <Text class="text-sm text-foreground">{props.value?.name ?? props.label ?? ""}</Text>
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
