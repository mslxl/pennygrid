# 钱迹 4.5.6：全量可达性扫描结果

> 目标：不再靠「看类名猜功能」，而是把 APK 的全部组件、设置项、接口、开关机械枚举，与已有三份文档做差集。
> 方法：`/tmp/qj4/scan2.py` —— 解析全部 15,123 个 `.java`，沿继承链解析到 Android 根类（`th.b`→`oj.a`→`Activity` 这类混淆链），再用倒排索引统计引用。
> 结论：**界面层已穷尽（0 个死界面、0 个隐藏界面）；功能层补出 4 个此前完全没提的能力；仍有 3 类无法用静态分析定论的东西，列在最后。**

---

## 1. 机械清单（可复核）

### 1.1 组件

| 类型 | manifest | 代码中解析出 | 差集 |
|---|---|---|---|
| Activity | 105（自有 94） | **96 个具体类**（含 2 个抽象基类 `appwidget.a`、`crop.h`） | manifest 有、代码无引用的：14 |
| Fragment | 不在 manifest | 12 | 0 |
| Dialog | 不在 manifest | 3（`AssetTypeSheet`、`book.submit.a/b`） | 0 |
| Service | 8（自有 3） | 1 个 `AccessibilityService`（其余继承混淆基类） | 0 |
| Receiver | 20 | 18 | 0 |
| 自定义 View | — | 10 | 0 |

**「manifest 有、代码无引用」的 14 个，逐个核实后全部是正常情况：**

| 组件 | 为什么没有代码引用 |
|---|---|
| 12 个 `AppWidget*ConfigureActivity` | 由系统以 `ACTION_APPWIDGET_CONFIGURE` 拉起，不通过 `startActivity` |
| `AndroidAppLinkActivity` | 由 `https://qianjiapp.com/open` 等 intent-filter 拉起 |
| `AppSchemaAct` | 由 `qianji://publicapi/entry` 拉起 |

另 5 个（`QuickSettingsServiceCommon`、`AutoRecordGetBillInfoReceiver`、`AutoRecordToggleReceiver`、2 个 `GracePeriod*Provider`）同理：系统绑定 / 外部广播 / 桌面宿主拉起。

**结论：不存在「有界面但没人能进」的死代码，也不存在「代码里有界面但没进 manifest」的隐藏页。**

### 1.2 界面（96 个具体 Activity，全部映射到布局）

按域分布，括号内为代码行数（衡量复杂度）：

| 域 | 界面 |
|---|---|
| 主框架（2） | `MainActivity`(517)、`ud.o`/账单页(986)、`yb.h`/资产页 |
| 记账（6） | `AddBillActivity`(2465)、`AddBillIntentAct`(802)、`SearchActivity`(1477)、`BillBatchModify`(750)、`BillBatchDelete`(564)、`ScreenshotBillActivity`(195) |
| 账单图片（3） | `BillImageGalleryActivity`(1006)、`BillImagePreviewActivity`(1194)、`CropImageActivity`(571) |
| 统计（4） | `StatisticsActivity`(72)、`SingleStatAct`(1476)、`StatFullScreenPreviewAct`(94)、`CalendarHubPage`(861) |
| 资产（9） | `AssetDetailAct`、`SubmitAssetActivity`、`AssetSortPage`、`AssetGroupManageAct`(738)、`AssetGroupSortPage`、`AssetLineAct`(587)、`AssetTrendAct`(529)、`BalanceSheetDetailAct`、`AssetDiffAct`(465) |
| 债务（2） | `LoanPayAct`(808)、`AssetRecordGuideAct` |
| 预算（1） | `BudgetManageAct`(1348) |
| 存钱计划（6） | `SavingPlanHomePage`、`SavingPlanDetailAct`、`SavingPlanDepositAct`(756)、`SavingPlanSortPage`、3 个 `Submit*SavingPlan` |
| 周期/分期（2） | `RepeatHomeAct`、`RepeatTaskSubmitAct`(1740) |
| 报销（1） | `BaoxiaoManageAct`(1451) |
| 账本（5） | `BookManageAct`(786)、`BookSubmitAct`(963)、`BookDetailAct`、`BookDeleteAct`、`JoinBookAct` |
| 分类/标签（4） | `CategoryManageActivity`、`SubmitCateAct`、`TagsManageAct`、分类排序（`lh.r`/`lh.k0` 为设置二级页） |
| 币种/主题（2） | `CurrencyManageAct`、`ThemesActivity` |
| 卡片备份（2） | `CardManageAct`(685)、`CardSubmitActivity`(441) |
| 导入导出（1） | `ImportHomeAct`(316)（导出无独立 Activity，是设置二级页 `ve.z`） |
| 自动记账（5） | `QianjiAutoHomeActivity`(1411)、`AutoRecordSettingsActivity`(475)、`OcrAutoRecordSettingsActivity`(230)、`OcrShareActivity`(1011)、`AutoBillLogList`/`Detail` |
| 小组件（3） | `WidgetSettingAct`(217)、`AppWidgetClickReceiverAct`、12 个 Configure |
| 账号（9） | `LoginActivity`(1035)、`RegisterActivity`、`FindPasswordActivity`、`BindPhoneOrEmailAct`、`EditUserProfileActivity`(695)、`CancelAccountAct`、`LoginRecordAct`、`CrackNoticeActivity`、`WXEntryActivity` |
| 会员（2） | `VipInfoActivity`(619)、`UserAddressAct` |
| 反馈（3） | `FeedbackListActivity`(195)、`FeedbackSubmitActivity`(964)、`FeedbackDetailActivity`(1181) |
| 安全（2） | `PermitActivity`、`SetPermitActivity` |
| 通用（5） | `SettingsActivity`/`CommonFragActivity`、`WebViewActivity`、`VideoPlayerActivity`、`ImagePreviewActivity`、`GuideHomeActivity` |
| 深链（2） | `AndroidAppLinkActivity`、`AppSchemaAct` |

### 1.3 服务端接口：86 个，15 个模块

| 模块 | 数量 | 端点 |
|---|---|---|
| account | 15 | bind, bindaccount, bindwx, cancelaccount, cancelthirdaccount, getverifycode, login, loginrecords2, loginwx, logout, refreshtoken, register, removelogin, setpwd, unbind |
| category | 9 | changelevel, deletecheckv2, deletev2, iconlist, listv2, movesubcate, reorder3, submitmultiple, submitv2 |
| tag | 9 | archivetag, deletegroup, deletetag, list, reordergroup, reordertag, submitgroup, submittag, syncall |
| repeat_task | 7 | bindbill, delete, holidays, list, resetcount, submit, toggle |
| installment | 6 | bindbill, config, delete, list, prepay, submit |
| import | 6 | confirmresult, deletepack, packbills, packs, platforms, submitfile |
| saving | 6 | canceldeposit, delete, deposit, list, reorder, submit |
| asset_group | 6 | addasset, delete, list, removeasset, reorder, submit |
| assetline | 4 | init, list, reset, submit |
| user | 4 | getaddress, submitaddress, update, updateconfig |
| usercard | 4 | delete, listv2, reorder, submit |
| baoxiao | 3 | baoxiao, cancelbaoxiao, upgradev2 |
| bill | 2 | refund2, syncall |
| billbatch | 2 | deletev2, modify |
| budget | 2 | list, submitv2 |
| currency | 1 | listv2 |

> 这 86 个是**客户端发出的全部业务请求**。加上未走 `path()` 的三类：AI 匹配（`emmav2/a11y2billv2`）、版本介绍（`clientweb/versionintro`）、资源 CDN（`res.qianjiapp.com`）。

### 1.4 功能开关：29 个（`ue/c` 集中管理）

| 开关键 | 默认 | 作用 |
|---|---|---|
| `asseton` | 登录后开 | 资产模块总开关 |
| `asseton2` | — | 资产模块二级开关（旧版迁移） |
| `assetrecord` | — | 资产负债表 / 资产曲线模块 |
| `baoxiaoon` | 1 | 报销功能 |
| `debtloanon` | — | 债务/借贷 |
| `billimageon` | — | 账单图片 |
| `billtimeon` | — | 记账页显示时间 |
| `billremarkfirst` | 0 | 备注优先于分类 |
| `billshowicon` | 0 | 列表显示分类图标 |
| `billfullcategory` | 0 | 列表显示完整分类路径 |
| `billflag` | 1 | 账单旗标（flag） |
| `tagon` | — | 标签功能 |
| `couponon` | 0 | 优惠券 |
| `graceperiod` | — | 信用卡免息期 |
| `mainbank` | — | 首页显示银行卡 |
| `mcurrency` | 0 | 多币种 |
| `basecur` | — | 本位币 |
| `apiconfu_basecur` / `apiconfu_headerimg` | — | 服务端下发的币种/头像配置 |
| `weekstart` | "mon" | 周起始日（mon/sun/sat） |
| `thousands` | — | 千分位 |
| `showrmb` | — | 金额前缀货币符号 |
| `vibratoron` | — | 震动 |
| `quickopen` | — | 快速记账 |
| `stat_show_mom` / `show_stat_sequential` | — | 统计显示环比 |
| `assetmoneylock` | 0 | 资产金额隐藏锁 |
| `keyboard_wrap` | — | 记账键盘换行 |
| `expand_sub_cate` | — | 展开二级分类 |
| `last_login_id` | — | 上次登录账号 |

### 1.5 菜单动作：44 个菜单文件

覆盖资产详情（统计/编辑/分期/更多）、账本（新建/隐藏/多账本引导）、预算（使用指南/复制）、日历（周起始日）、卡片（首页显示银行）、分期（设置/绑定账单/解绑/删除/提前还款）、存钱计划（存入/编辑/删除/指南）、报销（选账本）、反馈（排序/复制 ID）、WebView（系统浏览器打开）等。**无遗漏的新功能面**，只是把已有功能的入口补全了。

---

## 2. 本轮新增发现（此前三份文档完全没提）

### 2.1 账单类型是 12 种，不是 3 种

`data/model/Bill.java` 的常量：

| 值 | 常量 | 含义 | 需要分类 |
|---|---|---|---|
| 0 | `SPEND` | 支出 | 是 |
| 1 | `INCOME` | 收入 | 是 |
| 2 | `TRANSFER` | 转账（转出） | 否 |
| 3 | `CREDIT_HUANKUAN` | 信用卡还款 | 否 |
| 4 | — | 债务收款（`zhaiwu_shoukuan`） | 否 |
| 5 | `BAOXIAO` | 报销子账单 | 是 |
| 6 | `ZHAIWU_DEBT` | 借入（我欠别人） | 否 |
| 7 | — | 借出（别人欠我，`isZhaiwuLoan`） | 否 |
| 9 | — | 债务还款（`zhaiwu_huankuan`） | 否 |
| 10 | — | 债务利息（支出，`zhaiwu_lixi_spend`） | 否 |
| 11 | — | 债务利息（收入，`zhaiwu_lixi_income`） | 否 |
| 20 | `REFUND` | 退款 | 是 |
| 21 | `ED_BAOXIAO` | 额度报销 | 是 |
| 22 | `PACK_BAOXIAO` | 报销包 | — |

（类型到文案的映射见 `data/model/Bill.java:1810-1845`；`isZhaiwuType()` 覆盖 4/6/7/9/10/11，`isBillType()` 只有 0/1/5，`isAllTransfer()` 是 2/3。）**原文档只写了「支出/收入/转账 + 报销/退款」的粗分类，漏了 6 个债务子类型。**

### 2.2 账单来源（platform）是 6 种

| 值 | 常量 | 含义 |
|---|---|---|
| 0 | `BILL_PLATFORM_BY_HAND` | 手动 |
| 1 | `BILL_PLATFORM_REPEAT_TASK_OLD` | 旧版周期任务 |
| 2 | `BILL_PLATFORM_IMPORT` | 导入 |
| 120 | `BILL_PLATFORM_REPEAT_TASK` | 周期任务 |
| 121 | `BILL_PLATFORM_INSTALLMENT` | 分期 |
| 122 | `BILL_PLATFORM_AUTO` | 自动记账 |

这是「这笔账单从哪来」的溯源字段，统计与筛选里会用到。原文档只在自动记账一节提了来源，没列全。

### 2.3 Sync 是双向增量协议，不是简单 push

`bill.syncall` + `saveSyncedResult` 之外，还有：
- `billid` 冲突时服务端返回 `conf_ids`，客户端**重新生成本地 ID**（`bb.h.f()`）后重传；
- 拉取结果 `BillSyncResult` 含 `new_ids / update_ids / conf_ids / del_ids` 四类；
- 实验室里有 `sync_reset`（三态），可强制重建同步状态。

原文档写了 push + pull 与冲突处理，但漏了「重置同步」这个用户可操作入口。

### 2.4 安全模块：密码保护 + 生物识别 + 资产金额锁 + 超时重锁

- `PermitActivity`：进入 App 时的解锁页（数字键盘 / 生物识别）。
- `SetPermitActivity`：设置/修改密码。
- `permit_timeout_desc`（「App 进入后台后多久重新锁定？」）：**可配置超时重锁**，原文档未提。
- `assetmoneylock`：资产页的**独立金额隐藏锁**（`ue.c.isAssetMoneyLocked()`，`yb/h.java:344` 切换），与 App 密码锁是两套开关。
原文档只写了「密码锁/生物识别」，漏了超时重锁与资产金额独立锁。

---

## 3. 静态分析无法定论的部分（不是遗漏，是方法边界）

| # | 项目 | 为什么定不了 | 需要什么 |
|---|---|---|---|
| 1 | 43 个反编译失败的类 | JADX 报 43 个错误（0.42%），未逐个用 smali 补 | `baksmali` 直接读，或换 CFR/Procyon 交叉验证 |
| 2 | Google Play 结算实现 | 源码树无 `com.android.billingclient`，可能在这 43 个里 | 同上 |
| 3 | 服务端判定逻辑 | AI 匹配的阈值、会员权益的服务端校验、`upgradev2` 的迁移规则都在服务端 | 抓包 + 运行时 |
| 4 | 运行时行为 | 首次启动引导、升级迁移、异常路径 | 真机/模拟器 |
| 5 | 18 个 Filter 的组合语义 | 代码里是链式 `check()`，但「同时选标签组+币种+成员+金额区间」的实际优先级未逐组合验证 | 真机逐组合点 |

---

## 4. 三份文档的覆盖结论

| 维度 | 覆盖 | 说明 |
|---|---|---|
| 界面（Activity） | **96/96** | 全部映射到布局，有复杂度与入口 |
| Fragment / Dialog | 12/12、3/3 | 已列 |
| 服务端接口 | **86/86** | 按模块列全 |
| 功能开关 | **29/29** | `ue/c` 全量 |
| 菜单动作 | 44 个菜单文件 | 已归类 |
| 账单类型 | **12/12** | 本轮补齐 |
| 图表位点 | 15/15 + 3 条标题链路 | 前一轮补齐 |
| 设置二级页 | 28/28 | 前一轮核对 |
| 深链 | 16/16 | 前一轮 |
| 43 个失败类 | **未覆盖** | 方法边界 |

也就是说：**「有哪些功能、每个功能对应哪个界面、走哪个接口、受哪个开关控制」这一层现在是穷尽的；「每个功能运行时的具体表现」仍受静态分析限制。**
