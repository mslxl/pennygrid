# 钱迹 4.5.6 补充研究：实现方法 · UI 结构 · 图表类型 · 交互

> 配套文档：`qianji-apk-4.5.6.md`（功能/界面/图表清单）
> 本文补三件清单里没有的东西：**代码级实现流程**、**界面长什么样**、**每处图表的类型与交互参数**。
> 证据目录：`apktool_out/`（资源）、`jadx_out/sources/`（反编译 Java，JADX 1.5.6）。行号均指该目录。
> 边界：纯静态分析。下文「UI 长什么样」是由布局 XML + 代码里的 dp/颜色/字符串重建的**结构线框**，不是运行截图；实际像素会因主题、字体缩放、数据不同而变。

---

## 1. 实现方法

### 1.1 记一笔：从点保存到落库、扣资产、通知刷新

这是全 App 的主链路，共 5 段。

**① 键盘事件 → 宿主回调**

记账页的键盘是自绘的 `ui/calculator/CalculatorView`（`res/layout/view_calculator.xml`）。保存按钮 `calculator_btn_save` 绑到接口 `CalculatorView.b.onSave()`（`ui/calculator/CalculatorView.java:281-287`）。

`AddBillActivity` 实现该接口，做了 **800ms 防抖**：

```java
// bill/add/AddBillActivity.java:174-180
public void onSave() {
    if (System.currentTimeMillis() - this.f9627a > 800) {
        AddBillActivity.this.W2(false);   // false = 不"再记一笔"
    }
    this.f9627a = System.currentTimeMillis();
}
```
「保存且再记一笔」走 `onContinue()` → `W2(true)`（`:169`）。

**② W2()：校验链**

`AddBillActivity.W2(boolean)`（`:1002` 起）按顺序拦截，任一失败即 toast/抖动，不落库：

| 顺序 | 校验 | 失败表现 |
|---|---|---|
| 1 | 账本是否过期（会员）`ek.c.checkBookExpired` | 不保存 |
| 2 | 手续费/优惠券是否为空（仅代付类账单 `G1()&&f2()`） | `fee_is_none` |
| 3 | 已报销账单不允许改账户/改账本 | `error_can_not_edit_baoxiaoed_bill_*` |
| 4 | 金额 > 0（`K1()`） | 抖动金额框 `il.q.shakeView` |
| 5 | 金额 < 1e10 | `alert_too_large_value` |
| 6 | 图片上传是否就绪 `nd.o.imagePrepared()` | `error_bill_image_not_preapred` |
| 7 | 优惠/手续费 ≤ 金额 | `fee_can_not_large_than_money` / `coupon_can_not_large_than_money` |

通过后调当前账单类型页 `ld.n0.x0(...)`（`:1053`）。

**③ 组装 Bill**

`ld/n0.x0()`（`ld/n0.java:56-110`）把 UI 状态写进 `Bill`：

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

`saveOrUpdateBill` 只是 `insertOrReplace`（`data/db/dbhelper/n.java` → `com/mutangtech/qianji/data/db/dbhelper/h.java:47`，GreenDAO），**没有在 SQL 层做余额计算**。

**④ 资产余额：增量式「撤旧 + 记新」**

真正的余额在 `qe/b.processBillAssetForCommon(bill, newAsset, newMoney)`（`qe/b.java:101-145`），由各账单类型页在保存时调用（支出页见 `com/mutangtech/qianji/bill/add/a.java:208`）。算法：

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
金额加减一律走 `bb.j.e`（BigDecimal 加）/ `bb.j.j`（BigDecimal 减），避免浮点误差（`bb/j.java:38-82`）。
转账是另一条：`processBillAssetForTransfer`（`qe/b.java:116`），先 `bill.getFromid()` 转出、再 `bill.getTargetid()` 转入，两边分别按 `transFee` 抵扣，并按 `currencyExtra.targetValue` 处理跨币种（`qe/b.java:5-28`）。

**⑤ 通知与刷新**

`ld/n0.x0` 末尾 → `qe.c.onAddBill(bill, isEdit)`（`qe/c.java:110`）发 `ACTION_BILL_SUBMIT` 本地广播，然后 `fh.c.startPush()` 入同步队列。
首页 `ud/o`、统计页 `vg/q`、未同步页 `yj/h` 都注册了该 action（`ud/o.java:594`、`vg/q.java:379`），收到后重查列表。

> 附带：账单删除走 `qe/c.deleteSingleBill`（`:343`），先按类型撤销资产影响（转账/报销/债务各有分支），再删行并广播。

### 1.2 统计：一次遍历，归一化成 BillStatItem

统计页不跑 SQL 聚合，而是**取回账单后在内存里聚合**：

1. Presenter 按筛选条件查账单（`dbhelper.n.listBy...`，日期区间由 `DateFilter` 给出）。
2. `dbhelper.n.A(...)`（`com/mutangtech/qianji/data/db/dbhelper/n.java:1076` 起）建 `ug.g` 结果对象，逐条转 `BillStatItem`：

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
   归一化规则：退款冲减；退款超额→转为「退款收入」；`notCount`（不计入收支）→ 0；报销按 `bxSpend/bxIncome` 拆；转账只记手续费和转账额（`transfer/transferFee`），不进收入支出。
3. 同一遍循环里按「日 / 月 / 年」把 `BillStatItem` 累加进 `HashMap`，并累计分类聚合 `CategoryStat`、成员聚合 `ug.e`（`n.java:1145-1200`）。
4. 视图层 `vg.q` 绑定列表 → `sg.h` 把 `ug.g` 交给 `sg.a`/`dh.c`/`rg.f`/`rg.b` 画图（见第 3 节）。

为什么这样设计：单月 30 天、单年 12 点的图，需要**逐日补零**（没有账单的日期也要画 0），内存里一次遍历最省事；`BillStatItem` 就是这个「补零前的原子值」。

### 1.3 自动记账：无障碍事件 → 页面规则 → 字段抽取 → AI 兜底

四个阶段，全部在 `com.google.android.accessibility.selecttospeak.SelectToSpeakService`：

**① 事件入口与防抖**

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
`G()` 以 `windowId + passName` 为 key 记一个待处理批次；同窗口后续事件只更新节点和计数。`y()` 用 `Handler.postDelayed(160/300/450ms)` 等待页面稳定——这是**多帧合并**，避免支付页动画期抓到半成品。

**② 页面识别：规则 DSL**

- `t9/b` 是 App → 规则集映射，8 个 App 各一组：微信 `ca/i`（13 条）、支付宝 `ca/a`（16 条）、云闪付 `ca/h`、抖音 `ca/b`、京东 `ca/c`、美团 `ca/d`、美团外卖 `ca/e`、拼多多 `ca/f`。
- 每条规则是 `ca.*` 里一个类，声明「页面类型 + 匹配器列表」。匹配器有 6 种原语（`s9/g.java`）：`EXACT_TEXT`、`CONTAINS_TEXT`、`STARTS_WITH_TEXT`、`ENDS_WITH_TEXT`、`REGEX_TEXT`、`ID_MATCH`，可附带控件类型（如 `s9.a.ImageView`）。
- 例：微信「群红包详情」(`ba/d.java`)

```java
new s9.l(ENDS_WITH_TEXT, "的红包")
new s9.l(EXACT_TEXT, "元")
new s9.l(REGEX_TEXT, "^已?领取(\\d+)/(\\d+)个(，共(\\d+\\.\\d{2})/(\\d+\\.\\d{2})元)?$")
new s9.l(EXACT_TEXT, "返回", ImageView)
new s9.l(EXACT_TEXT, "更多", ImageView)
```
匹配逻辑 `t9/a.b()`：**ID 类匹配器全过 + 文本类匹配器逐个在 DFS 节点列表里找**，全部命中才算该页面。规则按顺序试，先命中先返回。

**③ 字段抽取：59 个页面类型 → 59 个解析器**

`i9/d` 注册了 55+ 个 `pageType → 解析器` 映射，覆盖微信 12 类（转账/红包/收款/提现/充值/账单详情）、支付宝 16 类（付款成功/转账/充值/提现/红包/二维码收款/余额宝收益与转入转出）、云闪付 4 类、京东 5 类、淘宝 2 类、拼多多 3 类、美团/抖音各 5 类等。

解析器实现 `i9.k`，从命中的节点正则里抠字段，例如微信账单详情（`r9/b.java`）分别用三条正则取「金额」「商户」「单号」，再组装成 `com.litangtech.qianji.auto.model.BillInfo`。

**④ 兜底：AI 智能匹配**

规则未命中时，`auto/floatview/fillmode/AiBillFillMode` 调 `wc.h.matchA11yTextSync`，把页面文本（截断 4096 字）连同分类、资产、来源 App 发给 `{host}emmav2/a11y2billv2`，用返回结果填账单。请求带 `X-Api-Key/X-Timestamp/X-Signature`（HMAC-SHA256，密钥硬编码，见主报告 6.4）。额度 `quotaMode=month`，每月 2000 次。

**⑤ 落地**

结果交给 `auto/floatview/AutoBillFloatingService` 弹出悬浮确认窗（`TYPE_APPLICATION_OVERLAY`，底部对齐）。用户确认后 `AutoBillFloatingView` 调 `qe.c.onAddBill` + `qe.b.processBillAssetForCommon`（`AutoBillFloatingView.java:1768, 2218`），与手动记账共用同一条落库/扣资产链路。

### 1.4 导入导出

**导入**（`dataimport/`）：只接受 CSV/XLS/XLSX（manifest 的 MIME 过滤器 + `import_file_type_error` 文案）。流程是「选平台模板（支付宝/微信，`ef/a` 的 `isAlipay()`=id 66、`isWeiXin()`=id 102）→ 解析文件 → 预览（新增账户/分类/标签清单，`import_new_*` 文案）→ 确认」。有两条硬约束：

- 同一文件不允许重复导入（`import_repeat_hint`），记录在 `ImportPack` 表；
- 一次导入若会创建过多账户/分类会拒绝（`import_error_too_many_assets/category`）。

解析用 Apache POI（`org.apache.poi.ss.usermodel`），逐行映射到 `Bill`，导入只关联账户、**不改余额**（`import_bill_bind_account_hint` 明说）。

**导出**（`dataexport/exportor/`）：工厂 `BillExportorFactory` 三种实现——

| 格式 | 常量 | 实现 | 特点 |
|---|---|---|---|
| CSV | `FORMAT_CSV=1` | `BillCsvExportor` | 轻量文本 |
| JSON | `FORMAT_JSON=2` | `BillJsonExportor` | 纯文本全字段 |
| XLSX | `FORMAT_XLSX=3` | `BillXlsxExportor` + `XlsxSheetDataWriter` | POI 写表；图片可选「嵌入」（`BillImageDownloader` 下载后写进单元格）或「链接」 |

### 1.5 同步

- 本地写 → `Bill.status = 2`（待同步）→ `fh.c.startPush()` 入队。
- 拉取结果 `BillSyncResult` 由 `dbhelper.n.saveSyncedResult` 处理（`n.java`）：`new_ids`/`update_ids` 置 `status=1`（已同步）；`conf_ids` 是 **billid 冲突**，重新生成本地 ID；`del_ids` 直接删行。
- 广播约定：`syncv2.sync_start` / `syncv2.sync_ing` / `syncv2.sync_finished`，各列表页监听后刷新。

### 1.6 预算

预算不是独立账本，而是「按分类设上限 + 按当前账期取数」：

- 配置存 `Budget`/`BudgetSet`，账期由 `DateFilter` 决定（月/年两种，`budget_monthly` / `budget_annual`）。
- 展示时 `budget/c.bind(dateFilter, totalLimit, List<BudgetDailyStat>, bookConfig)` 同时喂两条图：`ie.d.showDailyCompareLineChart`（每日支出 vs 剩余预算双折线）与 `ie.c.showDailyAverageBudgetStat`（日均柱）。
- 进度条 `LinearProgressView#budget_mange_full_progress` + 剩余金额文本，由 `BudgetDailyStat.getSpend()/getTotalSpend()` 驱动；「不计入预算」的账单由 `BillStatItem` 的 `isNotBudget()` 分支归零。

---

## 2. UI 的结构与视觉

### 2.1 设计令牌（从 `res/values/` 实测）

| 令牌 | 值 | 来源 |
|---|---|---|
| 窗口背景 | `#f5f6f7` | `colors.xml#color_background` |
| 卡片 | 白色、全圆角 | `drawable/bg_selector_white_card_fullround`（`AppCardView` 样式） |
| 主色（强调） | `#3792fa` | `app_color_blue` / `theme_color_blue` |
| 主题 `colorPrimary` | `#ffffff`（白） | `MyTheme.White` → `theme_white_color_primary` |
| 正文 | `#101214` | `text_color_title` |
| 次要文字 | `#879099` | `MyTheme.DayNight#textColorSecondary` |
| 支出色（默认红） | `#eb595e` | `color_money_red`，`jb.b.getSpendColor()` |
| 收入色 | `#25b87a` | `color_money_green`，`jb.b.getIncomeColor()` |
| 资产色 | 蓝 `#3792fa` | `color_asset` |
| 负债色 | `#ff9138` | `color_liability` |
| 间距刻度 | 4 / 8 / 12 / 16 / 24 / 32 dp | `dimens.xml#keyline_*` |
| 图标尺寸 | 20 / 24 / 28 / 32 / 36 dp | `dimens.xml#view_size_*` |

风格总结：**浅灰底 + 白卡 + 蓝色强调 + 红绿金额**；列表项之间用 `DrawLineLinearLayout`（底部 1px 分隔线）切分；标题 16sp 加粗、正文 14sp、辅助 12sp。

### 2.2 首页 · 账单（`ud/o` ← `frag_main_bill`）

```
┌───────────────────────────────────────────┐  #f5f6f7
│ ☰            2026年11月 ▾            🔍   │  Toolbar 透明, 高 56dp
├───────────────────────────────────────────┤
│ ┌───────────────────────────────────────┐ │  月预览卡 layout_month_preview
│ │ 本月支出                               │ │  OverlayImageView 背景图
│ │ ¥ 3,482.50                            │ │  26sp 数字（text_size_26）, 支出色
│ │ 收入 ¥ 12,000.00                      │ │  15sp 次要色
│ └───────────────────────────────────────┘ │
│ ┌───────────────────────────────────────┐ │  listitem_bill_main_stat_entry
│ │ 近 7 日汇总             [柱/列表切换] │ │  卡片
│ │ ▁▃▂▅▇▂▁  ← 迷你柱状图（MPFixBarChart） │ │  minHeight 120dp
│ └───────────────────────────────────────┘ │
│  11月29日                        支出 ¥86 │  listitem_bill_group_daily（日分组）
│ ─────────────────────────────────────────  │
│ 🍚  午饭              12:30         -32.00│  listitem_bill：图标32 + 标题 + 日期
│     微信 · 工作日                  余额¥  │  + 备注 + 标签 + 金额右对齐
│ ─────────────────────────────────────────  │
│ 🚕  打车              08:10         -24.00│
│ ─────────────────────────────────────────  │
│  11月28日                     支出 ¥210 │
│ ...                                        │
│                                    ( ＋ ) │  FAB 56dp, 主色, 右下
└───────────────────────────────────────────┘
```
- 顶部月份是可点的（`main_toolbar_current_month` → `ChooseMonthDialog`）。
- 列表项左侧 4dp 竖条仅用于「分组首项」；`CategoryIconView` 是 32dp 圆形分类图标。
- 空态用 `layout_main_bill_empty_normal/sync/content` 三个 ViewStub 之一。

### 2.3 记一笔（`AddBillActivity` ← `act_add_bill` + `include_add_bill_bottom_panel`）

```
┌───────────────────────────────────────────┐  主题 MyTheme.Launch
│ ✕      支出 │ 收入 │ 转账          📅     │  Toolbar + TabLayout（转账页仅在开启转账开关时出现，AddBillActivity.v1()）
├───────────────────────────────────────────┤
│                                           │
│         🍚 餐饮                            │  ViewPager 分类宫格
│   ┌───┬───┬───┬───┬───┐                   │  frag_category_grid
│   │三餐│饮料│购物│交通│其他│                │  GridLayoutManager spanCount=5（bill/add/a.java:161）
│   ├───┼───┼───┼───┼───┤                   │  图标 32dp（view_size_category_icon）+ 12sp 文本
│   │... │... │... │... │... │                │
│   └───┴───┴───┴───┴───┘                   │
├───────────────────────────────────────────┤
│ [标签]  备注输入框…            ¥ 32.00 CNY│  Chip + EditText + 金额 + 币种
│ ─────────────────────────────────────────  │
│ [💳 微信] [📒 日常] [🕐 12:30] [报销] [+] │  Flexbox 横滑：账户/账本/时间/报销/图/手续费/优惠/旗标
├───────────────────────────────────────────┤
│  7  8  9  ⌫        ┌──────────────┐       │  CalculatorView
│  4  5  6  +         │   保存        │       │  数字键盘 4x4 + 右侧竖排
│  1  2  3  -         │   再记一笔    │       │  保存/再记（800ms 防抖）
│  0  .  =            └──────────────┘       │
└───────────────────────────────────────────┘
```
- 全程**单手可达**：主要动作在底部 1/3。
- 分类宫格是 ViewPager 每一页一个 `frag_category_grid`，页切换有 TabLayout 指示。
- 长数字自动缩小；`add_bill_input_money` 是 TextView（不是 EditText），由键盘驱动，避免系统输入法。

### 2.4 统计（`StatisticsActivity` → `vg.q` ← `frag_bill_statistics`）

```
┌───────────────────────────────────────────┐
│ ←    11月 ◀ 2026年11月 ▶ 12月        ⚙筛选 │  include_month_year_switch
├───────────────────────────────────────────┤
│ 收入 ¥12,000   支出 ¥3,482   结余 ¥8,518  │  header_month_statistics
│ ┌───────────────────────────────────────┐ │  三列指标（累计收入/支出/结余）
│ │ 统计预览                    [货币]     │ │
│ │ ( 分类环形图 ) ( 成员环形图 )          │ │  preview_item_rv：GridLayoutManager spanCount=2（vg/q.java:264）
│ └───────────────────────────────────────┘ │
│ ┌───────────────────────────────────────┐ │  include_char_view_month（卡片）
│ │         每日统计            [柱][全屏] │ │  标题 + 柱/线切换 + 全屏
│ │   ▁▃▂▅▇▂▁▃▂▅▇▂▁▃▂                    │ │  static_mp_chart_bar 200dp
│ │   ── 支出  ── 收入                    │ │  static_mp_chart_line（切换后显示）
│ └───────────────────────────────────────┘ │
│ ┌───────────────────────────────────────┐ │  分类排行
│ │ 🍚 餐饮  ¥1,200  ████████░░ 34%       │ │  listitem_category_statictics
│ │ 🚕 交通  ¥  480  ███░░░░░░░ 13%       │ │
│ └───────────────────────────────────────┘ │
└───────────────────────────────────────────┘
```
- 抽屉里是筛选面板（成员/币种/标签/资产）。
- 顶部左右箭头切上/下月，中间点开月份选择器。
- 环形图在「统计预览」里是 3 列并排的迷你图，点进单分类才放大。

### 2.5 资产（`yb/h` ← `frag_asset_preview`）

```
┌───────────────────────────────────────────┐
│                    净资产          👁 隐藏 │  listitem_asset_preview
│                  ¥ 58,300.00              │  24sp（text_size_24）
│   总资产 ¥72,300  │ 总负债 ¥9,000 │ 分期…  │  三列小字 14sp
├───────────────────────────────────────────┤
│ [资金 2]                        ¥ 41,200  │  listitem_asset_group（分组头）
│ ─────────────────────────────────────────  │
│ 💳 招商银行                         ¥12,300│  listitem_asset_account_common
│    储蓄卡                            [—]  │  名称/类型 + 金额右对齐
│ ─────────────────────────────────────────  │
│ [信用卡 1]                       -¥2,400  │  listitem_asset_group_credit
│ 免息期 今天到期 18 天                     │  grace_period_entry
│ 💳 中信信用卡              -¥2,400        │  listitem_asset_account_credit
│    ████████░░░░  账单日 5 日 / 还款 23 日 │  额度进度条 4dp
│                                    ( ＋ ) │  FAB → 新增账户菜单
└───────────────────────────────────────────┘
```
- 每类资产有专属行布局：普通/信用卡（带额度进度条）/借贷（借入借出）/债务。
- 隐藏金额后所有数字变 `****`（`asset_header_hide`）。
- 分组头可折叠/拖动排序（`common_sort_confirm_layout_stub`）。

### 2.6 预算（`BudgetManageAct` ← `act_budget_manage`）

```
┌───────────────────────────────────────────┐
│ ←  预算              2026年11月 ▾     ⋮   │
├───────────────────────────────────────────┤
│ ┌───────────────────────────────────────┐ │  listitem_budget_full
│ │ 预算                       ¥5,000/月  │ │  标题 + 切换
│ │ ████████████████░░░░░  68%            │ │  LinearProgressView 8dp
│ │ 剩余 ¥1,600            已用 ¥3,400    │ │
│ └───────────────────────────────────────┘ │
│ [复制上月规则] [复制其它月份]              │  listitem_budget_chart 顶部动作
│ ┌ 每日支出 vs 剩余预算（双折线 220dp）┐ │  budget_chart_compare
│ └───────────────────────────────────────┘ │
│ ┌ 日均预算柱状图（220dp）            ┐ │  budget_chart_average
│ └───────────────────────────────────────┘ │
│ 🍚 餐饮        预算 ¥1,500  已用 ¥1,200  │  listitem_budget_category
│ ████████░░░                              │
└───────────────────────────────────────────┘
```

### 2.7 设置（`sj.p0` ← `frag_settings`，8 个 include 组）

```
┌───────────────────────────────────────────┐
│ ←  设置                                   │
├───────────────────────────────────────────┤
│ 👤 头像  昵称                 VIP 到期     │  include_setting_user_account
│ ─────────────────────────────────────────  │
│ 🎨 主题设置            官方蓝 ›           │  group_theme
│ 🖼 头像设置                              │
│ 🧩 小组件设置                            │
│ ─────────────────────────────────────────  │
│ 💰 资产管理            ›                 │  group_asset
│ 🌐 多币种              ›                 │
│ 💱 默认货币            人民币 ›           │
│ ─────────────────────────────────────────  │
│ 🧾 账单显示样式        ›                 │  group_bill
│ ⌨️ 记账键盘管理        ›                 │
│ ─────────────────────────────────────────  │
│ 🤖 自动记账            已开启 ›           │  独立入口（auto_record_entry）
│ ─────────────────────────────────────────  │
│ 📤 导出  📥 导入  🗑 清空数据             │  group_data
│ 🧪 实验特性  💳 卡片管理  🔒 权限  🌏 语言 │  group_plugins
│ 🔔 震动  🔀 红绿配色  预算显示在首页 …      │  group_gxh
│ ℹ️ 关于  隐私政策  使用指南  版本 4.5.6    │  group_about
└───────────────────────────────────────────┘
```
开关类条目（`SwitchButton`）右侧是蓝色轨道；带二级页的条目右侧是 `›` 箭头与当前值。

### 2.8 图表所在卡片的样子

所有图表都被包在同一套「白卡」里，内部固定为 **标题行（左标题 + 右图标按钮）→ 图 → 图例/切换**：

```
┌───────────────────────────────────────────┐
│ 每日统计                      ⤢   ◱       │  chart_view_title + preview_btn_mode/fullscreen
│  ▁▃▂▅▇▂▁▃▂▅▇▂▁▃▂▅▇▂▁▃▂▅▇               │  minHeight 200dp
│      ── 支出   ── 收入                    │  include_spend_income_switch_3
└───────────────────────────────────────────┘
```

### 2.9 卡片备份（原「卡片管理」）

设置 →「插件」组里的 `title_card_manage` 实际文案是**「卡片备份」**，与记账账户无关，是**离线卡包**：

```
┌───────────────────────────────────────────┐
│ ←  卡片备份                        ＋      │  card_manage_act
│ 🔍 搜索：银行、卡号、户名、备注             │  card_manage_search_hint
├───────────────────────────────────────────┤
│ 🏦 招商银行                     **** 1234 │  listitem_card_group
│    张三                          储蓄卡    │  bank / holder / type
├───────────────────────────────────────────┤
│ 🏦 中信证券                      **** 8899 │
│    李四                          券商      │  card_bond
└───────────────────────────────────────────┘
```
- 实体 `data/model/Card`：`bank / bankIcon / cardNo / cardNoDisplay / holder / images / remark / type`。
- 三种类型：银行、券商（`card_bond`）、其他；`card_images` 支持拍照存卡面。
- **禁止给信用卡拍照**：`card_images_cannot_title/message` 说明信用卡只需卡号/有效期/CVC 即可支付，故不允许存照。

### 2.10 年度卡片（`xj/i`）

从统计页 `year_card_entry_button` 进入，是一个**可交互的年度报告页**，4 个 Tab：

```
┌───────────────────────────────────────────┐
│              2026 年度报告                 │  year_card_title
│  从 2021 开始，我已经使用钱迹 1826 天啦！   │  year_card_subtitle
│  [ 数据 ] [ 保存 ] [ 分享 ] [ 主题 ]       │  year_card_tab_*
├───────────────────────────────────────────┤
│  👤 头像                                   │  year_card_avatar
│  ┌─────────┬─────────┬─────────┐          │  year_card_data_rv
│  │ 年收入  │ 年支出  │ 年度结余│          │  annual_income / annual_spend / annual_jieyu
│  ├─────────┼─────────┼─────────┤          │
│  │ 账单数  │ 最大一笔│ 支出最多│          │  year_card_max_spend_category
│  └─────────┴─────────┴─────────┘          │
│  类型：年年有鱼 / 平稳度日 / 入不敷出       │  year_card_type_rich/zero/poor
└───────────────────────────────────────────┘
```
「保存」把整页导出成图片，「分享」走图片分享，「主题」切换卡片配色。

### 2.11 资产页的两个附属卡片

```
┌───────────────────────────────────────────┐
│ 资产趋势                        ›         │  listitem_asset_record_entry
│ ████████████░░░░░  负债率 12.3%           │  balance_sheet_percent
│ 3 项资产 | 2 项负债                        │  balance_sheet_count_placeholder
├───────────────────────────────────────────┤
│ 2026-10  实时            +¥2,300  ›       │  listitem_asset_snapshot
│ 2026-09                  +¥1,800  ›       │  asset_snapshot_diff
└───────────────────────────────────────────┘
```
- 入口卡显示负债率与项数，点进 `BalanceSheetDetailAct`。
- 快照行的「实时」标记（`balance_sheet_realtime`）只给当前月；历史月是**按账单流入流出反推**的（`balance_sheet_realtime_ms1-ms3`）。

---

## 3. 图表类型总表

### 3.1 类型分布

| 类型 | 库 | 出现次数 | 宿主 |
|---|---|---|---|
| 分组柱状图（grouped bars） | MPAndroidChart `BarChart` | 5 | 首页近 N 日、统计主页日/月、单月每日、单年 12 月、全屏 |
| 折线图（带渐变填充） | MPAndroidChart `LineChart` | 4 | 每日趋势、年度月趋势、资产曲线、预算对比 |
| 环形图（donut） | MPAndroidChart `PieChart` | 4 | 统计预览分类、单分类统计、成员占比、分类弹层 |
| 圆角柱状图（离屏位图） | MPAndroidChart `BarChart` 离屏 | 1 | 桌面小组件「最近 X 天」 |
| 圆角柱状图（离屏位图） | **AndroidPlot** `XYPlot` | 1 | 桌面小组件「每日柱状图」 |
| 热力格（Canvas 自绘） | 无 | 1 | 桌面小组件「热力图」 |
| 日历热力格（Canvas 自绘） | 无 | 1 | 日历页每月视图 |

### 3.2 每个图表的精确参数

| ID | 类型 | 数据点 | X 轴 | Y 轴 | 交互 | 动画 |
|---|---|---|---|---|---|---|
| L1 每日趋势 | 折线 ×2（支出/收入） | 每日一个点，缺失补 0 | 居中 `b0(true)`，`U(3,true)` 每 3 天一个标签 | 从 0 起 `L(0f)`，右轴隐藏 | 可缩放 `setupScale`；高亮气泡 `rg.d` 4s 自动消失 | `animateXY(600,600)` |
| L2 资产曲线 | 折线 ×1 + 渐变填充 | 每日净资产/总资产/总负债（三选一） | `U(3,true)`，`l(10,10,0)` 留白 | 5 档 `U(5,false)`，`zg.a` 金额缩写 | 固定不可缩放；3 段开关切换指标 | `animateXY(600,600)` |
| L3 年度月趋势 | 折线 ×2 或结余 ×1 | 12 个月 | `U(12,true)` 强制全显 | 0 起 | 不可缩放 | `animateXY(600,600)` |
| L4 预算对比 | 折线 ×2（累计支出 / 剩余预算） | 每日 | `U(3,true)` | 0 起 | Marker `ie.a` 显示预算总额 | `animateXY(600,600)` |
| B1 单月每日 | 分组柱（支出/收入）或单色 | 1..N 日，补 0 | `K(N+1)`，`T(15)`，自定义 `dh.c.a` 标签 | 0 起，`zg.c` 缩写 | 不可缩放；Marker 气泡 | `animateXY(600,600)` |
| B2 单年 12 月 | 单色柱 | 12 | `K(13)`，`U(14,true)`，`zg.d`「N月」 | 0 起 | Marker | `animateXY(600,600)` |
| B3 统计主页 | 分组柱，圆角渲染器 `wk.a` | 每日或每月 | `K(n)`，`T(15)` | 0 起 | 可缩放；`setFitBars(true)`；`groupBars(0,space,0.04f)` | `animateXY(600,600)` |
| B4 首页近 N 日 | 分组柱（7/15 天） | 7 或 15 | 星期名（`i10==7/77` 时） | 0 起 | 不可缩放；>15 点压缩标签为 6 个 | `animateXY(600,600)` |
| B5 全屏统计 | 同 B3，高度铺满 | 同 B3 | 同 B3 | 同 B3 | 柱/线互斥切换（`stat_chart_mode` 记忆） | `animateXY(600,600)` |
| B6 年度对比 | 分组柱或结余（可负） | 12 | `K(13)`，`T(12)` | 结余模式允许负值 `axisLeft.K(max)` | `groupBars(0,space,0.01f)` | `animateXY(600,600)` |
| B7 预算日均 | 单色柱 | 每日 | 自定义 | 0 起 | Marker | `animateXY(600,600)` |
| B8 月柱小组件 | AndroidPlot 圆角柱 | 当月每日 | `FIXED` −0.5..n−0.5 | 隐藏轴线 | 无（位图） | 无 |
| B9 近 X 天小组件 | MPAndroidChart 离屏 | 7 | 星期名 | 隐藏 | 无（位图） | 无 |
| P1-P4 环形图 | Donut | 5–10 个分类/成员 | — | — | 点扇区改中心文字；<2% 自动合并（`ch.a.setMinPercent(2f)`） | `animateXY(600,600)` |
| H1 热力格 | Canvas 圆角方块 | 当月每日 ×支出/收入 | 7 列星期 + 行 | — | 无（位图） | 无 |
| H2 日历热力 | Canvas 文本+底色 | 每月每日 | 7 列 | — | 点日期切日账单 | 无 |

饼图公共参数（`sg/a.java:162-195`）：`setUsePercentValues(true)`、`setDrawHoleEnabled(true)`、`setHoleColor(0)`（透空）、`setDrawCenterText(true)`、`setCenterTextSize(10f)`、`setExtraOffsets(20,0,20,0)`、标签外置 `OUTSIDE_SLICE`、标签色 `-65536`（红）、`setRotationAngle(0f)`。

### 3.3 统计图的三条标题链路（易漏）

同一个「统计卡片」按筛选器类型换标题、换绘制器，是**三条独立链路**（`sg/h.java:406-465`）：

| 条件 | 标题 | 文案 | 绘制器 | 数据 |
|---|---|---|---|---|
| `dateFilter.isYearFilter()` | `chart_view_title_year` | 月度对比 | `q()` → `rg.f` | 12 个月的 `monthStatistics`，柱或线 |
| `gVar.hasYearStatistics()` | `chart_view_title_annual` | 年度收支统计 | `j()` → `rg.b` | **跨年**的 `yearStatistics`，柱或线 |
| 月过滤 / 默认 | `chart_view_title_month` | 每日统计 | `o()` → `sg.a`（日）或 `dh.c`（月） | `dayStatistics` |

注意「年度收支统计」（多年对比）与「月度对比」（单年 12 月）是两套绘制代码（`rg.b` vs `rg.f`），不只是标题不同。

---

## 4. 交互清单

### 4.1 手势与触摸

| 位置 | 手势 | 行为 | 代码 |
|---|---|---|---|
| 首页左右滑 | 横滑 | 切换「账单 / 资产」两页（仅资产开关打开时 2 页）；第 0 页才允许侧滑抽屉 | `MainActivity.java:212`、`onPageSelected` → `D.setSupportSlideMenu(i==0)` |
| 图表（折线） | 缩放/拖动 | 缩放系数 >1.2 或存在高亮点时 `requestDisallowInterceptTouchEvent(true)`，防止父 RecyclerView 抢手势 | `statistics/widget/MPFixLineChart.java:47-49,76-78` |
| 图表（柱） | 点击 | 弹出气泡 Marker，4 秒后自动 `highlightValue(null)` | `rg/d.java` |
| 环形图 | 点击扇区 | 中心文字变为该分类名 + 金额/占比 | `sg/a.java:24-30` |
| 日历 | 左右滑 | 切上/下月（`calendar_slide_tips`） | `QJCalendarView` / `CalendarHubPage` |
| 分类宫格 | 横滑 | 切支出/收入/转账页 | `AddBillActivity` 的 `BNViewPager` |
| 资产行 | 长按拖动 | 进入排序模式（`common_sort_confirm_layout_stub`） | `yb/h` 的拖拽回调 |
| 账单日分组 | 长按 | 生成该日账单分享图（`ShareBillActivity.start(ctx, startOfDay)`）；单条账单的长按是批量选择 | `ei/l.java:8-15` 与 `ud/o.java:164` 分别作用于「日分组行」与「账单行」 |

### 4.2 点击与长按

| 控件 | 单击 | 长按 | 代码 |
|---|---|---|---|
| 首页 FAB | 记一笔（支出） | **记收入**（直接打开记账页 `type=1`） | `ud/o.java:599-614` → `p1()` |
| 首页月份标题 | 打开月份选择器 | — | `ud/o.java:618` → `r1()` |
| 账单条目 | 打开账单详情弹层 `vd.u`（tag `bill_preview`） | 进入批量选择模式（顶部出现全选/删除/修改面板） | `ud/o.java:149`（点击）、`:164`（长按） |
| 统计「柱/线」按钮 | 切换图表形态，记住到 MMKV `stat_chart_mode` | — | `StatFullScreenPreviewAct.a0()` / `sg/h.g()` |
| 统计「全屏」按钮 | 打开 `StatFullScreenPreviewAct`（复用已算好的 `ug.g`，不重查库） | — | `sg/h` → `rk.j.put("cached_time_statistics")` |
| 资产「眼睛」 | 隐藏/显示全部金额 | — | `asset_header_hide` |
| 预算标题右侧 | 隐藏首页预算模块（可恢复） | — | `budget_entry_hide` |
| 设置条目 | 开关即时生效并发广播；二级页跳 `CommonFragActivity` | — | `sj/p0` |

### 4.3 动画与反馈

- **图表**：统一 `animateXY(600,600)`，只在首次加载播放（`z10/z11` 标志位）。
- **保存**：成功音效 `rk.k.playSuccess()`；校验失败抖动 `il.q.shakeView(view)`。
- **数字变化**：金额用 `MiddleLineTextView`（中划线滚动效果）。
- **主题切换**：发 `ACTION_THEME_SWITCH` → `recreate()`。
- **无障碍**：每个交互控件都通过 `db.c.setButtonDesc/addCustomAction` 补了 TalkBack 描述（例如 FAB 的自定义动作「记收入」）。

### 4.4 状态记忆（MMKV）

| 键 | 作用 |
|---|---|
| `stat_chart_mode` | 统计页柱/线形态（0/1） |
| `calendar_hub_mode` | 日历显示模式（收入+支出/结余/支出/收入） |
| `date_view_mode_number` | 日期显示样式 |
| `auto_record_switch` | 自动记账总开关 |
| `last_login_id` | 上次登录账号（MMKV 多实例按用户隔离） |
| `app_widget_*_config<id>` | 每个小组件的配色/形态 |

---

## 5. 本文的边界

- 「UI 长什么样」是布局 XML + 样式的**结构重建**，不含真实字体度量、图标素材、真实数据；线框中的金额/日期是示意值，尺寸取布局里的 dp 或默认值。
- 交互是**静态绑定**（`setOnClickListener` / `setOnLongClickListener` / 手势监听）的观察，未在运行设备上触发验证。
- 图表参数取自各绘制函数的实际调用（`sg/a`、`dh/c`、`rg/b`、`rg/f`、`ie/c`、`ie/d`、`tc/m`、`ub/h`、`vb/e`），轴方法名保留了混淆后的短名（如 `U()`=标签数、`K()`=轴范围、`T()`=刻度数），并在括号里给出推断含义。
