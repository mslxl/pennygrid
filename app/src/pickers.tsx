// The pieces entry forms share: category and currency pickers with their
// badges, the badge of an account's bank or website, and the amount keypad.

import { Image, Share, signal, Storage, platform, Text, token, View } from "nsh";
import type { ImageAsset, JSX } from "nsh";
import { Input, Popover } from "nsh/base";
import { readFile } from "fs/promises";
import process from "process";
import { t } from "nsh/i18n";
import type { Account, Attachment, Category } from "wealth-native";
import { BANKS } from "./banks";
import { accountColor, accountIcon, categoryColor, categoryIcon, Icon, IconBadge } from "./icons";
import { applyPayload, shown } from "./state";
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
  // Built-in names are translated until the user renames them.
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

function categoryImage(id: string, name: string): ImageAsset | undefined {
  if (CATEGORY_IMAGES[id]) return CATEGORY_IMAGES[id];
  for (const [pattern, image] of CATEGORY_WORDS) if (pattern.test(name)) return image;
  return undefined;
}

/** A category's icon on a round tile in its top-level category's color. */
export function CategoryBadge(props: { id: string; name: string; primitive?: string; size?: "sm" | "md" }) {
  const image = () => (props.primitive === "transfer" || props.primitive === "trade" ? undefined : categoryImage(props.id, props.name));
  const color = () => hashColor(topCategoryId(props.id));
  const small = props.size === "sm";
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
        class="items-center justify-center rounded-full"
        classList={{ "h-9 w-9": !small, "h-7 w-7": small }}
        style={{ backgroundColor: color() }}
      >
        <Image src={image()!} class={small ? "h-4 w-4" : "h-5 w-5"} style={{ tintColor: "#ffffff" }} />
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

/** Picks a category in two steps: a top-level one, then (optionally) one of
 * its subcategories, which open on the row under it. Each option's test id is
 * `${testID}-${category id}`. With `editable`, a pencil turns the grid into
 * a quick editor: rename, remove and add categories and subcategories. */
export function CategoryPicker(props: {
  categories: Category[];
  selected: string;
  onPick: (id: string) => void;
  testID: string;
  editable?: boolean;
}) {
  const editing = signal(false);
  const live = () =>
    props.categories.filter((category) => {
      if (category.id === props.selected) return true;
      if (category.archived) return false;
      const parent = category.parentId ? props.categories.find((item) => item.id === category.parentId) : undefined;
      return !parent?.archived;
    });
  const top = () => topCategories(live(), props.selected);
  const openTop = () => {
    const selected = props.categories.find((category) => category.id === props.selected);
    return selected?.parentId || selected?.id || "";
  };
  const children = () => live().filter((category) => category.parentId !== "" && category.parentId === openTop());
  const rows = () => {
    const out: Category[][] = [];
    const tiles = top();
    for (let index = 0; index < tiles.length; index += COLUMNS) out.push(tiles.slice(index, index + COLUMNS));
    return out;
  };
  const kind = () => props.categories[0]?.kind ?? "expense";

  return (
    <View class="gap-2">
      <If when={props.editable}>
        <View class="flex-row items-center justify-end">
          <View
            role="button"
            testID={`${props.testID}-edit`}
            onPress={() => editing.set(!editing())}
            class="flex-row items-center gap-1 rounded-full px-2 py-1 active:opacity-70"
            classList={{ "bg-muted": editing() }}
          >
            <Icon size="sm" name={editing() ? "check" : "edit"} color={token("muted-foreground")} />
            <Text class="text-xs text-muted-foreground">{t(editing() ? "categories.edit.done" : "categories.edit.start")}</Text>
          </View>
        </View>
      </If>
      <Each of={rows()} key={(row) => row.map((category) => category.id).join(",")}>
        {(row) => (
          <View class="gap-2">
            <View class="flex-row">
              <Each of={row()} key={(category) => category.id}>
                {(category) => (
                  <View
                    role="button"
                    testID={`${props.testID}-${category().id}`}
                    accessibilityLabel={categoryLabel(category())}
                    onPress={() => props.onPick(category().id)}
                    class="w-1/4 items-center gap-1 py-1 active:opacity-70"
                  >
                    <View
                      class="rounded-full p-0.5"
                      style={{ borderWidth: 2, borderColor: openTop() === category().id ? token("primary") : "transparent" }}
                    >
                      <CategoryBadge id={category().id} name={category().name} />
                    </View>
                    <Text
                      class="text-xs"
                      classList={{
                        "font-semibold text-foreground": openTop() === category().id,
                        "text-muted-foreground": openTop() !== category().id,
                      }}
                    >
                      {categoryLabel(category())}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
            <If when={row().some((category) => category.id === openTop()) && (children().length > 0 || editing())}>
              <View testID={`${props.testID}-children`} class="flex-row flex-wrap gap-2 rounded-(--radius) bg-muted p-2">
                <Each of={children()} key={(category) => category.id}>
                  {(category) => (
                    <View
                      role="button"
                      testID={`${props.testID}-${category().id}`}
                      onPress={() => props.onPick(props.selected === category().id ? openTop() : category().id)}
                      class="flex-row items-center gap-1.5 rounded-full py-1 pl-1 pr-3 active:opacity-70"
                      classList={{ "bg-card": props.selected === category().id }}
                      style={{ borderWidth: 1, borderColor: props.selected === category().id ? token("primary") : "transparent" }}
                    >
                      <CategoryBadge size="sm" id={category().id} name={category().name} />
                      <Text class="text-sm text-foreground">{categoryLabel(category())}</Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>
        )}
      </Each>
      <If when={editing()}>
        <CategoryEditor
          kind={kind()}
          selected={props.categories.find((category) => category.id === props.selected)}
          openTop={props.categories.find((category) => category.id === openTop())}
          onCreated={(id) => props.onPick(id)}
          onRemoved={(fallback) => props.onPick(fallback)}
        />
      </If>
    </View>
  );
}

/** Applies a category command; the message on failure, else null. */
function categoryCommand(payload: object): string | null {
  return applyPayload(payload) ? null : t("categories.edit.failed");
}

/** Rename or remove the chosen category; add a category or a subcategory. */
function CategoryEditor(props: {
  kind: string;
  selected: Category | undefined;
  openTop: Category | undefined;
  onCreated: (id: string) => void;
  onRemoved: (fallback: string) => void;
}) {
  const rename = signal(props.selected ? categoryLabel(props.selected) : "");
  const renamedId = signal(props.selected?.id ?? "");
  const added = signal("");
  const message = signal<string | null>(null);
  const current = () => {
    if (props.selected?.id !== renamedId()) {
      renamedId.set(props.selected?.id ?? "");
      rename.set(props.selected ? categoryLabel(props.selected) : "");
    }
    return props.selected;
  };
  const newest = (before: Set<string>) => shown().categories.find((category) => !before.has(category.id))?.id;
  const add = (parentId: string) => {
    const name = added().trim();
    if (!name) return;
    const before = new Set(shown().categories.map((category) => category.id));
    const failure = categoryCommand({ type: "create_category", name, kind: props.kind, parent_id: parentId });
    message.set(failure);
    if (failure) return;
    added.set("");
    const id = newest(before);
    if (id) props.onCreated(id);
  };
  return (
    <View testID="category-editor" class="gap-2 rounded-(--radius) border border-border p-3">
      <If when={current()}>
        {(category) => (
          <View class="flex-row items-center gap-2">
            <CategoryBadge size="sm" id={category().id} name={category().name} />
            <Input
              testID="category-rename"
              value={rename()}
              onChange={(event) => rename.set(event.value)}
              onSubmit={() => {
                message.set(categoryCommand({ type: "update_category", category_id: category().id, name: rename() }));
              }}
              class="min-w-0 flex-1 rounded-(--radius) border border-input bg-background px-2.5 py-1.5 text-sm text-foreground"
            />
            <View
              role="button"
              testID="category-rename-save"
              onPress={() => message.set(categoryCommand({ type: "update_category", category_id: category().id, name: rename() }))}
              class="rounded-(--radius) px-2 py-1.5 active:opacity-70"
            >
              <Text class="text-sm text-primary">{t("categories.edit.rename")}</Text>
            </View>
            <View
              role="button"
              testID="category-remove"
              onPress={() => {
                const failure = categoryCommand({ type: "update_category", category_id: category().id, archived: true });
                message.set(failure);
                if (!failure) props.onRemoved(category().parentId);
              }}
              class="rounded-(--radius) px-2 py-1.5 active:opacity-70"
            >
              <Text class="text-sm text-down">{t("categories.edit.remove")}</Text>
            </View>
          </View>
        )}
      </If>
      <View class="flex-row flex-wrap items-center gap-2">
        <Input
          testID="category-new-name"
          value={added()}
          placeholder={t("categories.edit.newPlaceholder")}
          onChange={(event) => added.set(event.value)}
          class="min-w-0 flex-1 rounded-(--radius) border border-input bg-background px-2.5 py-1.5 text-sm text-foreground"
        />
        <View role="button" testID="category-add-top" onPress={() => add("")} class="rounded-full border border-input px-3 py-1.5 active:opacity-70">
          <Text class="text-sm text-foreground">{t("categories.edit.addTop")}</Text>
        </View>
        <If when={props.openTop && !props.openTop.parentId}>
          <View
            role="button"
            testID="category-add-child"
            onPress={() => add(props.openTop?.id ?? "")}
            class="rounded-full border border-input px-3 py-1.5 active:opacity-70"
          >
            <Text class="text-sm text-foreground">{t("categories.edit.addChild", { name: categoryLabel(props.openTop) })}</Text>
          </View>
        </If>
      </View>
      <If when={message() !== null}>
        <Text class="text-xs text-down">{message() ?? ""}</Text>
      </If>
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

// ---------- the amount keypad ----------

const KEYPAD_KEY = "wealth.entry.keypad";

/** Whether amounts are typed on the app's keypad: on phones by default, off on
 * computers; the choice is kept on this device. */
export const keypadOn = signal(!platform.desktop);

export async function startKeypad(): Promise<void> {
  const stored = await Storage.getItem(KEYPAD_KEY);
  if (stored === "on" || stored === "off") keypadOn.set(stored === "on");
}

export function setKeypad(on: boolean): void {
  keypadOn.set(on);
  void Storage.setItem(KEYPAD_KEY, on ? "on" : "off");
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
