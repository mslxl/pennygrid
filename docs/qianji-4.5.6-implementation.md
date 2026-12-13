# Qianji 4.5.6 Supplementary Research: Implementation Methods · UI Structure · Chart Types · Interactions

> Companion document: `qianji-apk-4.5.6.md` (feature/UI/chart inventory)
> This document adds three things missing from the inventory: the **code-level implementation flow**, **what the screens look like**, and **the type and interaction parameters of each chart**.
> Evidence directories: `apktool_out/` (resources), `jadx_out/sources/` (decompiled Java, JADX 1.5.6). Line numbers refer to those directories.
> Scope: pure static analysis. The "what the screens look like" below is a **structural wireframe** reconstructed from layout XML plus the dp/colors/strings in code, not a runtime screenshot; actual pixels vary with theme, font scaling, and data.

---

## 1. Implementation methods

### 1.1 Record: from tapping save to persisting, deducting assets, and notifying refresh

This is the app's main path, spanning 5 segments.

**① Keyboard event → host callback**

The record page's keyboard is a custom-drawn `ui/calculator/CalculatorView` (`res/layout/view_calculator.xml`). The save button `calculator_btn_save` is bound to the interface `CalculatorView.b.onSave()` (`ui/calculator/CalculatorView.java:281-287`).

`AddBillActivity` implements this interface, with an **800ms debounce**:

```java
// bill/add/AddBillActivity.java:174-180
public void onSave() {
    if (System.currentTimeMillis() - this.f9627a > 800) {
        AddBillActivity.this.W2(false);   // false = 不"再记一笔"
    }
    this.f9627a = System.currentTimeMillis();
}
```
The "save and record another" path goes through `onContinue()` → `W2(true)` (`:169`).

**② W2(): validation chain**

`AddBillActivity.W2(boolean)` (starting at `:1002`) intercepts in order; any failure shows a toast/shake and does not persist:

| Order | Validation | Failure behavior |
|---|---|---|
| 1 | Whether the book is expired (membership) `ek.c.checkBookExpired` | Not saved |
| 2 | Whether the fee/coupon is empty (only for payment-on-behalf bills `G1()&&f2()`) | `fee_is_none` |
| 3 | A reimbursed bill may not change account/book | `error_can_not_edit_baoxiaoed_bill_*` |
| 4 | Amount > 0 (`K1()`) | Shake the amount box `il.q.shakeView` |
| 5 | Amount < 1e10 | `alert_too_large_value` |
| 6 | Whether the image upload is ready `nd.o.imagePrepared()` | `error_bill_image_not_preapred` |
| 7 | Discount/fee ≤ amount | `fee_can_not_large_than_money` / `coupon_can_not_large_than_money` |

After passing, it calls the current bill-type page `ld.n0.x0(...)` (`:1053`).

**③ Assembling the Bill**

`ld/n0.x0()` (`ld/n0.java:56-110`) writes the UI state into `Bill`:

```
billid      = bb.h.f()            // 新建时生成全局 ID
type        = getBillType()       // 0 支出 / 1 收入 / 2 转出 / 3 转入 / 5 支出(报销子单) / 10,11
userid      = gb.b.getInstance().getLoginUserID()
bookId      = 当前账本
money       = K1()，若带优惠则 bb.j.j(K1(), |优惠|)   // 减
timeInSec   = 选择时间的秒
remark/tagList/images/flag/currencyExtra
status      = 2                   // 2 = 待同步
bill.setMoney(d12); ... new dbhelper.n().saveOrUpdateBill(bill);
```

`saveOrUpdateBill` only does `insertOrReplace` (`data/db/dbhelper/n.java` → `com/mutangtech/qianji/data/db/dbhelper/h.java:47`, GreenDAO); **it does not compute balances at the SQL layer**.

**④ Asset balance: incremental "revert old + record new"**

The real balance logic is in `qe/b.processBillAssetForCommon(bill, newAsset, newMoney)` (`qe/b.java:101-145`), called by each bill-type page on save (for the expense page see `com/mutangtech/qianji/bill/add/a.java:208`). Algorithm:

```
旧账户 (bill.assetid > 0):
    支出 type∈{0,5} → asset.money = money - oldBillMoney     // 撤销旧支出
    收入 type∈{1,11} → asset.money = money + oldBillMoney
新账户 (assetAccount):
    支出 → asset.money = money - newMoney
    收入 → asset.money = money + newMoney
若旧账户 == 新账户且金额未变 → 直接 return（幂等）
每次变动后 insertOrReplace + 广播 ACTION_ASSET_CHANGED_SINGLE / ACTION_ASSET_CHANGED_LOCAL
```
Amount addition/subtraction always goes through `bb.j.e` (BigDecimal add) / `bb.j.j` (BigDecimal subtract) to avoid floating-point error (`bb/j.java:38-82`).
Transfers are a separate path: `processBillAssetForTransfer` (`qe/b.java:116`), first transferring out from `bill.getFromid()` then transferring in to `bill.getTargetid()`, each side offset by `transFee`, and cross-currency handled via `currencyExtra.targetValue` (`qe/b.java:5-28`).

**⑤ Notification and refresh**

At the end of `ld/n0.x0` → `qe.c.onAddBill(bill, isEdit)` (`qe/c.java:110`) sends the `ACTION_BILL_SUBMIT` local broadcast, then `fh.c.startPush()` enqueues sync.
The home page `ud/o`, statistics page `vg/q`, and unsynced page `yj/h` all register this action (`ud/o.java:594`, `vg/q.java:379`), and re-query the list on receipt.

> Side note: bill deletion goes through `qe/c.deleteSingleBill` (`:343`), which first reverses the asset impact by type (transfers/reimbursements/debts each have their own branch), then deletes the row and broadcasts.

### 1.2 Statistics: one pass, normalized into BillStatItem

The statistics page does not run SQL aggregation; it **retrieves the bills and aggregates them in memory**:

1. The Presenter queries bills by filter conditions (`dbhelper.n.listBy...`; the date range is given by `DateFilter`).
2. `dbhelper.n.A(...)` (`com/mutangtech/qianji/data/db/dbhelper/n.java:1076` onward) builds the `ug.g` result object, converting each row into a `BillStatItem`:

```java
// data/model/BillStatItem.java:66-110（节选）
double moneyForStat = bill.getMoneyForStat(str);
double totalRefundMoneyStat = bill.getTotalRefundMoneyStat(str);
boolean notCount = !z10 ? bill.isNotCount() : bill.isNotBudget();
if (bill.isAllSpend()) {
    if (totalRefundMoneyStat > 0) {                 // 有退款
        moneyForStat = bb.j.j(moneyForStat, totalRefundMoneyStat);
        if (moneyForStat > 0) setSpend(moneyForStat);
        else { setRefundIncome(abs(moneyForStat)); moneyForStat = 0; }
    } else setSpend(moneyForStat);
    if (notCount) setSpend(0);                      // 不计入统计 → 归零
}
```
   Normalization rules: refunds offset; a refund exceeding the amount becomes "refund income"; `notCount` (excluded from income/expense) → 0; reimbursements split by `bxSpend/bxIncome`; transfers record only the fee and transfer amount (`transfer/transferFee`) and do not count as income/expense.
3. In the same loop, accumulate `BillStatItem` into a `HashMap` by "day / month / year", and accumulate category aggregation `CategoryStat` and member aggregation `ug.e` (`n.java:1145-1200`).
4. The view layer `vg.q` binds the list → `sg.h` hands `ug.g` to `sg.a`/`dh.c`/`rg.f`/`rg.b` to draw charts (see Section 3).

Why designed this way: charts with 30 days per month and 12 points per year need **zero-filling per day** (dates with no bills must still draw 0), and a single in-memory pass is simplest; `BillStatItem` is exactly this "atomic value before zero-filling".

### 1.3 Auto-recording: accessibility event → page rule → field extraction → AI fallback

Four stages, all in `com.google.android.accessibility.selecttospeak.SelectToSpeakService`:

**① Event entry and debounce**

```java
// SelectToSpeakService.java:606-680（节选）
onAccessibilityEvent(event) {
    if (服务开关关闭) return;
    String pkg = event.getPackageName();
    if (!t9.b.a(pkg)) return;                      // 不在 8 个受支持包名内
    AccessibilityNodeInfo src = event.getSource();
    AccessibilityNodeInfo root = E(src);           // 取可用根节点
    if (t9.b.c(event, root)) {                     // 是否符合该 App 的窗口过滤
        if (支付宝) { G(pkg, root, win, 160ms, "alipay_fast"); G(..., 450ms, "alipay_fallback"); }
        else        { G(pkg, root, win, 微信 ? 150ms : 300ms, ...); }
    }
}
```
`G()` records a pending batch keyed by `windowId + passName`; subsequent events in the same window only update the node and count. `y()` waits for the page to stabilize with `Handler.postDelayed(160/300/450ms)`—this is **multi-frame merging**, avoiding grabbing half-finished content during payment-page animations.

**② Page recognition: rule DSL**

- `t9/b` is the app → ruleset mapping, with one group for each of the 8 apps: WeChat `ca/i` (13 rules), Alipay `ca/a` (16 rules), UnionPay `ca/h`, Douyin `ca/b`, JD `ca/c`, Meituan `ca/d`, Meituan Waimai `ca/e`, Pinduoduo `ca/f`.
- Each rule is a class in `ca.*` that declares "page type + matcher list". There are 6 matcher primitives (`s9/g.java`): `EXACT_TEXT`, `CONTAINS_TEXT`, `STARTS_WITH_TEXT`, `ENDS_WITH_TEXT`, `REGEX_TEXT`, `ID_MATCH`, optionally with a widget type (e.g. `s9.a.ImageView`).
- Example: WeChat "group red packet details" (`ba/d.java`)

```java
new s9.l(ENDS_WITH_TEXT, "的红包")
new s9.l(EXACT_TEXT, "元")
new s9.l(REGEX_TEXT, "^已?领取(\\d+)/(\\d+)个(，共(\\d+\\.\\d{2})/(\\d+\\.\\d{2})元)?$")
new s9.l(EXACT_TEXT, "返回", ImageView)
new s9.l(EXACT_TEXT, "更多", ImageView)
```
Matching logic `t9/a.b()`: **all ID-type matchers must pass + text-type matchers are searched one by one in the DFS node list**, and the page matches only if all hit. Rules are tried in order, and the first hit returns first.

**③ Field extraction: 59 page types → 59 parsers**

`i9/d` registers 55+ `pageType → parser` mappings, covering 12 WeChat types (transfer/red packet/payment received/withdrawal/top-up/bill details), 16 Alipay types (payment success/transfer/top-up/withdrawal/red packet/QR payment/Yu'ebao earnings and transfers in/out), 4 UnionPay types, 5 JD types, 2 Taobao types, 3 Pinduoduo types, and 5 each for Meituan/Douyin.

Parsers implement `i9.k` and extract fields from the matched nodes via regex; for example WeChat bill details (`r9/b.java`) use three regexes to get the "amount", "merchant", and "order number" respectively, then assemble them into `com.litangtech.qianji.auto.model.BillInfo`.

**④ Fallback: AI smart matching**

When no rule matches, `auto/floatview/fillmode/AiBillFillMode` calls `wc.h.matchA11yTextSync`, sending the page text (truncated to 4096 chars) along with the categories, assets, and source app to `{host}emmav2/a11y2billv2`, then fills the bill with the returned result. The request carries `X-Api-Key/X-Timestamp/X-Signature` (HMAC-SHA256, with the key hardcoded, see main report 6.4). The quota is `quotaMode=month`, 2000 calls per month.

**⑤ Persisting**

The result is passed to `auto/floatview/AutoBillFloatingService`, which pops up a floating confirmation window (`TYPE_APPLICATION_OVERLAY`, bottom-aligned). After the user confirms, `AutoBillFloatingView` calls `qe.c.onAddBill` + `qe.b.processBillAssetForCommon` (`AutoBillFloatingView.java:1768, 2218`), sharing the same persist/deduct-asset path as manual recording.

### 1.4 Import/export

**Import** (`dataimport/`): only accepts CSV/XLS/XLSX (manifest MIME filter + the `import_file_type_error` string). The flow is "choose platform template (Alipay/WeChat, `ef/a`'s `isAlipay()`=id 66, `isWeiXin()`=id 102) → parse file → preview (list of new accounts/categories/tags, `import_new_*` strings) → confirm". There are two hard constraints:

- The same file cannot be imported twice (`import_repeat_hint`), recorded in the `ImportPack` table;
- An import that would create too many accounts/categories is rejected (`import_error_too_many_assets/category`).

Parsing uses Apache POI (`org.apache.poi.ss.usermodel`), mapping rows to `Bill`; import only associates accounts and **does not change balances** (as `import_bill_bind_account_hint` states explicitly).

**Export** (`dataexport/exportor/`): the factory `BillExportorFactory` has three implementations—

| Format | Constant | Implementation | Features |
|---|---|---|---|
| CSV | `FORMAT_CSV=1` | `BillCsvExportor` | Lightweight text |
| JSON | `FORMAT_JSON=2` | `BillJsonExportor` | Plain-text all fields |
| XLSX | `FORMAT_XLSX=3` | `BillXlsxExportor` + `XlsxSheetDataWriter` | Writes the sheet via POI; images can optionally be "embedded" (`BillImageDownloader` downloads then writes into the cell) or "linked" |

### 1.5 Sync

- Local write → `Bill.status = 2` (pending sync) → `fh.c.startPush()` enqueued.
- Pull results `BillSyncResult` are handled by `dbhelper.n.saveSyncedResult` (`n.java`): `new_ids`/`update_ids` set `status=1` (synced); `conf_ids` are **billid conflicts**, and a new local ID is regenerated; `del_ids` delete the row directly.
- Broadcast convention: `syncv2.sync_start` / `syncv2.sync_ing` / `syncv2.sync_finished`; each list page refreshes after listening.

### 1.6 Budget

Budget is not a separate book; it is "set limits per category + query data by the current budget period":

- Configuration is stored in `Budget`/`BudgetSet`; the period is determined by `DateFilter` (monthly/yearly, `budget_monthly` / `budget_annual`).
- When displaying, `budget/c.bind(dateFilter, totalLimit, List<BudgetDailyStat>, bookConfig)` feeds two charts at once: `ie.d.showDailyCompareLineChart` (daily expense vs remaining budget, dual lines) and `ie.c.showDailyAverageBudgetStat` (daily average bars).
- The progress bar `LinearProgressView#budget_mange_full_progress` + remaining-amount text are driven by `BudgetDailyStat.getSpend()/getTotalSpend()`; bills "not counted in budget" are zeroed by the `isNotBudget()` branch of `BillStatItem`.

---

## 2. UI structure and visuals

### 2.1 Design tokens (measured from `res/values/`)

| Token | Value | Source |
|---|---|---|
| Window background | `#f5f6f7` | `colors.xml#color_background` |
| Card | White, fully rounded | `drawable/bg_selector_white_card_fullround` (`AppCardView` style) |
| Primary color (accent) | `#3792fa` | `app_color_blue` / `theme_color_blue` |
| Theme `colorPrimary` | `#ffffff` (white) | `MyTheme.White` → `theme_white_color_primary` |
| Body text | `#101214` | `text_color_title` |
| Secondary text | `#879099` | `MyTheme.DayNight#textColorSecondary` |
| Expense color (default red) | `#eb595e` | `color_money_red`, `jb.b.getSpendColor()` |
| Income color | `#25b87a` | `color_money_green`, `jb.b.getIncomeColor()` |
| Asset color | Blue `#3792fa` | `color_asset` |
| Liability color | `#ff9138` | `color_liability` |
| Spacing scale | 4 / 8 / 12 / 16 / 24 / 32 dp | `dimens.xml#keyline_*` |
| Icon sizes | 20 / 24 / 28 / 32 / 36 dp | `dimens.xml#view_size_*` |

Style summary: **light gray background + white cards + blue accent + red/green amounts**; list items are separated by `DrawLineLinearLayout` (1px bottom divider); titles are 16sp bold, body 14sp, auxiliary 12sp.

### 2.2 Home · Bills (`ud/o` ← `frag_main_bill`)

```
┌───────────────────────────────────────────┐  #f5f6f7
│ ☰            Nov 2026 ▾              🔍   │  Toolbar transparent, 56dp tall
├───────────────────────────────────────────┤
│ ┌───────────────────────────────────────┐ │  monthly preview card layout_month_preview
│ │ This month's expense                  │ │  OverlayImageView background
│ │ ¥ 3,482.50                            │ │  26sp number (text_size_26), expense color
│ │ Income ¥ 12,000.00                    │ │  15sp secondary color
│ └───────────────────────────────────────┘ │
│ ┌───────────────────────────────────────┐ │  listitem_bill_main_stat_entry
│ │ Last 7 days summary      [bar/list]   │ │  card
│ │ ▁▃▂▅▇▂▁  ← mini bar chart (MPFixBarChart) │ │  minHeight 120dp
│ └───────────────────────────────────────┘ │
│  Nov 29                          Expense ¥86 │  listitem_bill_group_daily (day group)
│ ─────────────────────────────────────────  │
│ 🍚  Lunch              12:30         -32.00│  listitem_bill: icon 32 + title + date
│     WeChat · Weekdays             Balance ¥ │  + note + tags + right-aligned amount
│ ─────────────────────────────────────────  │
│ 🚕  Taxi               08:10         -24.00│
│ ─────────────────────────────────────────  │
│  Nov 28                        Expense ¥210 │
│ ...                                        │
│                                    ( ＋ ) │  FAB 56dp, primary color, bottom right
└───────────────────────────────────────────┘
```
- The top month is tappable (`main_toolbar_current_month` → `ChooseMonthDialog`).
- The 4dp vertical bar on the left of list items is used only for the "first item of a group"; `CategoryIconView` is a 32dp circular category icon.
- The empty state uses one of the three ViewStubs `layout_main_bill_empty_normal/sync/content`.

### 2.3 Record (`AddBillActivity` ← `act_add_bill` + `include_add_bill_bottom_panel`)

```
┌───────────────────────────────────────────┐  Theme MyTheme.Launch
│ ✕      Expense │ Income │ Transfer    📅  │  Toolbar + TabLayout (the transfer tab appears only when the transfer switch is on, AddBillActivity.v1())
├───────────────────────────────────────────┤
│                                           │
│         🍚 Food                            │  ViewPager category grid
│   ┌───┬───┬───┬───┬───┐                   │  frag_category_grid
│   │Meals│Drinks│Shopping│Transport│Other│  │  GridLayoutManager spanCount=5 (bill/add/a.java:161)
│   ├───┼───┼───┼───┼───┤                   │  icon 32dp (view_size_category_icon) + 12sp text
│   │... │... │... │... │... │                │
│   └───┴───┴───┴───┴───┘                   │
├───────────────────────────────────────────┤
│ [Tags]  Note input…            ¥ 32.00 CNY│  Chip + EditText + amount + currency
│ ─────────────────────────────────────────  │
│ [💳 WeChat] [📒 Daily] [🕐 12:30] [Reimburse] [+] │  Flexbox horizontal scroll: account/book/time/reimbursement/image/fee/discount/flag
├───────────────────────────────────────────┤
│  7  8  9  ⌫        ┌──────────────┐       │  CalculatorView
│  4  5  6  +         │   Save        │       │  numeric keypad 4x4 + right vertical column
│  1  2  3  -         │   Record again│       │  save/record-again (800ms debounce)
│  0  .  =            └──────────────┘       │
└───────────────────────────────────────────┘
```
- Fully **one-handed reachable**: the primary actions are in the bottom 1/3.
- The category grid is one `frag_category_grid` per ViewPager page, with a TabLayout indicator for page switching.
- Long numbers auto-shrink; `add_bill_input_money` is a TextView (not an EditText), driven by the keyboard to avoid the system IME.

### 2.4 Statistics (`StatisticsActivity` → `vg/q` ← `frag_bill_statistics`)

```
┌───────────────────────────────────────────┐
│ ←    Nov ◀ Nov 2026 ▶ Dec         ⚙Filter │  include_month_year_switch
├───────────────────────────────────────────┤
│ Income ¥12,000   Expense ¥3,482   Balance ¥8,518  │  header_month_statistics
│ ┌───────────────────────────────────────┐ │  three-column metrics (cumulative income/expense/balance)
│ │ Statistics preview            [Currency] │ │
│ │ ( category donut ) ( member donut )   │ │  preview_item_rv: GridLayoutManager spanCount=2 (vg/q.java:264)
│ └───────────────────────────────────────┘ │
│ ┌───────────────────────────────────────┐ │  include_char_view_month (card)
│ │         Daily statistics    [bar][fullscreen] │ │  title + bar/line toggle + fullscreen
│ │   ▁▃▂▅▇▂▁▃▂▅▇▂▁▃▂                    │ │  static_mp_chart_bar 200dp
│ │   ── Expense  ── Income               │ │  static_mp_chart_line (shown after toggle)
│ └───────────────────────────────────────┘ │
│ ┌───────────────────────────────────────┐ │  category ranking
│ │ 🍚 Food  ¥1,200  ████████░░ 34%       │ │  listitem_category_statictics
│ │ 🚕 Transport  ¥  480  ███░░░░░░░ 13%  │ │
│ └───────────────────────────────────────┘ │
└───────────────────────────────────────────┘
```
- The drawer holds the filter panel (member/currency/tag/asset).
- The top left/right arrows switch to the previous/next month; tapping the center opens the month picker.
- In "statistics preview" the donuts are mini charts laid out side by side in 3 columns; tapping into a single category enlarges them.

### 2.5 Assets (`yb/h` ← `frag_asset_preview`)

```
┌───────────────────────────────────────────┐
│                     Net worth          👁 Hide │  listitem_asset_preview
│                  ¥ 58,300.00              │  24sp (text_size_24)
│   Total assets ¥72,300 │ Total liabilities ¥9,000 │ Installments…  │  three columns of small 14sp text
├───────────────────────────────────────────┤
│ [Funds 2]                        ¥ 41,200  │  listitem_asset_group (group header)
│ ─────────────────────────────────────────  │
│ 💳 China Merchants Bank             ¥12,300│  listitem_asset_account_common
│    Debit card                          [—]  │  name/type + right-aligned amount
│ ─────────────────────────────────────────  │
│ [Credit card 1]                 -¥2,400  │  listitem_asset_group_credit
│ Interest-free period due today, 18 days   │  grace_period_entry
│ 💳 CITIC Credit Card              -¥2,400        │  listitem_asset_account_credit
│    ████████░░░░  Statement day 5 / Due 23 │  limit progress bar 4dp
│                                    ( ＋ ) │  FAB → add account menu
└───────────────────────────────────────────┘
```
- Each asset type has a dedicated row layout: normal/credit card (with limit progress bar)/lending (borrowed/lent)/debt.
- After hiding amounts, all numbers become `****` (`asset_header_hide`).
- Group headers can be collapsed/drag-sorted (`common_sort_confirm_layout_stub`).

### 2.6 Budget (`BudgetManageAct` ← `act_budget_manage`)

```
┌───────────────────────────────────────────┐
│ ←  Budget             Nov 2026 ▾      ⋮   │
├───────────────────────────────────────────┤
│ ┌───────────────────────────────────────┐ │  listitem_budget_full
│ │ Budget                       ¥5,000/month │ │  title + toggle
│ │ ████████████████░░░░░  68%            │ │  LinearProgressView 8dp
│ │ Remaining ¥1,600            Used ¥3,400 │ │
│ └───────────────────────────────────────┘ │
│ [Copy last month's rules] [Copy other months] │  listitem_budget_chart top actions
│ ┌ Daily expense vs remaining budget (dual lines, 220dp) ┐ │  budget_chart_compare
│ └───────────────────────────────────────┘ │
│ ┌ Daily average budget bar chart (220dp)            ┐ │  budget_chart_average
│ └───────────────────────────────────────┘ │
│ 🍚 Food        Budget ¥1,500  Used ¥1,200  │  listitem_budget_category
│ ████████░░░                              │
└───────────────────────────────────────────┘
```

### 2.7 Settings (`sj.p0` ← `frag_settings`, 8 include groups)

```
┌───────────────────────────────────────────┐
│ ←  Settings                               │
├───────────────────────────────────────────┤
│ 👤 Avatar  Nickname          VIP expiry    │  include_setting_user_account
│ ─────────────────────────────────────────  │
│ 🎨 Theme settings           Official Blue › │  group_theme
│ 🖼 Avatar settings                        │
│ 🧩 Widget settings                        │
│ ─────────────────────────────────────────  │
│ 💰 Asset management          ›            │  group_asset
│ 🌐 Multi-currency            ›            │
│ 💱 Default currency          RMB ›        │
│ ─────────────────────────────────────────  │
│ 🧾 Bill display style        ›            │  group_bill
│ ⌨️ Record keyboard management ›           │
│ ─────────────────────────────────────────  │
│ 🤖 Auto-record               On ›         │  separate entry (auto_record_entry)
│ ─────────────────────────────────────────  │
│ 📤 Export  📥 Import  🗑 Clear data        │  group_data
│ 🧪 Experimental features  💳 Card management  🔒 Permissions  🌏 Language │  group_plugins
│ 🔔 Vibration  🔀 Red/green color scheme  Budget shown on home … │  group_gxh
│ ℹ️ About  Privacy policy  User guide  Version 4.5.6 │  group_about
└───────────────────────────────────────────┘
```
Toggle entries (`SwitchButton`) have a blue track on the right; entries with a secondary page have a `›` arrow and the current value on the right.

### 2.8 What chart cards look like

All charts are wrapped in the same "white card" set, with a fixed internal structure of **title row (left title + right icon button) → chart → legend/toggle**:

```
┌───────────────────────────────────────────┐
│ Daily statistics                ⤢   ◱       │  chart_view_title + preview_btn_mode/fullscreen
│  ▁▃▂▅▇▂▁▃▂▅▇▂▁▃▂▅▇▂▁▃▂▅▇               │  minHeight 200dp
│      ── Expense   ── Income                │  include_spend_income_switch_3
└───────────────────────────────────────────┘
```

### 2.9 Card backup (formerly "Card management")

In Settings → the "Plugins" group, `title_card_manage`'s actual text is **"Card backup"**, which is unrelated to recording accounts—it is an **offline card wallet**:

```
┌───────────────────────────────────────────┐
│ ←  Card backup                    ＋      │  card_manage_act
│ 🔍 Search: bank, card number, holder, note │  card_manage_search_hint
├───────────────────────────────────────────┤
│ 🏦 China Merchants Bank            **** 1234 │  listitem_card_group
│    Zhang San                       Debit card │  bank / holder / type
├───────────────────────────────────────────┤
│ 🏦 CITIC Securities                **** 8899 │
│    Li Si                           Brokerage │  card_bond
└───────────────────────────────────────────┘
```
- Entity `data/model/Card`: `bank / bankIcon / cardNo / cardNoDisplay / holder / images / remark / type`.
- Three types: bank, brokerage (`card_bond`), other; `card_images` supports photographing the card face.
- **Photographing credit cards is forbidden**: `card_images_cannot_title/message` explains that a credit card only needs the card number/expiry/CVC to pay, so storing a photo is not allowed.

### 2.10 Annual card (`xj/i`)

Entered from the statistics page's `year_card_entry_button`; it is an **interactive annual report page** with 4 tabs:

```
┌───────────────────────────────────────────┐
│              2026 Annual Report            │  year_card_title
│  Since 2021, I have used Qianji for 1826 days! │  year_card_subtitle
│  [ Data ] [ Save ] [ Share ] [ Theme ]      │  year_card_tab_*
├───────────────────────────────────────────┤
│  👤 Avatar                                  │  year_card_avatar
│  ┌─────────┬─────────┬─────────┐          │  year_card_data_rv
│  │ Annual income │ Annual expense │ Annual balance │  annual_income / annual_spend / annual_jieyu
│  ├─────────┼─────────┼─────────┤          │
│  │ Bill count │ Largest single │ Most-spent │  year_card_max_spend_category
│  └─────────┴─────────┴─────────┘          │
│  Type: Surplus every year / Steady living / Living beyond means │  year_card_type_rich/zero/poor
└───────────────────────────────────────────┘
```
"Save" exports the whole page as an image, "Share" uses image sharing, and "Theme" switches the card color scheme.

### 2.11 Two auxiliary cards on the assets page

```
┌───────────────────────────────────────────┐
│ Asset trend                      ›         │  listitem_asset_record_entry
│ ████████████░░░░░  Debt ratio 12.3%        │  balance_sheet_percent
│ 3 assets | 2 liabilities                   │  balance_sheet_count_placeholder
├───────────────────────────────────────────┤
│ 2026-10  Real-time         +¥2,300  ›      │  listitem_asset_snapshot
│ 2026-09                    +¥1,800  ›      │  asset_snapshot_diff
└───────────────────────────────────────────┘
```
- The entry card shows the debt ratio and item counts; tapping opens `BalanceSheetDetailAct`.
- The "Real-time" marker (`balance_sheet_realtime`) on snapshot rows is only for the current month; historical months are **derived backwards from bill inflows/outflows** (`balance_sheet_realtime_ms1-ms3`).

---

## 3. Chart type summary

### 3.1 Type distribution

| Type | Library | Occurrences | Host |
|---|---|---|---|
| Grouped bars | MPAndroidChart `BarChart` | 5 | home last N days, statistics home day/month, single month daily, single year 12 months, fullscreen |
| Line chart (with gradient fill) | MPAndroidChart `LineChart` | 4 | daily trend, annual monthly trend, asset curve, budget comparison |
| Donut | MPAndroidChart `PieChart` | 4 | statistics preview categories, single-category statistics, member share, category popup |
| Rounded bar chart (offscreen bitmap) | MPAndroidChart `BarChart` offscreen | 1 | desktop widget "last X days" |
| Rounded bar chart (offscreen bitmap) | **AndroidPlot** `XYPlot` | 1 | desktop widget "daily bar chart" |
| Heatmap grid (Canvas-drawn) | None | 1 | desktop widget "heatmap" |
| Calendar heatmap grid (Canvas-drawn) | None | 1 | calendar page monthly view |

### 3.2 Exact parameters of each chart

| ID | Type | Data points | X axis | Y axis | Interaction | Animation |
|---|---|---|---|---|---|---|
| L1 daily trend | Line ×2 (expense/income) | one point per day, missing filled with 0 | centered `b0(true)`, `U(3,true)` one label every 3 days | starts at 0 `L(0f)`, right axis hidden | zoomable `setupScale`; highlight bubble `rg.d` auto-dismisses after 4s | `animateXY(600,600)` |
| L2 asset curve | Line ×1 + gradient fill | daily net worth/total assets/total liabilities (choose one) | `U(3,true)`, `l(10,10,0)` padding | 5 levels `U(5,false)`, `zg.a` amount abbreviation | fixed, not zoomable; 3-segment toggle switches metric | `animateXY(600,600)` |
| L3 annual monthly trend | Line ×2 or balance ×1 | 12 months | `U(12,true)` force show all | starts at 0 | not zoomable | `animateXY(600,600)` |
| L4 budget comparison | Line ×2 (cumulative expense / remaining budget) | daily | `U(3,true)` | starts at 0 | Marker `ie.a` shows total budget | `animateXY(600,600)` |
| B1 single month daily | grouped bars (expense/income) or single color | days 1..N, fill 0 | `K(N+1)`, `T(15)`, custom `dh.c.a` labels | starts at 0, `zg.c` abbreviation | not zoomable; Marker bubble | `animateXY(600,600)` |
| B2 single year, 12 months | single-color bars | 12 | `K(13)`, `U(14,true)`, `zg.d` "N月" | starts at 0 | Marker | `animateXY(600,600)` |
| B3 statistics home | grouped bars, rounded renderer `wk.a` | daily or monthly | `K(n)`, `T(15)` | starts at 0 | zoomable; `setFitBars(true)`; `groupBars(0,space,0.04f)` | `animateXY(600,600)` |
| B4 home last N days | grouped bars (7/15 days) | 7 or 15 | weekday names (when `i10==7/77`) | starts at 0 | not zoomable; >15 points compress labels to 6 | `animateXY(600,600)` |
| B5 fullscreen statistics | same as B3, full height | same as B3 | same as B3 | same as B3 | bar/line mutually exclusive toggle (`stat_chart_mode` remembered) | `animateXY(600,600)` |
| B6 annual comparison | grouped bars or balance (may be negative) | 12 | `K(13)`, `T(12)` | balance mode allows negative values `axisLeft.K(max)` | `groupBars(0,space,0.01f)` | `animateXY(600,600)` |
| B7 budget daily average | single-color bars | daily | custom | starts at 0 | Marker | `animateXY(600,600)` |
| B8 month bar widget | AndroidPlot rounded bars | each day of the current month | `FIXED` −0.5..n−0.5 | axis lines hidden | none (bitmap) | none |
| B9 last X days widget | MPAndroidChart offscreen | 7 | weekday names | hidden | none (bitmap) | none |
| P1-P4 donut | Donut | 5–10 categories/members | — | — | tap a slice to change the center text; <2% auto-merged (`ch.a.setMinPercent(2f)`) | `animateXY(600,600)` |
| H1 heatmap grid | Canvas rounded squares | each day of the current month × expense/income | 7 weekday columns + rows | — | none (bitmap) | none |
| H2 calendar heatmap | Canvas text + background color | each day of the month | 7 columns | — | tap a date to switch to that day's bills | none |

Common pie chart parameters (`sg/a.java:162-195`): `setUsePercentValues(true)`, `setDrawHoleEnabled(true)`, `setHoleColor(0)` (transparent), `setDrawCenterText(true)`, `setCenterTextSize(10f)`, `setExtraOffsets(20,0,20,0)`, labels outside `OUTSIDE_SLICE`, label color `-65536` (red), `setRotationAngle(0f)`.

### 3.3 Three title chains for statistical charts (easy to miss)

The same "statistics card" changes its title and its renderer according to the filter type—these are **three independent chains** (`sg/h.java:406-465`):

| Condition | Title | Text | Renderer | Data |
|---|---|---|---|---|
| `dateFilter.isYearFilter()` | `chart_view_title_year` | Monthly comparison | `q()` → `rg.f` | 12 months of `monthStatistics`, bars or lines |
| `gVar.hasYearStatistics()` | `chart_view_title_annual` | Annual income/expense statistics | `j()` → `rg.b` | **cross-year** `yearStatistics`, bars or lines |
| month filter / default | `chart_view_title_month` | Daily statistics | `o()` → `sg.a` (day) or `dh.c` (month) | `dayStatistics` |

Note that "Annual income/expense statistics" (multi-year comparison) and "Monthly comparison" (single year, 12 months) are two separate drawing implementations (`rg.b` vs `rg.f`), not just different titles.

---

## 4. Interaction inventory

### 4.1 Gestures and touch

| Location | Gesture | Behavior | Code |
|---|---|---|---|
| Home left/right swipe | horizontal swipe | switches between the "Bills / Assets" pages (2 pages only when the asset switch is on); the side-sliding drawer is only allowed on page 0 | `MainActivity.java:212`, `onPageSelected` → `D.setSupportSlideMenu(i==0)` |
| Chart (line) | zoom/drag | when the zoom scale is >1.2 or a highlighted point exists, `requestDisallowInterceptTouchEvent(true)` prevents the parent RecyclerView from stealing the gesture | `statistics/widget/MPFixLineChart.java:47-49,76-78` |
| Chart (bar) | tap | pops up a bubble Marker, auto `highlightValue(null)` after 4 seconds | `rg/d.java` |
| Donut | tap a slice | the center text changes to that category name + amount/share | `sg/a.java:24-30` |
| Calendar | left/right swipe | switch to the previous/next month (`calendar_slide_tips`) | `QJCalendarView` / `CalendarHubPage` |
| Category grid | horizontal swipe | switch expense/income/transfer pages | `AddBillActivity`'s `BNViewPager` |
| Asset row | long-press drag | enter sort mode (`common_sort_confirm_layout_stub`) | drag callback of `yb/h` |
| Bill day group | long press | generate a share image of that day's bills (`ShareBillActivity.start(ctx, startOfDay)`); long-pressing a single bill is batch selection | `ei/l.java:8-15` and `ud/o.java:164` act on the "day group row" and the "bill row" respectively |

### 4.2 Tap and long press

| Control | Tap | Long press | Code |
|---|---|---|---|
| Home FAB | record (expense) | **record income** (opens the record page directly with `type=1`) | `ud/o.java:599-614` → `p1()` |
| Home month title | open the month picker | — | `ud/o.java:618` → `r1()` |
| Bill entry | open the bill detail popup `vd.u` (tag `bill_preview`) | enter batch selection mode (a select-all/delete/modify panel appears at the top) | `ud/o.java:149` (tap), `:164` (long press) |
| Statistics "bar/line" button | switch the chart mode, remembered in MMKV `stat_chart_mode` | — | `StatFullScreenPreviewAct.a0()` / `sg/h.g()` |
| Statistics "fullscreen" button | open `StatFullScreenPreviewAct` (reuses the already-computed `ug.g`, no DB re-query) | — | `sg/h` → `rk.j.put("cached_time_statistics")` |
| Assets "eye" | hide/show all amounts | — | `asset_header_hide` |
| Right side of the budget title | hide the home budget module (restorable) | — | `budget_entry_hide` |
| Settings entry | toggles take effect immediately and broadcast; secondary pages jump to `CommonFragActivity` | — | `sj/p0` |

### 4.3 Animation and feedback

- **Charts**: uniformly `animateXY(600,600)`, played only on first load (`z10/z11` flags).
- **Save**: success sound `rk.k.playSuccess()`; validation failure shake `il.q.shakeView(view)`.
- **Number changes**: amounts use `MiddleLineTextView` (strikethrough scrolling effect).
- **Theme switch**: sends `ACTION_THEME_SWITCH` → `recreate()`.
- **Accessibility**: every interactive control has a TalkBack description added via `db.c.setButtonDesc/addCustomAction` (e.g. the FAB's custom action "record income").

### 4.4 State memory (MMKV)

| Key | Purpose |
|---|---|
| `stat_chart_mode` | statistics page bar/line mode (0/1) |
| `calendar_hub_mode` | calendar display mode (income+expense/balance/expense/income) |
| `date_view_mode_number` | date display style |
| `auto_record_switch` | auto-record master switch |
| `last_login_id` | last logged-in account (MMKV instances isolated per user) |
| `app_widget_*_config<id>` | color scheme/mode of each widget |

---

## 5. Scope of this document

- "What the screens look like" is a **structural reconstruction** of layout XML + styles, with no real font metrics, icon assets, or real data; the amounts/dates in the wireframes are illustrative, and dimensions are the dp or default values from layouts.
- Interactions are observations of **static bindings** (`setOnClickListener` / `setOnLongClickListener` / gesture listeners), not verified by triggering them on a running device.
- Chart parameters are taken from the actual calls in each drawing function (`sg/a`, `dh/c`, `rg/b`, `rg/f`, `ie/c`, `ie/d`, `tc/m`, `ub/h`, `vb/e`); axis method names retain the obfuscated short names (e.g. `U()`=label count, `K()`=axis range, `T()`=tick count), with the inferred meaning given in parentheses.
