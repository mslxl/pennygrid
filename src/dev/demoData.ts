// A year of made-up entries up to today, the same at every launch of a day.
// The assets are invented and sit on an exchange no quote source knows, so
// their prices come from here alone and the demo works offline.

import { Wealth, type Snapshot } from "wealth-native";
import { onNewLedger, today } from "../data/state";

const BANK = "acc-cash-bank";
const PRICE_SCALE = 1e8;
const WEEKS = 52;
const PART = 100;

interface Asset {
  ticker: string;
  name: string;
  type: "stock" | "etf" | "fund";
  currency: "CNY" | "USD";
  /** The price a year ago, its growth over the year, and how far it swings. */
  start: number;
  growth: number;
  swing: number;
}

const ASSETS: Asset[] = [
  { ticker: "NOVA", name: "星河科技", type: "stock", currency: "USD", start: 82, growth: 0.46, swing: 0.11 },
  { ticker: "TIDE", name: "潮汐能源", type: "stock", currency: "USD", start: 41, growth: -0.18, swing: 0.08 },
  { ticker: "WORLD", name: "全球指数 ETF", type: "etf", currency: "USD", start: 210, growth: 0.13, swing: 0.03 },
  { ticker: "HARBOR", name: "港湾稳健债基", type: "fund", currency: "CNY", start: 1.12, growth: 0.04, swing: 0.004 },
];

const cents = (amount: number) => Math.round(amount * 100);

function dayBefore(days: number): string {
  const date = new Date(`${today()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/** `day` of the month `back` months ago, or null when it is still to come. */
function dayInMonth(back: number, day: number): string | null {
  const date = new Date(`${today().slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - back);
  const text = `${date.toISOString().slice(0, 8)}${String(day).padStart(2, "0")}`;
  return text <= today() ? text : null;
}

/** An asset's price `daysAgo`, in whole hundredths (ten-thousandths for funds). */
function priceOf(asset: Asset, daysAgo: number): number {
  const passed = 1 - daysAgo / 364;
  const wave = Math.sin(passed * 17 + asset.start) * 0.6 + Math.sin(passed * 41) * 0.4;
  const digits = asset.type === "fund" ? 4 : 2;
  return Number((asset.start * (1 + asset.growth * passed) * (1 + asset.swing * wave)).toFixed(digits));
}

class Commands {
  readonly list: { id: string; payload: object }[] = [];

  add(id: string, payload: object): void {
    this.list.push({ id, payload });
  }

  /** Applies what was added, in parts: one call must not hold the screen for
   * long. A command's id is `<kind>-<id>` in the ledger. */
  async apply(): Promise<Snapshot> {
    let book = Wealth.devSeed("[]", "");
    for (let from = 0; from < this.list.length; from += PART) {
      book = Wealth.devSeed(JSON.stringify(this.list.slice(from, from + PART)), new Date().toISOString());
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return book;
  }
}

function accounts(commands: Commands): void {
  const start = dayBefore(366);
  const add = (id: string, name: string, kind: string, subtype: string, currency: string, opening: number, institution = "") => {
    commands.add(id, { type: "create_account", name, kind, subtype, currency, institution });
    if (opening !== 0) {
      commands.add(`${id}-opening`, {
        type: "post_opening", account_id: `acc-${id}`, amount_minor: cents(opening), currency, occurred_on: start,
      });
    }
  };
  commands.add("fx", { type: "set_fx_rate", from_currency: "USD", to_currency: "CNY", rate_scaled: 7.1 * PRICE_SCALE, occurred_on: start });
  commands.add("cash-opening", { type: "post_opening", account_id: "acc-cash", amount_minor: cents(860), currency: "CNY", occurred_on: start });
  add("cash-bank", "工资卡", "bank", "bank", "CNY", 86_000, "招商银行");
  add("alipay", "支付宝", "wallet", "alipay", "CNY", 3_200);
  add("card", "信用卡", "credit", "credit", "CNY", 0, "招商银行");
  add("saving", "应急存款", "saving", "saving", "CNY", 30_000);
  add("broker", "美股账户", "investment", "investment", "USD", 12_000);
  add("fund", "基金账户", "investment", "fund", "CNY", 20_000);
  commands.add("card-days", { type: "configure_credit_card", account_id: "acc-card", statement_day: 5, due_day: 23 });
  for (const asset of ASSETS) {
    commands.add(`asset-${asset.ticker.toLowerCase()}`, {
      type: "create_instrument", ticker: asset.ticker, mic: "XDEM", name: asset.name, instrument_type: asset.type, currency: asset.currency,
    });
  }
}

function dailyLife(commands: Commands): void {
  let seed = 20_261;
  const random = () => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  // Category, account, note, times a month, the usual amount and the payee.
  const habits: [string, string, string, number, number, string][] = [
    ["cat-food-meals", "acc-alipay", "午餐", 9, 32, "楼下食堂"],
    ["cat-food-meals", "acc-card", "聚餐", 3, 186, "海底捞"],
    ["cat-food-snacks", "acc-alipay", "咖啡", 5, 21, "瑞幸咖啡"],
    ["cat-transport-transit", "acc-alipay", "地铁", 6, 6, "地铁"],
    ["cat-shopping-daily", "acc-card", "超市", 3, 148, "盒马"],
    ["cat-shopping-clothes", "acc-card", "衣服", 1, 420, "优衣库"],
    ["cat-entertainment-leisure", "acc-card", "电影", 1, 96, "万达影城"],
    ["cat-entertainment-sports", "acc-alipay", "羽毛球", 2, 60, ""],
    ["cat-housing-utilities", "acc-cash-bank", "水电煤", 1, 268, "国家电网"],
    ["cat-housing-phone", "acc-cash-bank", "话费宽带", 1, 129, "中国移动"],
  ];
  for (let back = 12; back >= 0; back -= 1) {
    const post = (id: string, day: number, payload: object) => {
      const on = dayInMonth(back, day);
      if (on && on > dayBefore(366)) commands.add(`${id}-${back}`, { ...payload, currency: "CNY", occurred_on: on });
    };
    post("salary", 10, { type: "post_income", account_id: BANK, category_id: "cat-salary", amount_minor: cents(21_500), description: "工资" });
    if (back === 10) {
      post("bonus", 20, { type: "post_income", account_id: BANK, category_id: "cat-bonus", amount_minor: cents(36_000), description: "年终奖" });
    }
    post("rent", 1, { type: "post_expense", account_id: BANK, category_id: "cat-housing-rent", amount_minor: cents(5_200), description: "房租" });
    post("topup", 2, { type: "post_transfer", from_account_id: BANK, to_account_id: "acc-alipay", amount_minor: cents(1_000), description: "支付宝充值" });
    post("repay", 23, { type: "post_transfer", from_account_id: BANK, to_account_id: "acc-card", amount_minor: cents(1_500), description: "信用卡还款" });
    post("reserve", 12, { type: "post_transfer", from_account_id: BANK, to_account_id: "acc-saving", amount_minor: cents(2_000), description: "存应急金" });
    post("music", 8, { type: "post_expense", account_id: "acc-card", category_id: "cat-entertainment-leisure", amount_minor: cents(15), description: "音乐会员", payee: "网易云音乐" });
    for (const [category, account, note, times, amount, payee] of habits) {
      for (let index = 0; index < times; index += 1) {
        const day = 1 + Math.floor(random() * 28);
        post(`${category}-${account}-${index}`, day, {
          type: "post_expense",
          account_id: account,
          category_id: category,
          amount_minor: cents(amount * (0.6 + random() * 0.8)),
          description: note,
          payee,
          occurred_time: `${String(9 + Math.floor(random() * 12)).padStart(2, "0")}:${String(Math.floor(random() * 60)).padStart(2, "0")}`,
        });
      }
    }
  }
  commands.add("yunnan", { type: "create_event", name: "云南旅行", start_on: dayBefore(130), end_on: dayBefore(124) });
  commands.add("trip-meal", {
    type: "post_expense", account_id: "acc-card", category_id: "cat-food-meals", amount_minor: cents(326), currency: "CNY",
    occurred_on: dayBefore(127), description: "菌子火锅", event_id: "event-yunnan",
  });
  commands.add("trip", {
    type: "post_expense", account_id: "acc-card", category_id: "cat-transport-travel", amount_minor: cents(4_680), currency: "CNY",
    occurred_on: dayBefore(130), description: "机票酒店", payee: "携程", event_id: "event-yunnan",
  });
  commands.add("work", { type: "create_event", name: "上海出差", start_on: dayBefore(9), end_on: dayBefore(8) });
  for (const [id, category, amount, note, back] of [
    ["work-hotel", "cat-transport-travel", 860, "出差住宿", 9],
    ["work-taxi", "cat-transport-travel", 186, "出差打车", 8],
    ["work-train", "cat-transport-travel", 553, "出差高铁", 9],
    ["work-dinner", "cat-food-meals", 420, "客户晚餐", 8],
    ["work-snack", "cat-food-snacks", 68, "机场咖啡", 8],
  ] as const) {
    commands.add(id, {
      type: "post_expense", account_id: "acc-card", category_id: category, amount_minor: cents(amount), currency: "CNY",
      occurred_on: dayBefore(back), description: note, reimbursable: true, event_id: "event-work",
    });
  }
  // One of each outcome: paid back, partly paid back and refused.
  commands.add("work-repaid", {
    type: "reimburse_expenses", account_id: BANK, currency: "CNY", occurred_on: dayBefore(3), close_rest: true,
    items: [
      { expense_id: "tx-work-train", amount_minor: cents(553), description: "报销 · 出差高铁" },
      { expense_id: "tx-work-dinner", amount_minor: cents(300), description: "报销 · 客户晚餐" },
    ],
  });
  commands.add("work-refused", { type: "close_reimbursements", transaction_ids: ["tx-work-snack"] });
  commands.add("headphones", {
    type: "post_expense", account_id: "acc-card", category_id: "cat-shopping-digital", amount_minor: cents(1_299), currency: "CNY",
    occurred_on: dayBefore(40), description: "耳机",
  });
  commands.add("headphones-refund", {
    type: "post_refund", account_id: "acc-card", expense_id: "tx-headphones", amount_minor: cents(300), currency: "CNY",
    occurred_on: dayBefore(35), description: "耳机差价退款",
  });
}

function investments(commands: Commands, book: Snapshot): void {
  const idOf = (ticker: string) => book.instruments.find((item) => item.ticker === ticker)?.id ?? "";
  for (const asset of ASSETS) {
    for (let week = WEEKS; week >= 0; week -= 1) {
      commands.add(`price-${asset.ticker.toLowerCase()}-${week}`, {
        type: "set_manual_price",
        instrument_id: idOf(asset.ticker),
        price_scaled: Math.round(priceOf(asset, week * 7) * PRICE_SCALE),
        currency: asset.currency,
        occurred_on: dayBefore(week * 7),
      });
    }
  }
  const trade = (id: string, ticker: string, side: "buy" | "sell", units: number, week: number, fee = 0) => {
    const asset = ASSETS.find((item) => item.ticker === ticker);
    if (!asset) return;
    commands.add(`trade-${id}`, {
      type: "record_trade",
      account_id: asset.type === "fund" ? "acc-fund" : "acc-broker",
      instrument_id: idOf(ticker),
      side,
      quantity_scaled: units * PRICE_SCALE,
      price_scaled: Math.round(priceOf(asset, week * 7) * PRICE_SCALE),
      fee_minor: cents(fee),
      occurred_on: dayBefore(week * 7),
    });
  };
  trade("1", "WORLD", "buy", 20, 50, 1);
  trade("2", "NOVA", "buy", 30, 46, 1);
  trade("3", "HARBOR", "buy", 10_000, 45);
  trade("4", "TIDE", "buy", 60, 40, 1);
  trade("5", "NOVA", "buy", 10, 30, 1);
  trade("6", "NOVA", "sell", 15, 18, 1);
  trade("7", "TIDE", "sell", 25, 12, 1);
  trade("8", "HARBOR", "buy", 4_000, 10);
  trade("9", "WORLD", "buy", 5, 6, 1);
  for (const [index, week] of [39, 26, 13].entries()) {
    commands.add(`dividend-${index}`, {
      type: "record_investment_income", account_id: "acc-broker", instrument_id: idOf("WORLD"), kind: "dividend",
      gross_minor: cents(18 + index), tax_minor: cents(1.8), currency: "USD", occurred_on: dayBefore(week * 7),
    });
  }
  commands.add("core", { type: "create_portfolio", name: "长期组合", account_ids: ["acc-broker", "acc-fund"] });
  commands.add("benchmark", { type: "set_benchmark", instrument_id: idOf("WORLD") });
  commands.add("targets", {
    type: "set_allocation_targets",
    dimension: "type",
    tolerance_bps: 500,
    targets: [
      { id: "etf", weight_bps: 5_000 },
      { id: "stock", weight_bps: 3_000 },
      { id: "fund", weight_bps: 1_500 },
      { id: "cash", weight_bps: 500 },
    ],
  });
}

function planning(commands: Commands): void {
  const month = today().slice(0, 7);
  commands.add("month", {
    type: "create_budget", name: "本月预算", period: "month", period_key: month,
    targets: [
      { scope: "total", amount_minor: cents(9_500) },
      { scope: "category", target_id: "cat-food", amount_minor: cents(1_200) },
      { scope: "category", target_id: "cat-shopping", amount_minor: cents(800) },
    ],
  });
  // From tomorrow on: the past year is posted above.
  commands.add("gym", {
    type: "create_plan", name: "健身房", kind: "expense", account_id: "acc-card", category_id: "cat-entertainment-sports",
    amount_minor: cents(299), currency: "CNY", frequency: "monthly", start_on: dayBefore(-1), auto_post: false,
  });
  const year = Number(today().slice(0, 4));
  commands.add("reserve", {
    type: "create_goal", goal_type: "custom", name: "应急金", currency: "CNY", target_minor: cents(100_000), amount_mode: "nominal",
    target_on: `${year + 2}-12-31`, linked_account_ids: ["acc-saving"], monthly_contribution_minor: cents(2_000),
  });
  commands.add("retirement", {
    type: "create_goal", goal_type: "retirement", name: "退休", currency: "CNY", target_minor: cents(3_000_000), amount_mode: "real",
    target_on: `${year + 26}-12-31`, linked_account_ids: ["acc-broker", "acc-fund", BANK], monthly_contribution_minor: cents(6_000),
  });
  commands.add("retirement-plan", {
    type: "save_fire_plan", goal_id: "goal-retirement", birth_year: year - 34, retirement_age: 60, end_age: 90,
    retirement_spending_minor: cents(120_000), current_spending_minor: cents(100_000),
    expected_return_bps: 600, inflation_bps: 250, volatility_bps: 1_500, fee_bps: 30, effective_tax_bps: 0,
    withdrawal_bps: 400, lean_percent: 80, fat_percent: 130,
    income_streams: [{
      id: "pension", name: "养老金", stream_type: "pension", annual_amount_minor: cents(48_000),
      start_age: 63, end_age: 0, inflation_adjusted: true, taxable: false,
    }],
  });
}

onNewLedger(async () => {
  const setup = new Commands();
  accounts(setup);
  const book = await setup.apply();
  const rest = new Commands();
  dailyLife(rest);
  investments(rest, book);
  planning(rest);
  return rest.apply();
});
