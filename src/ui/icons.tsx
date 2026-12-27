// Line icons on a 24×24 grid (Lucide-like strokes),
// drawn with Path2D, plus the maps from account kinds, categories, plan types
// and settings rows to an icon.

import { Canvas, Path2D, token, View } from "nsh";

const HOME = "M3 10 L12 3 L21 10 V20 a1 1 0 0 1 -1 1 H4 a1 1 0 0 1 -1 -1 Z M9 21 V13 h6 v8";
const TREND = "M22 7l-8.5 8.5-5-5L2 17 M16 7h6v6";
const CARD = "M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z M2 10h20 M6 15h4";
const RECEIPT = "M4 2v20l3-2 3 2 3-2 3 2 3-2 3 2V2l-3 2-3-2-3 2-3-2-3 2Z M8 9h8 M8 13h6";
const ARROWS = "M4 7h16 M16 3l4 4-4 4 M20 17H4 M8 13l-4 4 4 4";
const HEART = "M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z";
const TAG = "M12 2H2v10l9.3 9.3a1 1 0 0 0 1.4 0l8.6-8.6a1 1 0 0 0 0-1.4Z M7 7h.5";
const SLIDERS = "M4 21v-7 M4 10V3 M12 21v-9 M12 8V3 M20 21v-5 M20 12V3 M1 14h6 M9 8h6 M17 16h6";
const CALENDAR = "M8 2v4 M16 2v4 M3 10h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z";
const COIN = "M12 2v20 M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6";
const PIGGY = "M4 12a8 6 0 1 0 16 0a8 6 0 1 0-16 0 M12 6V3 M8 17v4 M16 17v4 M20 11h2";
const GIFT = "M3 8h18v4H3Z M12 8v13 M19 12v9H5v-9 M12 8C11 3 7 3 7 5.5S10 8 12 8 M12 8c1-5 5-5 5-2.5S14 8 12 8";

export const ICONS: Record<string, string> = {
  // navigation
  record: "M12 5v14 M5 12h14",
  expense: "M12 5v14 M19 12l-7 7-7-7",
  income: "M12 19V5 M5 12l7-7 7 7",
  edit: "M12 20h9 M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z",
  attach: "M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5",
  calendar: "M8 2v4 M16 2v4 M3 10h18 M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z",
  discount: "M12 2H2v10l9.3 9.3a1 1 0 0 0 1.4 0l8.6-8.6a1 1 0 0 0 0-1.4Z M7 7h.5 M9 15l6-6",
  reimburse: "M4 2v20l3-2 3 2 3-2 3 2 3-2 3 2V2l-3 2-3-2-3 2-3-2-3 2Z M9 12l2 2 4-4",
  exclude: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M5.6 5.6l12.8 12.8",
  note: "M4 6h16 M4 12h16 M4 18h10",
  keyboard: "M2 6a1 1 0 0 1 1-1h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z M6 9h.5 M10 9h.5 M14 9h.5 M18 9h.5 M6 12.5h.5 M10 12.5h.5 M14 12.5h.5 M18 12.5h.5 M7 16h10",
  home: HOME,
  activity: "M8 6h13 M8 12h13 M8 18h13 M3.5 6h.5 M3.5 12h.5 M3.5 18h.5",
  inbox: "M22 12h-6l-2 3h-4l-2-3H2 M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6Z",
  analytics: "M3 3v18h18 M8 17v-4 M13 17V7 M18 17v-8",
  plans: CALENDAR,
  assets: "M3 7h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12 M16 14h.5",
  settings: SLIDERS,
  more: "M5 12h.5 M12 12h.5 M19 12h.5",
  search: "M3 11a8 8 0 1 0 16 0a8 8 0 1 0-16 0 M21 21l-4.3-4.3",
  filter: "M22 3H2l8 9.5V19l4 2v-8.5Z",
  check: "M20 6 9 17l-5-5",
  close: "M18 6 6 18 M6 6l12 12",
  back: "M15 18l-6-6 6-6",
  forward: "M9 18l6-6-6-6",
  // account kinds
  qr: "M3 3h7v7H3Z M14 3h7v7h-7Z M3 14h7v7H3Z M14 14h3v3h-3Z M18 18h3v3h-3Z M6 6h1 M17 6h1 M6 17h1",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6Z M9 12h6",
  cash: "M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5 M16 14h.5",
  bank: "M3 21h18 M3 10h18 M5 6l7-3 7 3 M4 10v11 M20 10v11 M8 14v3 M12 14v3 M16 14v3",
  credit: CARD,
  loan: COIN,
  saving: PIGGY,
  investment: TREND,
  property: HOME,
  vehicle: "M5 17h14 M3 17v-5l2-5h14l2 5v5 M3 12h18 M7 17v2 M17 17v2",
  collectible: "M6 3h12l4 6-10 12L2 9Z M2 9h20 M12 21 9 9l3-6 3 6-3 12",
  other: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M8 12h.5 M12 12h.5 M16 12h.5",
  // categories
  food: "M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2 M7 2v20 M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3 M21 15v7",
  transport: "M6 3h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z M4 11h16 M8 18v3 M16 18v3 M8 15h.5 M16 15h.5",
  shopping: "M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z M3 6h18 M16 10a4 4 0 0 1-8 0",
  housing: HOME,
  entertainment: "M2 4h20v16H2Z M7 4v16 M17 4v16 M2 9h5 M2 15h5 M17 9h5 M17 15h5",
  health: HEART,
  salary: "M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5 M16 14h.5",
  bonus: GIFT,
  interest: "M19 5 5 19 M5 6.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0 M16 17.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0",
  fx: ARROWS,
  fee: RECEIPT,
  gain: TREND,
  adjust: SLIDERS,
  tag: TAG,
  // plan types and forms
  repeat: "M17 2l4 4-4 4 M3 11v-1a4 4 0 0 1 4-4h14 M7 22l-4-4 4-4 M21 13v1a4 4 0 0 1-4 4H3",
  installment: CARD,
  budget: "M12 3a9 9 0 1 0 9 9h-9Z M15 3.5A9 9 0 0 1 20.5 9H15Z",
  goal: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0 M11 12h2",
  trade: ARROWS,
  split: "M16 3h5v5 M8 3H3v5 M12 22v-8.3a4 4 0 0 0-1.2-2.8L3 3 M21 3l-6.4 6.4",
  option: "M12 2 2 7l10 5 10-5Z M2 17l10 5 10-5 M2 12l10 5 10-5",
  bond: RECEIPT,
  dividend: COIN,
  price: TAG,
  opening: "M4 4h16v16H4Z M4 9h16 M9 9v11",
  // settings rows
  books: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5Z M4 19.5V22h16v-5",
  capture: "M3 7V5a2 2 0 0 1 2-2h2 M17 3h2a2 2 0 0 1 2 2v2 M21 17v2a2 2 0 0 1-2 2h-2 M7 21H5a2 2 0 0 1-2-2v-2 M7 12h10",
  import: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3",
  sync: "M21 12a9 9 0 0 1-15 6.7L3 16 M3 12a9 9 0 0 1 15-6.7L21 8 M21 3v5h-5 M3 21v-5h5",
  relay: "M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9Z",
  members: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M5 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M22 21v-2a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8",
  identity: "M15.5 7.5 19 4 M21 2l-9.6 9.6 M2 15.5a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0",
  security: "M5 11h14v10H5Z M7 11V7a5 5 0 0 1 10 0v4",
  backup: "M3 3h18v5H3Z M5 8v13h14V8 M10 12h4",
  terminal: "M4 17l6-5-6-5 M12 19h8",
  audit: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z M14 2v6h6 M8 13h8 M8 17h8",
  language: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M3 12h18 M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18",
  widgets: "M3 3h7v7H3Z M14 3h7v7h-7Z M14 14h7v7h-7Z M3 14h7v7H3Z",
  periods: CALENDAR,
  appearance: "M12 3a9 9 0 1 0 0 18c1 0 1.5-.7 1.5-1.5 0-.4-.2-.8-.4-1.1-.3-.3-.4-.6-.4-1 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.4-4-8-9-8Z M7.5 10.5h.5 M12 7.5h.5 M16.5 10.5h.5",
  sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z",
};

export function Icon(props: { name: string; color?: string; size?: "sm" | "md" }) {
  return (
    <Canvas
      class={props.size === "sm" ? "h-4 w-4" : "h-5 w-5"}
      draw={(cx, size) => {
        cx.scale(size.width / 24, size.height / 24);
        cx.strokeStyle = props.color ?? token("muted-foreground");
        cx.lineWidth = 2;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        cx.stroke(new Path2D(ICONS[props.name] ?? ICONS.tag));
      }}
    />
  );
}

/** An icon in a tinted circle: list rows lead with it. */
export function IconBadge(props: { name: string; color: string }) {
  return (
    <View class="h-9 w-9 items-center justify-center rounded-full" style={{ backgroundColor: `${props.color.slice(0, 7)}22` }}>
      <Icon name={props.name} color={props.color} />
    </View>
  );
}

const PALETTE = ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"] as const;

export function accountIcon(kind: string): string {
  const own: Record<string, string> = { wallet: "qr", prepaid: "credit", social: "shield" };
  return own[kind] ?? (ICONS[kind] ? kind : "other");
}

export function accountColor(kind: string): string {
  const liability = kind === "credit" || kind === "loan" || kind === "payable";
  if (liability) return token("down");
  const index = ["cash", "bank", "saving", "investment", "property", "vehicle", "collectible", "wallet", "prepaid", "social"].indexOf(kind);
  return token(PALETTE[(index < 0 ? 4 : index) % PALETTE.length]);
}

// The built-in category ids first, then the user's names by keyword.
const CATEGORY_IDS: Record<string, string> = {
  "cat-food": "food",
  "cat-transport": "transport",
  "cat-shopping": "shopping",
  "cat-housing": "housing",
  "cat-entertainment": "entertainment",
  "cat-health": "health",
  "cat-salary": "salary",
  "cat-bonus": "bonus",
  "cat-interest": "interest",
  "cat-fx-loss": "fx",
  "cat-fx-gain": "fx",
  "cat-investment-fee": "fee",
  "cat-investment-tax": "fee",
  "cat-investment-loss": "gain",
  "cat-investment-gain": "gain",
  "cat-dividend-income": "dividend",
  "cat-opening": "opening",
  "cat-suspense": "adjust",
  "cat-valuation": "adjust",
};
const CATEGORY_WORDS: [RegExp, string][] = [
  [/餐|饭|食|吃|咖啡|外卖|food|meal|dining|coffee/i, "food"],
  [/交通|车|地铁|公交|打车|油|transport|taxi|fuel/i, "transport"],
  [/购物|超市|衣|shop|grocer/i, "shopping"],
  [/房|租|居|水电|物业|rent|hous|utilit/i, "housing"],
  [/娱乐|游戏|电影|旅|entertain|game|movie|travel/i, "entertainment"],
  [/医|药|健康|health|medic/i, "health"],
  [/工资|薪|salary|wage/i, "salary"],
  [/奖|红包|礼|bonus|gift/i, "bonus"],
  [/利息|interest/i, "interest"],
];

export function categoryIcon(id: string, name: string, primitive?: string): string {
  if (primitive === "transfer") return "fx";
  if (primitive === "trade") return "trade";
  if (CATEGORY_IDS[id]) return CATEGORY_IDS[id];
  for (const [pattern, icon] of CATEGORY_WORDS) if (pattern.test(name)) return icon;
  return "tag";
}

export function categoryColor(icon: string): string {
  const order = ["food", "transport", "shopping", "housing", "entertainment", "health", "salary", "bonus"];
  const index = order.indexOf(icon);
  return index < 0 ? token("muted-foreground") : token(PALETTE[index % PALETTE.length]);
}
