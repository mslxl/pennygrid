# 钱迹 (Qianji) Android 4.5.6 逆向分析报告

> 目标 APK：`qianji_456_1256_gw.apk`（官网渠道包，版本名 4.5.6 / versionCode 1256）
> 证据来源：`/tmp/qianji2/apktool_out/`（反编译资源与清单）与 `/tmp/qianji2/jadx_out/sources/`（JADX 1.5.6 反编译 Java）
> 分析方式：纯静态分析。**本报告不对任何运行时行为做断言**，凡属推断处均已标注。
> 配套文档：**`qianji-4.5.6-implementation.md`** —— 代码级实现流程、UI 结构线框、图表类型与交互参数总表。本文回答「有什么」，配套文档回答「怎么做的 / 长什么样 / 怎么交互」。
> 覆盖面与缺口：**`qianji-4.5.6-gaps.md`** —— 差集核对的结果与仍未查清的部分。
> 全量可达性扫描：**`qianji-4.5.6-reachability.md`** —— 96 个界面/12 个 Fragment/86 个接口/29 个功能开关的机械枚举，以及「0 个死界面」的证明。

---

## 1. 概览

### 1.1 应用身份

| 项目 | 值 | 证据 |
|---|---|---|
| 应用名 | 钱迹记账（简称「钱迹」） | `res/values/strings.xml` → `app_name`、`app_name_short` |
| 包名 | `com.mutangtech.qianji` | `apktool_out/AndroidManifest.xml:1` |
| versionName / versionCode | 4.5.6 / 1256 | `apktool_out/apktool.yml` |
| minSdk / targetSdk / compileSdk | 26 / 35 / 35 | `apktool.yml`、`AndroidManifest.xml:1` |
| 渠道标识 | `APP_MARKET_NAME = guanwang`（官网包） | `AndroidManifest.xml` `<meta-data>` |
| 默认语言 | `zh-CN` | `res/xml/_generated_res_locale_config.xml` |
| Application 类 | `com.mutangtech.qianji.app.CoreApp` | `AndroidManifest.xml` `<application android:name>` |
| 主题 | `@style/MyTheme.Default`；启动页 `MyTheme.Launch` | `AndroidManifest.xml` |
| 备份 | `android:allowBackup="false"` | 同上 |
| 明文流量 | `android:usesCleartextTraffic="true"` | 同上 |

locale 配置共声明 12 个 locale：`zh-CN, en, zh-HK, zh-TW, es, fr, hi, ja, ko, ms, zh`。`res/values-*` 目录数量远超此列表（含 `values-af`、`values-ar`、`values-bg` 等），说明大量翻译来自第三方库（AndroidX / ML Kit / Play Services）而非本应用自维护。

### 1.2 加固 / 混淆 / 签名观察

- **未发现商业加固壳**：无 `libjiagu`、`libDexHelper`、`libshell` 等常见加固 so；`lib/` 下仅有 `libmmkv.so`、`libweibosdkcore.so`、`libmlkit_google_ocr_pipeline.so`、`libbitmap_native.so`、`libconscrypt_jni.so`、`libfabricsuffer.so`（`apktool_out/lib/arm64-v8a/`、`arm64-v8a` 与 `armeabi-v7a` 两套 ABI）。
- **R8 混淆充分**：业务包 `com.mutangtech.qianji.*` 的**包名与类名基本保留**（如 `AddBillActivity`、`SingleStatAct`、`BudgetManageAct`），但**方法名与字段名被混淆**（大量 `a()`、`b()`、`f33653a1` 式字段），且**大量支撑类被重命名到无意义短包**（`sg`、`dh`、`rg`、`vg`、`xg`、`tc`、`ie`、`tb`、`ub`、`vb`、`x3`、`m5`、`l5`、`q5`、`u5`、`v5` 等）。全包共 674 个顶层短包目录。
- **资源名保留**：`res/layout/*.xml` 文件名可读（849 个布局），`android:id` 与 `@string/` 引用可读；这是本次分析最重要的抓手。
- **签名**：本次仅解包，未执行 `apksigner verify`，**签名证书信息未能确定**（不做断言）。
- **反编译完整度**：JADX 处理 10198 个类，日志末尾为 `ERROR - finished with errors, count: 43`（`/tmp/qianji/jadx.log`）。即约 0.42% 的类反编译失败；本报告涉及的类均成功产出。
- **代码规模**：`jadx_out/sources` 共 15123 个 `.java`；其中 `com/mutangtech/qianji/` 业务代码 554 个文件（为排除短包后的保守计数，业务逻辑亦大量散落在短包中，如 `ud/o.java` 即首页账单列表）。

### 1.3 技术栈（逐项在源码树中验证）

**语言与构建**

| 项目 | 值 | 证据 |
|---|---|---|
| Kotlin | 2.0.0 | `apktool_out/unknown/kotlin-tooling-metadata.json` → `buildPluginVersion: "2.0.0"` |
| Gradle | 8.11.1 | 同上 `buildSystemVersion` |
| Java 兼容级别 | source/target 17 | 同上 `sourceCompatibility: "17"` |
| Kotlin 协程 | kotlinx-coroutines-core / android 1.10.2 | `unknown/META-INF/kotlinx_coroutines_core.version` 等 |

**AndroidX / Material**（版本取自 `unknown/META-INF/*.version`）

| 库 | 版本 |
|---|---|
| androidx.appcompat | 1.7.0 |
| androidx.core / core-ktx | 1.13.0 |
| androidx.recyclerview | 1.3.2 |
| androidx.constraintlayout | 2.2.1 |
| androidx.fragment | 1.5.4 |
| androidx.biometric | 1.1.0 |
| androidx.viewpager2 | 1.1.0-beta02 |
| androidx.swiperefreshlayout | 1.0.0 |
| androidx.profileinstaller | 1.4.0 |
| com.google.android.material | 1.11.0 |

**网络与序列化**

- **Volley**（`com.android.volley.*`，含 `AsyncRequestQueue`、`CacheDispatcher`、`ExecutorDelivery`）—— 主 HTTP 栈。业务 API 封装在 `com.mutangtech.qianji.network.api.*`，全部继承 `ua.c`，用 `gl.c().path(...)` 构造请求（例：`network/api/bill/a.java`）。
- **Gson**（`com/google/gson/Gson.java` 源码存在）—— JSON 解析，广泛使用 `@SerializedName`（如 `ef/a.java`）。
- **OkHttp 实际不存在**：`okhttp3/` 目录仅剩 `okhttp3/internal/publicsuffix/PublicSuffixDatabase.java` 一个文件，无 `OkHttpClient`。仅 `com/qiniu/android/http/request/httpclient/SystemHttpClient.java` 引用了 okhttp3 类名（七牛 SDK 的可选后端）。**所以「OkHttp」不应被列为本应用主网络库**。

**本地存储**

- **GreenDAO**（`org.greenrobot.greendao.*`，`com/mutangtech/qianji/data/model/DaoMaster.java`、`DaoSession.java`），数据库名 `qianjiapp`（`se/a.java`）。
- **MMKV**（`com/tencent/mmkv/MMKV.java`，native `libmmkv.so`），通过 `xa.c` / `xa.d` 封装为键值层。

**第三方 SDK（均已验证类存在）**

| SDK | 包路径 | 用途 |
|---|---|---|
| 微博 SDK | `com/sina/weibo/sdk/**`（`share`、`auth`、`openapi`、`web`）+ `libweibosdkcore.so` + assets `libwbsafeedit*` | 微博登录 / 分享 |
| 支付宝 SDK | `com/alipay/sdk/app/**`（`H5PayActivity`、`H5AuthActivity`、`PayResultActivity`…） | 会员支付宝支付 |
| 腾讯开放平台 | `com/tencent/open/**`、`com/tencent/connect/**`、`com/tencent/tauth/**` + assets `com.tencent.open.config.json` | QQ / 微信登录分享（`WXEntryActivity`） |
| 腾讯 MMKV | `com/tencent/mmkv/**` | KV 存储 |
| ML Kit 文字识别（中文） | `com/google/mlkit/vision/text/**`；`com/mutangtech.qianji.auto.ocr` 调 `TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build())`（`id/d.java:345`） | 账单截图 OCR |
| ML Kit 公共 / Play Services | `play-services-base 18.5.0`、`play-services-basement 18.4.0`、`play-services-mlkit-text-recognition-chinese 16.0.1`、`text-recognition-chinese 16.0.1`、`text-recognition-bundled-common 17.0.0` | OCR 依赖链 |
| Firebase（仅子模块） | `firebase-components 16.1.0`、`firebase-annotations 16.0.0`、`firebase-encoders 16.1.0`、`firebase-encoders-json 17.1.0`；datatransport `transport-runtime 2.2.6` | 随 ML Kit 引入的依赖，**无 Firebase Analytics / Crashlytics / Messaging 痕迹** |
| 七牛云存储 | `com/qiniu/android/**`（`storage`、`http`、`dns`、`common`） | 账单图片 / 头像上传 |
| Glide | `com/bumptech/glide/**` | 图片加载 |
| GreenDAO | `org/greenrobot/greendao/**` | ORM |
| Apache POI | `org/apache/poi/**`、`org/openxmlformats/**` | XLSX 导入 / 导出（代码中可见 `org.apache.poi.ss.usermodel.DateUtil.SECONDS_PER_DAY`、`PackagingURIHelper.FORWARD_SLASH_STRING`） |
| Apache Commons Math3 | `org/apache/commons/math3/**` + assets `org/apache/commons/math3/random/new-joe-kuo-6.1000` | 数值计算（多为依赖传递） |
| iText（PDF） | `unknown/font_metrics.properties`、`Log4j-charsets.properties` | 由 POI 依赖链引入 |
| Material Dialogs | `com/afollestad/materialdialogs/**` | 对话框 |
| AndroidSVG | `com/caverock/androidsvg/**` | SVG 渲染 |
| Rebound | `com/facebook/rebound/**` | 弹簧动画 |
| Flask ColorPicker | `com/flask/colorpicker/**` | 取色器（主题 / 分类颜色） |
| AndroidCalendarView | `com/haibin/calendarview/**` | 日历控件（`CalendarHubPage`） |
| 自研 UI 库 | `com/swordbearer/easyandroid/**`（`pulltorefresh`、`swipeback`、`photopicker`、`update`、`slidemenu`、`lineview`、`progress`）、`com/swordbearer/free2017/view/slidemenu/**` | 下拉刷新、侧滑菜单、图片选择 |
| FeedMatter 客服/FAQ | `com/feedmatter/sdk/**` + 表 `feedmatter_faq`（`hj/d.java`） | 帮助中心 / FAQ |
| Conscrypt | `org/conscrypt/**` + `libconscrypt_jni.so` | TLS 提供者 |
| Lucode hackware | `net/lucode/hackware/**` | 可能是图片预览/手势库 |

**图表库（详见第 4 节）**

- **MPAndroidChart**（`com.github.mikephil.charting.**`）：`charts/` 下 `BarChart`、`LineChart`、`PieChart`、`RadarChart`、`BubbleChart`、`CandleStickChart`、`CombinedChart`、`HorizontalBarChart`、`ScatterChart` 全在；`data/` 下 `Entry`、`BarEntry`、`PieEntry`、`RadarEntry`、`BubbleEntry`、`CandleEntry`。**版本未能从元数据确定**（该库不写 `.version` 文件）；从 API 形态（`setDrawMarkers`/`setMarker` 并用 `l5.d` 作为 Marker 基类、`Chart#setRenderer` 可替换渲染器）判断属于 v3.x 系列，`v3.1.0` 最吻合，但**是推断而非观测**。
- **AndroidPlot**（`x3/**`、`t3/**`、`u3/**`、`w3/**`，属性前缀 `xy_XYPlot_*`，见 `x3/b0.java:596`）：**仅用于「每日柱状图」桌面小组件**（`vb/e.java`）。版本未能确定；`res/values/public.xml` 中已无 `xy_*` 属性条目（R8 已把 `R.styleable` 索引内联，`t3/d.java` 里是一组 `public static final int Plot_*` 常量），说明该库资源在裁剪期被合并。

---

## 2. 功能清单

> 说明：`路径:行号` 均相对于 `/tmp/qianji/jadx_out/sources/`，除非另注 `apktool_out`。类名后括号内为混淆后的实际文件名。

### 2.1 记账核心

- **新增账单（支出/收入/转账）** — `com/mutangtech.qianji.bill.add.AddBillActivity`（2465 行）。布局 `act_add_bill`；内部有 `TransferPresenterImpl`（`bill/transfer/`）处理转账、`AddBillImagePresenter`（`bill/add/image/`）处理凭证图片、`CateInitPresenterImpl`（`bill/add/category/`）预置分类。
- **编辑账单 / 账单详情 / 账单列表弹层** — `com/mutangtech.qianji.bill.billlistsheet.BillPreviewPresenter`（`bill/billlistsheet/`）；首页列表 `com.mutangtech.qianji.bill.mainlist.MainBillPresenterImpl`（`bill/mainlist/`）。
- **收入 / 支出 / 转账判定** — `AddBillActivity` 的 `addType` extra（`0`=支出、`1`=收入，见 `res/xml/static_shortcuts.xml`）；转账走 `bill/transfer/TransferPresenterImpl.java`。
- **账单类型实为 12 类**（`data/model/Bill.java:1810-1845`）：0 支出、1 收入、2 转账、3 信用卡还款、4 债务收款、5 报销子单、6 借入、7 借出、9 债务还款、10 债务利息支出、11 债务利息收入、20 退款、21 额度报销、22 报销包。另有「来源」维度 6 种（0 手动 / 1 旧周期 / 2 导入 / 120 周期 / 121 分期 / 122 自动记账），见 `BILL_PLATFORM_*`。
- **分类管理（一级/二级）** — `com.mutangtech.qianji.ui.category.manage.CategoryManageActivity`（`act_category_manage`）、`ui/category/submit/SubmitCateAct`（复用 `CommonFragActivity`，实际 UI 为 `ui/category/submit/w.java`，布局 `frag_category_submit`）；图标选择 `ui/category/submit/c.java`（`listitem_cate_icon`）、`h.java`（`dialog_category_icon_mode`）、`a.java`（`listitem_cate_icon_group`）。
- **标签** — `com.mutangtech.qianji.tag.manage.TagsManageAct`（`act_tags_manage`）；标签分组排序 `lh.r`（`tag_group_sort_title`）、标签排序 `lh.k0`（`tag_sort_title`），见 `sj/c.java` 映射表。
- **资产 / 账户** — 提交 `com.mutangtech.qianji.asset.submit.mvp.SubmitAssetActivity`（`act_asset_submit`）；详情 `asset.detail.AssetDetailAct`（`act_asset_detail`，借贷视图 `asset/detail/loan/h.java`，布局 `frag_asset_detail_loan`）；排序 `asset.sort.AssetSortPage`（`asset_sort_page`）；资产类型选择 `asset/submit/mvp/AssetTypeSheet.java`（`bottom_sheet_asset_type`）；通用/借贷两套表单 `SubmitCommonAssetViewImpl`（`include_submit_asset_common`）、`SubmitLoanViewImpl`（`include_submit_asset_loan`）。
- **资产分组** — `com.mutangtech.qianji.assetgroup.manage.AssetGroupManageAct`（`asset_group_manage_act`）、`assetgroup.sort.AssetGroupSortPage`（`asset_group_sort_page`）。
- **多账本** — 管理 `book.manager.BookManageAct`（`act_book_manage`）、新建/编辑 `book.submit.BookSubmitAct`（`act_book_submit`）、详情 `book.detail.BookDetailAct`（`act_book_detail`）、删除 `book.detail.BookDeleteAct`（`act_delete_book`）、合并 `book/merge/MergeBookStepperView.java`（`merge_book_stepper`）+ 注册在 `sj/c.java` 的 `ee.j`（`merge_book_title`）。
- **账本加入 / 分享（邀请码）** — `com.mutangtech.qianji.book.join.JoinBookAct`（`act_join_book`）；成员管理在 `book/detail/b.java`（`listitem_book_member`、`listitem_book_member_invite`）。
- **报销** — 管理 `com.mutangtech.qianji.bill.baoxiao.BaoxiaoManageAct`（`BaoxiaoManageAct.java`）+ `BxPresenterImpl`；报销包列表 `qd.b`（`title_baoxiao_pack`）；接口 `network/api/bill/a.java` 的 `baoxiao/cancelbaoxiao/upgradev2`。
- **退款** — `com.mutangtech.qianji.bill.refund.RefundPresenterImpl`（`bill/refund/`）；列表页 `wd.m`（`title_refund`，`sj/c.java`）。
- **账单搜索** — `com.mutangtech.qianji.bill.search.SearchActivity`（1477 行，`act_search`），深链 `qianji://com.mutangtech.qianji/common/search`。
- **批量修改 / 批量删除** — `com.mutangtech.qianji.ui.bill.batch.BillBatchModifyActivity`（750 行，`activity_bill_batch_modify`）、`ui.bill.batch.BillBatchDeleteActivity`（564 行，`activity_bill_batch_delete`）。首页入口控件 `batch_operation_container`（`ud/o.java`）。
- **账单图片 / 拍照凭证** — `bill.imagegallery.BillImageGalleryActivity`（`act_bill_image_gallery`）、`BillImagePreviewActivity`（`act_bill_image_preview`）、缩放视图 `bill/imagegallery/BillImageZoomView.java`；通用预览 `ui.imagepreview.ImagePreviewActivity`（`act_image_preview`）；裁剪 `ui.base.view.image.crop.CropImageActivity`（`act_crop_image`）。
- **周期记账（Repeat）** — 入口 `repeat.RepeatHomeAct`（`act_repeat_home`）、任务提交 `repeat.repeattask.submit.RepeatTaskSubmitAct`（1740 行，`repeat_task_submit_act`、`repeat_task_repeat_picker`）、任务账单列表 `dg.a`（`repeat_task_bill_list_title`）。
- **分期 / 信用卡** — 分期列表 `repeat/installment/list/InstallmentListPresenterImpl.java`、分期账单 `repeat/installment/billlist/InstallmentBillListPresenterImpl.java`；提交 `ag.f0`（`title_installment_submit`）、详情 `wf.f`（`title_installment_detail`）、提前还款 `zf.n`（`installment_pre_pay`）——均注册于 `sj/c.java`。信用卡管理 `ui.card.manage.CardManageAct`（`card_manage_act`）、卡片提交 `ui.card.submit.CardSubmitActivity`（`card_add_act`）。
- **预算** — `com.mutangtech.qianji.budget.BudgetManageAct`（1348 行，`act_budget_manage`），深链 `qianji://com.mutangtech.qianji/common/budget`；列表项 `budget/b.java`（`listitem_budget_category`、`listitem_budget_chart`、`listitem_budget_full`）。
- **存钱计划（SavingPlan）** — 首页 `savingplan.ui.home.SavingPlanHomePage`（`act_saving_plan_home`）、排序 `savingplan.ui.sort.SavingPlanSortPage`（`saving_plan_sort_page`）、详情 `savingplan.ui.detail.SavingPlanDetailAct`（`act_saving_plan_detail`）、存入 `savingplan.ui.deposit.SavingPlanDepositAct`（`act_saving_plan_deposit`）；三种新建计划：`SubmitCustomSavingPlanAct`（`include_saving_plan_submit_custom`）、`SubmitIncreaseSavingPlanAct`（`include_saving_plan_submit_increase`）、`SubmitFixedAmountSavingPlanAct`（`include_saving_plan_submit_fixed_amount`）；利息规则 `savingplan/deposit/rules/`。
- **资产负债表 / 净资产** — `assetrecord.balancesheet.BalanceSheetDetailAct`（`act_balance_sheet_detail`），行项 `listitem_balance_sheet_detail_{group,header,item,sub_group}`、`listitem_month_balance_sheet`；引导页 `assetrecord.guide.AssetRecordGuideAct`（`act_asset_record_guide`）、初始化页 `page_asset_record_init_balancesheet`。
- **资产趋势（AssetTrend）** — `assetrecord.trend.AssetTrendAct`（529 行，`act_asset_trend`）+ `AssetTrendPresenterImpl`（434 行）；骨架屏 `assetrecord.assetline.AssetLineAct`（587 行，`act_asset_line`）+ `AssetLinePresenterImpl`。
- **资产对账 / 平账（AssetDiff）** — `com.mutangtech.qianji.asset.diff.AssetDiffAct`（465 行，`frag_asset_diff`）。
- **借贷（LoanPay）** — `com.mutangtech.qianji.asset.loanpay.LoanPayAct`（808 行，`act_loan_pay`）。

### 2.2 自动记账

- **无障碍自动记账服务** — 实现类放在 Google 同名包下：`com.google.android.accessibility.selecttospeak.SelectToSpeakService`（`AndroidManifest.xml` `<service>`；实现见 `com/google/android/accessibility/selecttospeak/SelectToSpeakService.java`，继承 `android.accessibilityservice.AccessibilityService`；`android:label="@string/auto_service_name"` =「❤️钱迹-自动记账」，能力声明见 `res/xml/accessibility_service_config.xml`：`typeWindowStateChanged|typeWindowContentChanged`，`canRetrieveWindowContent="true"`，`canTakeScreenshot="true"`，`notificationTimeout="10"`，flag 含 `flagRetrieveInteractiveWindows`、`flagReportViewIds`）。
- **监听应用白名单** — `accessibility_service_config.xml` 的 `android:packageNames="@string/auto_accessibility_app_packages"`，值为：`com.eg.android.AlipayGphone, com.tencent.mm, cn.gov.pbc.dcep, com.unionpay, com.ss.android.ugc.aweme, com.sankuai.meituan, com.sankuai.meituan.takeoutnew, com.xunmeng.pinduoduo, com.jingdong.app.mall, com.taobao.taobao, me.ele`（支付宝、微信、数字人民币、云闪付、抖音、美团、美团外卖、拼多多、京东、淘宝、饿了么）。
- **浮动确认窗** — `com.mutangtech.qianji.auto.floatview.AutoBillFloatingService`（`foregroundServiceType="specialUse"`），用 `WindowManager.LayoutParams(-1, -2, 2038, 134480160, -3)` 添加悬浮层，`2038 = TYPE_APPLICATION_OVERLAY`，`gravity = 80`（底部）（`AutoBillFloatingService.java:393-394`）；配套视图 `AutoBillFloatingView`、`AutoBillFloatingCardView`、`DuplicateBillPromptView`（重复账单提示）。
- **AI 智能匹配** — `auto/floatview/fillmode/AiBillFillMode.java` 实现 `ed.b` 接口，调用 `wc.h.matchA11yTextSync`（`wc/h.java:185`），请求 `mb.d.getCurrentHost() + "emmav2/a11y2billv2"`，body 含 `userId/bookId/billType/text(截断 4096)/categories/assets/sourceApp/appSystem/quotaMode=month`；带自定义鉴权头 `X-Api-Key`、`X-Timestamp`、`X-Signature = HMAC-SHA256(固定密钥, timestamp+json)`（`wc/h.java` 内硬编码，具体值已脱敏，见 6.4 第 7 条）。
- **通知栏状态与开关** — `auto/notification/AutoRecordToggleReceiver`，action `com.mutangtech.qianji.auto.TOGGLE_AUTO_RECORD`、`com.mutangtech.qianji.auto.NotificationUpdate`；通知渠道 `auto_record_notification_channel_name`（「自动记账状态」），文案含「今日已识别 %d 笔账单」。
- **自动记账主页 / 设置** — `auto.QianjiAutoHomeActivity`（1411 行，`activity_qianji_auto_home`，含支持应用列表 `auto_record_support_app_list`、开机引导 `dialog_qianji_auto_start_guide`、FAQ `listitem_auto_record_faq`）、`auto.AutoRecordSettingsActivity`（475 行，`activity_auto_record_settings`）。
- **OCR 识别（截图/分享图片）** — 设置页 `auto.ocr.OcrAutoRecordSettingsActivity`（`activity_ocr_auto_record_settings`）；识别页 `auto.ocr.OcrShareActivity`（1011 行，`act_ocr_share`），接收 `ACTION_SEND`/`ACTION_SEND_MULTIPLE` 的 `image/*`；ML Kit 中文识别调用点 `id/d.java:345`。
- **截图记账磁贴** — `quicksetting.ScreenshotBillTileService`（QS Tile，label `tile_label_screenshot_bill`「截图记账」）→ `quicksetting.ScreenshotBillActivity`（195 行），走无障碍 `takeScreenshot`/`takeScreenshotOfWindow`（`com/google/android/accessibility/selecttospeak/a.java:277,294`）。
- **自动记账日志** — `auto.log.AutoBillLogListActivity`（`act_auto_bill_log_list`）、`auto.log.AutoBillLogDetailActivity`（`act_auto_bill_log_detail`），表 `auto_task_log`，实体 `AutoTaskLogDao`。
- **对外查询接口** — `auto.AutoRecordGetBillInfoReceiver`，导出的 receiver，action `com.mutangtech.qianji.auto.GET_BILL_INFO`。
- **保活引导** — 字符串组 `auto_record_keep_alive_*`：忽略电池优化、自启动（含 Honor/OPPO/vivo 分机型文案）、悬浮窗、从多任务隐藏。

### 2.3 统计与图表

- **统计主页** — `com.mutangtech.qianji.statistics.bill.ui.StatisticsActivity`（`act_statistics`，容器）→ 实际内容为 Fragment `vg.q`（933 行，布局 `frag_bill_statistics`）。深链 `qianji://com.mutangtech.qianji/common/stats`、`/honor/stats`。顶部有月/年切换 `include_month_year_switch`、日期快切 `include_date_quick_switch`、筛选抽屉 `include_stat_filter_panel`。
- **单分类/单标签统计** — `com.mutangtech.qianji.statistics.singlestat.SingleStatAct`（1476 行，`act_single_stat`），数据加工 `CategoryStatPresenterImpl`。**这是 App 内图表最密集的界面**。
- **统计全屏预览** — `statistics.fullscreen.StatFullScreenPreviewAct`（94 行，`act_stat_fullscreen`），宿主 `sg.h`。
- **日历 / 日历热力图** — `com.mutangtech.qianji.ui.calendar.CalendarHubPage`（861 行，`act_calendar_hub`）+ `CalendarHubPresenterImpl`（379 行）+ `ui/calendar/a.java`、`b.java`；自绘月份视图 `ui/view/calendarview/QJMonthView.java`（268 行）。
- **成员/多人账本统计** — `bh.d`（`bh/d.java`，`listitem_member_statictics_header` + `member_stat_pie_chart`）。
- **首页「最近 N 日汇总」卡片** — `listitem_bill_main_stat_entry.xml` + `listitem_bill_daily_stat.xml`，绑定 `hi/a.java`；N 由设置项 `weekly_chart_view_title`（首页本周汇总）控制，可选 7 日 / 15 日 / 不显示 / 本周汇总（字符串 `weekly_stat_day_count_7/15/hide/this_week`）。
- **年度卡片** — `year_card_entry_button`（`header_month_statistics.xml`），页面 `xj.i`（`year_card_title`）。

### 2.4 数据

- **导入** — `com.mutangtech.qianji.dataimport.home.ImportHomeAct`（`act_import`，继承 `CommonFragActivity`），平台选择 `dataimport/home/b.java`（`frag_import_platforms`）+ `c.java`（`listitem_import_platform`），文件导入 `dataimport/importfile/a.java`（`frag_import_file`），已导入管理 `dataimport/manage/`（`import_manage` = `df.i`）。支持的 MIME：`text/csv`、`text/comma-separated-values`、`text/plain`、`application/vnd.ms-excel`、`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`（manifest 中 `ImportHomeAct` 的 intent-filter）。平台模型 `ef/a.java` 有 `isAlipay()`（id==66）、`isWeiXin()`（id==102）。
- **导出** — 工厂 `dataexport/exportor/BillExportorFactory.java`：`FORMAT_CSV=1` → `BillCsvExportor`；`FORMAT_JSON=2` → `BillJsonExportor`；`FORMAT_XLSX=3` → `BillXlsxExportor`（依赖 Apache POI）；配套 `XlsxSheetDataWriter`、`BillImageDownloader`、`ExportImageCacheCleaner`。导出页面 `ve.z`（`title_export_bill`）。
- **备份 / 恢复 / 同步** — 抽屉入口 `user_center_sync_layout` / `user_center_sync_title`（`title_sync_by_user`），未同步列表 `yj.h`（`title_unsync_list`）；同步完成广播 `syncv2.sync_finished`（`vg/q.java`、`SingleStatAct` 均监听）。本地数据库迁移版本号已到 **128**（`data/db/dbhelper/w.java` 的 `onUpgrade` 分支最大为 `i10 < 128`）。
- **多币种** — 管理 `currency.manage.CurrencyManageAct`（`act_currency_manage`），设置内文案「汇率每半小时自动更新」（`currency_money_set_sub_title`）；本位币 `base_currency_title`，默认货币 `default_currency_title`；表 `currency7`。
- **账本加入 / 分享** — 见 2.1 `JoinBookAct`。

### 2.5 个性化

- **主题** — `com.mutangtech.qianji.theme.ThemesActivity`（115 行，`act_themes`），主题应用链路 `oh.b.INSTANCE.applyTheme(this)`、`switchTheme`、`markAutoDarkTheme`（`ThemesActivity.java:15-38,74`）。
- **头像设置** — `title_headimage_setting`（`include_setting_group_theme`）。
- **桌面小组件** — 共 **6 类业务小组件**（预算 2x2、每日信息 2x2、完整 2x2、热力图 2x2、最近 X 天 4x2、月度柱状 4x2），每类有 **MIUI 版 + Honor 版**两个 provider（共 12 个 receiver）；另有 **免息期** 2 个（小 / 中）与 **旧版 mini** 2 个（3x1 / 4x1），合计 **16 个 appwidget receiver、18 个 `app_widget_*_info*.xml`**。详见 2.5.1。
- **快捷设置磁贴** — `quicksetting.QuickSettingsServiceCommon`（label `tile_label` = 应用名）与 `quicksetting.ScreenshotBillTileService`（label「截图记账」），均声明 `android.permission.BIND_QUICK_SETTINGS_TILE` 且 `exported="true"`。
- **悬浮窗** — 见 2.2 `AutoBillFloatingService`。

#### 2.5.1 桌面小组件清单（16 个 appwidget receiver / 9 个形态目录）

| 形态 | 尺寸 | 说明文案（`app_widget_desc_*`） | Provider 类 | 布局 | 配置 Activity |
|---|---|---|---|---|---|
| 预算 | 2x2 | 预算信息 `widget2x2` | `appwidget.budget2x2.AppWidgetBudget2x2MIUI` / `…Honor` | `app_widget_budget2x2` | `AppWidgetBudget2x2ConfigureActivity` |
| 每日信息 | 2x2 | 当天和当月数据 `daily_info2x2` | `appwidget.dailyinfo2x2.AppWidgetDailyInfo2x2MIUI` / `…Honor` | `app_widget_daily_info2x2` | `AppWidgetDailyInfo2x2ConfigureActivity` |
| 完整（当月汇总） | 2x2 | 当月汇总 `full2x2` | `appwidget.full2x2.AppWidgetFull2x1MIUI` / `…Honor` | `app_widget_full2x2` | `AppWidgetFull2x2ConfigureActivity` |
| 热力图 | 2x2 | 热力图 `hotmap2x2` | `appwidget.heatmap2x2.AppWidgetHeatmap2x2MIUI` / `…Honor` | `app_widget_hotmap2x2` | `AppWidgetHeatmap2x2ConfigureActivity` |
| 最近 X 天 | 4x2 | 最近七日汇总 `latestxdays4x2` | `appwidget.latestxdays4x2.AppWidgetLatestXDays4x2MIUI` / `…Honor` | `app_widget_latestxdays_4x2` | `AppWidgetLatestXDaysConfigureActivity` |
| 月度柱状 | 4x2 | 每日柱状图 `monthbar` | `appwidget.monthbar.AppWidgetMonthBar4x2MIUI` / `…Honor` | `app_widget_month_bar4x2` | `AppWidgetMonthBar4x2ConfigureActivity` |
| 免息期 | 2x2 / 4x2 | 免息期-小 / 免息期-中 | `appwidget.graceperiod.GracePeriodSmallProvider` / `…MediumProvider` | `app_widget_grace_period_small` / `_medium` | 无（`resizeMode="none"`） |
| mini（旧版） | 3x1 / 4x1 | — | `widget.core.LauncherWidgetPro4x1`、`widget.full.AppWidgetFull3x1` | `app_widget_mini` | `widget.WidgetSettingAct` |

证据：`AndroidManifest.xml` 的 `<receiver>` 段、`res/xml/app_widget_*_info*.xml`、`res/layout/app_widget_*.xml`。另有 `AppWidgetClickReceiverAct`（点击跳转中转，`exported="true"`）；各 widget 支持 `qianji://com.mutangtech.qianji/appwidget/<形态>` 编辑深链（见 `appwidget/b.java` 常量，如 `MIUI_WIDGET_EDIT_SCHEMA_Hotmap_2x2`）。所有带配置的小组件都声明 `android:widgetFeatures="reconfigurable"`；刷新间隔取自 `@integer/app_widget_refresh_interval`（免息期为固定 1800000ms = 30 分钟，mini 为 7200000ms = 2 小时）。

### 2.6 其他

- **反馈系统** — 列表 `ui.feedback.home.FeedbackListActivity`（`act_feedback_list`）、提交 `ui.feedback.submit.FeedbackSubmitActivity`（964 行，`act_feedback_submit`）、详情 `ui.feedback.detail.FeedbackDetailActivity`（1181 行，`act_feedback_detail`）；条目 Fragment `ui/feedback/home/a.java`（`extends androidx.fragment.app.Fragment`）。
- **深链接** — `deeplink.AndroidAppLinkActivity`（`https://qianjiapp.com/open`、`qianji://qianji.app/open`、`qianji://qianji.app/appstore/iae`）与 `schema.AppSchemaAct`（`qianji://publicapi/entry?type=1` → 跳 `WidgetSettingAct`）。
- **每日账单分享** — `share.daily.ShareBillActivity`（214 行，`act_share_bill`），通过 `ph.a.INSTANCE.shareImage(...)` 分享图片。
- **卡片管理** — 见 2.1 `CardManageAct`；另 `title_card_manage` = **「卡片备份」**，是离线卡包（bank/cardNo/holder/images，禁止给信用卡存照），与记账账户无关，入口在设置「插件」组。
- **年度报告** — 统计页 `year_card_entry_button` → `xj.i`（`year_card_title`），4 个 Tab（数据/保存/分享/主题），见补充文档 2.10。
- **密码锁 / 生物识别** — `ui.permit.PermitActivity`（`act_permit`）、`ui.permit.SetPermitActivity`（`act_set_permit`）；生物识别依赖 `androidx.biometric 1.1.0` 与 `USE_BIOMETRIC`/`USE_FINGERPRINT` 权限；文案 `bio_verify_failed_title`「解锁失败」。
- **账户体系** — `ui.user.LoginActivity`（1035 行，`act_login`）、`RegisterActivity`（`act_register`）、`FindPasswordActivity`（`act_find_password`）、`BindPhoneOrEmailAct`、`EditUserProfileActivity`（`act_edit_user_profile`）、`cancelaccount.CancelAccountAct`、`loginrecord.LoginRecordAct`、`CrackNoticeActivity`（`act_crack_notice`，非官方包提示）。
- **会员 / 支付** — `ui.user.vip.VipInfoActivity`（619 行，`act_vip_info`）；支付方式由服务端 `VipConfig.enableAlipay` / `enableGoogle` 开关决定，选项为「使用激活码 / 支付宝支付 / 微信支付 / Google Play 购买」（`charge_by_code/alipay/weixin/play`）；激活码对话框 `ui/user/vip/pay/VipCodeDialog`（`vip_code_dialog`）；实物兑换地址 `ui.user.vip.gift.UserAddressAct`（`act_user_address`）。
- **网页容器 / 视频** — `ui.webview.WebViewActivity`（`act_webview`）、`ui.video.VideoPlayerActivity`（564 行，`activity_video_player`）。
- **引导** — `ui.guide.GuideHomeActivity`（`act_guide_home`）。
- **实验特性（Lab，`sj.x` / `title_lab`＝「实验室」）** — 实际条目：同步重置（`sync_reset` 三态 idle/loading/finished，确认后重建同步）、地区切换（中国/海外 `location_china/overseas`）、未同步列表（`yj.h`）、错误日志（`uj.b`）、崩溃日志（`tj.c`）、用户日志（`wj.d`）、图片上传日志（`vj.b`）、自动记账接口调试（`od.v`）、「新图片上传」开关、升级提醒开关，以及 `weekly_chart_view_*`（首页本周汇总）、`stat_sequential_switch_title` 等实验开关。

---

## 3. UI 界面清单

> 布局名均来自 `apktool_out/res/layout/`。类路径前缀 `com.mutangtech.qianji.` 已省略。
> 「关键控件」只列代码/布局中实际出现过的 id 或字符串。

### 3.1 主框架

| 界面名称 | Activity/Fragment 类 | 布局文件 | 关键控件 / 交互 | 证据来源 |
|---|---|---|---|---|
| 主界面（账单 Tab） | `ud.o`（`extends sa.a`，`MainActivity` 的 ViewPager 第 0 页） | `frag_main_bill` | `main_recyclerview`、`main_fab_add`（FAB，长按可切收入）、`main_toolbar_current_month`、`batch_operation_container`、`tips_layout_main_asset_viewstub`、`action_calendar`、`action_month_statistics`、`action_asset_manage` | `ui/main/MainActivity.java`；`ud/o.java`；`lj/i.java` |
| 主界面（资产 Tab，可选） | `yb.h`（`extends wh.c`） | （`yh` 系列，见 `yb/h.java` 字段 `f35708e1`） | `SwipeRefreshLayout`、`PtrRecyclerView`、`ProgressButton`、FAB；条目点击进 `AssetDetailAct` / `AssetTrendAct` | `lj/i.java`（`i10==1` 时建 `yb.h`）、`yb/h.java` |
| 侧滑抽屉导航 | `ui.maindrawer.MainDrawerLayout` | `frag_main_drawer` → `layout_main_drawer` | `user_center_multi_book`、`user_center_budget`、`user_center_baoxiao`、`user_center_installment`、`main_drawer_saving_plan`、`user_center_search`、`user_center_sync_layout`、`user_center_feedback`、`user_center_settings`、`user_center_bank` | `res/layout/layout_main_drawer.xml` |

> 注：`MainActivity` 用 `SlideMenuLayout` + `ViewPager`，**不是** BottomNavigationView；`lj.i` 的 `getCount()` 由 `ue.c.isAssetOpened()` 决定为 2 或 1。

### 3.2 记账与账单

| 界面名称 | Activity/Fragment 类 | 布局文件 | 关键控件 / 交互 | 证据来源 |
|---|---|---|---|---|
| 记一笔（新增/编辑账单） | `bill.add.AddBillActivity` | `act_add_bill`、`switcher_add_bill_slide_button_textview` | 数字键盘、分类选择、账户选择、日期选择、标签、备注、图片 | `AddBillActivity.java:2465 行` |
| 外部调用记账 | `bill.auto.AddBillIntentAct` | `act_auto_intent` | 主题 `MyTheme.AutoIntent_Dark`；深链 `qianji://publicapi/addbill` | manifest |
| 账单搜索 | `bill.search.SearchActivity` | `act_search`、`listitem_search_header` | 搜索框 + 结果分组 | `SearchActivity.java` |
| 批量修改 | `ui.bill.batch.BillBatchModifyActivity` | `activity_bill_batch_modify`、`tag_list_item_normal` | 批量改分类/账户/日期/标签 | 同名类 |
| 批量删除 | `ui.bill.batch.BillBatchDeleteActivity` | `activity_bill_batch_delete` | 确认删除 | 同名类 |
| 账单图片墙 | `bill.imagegallery.BillImageGalleryActivity` | `act_bill_image_gallery` | 网格、`bill_image_gallery_subtitle`（共 N 张） | 同名类 |
| 账单图片预览 | `bill.imagegallery.BillImagePreviewActivity` | `act_bill_image_preview` | 缩放、翻页、`BillImageZoomView` | 同名类 |
| 图片通用预览 | `ui.imagepreview.ImagePreviewActivity` | `act_image_preview` | 单图全屏 | manifest |
| 图片裁剪 | `ui.base.view.image.crop.CropImageActivity` | `act_crop_image` | 手势裁剪框 | manifest |
| 报销管理 | `bill.baoxiao.BaoxiaoManageAct` | （`baoxiao_*`，见 `BxPresenterImpl`） | 按报销包分组，`baoxiao_group_subtitle`（共 N 笔，总计 X） | 同名类 |
| 日报分享 | `share.daily.ShareBillActivity` | `act_share_bill` | 生成图片分享 | 同名类 |
| 账单详情弹层（BottomSheet） | `sd.o.a`（`BillPreviewPresenter` 系） | — | tag `bill_list_sheet_by_flag` | `SingleStatAct.java:93,129` |
| 分类统计列表 BottomSheet | `tg/e` | `bottom_sheet_cate_stat_list` | `cate_stat_sheet_pie_chart_mp` | `tg/e.java:166` |

### 3.3 统计

| 界面名称 | Activity/Fragment 类 | 布局文件 | 关键控件 / 交互 | 证据来源 |
|---|---|---|---|---|
| 统计（月/年） | `statistics.bill.ui.StatisticsActivity` → `vg.q` | `act_statistics` / `frag_bill_statistics` | `month_statistics_recyclerview`、`month_year_switch`、`date_quick_switch_left/center/right`、`stat_filter_drawer`、`action_filter`、`action_currency` | `StatisticsActivity.java`、`vg/q.java` |
| 统计预览卡片区 | `vg.q` 的 header | `header_month_statistics` | `preview_item_rv`（`xg.w` 三列网格）、`year_card_entry_button`、`include_char_view_month`、`listitem_member_statictics_header` | `header_month_statistics.xml` |
| 单分类/标签统计 | `statistics.singlestat.SingleStatAct` | `act_single_stat`、`listitem_category_stat_header` | `category_stat_header_rv`（3 列指标）、`category_stat_bar_chart`、`stub_category_stat_header_pie`、`category_switch_button`、`single_stat_bar_switch_button` | `SingleStatAct.java` |
| 统计全屏 | `statistics.fullscreen.StatFullScreenPreviewAct` | `act_stat_fullscreen` | `static_mp_chart_bar`、`static_mp_chart_line`、`preview_btn_mode`（柱/线切换）、`chat_view_month_switch_button`、`chat_view_year_switch_button` | 同名类 |
| 日历总览 | `ui.calendar.CalendarHubPage` | `act_calendar_hub` | `haiBin CalendarView`、`PtrRecyclerView`、两个 FAB、`ChooseMonthDialog`、模式 `calendar_hub_mode`（0 默认/1 余额/2 支出/3 收入） | `CalendarHubPage.java` |
| 资产趋势 | `assetrecord.trend.AssetTrendAct` | `act_asset_trend`、`listitem_asset_trend_chart` | `asset_trend_chart_switch`（3 段：剩余/总资产/总负债）、`asset_trend_chart_line`、`include_asset_trend_filter_panel` | 同名类 |
| 资产流水表 | `assetrecord.assetline.AssetLineAct` | `act_asset_line`、`listitem_asset_line_header` | `include_asset_line_action_panel` | 同名类 |
| 资产负债表 | `assetrecord.balancesheet.BalanceSheetDetailAct` | `act_balance_sheet_detail`、`listitem_balance_sheet_detail_*` | 分组账目，`asset_line_stat_end_title` | 同名类 |
| 资产对账/平账 | `asset.diff.AssetDiffAct` | `frag_asset_diff` | 差异列表 | 同名类 |
| 资产记录引导 | `assetrecord.guide.AssetRecordGuideAct` | `act_asset_record_guide` | 说明页 | 同名类 |
| 预算 | `budget.BudgetManageAct` + `budget/b.java`、`budget/c.java` | `act_budget_manage`、`listitem_budget_category`、`listitem_budget_chart`、`listitem_budget_full` | `budget_chart_compare`、`budget_chart_average`、`budget_action_copy_rules`、`budget_action_copy_other` | 同名类 |

### 3.4 资产、账本、卡片

| 界面名称 | Activity/Fragment 类 | 布局文件 | 关键控件 / 交互 | 证据来源 |
|---|---|---|---|---|
| 资产提交（新增/编辑） | `asset.submit.mvp.SubmitAssetActivity` | `act_asset_submit`、`include_submit_asset_common`、`include_submit_asset_loan` | 按资产类型切换表单 | 同名类 |
| 资产类型选择 | `asset.submit.mvp.AssetTypeSheet` | `bottom_sheet_asset_type` | BottomSheet | 同名类 |
| 资产详情 | `asset.detail.AssetDetailAct` | `act_asset_detail`、`frag_asset_detail_loan`、`listitem_asset_detail_loan_header` | 余额、流水、借贷明细 | 同名类 |
| 借贷收付款 | `asset.loanpay.LoanPayAct` | `act_loan_pay` | `loan_pay_book_layout`、`loan_pay_account_layout`、`loan_pay_date_layout` | 同名类 |
| 资产排序 | `asset.sort.AssetSortPage` | `asset_sort_page` | 拖拽排序 | 同名类 |
| 资产分组管理 | `assetgroup.manage.AssetGroupManageAct` | `asset_group_manage_act`、`asset_group_list_item`、`listitem_asset_for_asset_group` | — | 同名类 |
| 资产分组排序 | `assetgroup.sort.AssetGroupSortPage` | `asset_group_sort_page` | — | 同名类 |
| 账本管理 | `book.manager.BookManageAct` | `act_book_manage`、`listitem_book`、`listitem_book_search` | 账本列表 + 搜索 | 同名类 |
| 账本新建/编辑 | `book.submit.BookSubmitAct` | `act_book_submit` | 账本类型/封面/权限 | 同名类 |
| 账本详情 | `book.detail.BookDetailAct` | `act_book_detail`、`listitem_book_detail_header`、`listitem_book_member` | 成员与邀请 | 同名类 |
| 账本删除 | `book.detail.BookDeleteAct` | `act_delete_book` | 二次确认 | 同名类 |
| 加入账本 | `book.join.JoinBookAct` | `act_join_book` | 邀请码输入 | 同名类 |
| 账本合并 | `ee.j` + `book.merge.MergeBookStepperView` | `merge_book_stepper` | 分步向导 | `sj/c.java` |
| 信用卡管理 | `ui.card.manage.CardManageAct` | `card_manage_act`、`listitem_card_group` | 卡片分组/账单日 | 同名类 |
| 卡片编辑 | `ui.card.submit.CardSubmitActivity` | `card_add_act` | — | 同名类 |
| 分期列表 | `repeat.installment.list.InstallmentListPresenterImpl` | — | — | 同名类 |
| 分期详情 | `wf.f` | — | — | `sj/c.java` |
| 周期记账主页 | `repeat.RepeatHomeAct` | `act_repeat_home` | 任务列表 | 同名类 |
| 周期任务编辑 | `repeat.repeattask.submit.RepeatTaskSubmitAct` | `repeat_task_submit_act`、`repeat_task_repeat_picker`、`view_common_time_picker` | 重复规则选择器 | 同名类 |
| 存钱计划主页 | `savingplan.ui.home.SavingPlanHomePage` | `act_saving_plan_home` | 计划卡片列表 | 同名类 |
| 存钱计划详情 | `savingplan.ui.detail.SavingPlanDetailAct` | `act_saving_plan_detail` | 进度、存入记录 | 同名类 |
| 存钱计划存入 | `savingplan.ui.deposit.SavingPlanDepositAct` | `act_saving_plan_deposit` | 金额输入 | 同名类 |
| 新建存钱计划（3 种） | `SubmitCustomSavingPlanAct` / `SubmitIncreaseSavingPlanAct` / `SubmitFixedAmountSavingPlanAct` | `include_saving_plan_submit_custom` / `_increase` / `_fixed_amount` | — | 同名类 |
| 存钱计划排序 | `savingplan.ui.sort.SavingPlanSortPage` | `saving_plan_sort_page` | — | 同名类 |

### 3.5 分类、标签、货币、主题

| 界面名称 | Activity/Fragment 类 | 布局文件 | 关键控件 / 交互 | 证据来源 |
|---|---|---|---|---|
| 分类管理 | `ui.category.manage.CategoryManageActivity` | `act_category_manage` | 一级/二级分类、拖拽 | 同名类 |
| 分类编辑 | `ui.category.submit.SubmitCateAct` → `ui/category/submit/w.java` | `frag_category_submit` | 名称、图标、颜色 | 同名类 |
| 图标选择 | `ui/category/submit/c.java` | `listitem_cate_icon`、`listitem_cate_icon_group` | 图标网格 | 同名类 |
| 图标颜色模式 | `ui/category/submit/h.java` | `dialog_category_icon_mode` | 对话框 | 同名类 |
| 标签管理 | `tag.manage.TagsManageAct` | `act_tags_manage` | 标签分组 | 同名类 |
| 标签排序 / 分组排序 | `lh.k0` / `lh.r` | — | — | `sj/c.java` |
| 货币管理 | `currency.manage.CurrencyManageAct` | `act_currency_manage` | 币种列表、汇率 | 同名类 |
| 主题选择 | `theme.ThemesActivity` | `act_themes` | 主题网格 + 自动深色 | 同名类 |

### 3.6 设置（`SettingsActivity` → `sj.p0`，布局 `frag_settings`）

`frag_settings.xml` 由 8 个 include 组构成，逐组条目如下（`res/layout/include_setting_group_*.xml`）：

| 分组 | 条目（字符串名） |
|---|---|
| 主题 `include_setting_group_theme` | 头像设置 `title_headimage_setting`、主题设置 `title_theme_setting`、小组件设置 `title_widget_setting` |
| 资产 `include_setting_group_asset` | 资产管理 `title_asset_manage`、多币种 `title_multiple_currency`、默认货币 `default_currency_title`、货币符号前缀 `title_show_currency_symbol_prefix` |
| 账单 `include_setting_group_bill` | 账单显示样式 `bill_display_style`、记账键盘管理 `bill_keyboard_manage` |
| 标签 `include_setting_group_tags` | 标签管理 `tag_manage_title` |
| 数据 `include_setting_group_data` | 导出 `title_export_bill`、导入 `title_import_bill`、清空数据 `title_clear_data` |
| 插件 `include_setting_group_plugins` | **卡片备份** `title_card_manage`、实验特性 `title_lab`（实验室）、权限 `title_permit`、语言 `language_settings_title` |
| 个性化 `include_setting_group_gxh` | 展开二级分类、金额分隔符、快速记账、预算显示在首页、红绿配色、资产显示、震动、统计顺序切换、首页本周汇总 |
| 关于 `include_setting_group_about` | 版本信息 `str_version_info`、隐私政策 `title_privacy`、使用指南 `title_user_guide`、备案号 `app_beian_title` |

另有独立入口：自动记账 `auto_record_entry`（含 `auto_record_status`）、跨平台 `viewstub_cross_platform`、社交平台 `viewstub_include_social_platforms`、设备信息 `setting_device_info`。

**设置二级页（由 `sj.c` 的 `Map<R.string, Fragment>` 决定）共 28 项**：导出 `ve.z`、Lab `sj.x`、删除分类 `ti.i`、导入 `bf.f`、导入管理 `df.i`、隐藏资产 `hc.j`、清空数据 `xi.g`、自动记账调试 `od.v`、周期任务账单 `dg.a`、分期提交 `ag.f0`、分期详情 `wf.f`、报销包 `qd.b`、导入包 `af.b`、退款 `wd.m`、全平台 `yi.e`、年度卡片 `xj.i`、未同步 `yj.h`、错误日志 `uj.b`、用户日志 `wj.d`、图片上传日志 `vj.b`、合并账本 `ee.j`、标签分组排序 `lh.r`、标签排序 `lh.k0`、分期提前还款 `zf.n`、崩溃日志 `tj.c`、账单显示样式 `ji.d`、记账键盘 `ii.i`、资产管理 `sh.g`（完整列表见 `sj/c.java:9-35`）。

### 3.7 自动记账

| 界面名称 | Activity/Fragment 类 | 布局文件 | 关键控件 / 交互 | 证据来源 |
|---|---|---|---|---|
| 自动记账主页 | `auto.QianjiAutoHomeActivity` | `activity_qianji_auto_home`、`auto_record_support_app_list`、`dialog_qianji_auto_start_guide`、`listitem_auto_record_faq` | 开关、权益、April 权限状态、保活项 | 同名类 |
| 自动记账设置 | `auto.AutoRecordSettingsActivity` | `activity_auto_record_settings` | 无障碍、通知、OCR 入口 | 同名类 |
| OCR 设置 | `auto.ocr.OcrAutoRecordSettingsActivity` | `activity_ocr_auto_record_settings` | OCR 开关、试用 | 同名类 |
| OCR 识别（分享收图） | `auto.ocr.OcrShareActivity` | `act_ocr_share` | `ocr_progress`、`ocr_status`、`ocr_error`、`ocr_action` | 同名类 |
| 自动记账日志 | `auto.log.AutoBillLogListActivity` | `act_auto_bill_log_list`、`listitem_auto_bill_log` | 时间线列表 | 同名类 |
| 日志详情 | `auto.log.AutoBillLogDetailActivity` | `act_auto_bill_log_detail` | 原始文本 / 解析结果 | 同名类 |
| 悬浮确认窗 | `auto.floatview.AutoBillFloatingView`（Service 内） | 代码构造 | 确认/编辑/忽略 | 同名类 |
| 重复账单提示 | `auto.floatview.DuplicateBillPromptView` | — | 「已存在相似账单」 | 同名类 |
| 截图记账 | `quicksetting.ScreenshotBillActivity` | （主题 `MyTheme.ScreenshotBill`） | 前台截屏 → OCR | 同名类 |

### 3.8 账号、会员、反馈、其他

| 界面名称 | Activity/Fragment 类 | 布局文件 | 关键控件 / 交互 | 证据来源 |
|---|---|---|---|---|
| 登录 | `ui.user.LoginActivity` | `act_login`、`dialog_user_account_banned` | 手机/邮箱、第三方登录 | 同名类 |
| 注册 | `ui.user.RegisterActivity` | `act_register` | — | 同名类 |
| 找回密码 | `ui.user.FindPasswordActivity` | `act_find_password` | — | 同名类 |
| 绑定手机/邮箱 | `ui.user.BindPhoneOrEmailAct` | — | — | manifest |
| 编辑资料 | `ui.user.EditUserProfileActivity` | `act_edit_user_profile` | 头像、昵称 | 同名类 |
| 注销账号 | `ui.user.cancelaccount.CancelAccountAct` | — | — | manifest |
| 登录记录 | `ui.user.loginrecord.LoginRecordAct` | — | — | manifest |
| 会员中心 | `ui.user.vip.VipInfoActivity` | `act_vip_info` | 套餐、`vip_charge_sheet` | 同名类 |
| 激活码 | `ui.user.vip.pay.VipCodeDialog` | `vip_code_dialog` | — | 同名类 |
| 实物地址 | `ui.user.vip.gift.UserAddressAct` | `act_user_address` | — | 同名类 |
| 非官方包提示 | `ui.user.CrackNoticeActivity` | `act_crack_notice` | 「请从应用商店安装正式版」 | 同名类 |
| 意见反馈列表 | `ui.feedback.home.FeedbackListActivity` | `act_feedback_list` | — | 同名类 |
| 反馈提交 | `ui.feedback.submit.FeedbackSubmitActivity` | `act_feedback_submit` | 图片、日志附件 | 同名类 |
| 反馈详情 | `ui.feedback.detail.FeedbackDetailActivity` | `act_feedback_detail` | 对话流 | 同名类 |
| 密码锁 | `ui.permit.PermitActivity` | `act_permit` | 数字键盘 / 生物识别 | 同名类 |
| 设置密码 | `ui.permit.SetPermitActivity` | `act_set_permit` | — | 同名类 |
| 引导页 | `ui.guide.GuideHomeActivity` | `act_guide_home` | — | 同名类 |
| 网页容器 | `ui.webview.WebViewActivity` | `act_webview` | — | 同名类 |
| 视频播放 | `ui.video.VideoPlayerActivity` | `activity_video_player` | — | 同名类 |
| 通用 Fragment 容器 | `ui.settings.CommonFragActivity` | `act_common_frag_container` | 承载 `sj.c` 中 28 个设置二级页 | 同名类 |
| 小组件设置 | `widget.WidgetSettingAct` | `act_launcher_widget_setting` | — | manifest |
| 控件设置（深链入口） | `schema.AppSchemaAct` | `act_common_frag_container` | `type=1` → `WidgetSettingAct` | 同名类 |

### 3.9 Dialog / BottomSheet 汇总

| 名称 | 类 | 布局 |
|---|---|---|
| 分类统计 BottomSheet | `tg/e` | `bottom_sheet_cate_stat_list` |
| 资产类型 BottomSheet | `asset/submit/mvp/AssetTypeSheet.java` | `bottom_sheet_asset_type` |
| 通用列表 BottomSheet | `dataimport/home/a.java` | `bottom_sheet_choose_common_list` |
| 周期分类 BottomSheet | `ui/category/submit/k.java` | `bottom_sheet_repeat_category` |
| 月份选择 | `ui.choosemonth.ChooseMonthDialog` | — |
| 会员支付方式 | `xh.e` | `title_vip_charge_sheet` |
| 激活码 | `ui/user/vip/pay/VipCodeDialog` | `vip_code_dialog` |
| 图标颜色模式 | `ui/category/submit/h.java` | `dialog_category_icon_mode` |
| 账单预览弹层 | `sd.o.a` | — |
| 重复账单提示 | `auto/floatview/DuplicateBillPromptView` | — |
| 小组件背景选择 | 各 widget configure | `app_widget_choose_bg_sheet` |

---

## 4. 图表（Charts）

这是本报告的核心。全应用的可视化可归为 **4 组**：① MPAndroidChart 的柱状图 / 折线图 / 饼图（绝大多数界面图表）；② Canvas 自绘热力图（桌面小组件）；③ Canvas 自绘日历热力格（日历页）；④ AndroidPlot 柱状图（仅「每日柱状图」小组件）。下文按此顺序展开，共列出 **5 个折线图位点（L1–L4，另 L6 为遗留资源）、9 个柱状图位点（B1–B9）、4 个饼图位点（P1–P4）**。

### 4.1 图表库与封装层

| 层 | 类 | 说明 |
|---|---|---|
| 图表库 A | `com.github.mikephil.charting.charts.{BarChart, LineChart, PieChart, …}` | 主图表库，全应用 UI 图表几乎都基于它 |
| 图表库 B | `x3.b0`（AndroidPlot `XYPlot`）、`x3.y`、`u3.*`、`t3.*` | 仅小组件「每日柱状图」使用 |
| 定制子类 | `com.mutangtech.qianji.statistics.widget.MPFixBarChart` | `extends BarChart`，覆写 `b(Canvas)` 用 try/catch 包住 Marker 绘制，避免崩溃（`MPFixBarChart.java:9-15`） |
| 定制子类 | `com.mutangtech.qianji.statistics.widget.MPFixLineChart` | `extends LineChart`，同上；另加手势：缩放 >1.2 倍或存在高亮点时 `requestDisallowInterceptTouchEvent(true)`，防止父容器抢走手势（`MPFixLineChart.java:47-49,76-78`） |
| 统一绘制器 | `sg.a`（726 行） | 饼图/柱状图/折线图的核心入口 |
| 单月/单年绘制器 | `dh.c`（223 行） | `SingleStatAct` 用 |
| 年度绘制器 | `rg.f`（436 行） | 12 个月对比 |
| 预算绘制器 | `ie.c`、`ie.d` | 预算页 |
| 图表宿主控制器 | `sg.h`（676 行） | 不是绘制器，而是图表容器控制器：持有 `LineChart`/`BarChart` 引用、按柱/线模式互斥显隐、装载 `Week/Year` 数据；`StatisticsActivity`（经 `vg.q`）与 `StatFullScreenPreviewAct` 共用 |
| 自定义渲染器 | `wk.a`（`extends u5.b`，圆角柱 + 高亮） | 柱状图圆角 |
| 自定义渲染器 | `ch.a`（`extends u5.m`，饼图小占比聚合） | `setMinPercent(2.0f)`，占比 <2% 的扇区合并 |
| 自定义 Marker | `rg.d`（`extends l5.h`） | 气泡提示，`4 秒` 后自动 `highlightValue(null)` 消失 |
| 数值格式化 | `zg.a/b/c/d/e/f/g` | 轴标签与金额格式化 |
| 位图化（小组件） | `ub.g`、`vb/e` | 把图表离屏 `draw(Canvas)` 到 Bitmap |

### 4.2 折线图（LineChart）

| # | 图表用途 | 数据 | 出现界面 / 类 | 库与类 | 轴 / 手势 / 动画 |
|---|---|---|---|---|---|
| L1 | **每日支出/收入趋势（月视图）** | `gVar.dayStatistics`，每点 `totalSpend()` 或 `totalIncome()`；缺失日期补 0 | 统计主页 `sg.h` → `sg.a.showDateLineChart`（`sg/a.java:443`） | `MPFixLineChart` / `LineChart` + `m5.m` 数据集 | X 轴 `xAxis.b0(true)` 居中、`U(3,true)` 每 3 天一个标签；Y 轴 `axisLeft.L(0.0f)` 从 0 起；`animateXY(600,600)`；可缩放（`setupScale`） |
| L2 | **资产趋势（剩余/总资产/总负债）** | `kg`(netValue) 逐日 | 资产页 → `AssetTrendAct`，`listitem_asset_trend_chart`，绑定 `tc/m.java:60` | `MPFixLineChart`（`asset_trend_chart_line`，高 200dp），数据 `m5.m` | 3 段开关 `Switch3Button`（`asset_shengyu`/`total_asset`/`total_fuzhai`）；`animateXY(600,600)`；`setDrawMarkers(true)` |
| L3 | **12 个月收支折线（年度）** | `gVar.monthStatistics`，12 点，含「结余」模式 | 统计主页切换年 → `sg.h.q` → `rg.f.showDateLineChart`（`rg/f.java:74`） | `LineChart` + `m5.l` | X 轴 `U(12,true)`（12 个标签位、强制全部显示，`l5/a.java:142-158`）、`O(true)`（`l5/a.java:125` 置 `f19381t`；该字段在 `u5/q.java:116` 被用于首/末标签贴边时做半宽偏移，功能上等同 MPAndroidChart 的 avoid-first-last-clipping；因混淆无法读到原始方法名），`rg.f.d` 输出「N月」；`lineChart.setScaleEnabled(false)`；`animateXY(600,600)` |
| L4 | **预算：每日支出 vs 剩余预算** | 双线：`totalSpend` 与 `d10 - totalSpend` | 预算页 `budget/c.java` → `ie.d.showDailyCompareLineChart`（`ie/d.java:52`） | `LineChart` + `m5.l`（两条 `m5.m`） | 图例右上横排（`l5.e.d.RIGHT / f.TOP / HORIZONTAL`）；`xAxis.U(3,true)`；`resetScale`；Marker `ie.a`（带预算总额）；`animateXY(600,600)` |
| L6 | **（疑似废弃）成员柱图容器** | 无 | 布局 `include_member_stat_bar_chart_view.xml` 内含 `MPFixLineChart`（id `preview_bar_chart`，高 ≥220dp） | `MPFixLineChart` | **该布局未被任何其他布局 `<include>`，`preview_bar_chart` 在全部 Java 中也无引用 —— 属未启用/遗留资源**，故不构成实际图表位点 |

> L1/L3 的「结余」分支：`i10 == -404` 时使用 `statSet.getJieYu()`，轴右侧用 `rg.f.c` 在 0 值显示 `"0.0"`（`rg/f.java:41-48`）。

### 4.3 柱状图（BarChart）

| # | 图表用途 | 数据 | 出现界面 / 类 | 库与类 | 轴 / 手势 / 动画 |
|---|---|---|---|---|---|
| B1 | **单月每日柱状图** | `dayStatistics` 逐日 `totalSpend/totalIncome` | `SingleStatAct` → `dh.c.showMonthData`（`dh/c.java:35`）；布局 `listitem_category_stat_header` 的 `category_stat_bar_chart`（minHeight 120dp） | `MPFixBarChart` / `BarChart` + `m5.a` | `xAxis.K(iN+1.0f)` 固定范围、`T(15)` 15 个刻度、`X(new dh.c.a(map))` 自定义标签；`barChart.setScaleEnabled(false)`；`setMarker(rg.d)`；`animateXY(600,600)` |
| B2 | **单年 12 月柱状图** | `monthStatistics`，1–12 月 | `SingleStatAct` → `dh.c.showYearData`（`dh/c.java:148`） | `BarChart` + 单一 `m5.b` | `xAxis.K(13)`、`U(14,true)`、`X(new zg.d())`（N 月）；`animateXY(600,600)` |
| B3 | **统计主页每日/每月柱状图** | `dayStatistics` 或 `monthStatistics` | `sg.h` → `sg.a.showDailyBarChart`（`sg/a.java:301`）/ `rg.f.showYearBarChart`（`rg/f.java:187`）；布局 `include_char_view_month` 的 `static_mp_chart_bar`（minHeight 200dp） | `BarChart` + 双 `m5.b`（支出红 / 收入绿） | **分组柱**：`groupBars(0.0f, groupSpace, 0.04f)`，`getGroupSpace(0.3f, 0.04f, n)`；`setFitBars(true)`；`setRenderer(new wk.a(...))` 圆角柱；`animateXY(600,600)`；可缩放（`setupScale`） |
| B4 | **首页「最近 N 日」迷你柱状图** | `dayStatistics`（7 或 15 天） | 首页卡片 `listitem_bill_daily_stat` → `hi/a.java:17` → `sg.a.showDailyBarChart`（重载，`sg/a.java:579`） | `MPFixBarChart`（minHeight 120dp） | 数据点 >15 时 `size = 6` 压缩标签；`i10==7/77` 时 X 轴用星期名（`jb.a.getWeekdays`）；`animateXY(600,600)` |
| B5 | **全屏统计柱状图** | 同 B3 | `StatFullScreenPreviewAct` → `sg.h` | `MPFixBarChart`（`static_mp_chart_bar`，match_parent） | 与 B3 同，但高度铺满 |
| B6 | **年度「月度对比」柱状图** | 12 月支出/收入/结余 | `sg.h.q`（年模式）→ `rg.f.showYearBarChart` | `BarChart` + `m5.a` | `xAxis.K(13)`（轴上限 13）、`T(12)`（12 个标签位）、`M(false)`；结余模式允许负值：`axisLeft.K(max(f10, abs(f11)))`；`groupBars(0, groupSpace, 0.01f)`；`setFitBars(true)`；`animateXY(600,600)` |
| B7 | **预算平均柱状图** | `getSpend()` / `getTotalSpend()` | 预算页 `budget/c.java:bind` → `ie.c.showDailyAverageBudgetStat`（`ie/c.java:53`）；布局 `listitem_budget_chart` 的 `budget_chart_average`（minHeight 220dp） | `BarChart` + `m5.a` | `animateXY(600,600)` |
| B8 | **小组件「每日柱状图」(AndroidPlot)** | 当月起每日 `totalSpend/totalIncome`，外加一条 `d10`（最大值）参考线 | `appwidget.monthbar` → `vb/e.createBarChartBitmap`（`vb/e.java:4`） | `x3.b0`(XYPlot) + `x3.r`(XYSeries) + 自定义 `vb.i`(圆角柱 Renderer) + `vb.j`(填充) | 离屏 `measure/layout` 后 `draw(new Canvas(bitmap))`；`x3.d.FIXED` 固定域 `-0.5 ~ size-0.5`；半径 16px 圆角（`setBarGroupWidth(FIXED_WIDTH, 16.0f)`）；无手势（位图） |
| B9 | **小组件「最近 X 天」(MPAndroidChart)** | 最近 7 天 `dayStatistics` | `appwidget.latestxdays4x2` → `ub/g.createChartBitmap`（`ub/g.java:4`） | **`MPFixBarChart` 离屏渲染**：`new MPFixBarChart(context)` → `measure` → `layout` → `draw(Canvas)` | 宽 = 屏幕宽 ×0.8（≤1280），高 = 宽/4；无交互 |

### 4.4 饼图 / 环形图（PieChart）

| # | 图表用途 | 数据 | 出现界面 / 类 | 库与类 | 细节 |
|---|---|---|---|---|---|
| P1 | **单分类统计饼图** | `CategoryStat` 列表，分「支出/收入」两态；父分类用 `getSelfvalue()`，子分类用 `getValue()` | `SingleStatAct.b.q/r`（`SingleStatAct.java:363,393`）→ `sg.a.showCategoryStatSheetPieChart`（`sg/a.java:243`）；布局 `viewstub_category_stat_piechart` 的 `cate_stat_pie_chart`（高 150dp） | `PieChart` + `m5.p`(`PieDataSet`) + `ch.a` 渲染器 | `setUsePercentValues(true)`；`setDrawHoleEnabled(true)`、`setHoleColor(0)`（透明环）；`setDrawCenterText(true)`、`setCenterTextSize(10f)`、中心文案「支出占比/收入占比」（`spend_percent`/`income_percent`）；`setExtraOffsets(20,0,20,0)`；`setEntryLabelColor(-65536)` 红色、`setEntryLabelTextSize(9f)`；`setRotationAngle(0f)`；`animateXY(600,600)`；点击扇区改中心文字（`sg.a.f` 监听器） |
| P2 | **分类统计饼图（统计主页）** | `gVar.spendCategoryStatistics` / `incomeCategoryStatistics` | `tg/j.java:70` → `sg.a.showCategoryPieChart`（`sg/a.java:275`）；布局 `listitem_category_statictics_header` 的 `preview_pie_chart_mp`（高 `@dimen/pie_chart_height`） | 同上 | 同上；占位提示 `tips_category_chart` |
| P3 | **成员占比饼图** | `gVar.memberStats`，`eVar.getValue(i10)` | 统计主页 `bh.d`（`bh/d.java:140`）→ `sg.a.showMemberPieChart`（`sg/a.java:560`）；布局 `listitem_member_statictics_header` 的 `member_stat_pie_chart` | 同上；配色取 `jb.b.getMemberColor(i)` | `animateXY(600,600)`；有支出/收入切换 `member_switch_button` |
| P4 | **分类统计弹层饼图** | 单个 `CategoryStat` 的 `getValue()` | `tg/e.java:166` → `sg.a.showCategoryStatSheetPieChart(..., z11=true)`；布局 `bottom_sheet_cate_stat_list` 的 `cate_stat_sheet_pie_chart_mp`（高 120dp） | 同上 | 与 P1 同参；`z11=true` 时无数据直接 `setVisibility(8)` |

饼图公共参数集中定义在 `sg/a.java:162-195`：`qVar.F0(0.0f)`（扇区间距 0）、`E0(5.0f)`、`J0(OUTSIDE_SLICE)`（标签外置）、`H0(0.5f)`、`D0(true)`、`I0(0.8f)`，`aVar.setMinPercent(2.0f)` 用于聚合小扇区。

### 4.5 热力图（自绘，非图表库）

| 项目 | 内容 |
|---|---|
| 用途 | 2x2 桌面小组件「消费热力图」：把当月每一天画成一个圆角方块，颜色深浅表示支出/收入金额 |
| 入口 | `appwidget.heatmap2x2.AppWidgetHeatmap2x2MIUI` / `…Honor` → `tb.a.onUpdate` → `tb.f.updateHotmap2x2Widget`（`tb/f.java:39`） |
| 数据 | 当月 `dayStatistics`；`dMax/dMax2` 分别为最大支出/收入 |
| 渲染 | `tb.e.createHotMapBitmap(...)`（`tb/e.java:91`）：新建 `Bitmap.createBitmap(w, h, ARGB_8888)`，用 `new bi.b(context, new Canvas(bitmap), 7, days, w, margin, radius, offset, callback).draw()` 逐格绘制 |
| 绘制细节 | `bi/b.java:50-90`：`canvas.drawRoundRect(...)` 两次（支出层 + 收入层），颜色来自回调 `bi.c.getColor(index)`；底部 `canvas.drawText(...)` 画 7 个星期标签，颜色 `R.color.app_widget_heatmap_label_text_color`、字号 14sp |
| 色阶 | 6 级：`d11 = dMax/6`、`d12 = dMax2/6`、`d13 = 255/6`（`tb/e.java:129-132`），即透明度按金额线性分 6 档 |
| 输出 | `RemoteViews.setImageViewBitmap(R.id.app_widget_chart_view, bitmap)`（`tb/f.java`）——**是位图，不可交互** |
| 配置 | Gson 持久化到 MMKV key `app_widget_hotmap2x2_config<widgetId>`（`tb/e.java:156-180`） |

### 4.6 日历热力格（自绘）

| 项目 | 内容 |
|---|---|
| 用途 | 日历视图中每个日期格显示当日金额摘要，并按模式着色（默认/余额/支出/收入） |
| 入口 | `ui.calendar.CalendarHubPage`（`MODE_DEFAULT=0, MODE_BALANCE=1, MODE_SPEND=2, MODE_INCOME=3`），模式持久化于 MMKV `calendar_hub_mode` |
| 绘制 | `ui/view/calendarview/QJMonthView.java`：`B(Canvas, Calendar, ...)` 画日期数字（第 97 行起）、`drawStatOrLunar(...)` 画下方数值行（第 135 行起）；`A(Canvas, ...)` 用 `canvas.drawRoundRect(...)` 画选中/今日背景（第 85-93 行） |
| 数据注入 | 通过 `com.haibin.calendarview` 的 `Calendar#getSchemes()`，把 `li.u`（`CalendarItemSchema`）+ `li.v`（值项，含 `getValue()`/`getValueColor()`）挂到日期上；`QJMonthView.java:142-167`（`drawStatOrLunar` 内）读取并逐行 `canvas.drawText`（实际绘制在第 157 行） |
| 着色 | 文本色 `jb.b` + `vVar.getValueColor()`；选中态统一用 `mSelectedLunarTextPaint` |
| 交互 | 点选日期 → `CalendarHubPage.b.onCalendarSelect` → 切换月份或刷新当日账单列表 |

### 4.7 图表宿主页面汇总

| 页面 | 承载图表 |
|---|---|
| 首页（账单 Tab） | B4（最近 N 日柱状图，ViewStub 按需加载） |
| 统计主页 `StatisticsActivity`/`vg.q` | B3、L1、L3、B6、P1(P2)、P3 |
| 单分类统计 `SingleStatAct` | B1、B2、P1 |
| 统计全屏 `StatFullScreenPreviewAct` | B5 + L1/L3（柱/线互斥切换，`stat_chart_mode` 记忆） |
| 资产 Tab / 资产趋势 `AssetTrendAct` | L2 |
| 预算 `BudgetManageAct` | L4 + B7 |
| 分类统计 BottomSheet `tg/e` | P4 |
| 日历 `CalendarHubPage` | 4.6 日历热力格 |
| 桌面小组件「热力图」 | 4.5 热力图 |
| 桌面小组件「每日柱状图」 | B8（AndroidPlot） |
| 桌面小组件「最近 X 天」 | B9（MPAndroidChart 离屏） |

### 4.8 交互与动画的共性约定

- **动画**：所有 MPAndroidChart 图表统一调用 `animateXY(600, 600)`（即 X/Y 各 600ms）。仅在首次加载时播放（`z10/z11` 标志位控制）。
- **手势**：`MPFixLineChart` 在缩放倍率 >1.2 或存在高亮点时禁止父 ViewPager/RecyclerView 拦截触摸（`MPFixLineChart.java:47-49`）。`sg.a.setupScale` 里 `setAutoScaleMinMaxEnabled(true)` + `sg.b.resetScale(...)`。
- **Marker**：统一用 `rg.d`，`getOffset()` 为 `(-width/2, -height)`（气泡居上），`refreshContent` 委托 `rg.e.buildContent()`；`4 秒` 后自动清除高亮。
- **圆角柱**：`wk.a`（`u5.b` 子类），`isFullRound` 标志位在 `groupBars` 后按需切换。
- **无数据**：统一 `setNoDataText(getString(R.string.chart_no_data_text))`（「无数据」），颜色 `jb.b.getTextColorSecondary(...)`。

---

## 5. 数据与网络

### 5.1 本地存储

**SQLite / GreenDAO**

- 库名：`qianjiapp`（`se/a.java`：`new w(context, "qianjiapp", null).getWritableDatabase()`）。
- 当前 schema 版本：**128**（`data/db/dbhelper/w.java` 中 `onUpgrade` 的最大分支 `if (i10 < 128)`）。
- 表（`TABLENAME` 常量汇总，共 23 张）：

| 表 | 实体 DAO |
|---|---|
| `user_bill` | `BillDao` |
| `user_book` | `BookDao` |
| `book_member` | `BookMemberDao` |
| `category` | `CategoryDao` |
| `user_tag` / `user_tag_group` | `TagDao` / `TagGroupDao` |
| `user_asset` / `user_asset_group` / `user_asset_snapshot` | `AssetAccountDao` / `AssetGroupDao` / `AssetSnapshotDao` |
| `user_budget` | `BudgetDao` |
| `user_card2` / `banks` / `user_installment` | `CardDao` / `BankDao` / `InstallmentDao` |
| `currency7` | `CurrencyDao` |
| `user_repeattask` | `RepeatTaskDao` |
| `SAVING_PLAN` / `saving_transaction` | `savingplan.data.SavingPlanDao` / `SavingTransactionDao` |
| `auto_task_log` | `AutoTaskLogDao` |
| `error_log` / `crash_log` / `user_log2` / `upload_file_log` | `ErrorLogDao` / `CrashLogDao` / `UserLogDao` / `UploadFileLogEntityDao` |
| `grace_period_disable` | `GracePeriodDisableDao` |
| `feedmatter_faq`（原生建表，非 GreenDAO） | `hj/d.java` 的 `CREATE TABLE IF NOT EXISTS feedmatter_faq (title, answer, url, keywords, platforms)` |

**MMKV**

- 初始化：`com.tencent.mmkv.MMKV.s(context)`（`xa/c.java:106`）；多实例 `MMKV.v(str, 2)`（`xa/d.java:8`，`2` = `MULTI_PROCESS` 模式）。
- 实例划分：`kv_system`（系统级，`xa/c.java`），以及按登录用户 ID 派生的用户级实例（`xa.c.isLogin()` 判定后取 `d(1)`）。
- 已观测到的键（36 个，`grep -rho 'xa\.c\.[a-z]("..."'`）：

| 分类 | 键 |
|---|---|
| 自动记账 | `auto_record_switch`、`auto_task_last_time`、`auto_task_alert_success`、`auto_click_auto_start` |
| 统计/图表 | `stat_chart_mode`、`calendar_hub_mode`、`weekly_chart_view_*`（在 Lab 中）、`date_view_mode_number` |
| 资产 | `asset_record_init`、`assettrend_tips_tryv3`、`assettrend_tips_debt`、`assettrend_tips_try_will_expired`、`show_asset_guide`、`choose_asset_sort2`、`choose_asset_tips` |
| 账单 | `baoxiao_last_in_asset`、`baoxiao_upgradev2`、`bill_image_gallery_columns`、`bill_image_upload_token_value`、`bill_image_upload_token_expire_at`、`clear_image_cache_3_1_2` |
| 引导/提示（一次性） | `budget_save_tips`、`budget_show_tips`、`expand_sub_cate`、`show_calendar_slide_guide2`、`show_coupon_guide`、`show_transfer_fee_guide2`、`sort_cate_tips` |
| 排序 | `install_sort_type`、`repeattask_sort_type`、`search_group_type` |
| 其他 | `category_icon_follow_theme`、`last_login_id`、`open_upgrade_alert`、`feedmatter_faq_version`、`feedmatter_project_config` |

- 另有按 widgetId 动态拼接的小组件配置键：`app_widget_hotmap2x2_config<id>`、`app_widget_latestxdays4x2<id>`（`tb/e.java`、`ub/g.java`）。
- 运行时还可见 `config_res_host`（`mb/d.java:63`，配置资源 CDN 域名）。

**SharedPreferences**

未在业务代码中发现 `getSharedPreferences(...)` 调用；KV 层统一走 MMKV（`xa.c` / `xa.d`）。`androidx.appcompat` 的 `AppLocalesMetadataHolderService` 在 manifest 中声明了 `autoStoreLocales=true`，即语言偏好由 AndroidX 自行持久化（该 service `android:enabled="false"`）。

### 5.2 网络

**基址（`mb/d.java`）**

| 常量 | 值 |
|---|---|
| `HOST_DEFAULT` | `https://api.qianjiapp.com/` |
| `HOST_DEFAULT2` | `https://qianji.xxoojoke.com/`（备用/容灾） |
| `HOST_DEFAULT_OVERSEA` | `https://qianjiga.litangkj.com/`（海外版，`ue.b.isOverseas()` 切换） |
| `DEFAULT_RES_HOST` | `http://res.qianjiapp.com/`（**HTTP 明文**图片 CDN） |

**已观测到的主机名 / URL**

| 用途 | 地址 |
|---|---|
| 业务 API | `https://api.qianjiapp.com/` |
| 备用 API | `https://qianji.xxoojoke.com/` |
| 海外 API | `https://qianjiga.litangkj.com/` |
| AI 账单匹配 | `{currentHost}emmav2/a11y2billv2`（`wc/h.java:197`） |
| 版本介绍 | `https://api.qianjiapp.com/clientweb/versionintro`（`nj/e.java:23`） |
| 资源 CDN | `http://res.qianjiapp.com/`、`http://res3.qianjiapp.com/` |
| 帮助文档 | `https://docs.qianjiapp.com/{assetrecord/asset_line, assetrecord/balance_sheet, assets/group, auto/adb_grant/qianji_auto_android_adb_grant, auto/qianji_auto_android, other/crack_notice, saving/saving_plan, vip/vip_tags}.html` |
| 其他 | `https://mp.weixin.qq.com/s/sHFb6Cg9_3O4KJyOphv_1A`、`https://wj.qq.com/s2/7950448/d12a/`（问卷） |

**API 路径结构**：`gl.c().path(模块, 动作)`，例如 `path("baoxiao","baoxiao")`、`path("baoxiao","cancelbaoxiao")`、`path("baoxiao","upgradev2")`（`network/api/bill/a.java`）。业务模块目录共 18 个：`account, asset, assetline, bill, book, budget, card, category, currency, dataimport, installment, repeattask, saving, tag, user`（`network/api/`）。公共参数常量 `ua.c.PARAM_USER_ID`、`PARAM_USER_NAME`、`PARAM_REMARK`、`PARAM_TAGS`。

**明文流量**

`AndroidManifest.xml` 的 `<application android:usesCleartextTraffic="true">`。这与 `DEFAULT_RES_HOST = "http://res.qianjiapp.com/"`、`"http://res3.qianjiapp.com/"`（分类图标、分享星标图等硬编码于 `ji/d.java:120`、`fi/c.java:56`、`data/model/BudgetSet.java:24`）一致——图片资源走 HTTP。

**请求伪装 / 脱敏**

`kl/n.java` 在日志与 JSON 脱敏时把 `api.qianjiapp.com` 替换为 `api.*p.com`、`qianji.xxoojoke.com` 替换为 `qianji*.e.com`（`kl/n.java:54,94`），说明存在**日志/反馈中接口域名脱敏**机制。

**腾讯开放平台配置**

`assets/com.tencent.open.config.json`：
```json
{ "Common_ta_enable": 1, "Common_frequency": 24 }
```
（腾讯 SDK 的 TA 统计开关与上报频次。）

### 5.3 第三方 SDK 集成点小结

| SDK | 接入位置 / 证据 |
|---|---|
| 微信登录/分享 | `wxapi.WXEntryActivity`（`exported=true`，`singleTask`，透明主题）；`<queries>` 声明 `com.tencent.mm`、`com.tencent.mobileqq`、`com.tencent.tim` 等 |
| 微博 | `com.sina.weibo.sdk.share.ShareTransActivity`（`exported=true`，action `com.sina.weibo.sdk.action.ACTION_SDK_REQ_ACTIVITY`）、`com.sina.weibo.sdk.web.WebActivity`、`com.sina.weibo.sdk.content.FileProvider`（与钱迹共用 `com.mutangtech.qianji.fileprovider` 授权） |
| 支付宝 | `com.alipay.sdk.app.{H5PayActivity, PayResultActivity, AlipayResultActivity, H5AuthActivity, APayEntranceActivity, H5OpenAuthActivity}`；`PayResultActivity` 与 `AlipayResultActivity` 均 `exported=true` |
| Google Play 结算 | manifest 声明 `com.android.vending.BILLING` 权限；VIP 购买选项有 `charge_by_play`。**未在源码中找到 `com.android.billingclient` 类**——结算实现可能被 R8 内联/裁剪或位于未反编译的类中，**未能确定具体实现类** |
| ML Kit 中文 OCR | `id/d.java:345` `TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build())`；assets `mlkit-google-ocr-models/{aksara,gocr,taser}`；native `libmlkit_google_ocr_pipeline.so` |
| 七牛 | `com/qiniu/android/**`；账单图片/头像上传（`bill_image_upload_token_*` 键） |
| FeedMatter | `com/feedmatter/sdk/**`；表 `feedmatter_faq`（`hj/d.java`）；键 `feedmatter_faq_version`、`feedmatter_project_config` |

---

## 6. 权限与组件

### 6.1 权限（14 个 uses-permission，含 1 个自定义）

| # | 权限 | 用途（映射到代码/配置） |
|---|---|---|
| 1 | `INTERNET` | 全部 API 与资源加载（Volley、Glide、七牛） |
| 2 | `ACCESS_NETWORK_STATE` | 网络可用性判断、请求重试 |
| 3 | `ACCESS_WIFI_STATE` | 网络类型判定（Wi-Fi/移动网络策略） |
| 4 | `CAMERA` | 拍照记账 / 凭证拍摄（`AddBillActivity` 图片模块、`CropImageActivity`）；manifest 另有 `<uses-feature android:name="android.hardware.camera" android:required="false"/>` |
| 5 | `USE_BIOMETRIC` | `ui.permit.PermitActivity` 生物识别解锁；依赖 `androidx.biometric 1.1.0` |
| 6 | `USE_FINGERPRINT` | 旧版指纹 API 兼容（同一解锁流程） |
| 7 | `POST_NOTIFICATIONS` | Android 13+ 通知权限；自动记账状态通知（`auto_record_notification_permission_*`）与同步/提醒通知 |
| 8 | `FOREGROUND_SERVICE` | 前台服务基础权限 |
| 9 | `FOREGROUND_SERVICE_SPECIAL_USE` | `AutoBillFloatingService` 声明 `foregroundServiceType="specialUse"` |
| 10 | `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` | 自动记账保活「忽略电池优化(必须)」（`auto_record_keep_alive_battery*`） |
| 11 | `SYSTEM_ALERT_WINDOW` | 自动记账悬浮确认窗（`AutoBillFloatingService` 用 `TYPE_APPLICATION_OVERLAY=2038`） |
| 12 | `WRITE_SECURE_SETTINGS` | 自动记账「高级修复」：无障碍被系统关闭时尝试自动恢复（`auto_record_secure_settings_*`）；属**签名/ADB 级**权限，普通安装无法获得 |
| 13 | `com.android.vending.BILLING` | Google Play 内购（VIP） |
| 14 | `com.mutangtech.qianji.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | 自定义 `signature` 级权限，AndroidX 动态注册 receiver 用（`DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`） |

manifest 中另出现（**非** `uses-permission`，而是组件上的 `android:permission` 或 service 的绑定要求）：

| 名称 | 出现位置 | 含义 |
|---|---|---|
| `android.permission.BIND_ACCESSIBILITY_SERVICE` | `SelectToSpeakService` 的 `android:permission` | 只有系统可绑定该无障碍服务 |
| `android.permission.BIND_QUICK_SETTINGS_TILE` | 两个 QS Tile service | 只有系统可绑定磁贴 |
| `android.permission.BIND_JOB_SERVICE` | `JobInfoSchedulerService` | JobScheduler 绑定 |
| `android.permission.DUMP` | `androidx.profileinstaller.ProfileInstallReceiver` 的 `android:permission`（`AndroidManifest.xml:496`） | AndroidX 用 `DUMP` 保护基线配置安装入口，仅 `adb shell dumpsys`/shell 可触发 |

### 6.2 导出组件（`exported="true"`）

**Activity（30 个 exported=true，其中 25 个为钱迹自有、5 个为第三方 SDK）**

| 组件 | 触发方式 | 说明 |
|---|---|---|
| `ui.main.MainActivity` | `MAIN`/`LAUNCHER` + `QS_TILE_PREFERENCES` | 桌面入口；同时是磁贴的「偏好设置」目标 |
| `deeplink.AndroidAppLinkActivity` | `VIEW` + `https://qianjiapp.com/open`、`qianji://qianji.app/open`、`qianji://qianji.app/appstore/iae` | App Links 中转，`Theme.NoDisplay`，直接转发到 `MainActivity` |
| `bill.add.AddBillActivity` | `qianji://com.mutangtech.qianji/{honor,common}/addbill` | 外部/小组件调起记账 |
| `bill.auto.AddBillIntentAct` | `qianji://publicapi/addbill` | 第三方 App 记账接口 |
| `statistics.bill.ui.StatisticsActivity` | `qianji://com.mutangtech.qianji/{honor,common}/stats` | 统计页 |
| `bill.search.SearchActivity` | `qianji://com.mutangtech.qianji/common/search` | 搜索页 |
| `budget.BudgetManageAct` | `qianji://com.mutangtech.qianji/common/budget` | 预算页 |
| `schema.AppSchemaAct` | `qianji://publicapi/entry?type=1` | 通用 schema 入口 |
| `dataimport.home.ImportHomeAct` | `SEND`/`VIEW` + CSV/XLS/XLSX MIME | **从文件管理器分享表格直接导入** |
| `auto.ocr.OcrShareActivity` | `SEND`/`SEND_MULTIPLE` + `image/*` | **从相册/其他 App 分享图片直接 OCR 记账** |
| `auto.QianjiAutoHomeActivity` | 无 intent-filter，仅 `exported=true` | 可被任意 App 拉起（自动记账主页） |
| `wxapi.WXEntryActivity` | 无 filter，`singleTask` | 微信回调约定 |
| `appwidget.*ConfigureActivity`（6 个 + 6 个 Honor 版） | `APPWIDGET_CONFIGURE` + `qianji://.../appwidget/<type>` | 小组件配置 |
| `appwidget.AppWidgetClickReceiverAct` | 无 filter，`singleTask` | 小组件点击中转 |
| `com.alipay.sdk.app.PayResultActivity` | 无 filter，`singleInstance` | 支付宝回调（SDK 要求） |
| `com.alipay.sdk.app.AlipayResultActivity` | 无 filter，`singleTask` | 支付宝回调 |
| `com.sina.weibo.sdk.share.ShareTransActivity` | `com.sina.weibo.sdk.action.ACTION_SDK_REQ_ACTIVITY` | 微博分享中转 |
| `com.tencent.tauth.AuthActivity` | `android.intent.action.VIEW` + `tencent*` scheme | QQ/腾讯登录回调 |
| `com.tencent.connect.common.AssistActivity` | 无 filter，`singleTask` | QQ 分享/登录辅助页 |

**Service（8 个中 3 个 exported=true）**

| 组件 | 说明 |
|---|---|
| `quicksetting.QuickSettingsServiceCommon` | QS 磁贴，`BIND_QUICK_SETTINGS_TILE` 保护 |
| `quicksetting.ScreenshotBillTileService` | QS 磁贴「截图记账」，同上保护 |
| `com.google.android.accessibility.selecttospeak.SelectToSpeakService` | 无障碍服务，`BIND_ACCESSIBILITY_SERVICE` 保护，`foregroundServiceType="specialUse"` |

**Receiver（20 个中 18 个 exported=true）**

| 组件 | 说明 |
|---|---|
| `auto.AutoRecordGetBillInfoReceiver` | **action `com.mutangtech.qianji.auto.GET_BILL_INFO`，无权限保护**——任意 App 可发此广播查询账单信息（潜在信息暴露面） |
| `appwidget.{monthbar,budget2x2,full2x2,dailyinfo2x2,heatmap2x2,latestxdays4x2}.AppWidget*MIUI` / `*Honor`（12 个） | 小组件更新（`APPWIDGET_UPDATE` + `miui.appwidget.action.APPWIDGET_UPDATE`） |
| `widget.core.LauncherWidgetPro4x1`、`widget.full.AppWidgetFull3x1` | 旧版小组件 |
| `appwidget.graceperiod.GracePeriodSmallProvider` / `GracePeriodMediumProvider` | 免息期小组件 |
| `androidx.profileinstaller.ProfileInstallReceiver` | AndroidX 基线配置安装（唯一非钱迹自有且 exported 的 receiver） |

**Provider（5 条声明，均 exported=false，对应 3 个 authority）**

| authority | 实现类 |
|---|---|
| `com.mutangtech.qianji.fileprovider` | 同时由 `androidx.core.content.FileProvider`、`android.support.v4.content.FileProvider`、`com.sina.weibo.sdk.content.FileProvider` 三个类声明（同一 authority，`exported=false`，`grantUriPermissions=true`） |
| `com.mutangtech.qianji.mlkitinitprovider` | `com.google.mlkit.common.internal.MlKitInitProvider` |
| `com.mutangtech.qianji.androidx-startup` | `androidx.startup.InitializationProvider` |

`res/xml/file_paths.xml` 暴露的路径：`<root-path path=".">`（**整个根文件系统**）、`external-files-path`、`cache-path`、`files-path`。

### 6.3 深链接一览

| Scheme / Host / Path | 目标 |
|---|---|
| `https://qianjiapp.com/open` | `AndroidAppLinkActivity`（App Links） |
| `qianji://qianji.app/open`、`qianji://qianji.app/appstore/iae` | 同上 |
| `qianji://publicapi/entry?type=1` | `AppSchemaAct` → `WidgetSettingAct` |
| `qianji://publicapi/addbill` | `AddBillIntentAct` |
| `qianji://com.mutangtech.qianji/common/addbill`、`/honor/addbill` | `AddBillActivity` |
| `qianji://com.mutangtech.qianji/common/stats`、`/honor/stats` | `StatisticsActivity` |
| `qianji://com.mutangtech.qianji/common/search` | `SearchActivity` |
| `qianji://com.mutangtech.qianji/common/budget` | `BudgetManageAct` |
| `qianji://com.mutangtech.qianji/appwidget/{budget2x2, dailyinfo2x2, full2x2, heatmap2x2, latestxdays4x2, monthbar4x2}` | 各小组件配置页 |
| `qjgoto://qianji.app/open_vip` | 会员页（`qjgoto` scheme 在代码中出现，未在 manifest filter 中，推断为内部跳转） |

### 6.4 风险提示

1. **`WRITE_SECURE_SETTINGS`**：属 `signature|privileged` 级权限，正常情况下无法通过 `pm grant` 以外的方式授予。应用在 `da/k.java:82` 生成 `adb shell pm grant <pkg> android.permission.WRITE_SECURE_SETTINGS` 并引导用户复制执行（`auto_record_secure_settings_copy` → `auto_record_secure_settings_copied`）。一旦授予，应用即获得**修改系统安全设置**（如重新开启自身无障碍服务）的能力。这是本应用权限面中风险最高的一项，且实现手段（引导 ADB 提权）在应用商店合规上属敏感做法。
2. **`SYSTEM_ALERT_WINDOW` + 无障碍**：组合可形成「读取任意受支持 App 界面内容 → 悬浮窗覆盖显示」的能力。`AutoBillFloatingService` 用 `WindowManager.LayoutParams(-1, -2, 2038, 134480160, -3)` + `gravity = 80`（底部），即**贴底、全屏宽、自适应高**的 `TYPE_APPLICATION_OVERLAY` 浮层（`AutoBillFloatingService.java:393-394`）。
3. **无障碍服务类放在 Google 命名空间下**：钱迹自己的自动记账无障碍服务实现被放在 `com.google.android.accessibility.selecttospeak.SelectToSpeakService`（`selecttospeak/SelectToSpeakService.java:3` `extends AccessibilityService`），该包名与 Android 官方 Select-to-Speak 无障碍服务相同。应用通过 `da/e.java:42` 以 `new ComponentName(packageName, <该类全名>)` 显式启用它，说明这是应用自有代码，而非引入 Google 库。系统「无障碍」列表展示的是 `android:label="@string/auto_service_name"` → **「❤️钱迹-自动记账」**（`strings.xml:543`），描述为 `accessibility_service_description`（「用于自动捕获微信和支付宝等应用的支付信息，提取账单内容。」），因此**用户可见名称并未伪装成 Google 服务**；命名空间的借用更可能用于规避部分 ROM 对第三方无障碍服务的扫描/限制。此判断为推断，依据见 7.2。
4. **`AutoRecordGetBillInfoReceiver` 无权限保护且导出**：任意应用可发送 `com.mutangtech.qianji.auto.GET_BILL_INFO` 广播。广播回调内容是否包含账单数据，**静态分析无法确认**（需运行验证）。
5. **`file_paths.xml` 的 `<root-path path=".">`**：FileProvider 的作用域被设为文件系统根。虽然 `FileProvider` 本身 `exported=false` 且需 `grantUriPermissions`，但一旦通过 `Intent.FLAG_GRANT_READ_URI_PERMISSION` 把某个 URI 授予外部应用，该授权范围理论上可达任意路径。是否实际这样用，需动态验证。
6. **明文 HTTP 资源**：`usesCleartextTraffic=true` 且资源 CDN 为 `http://`，可被中间人替换图片内容（图标、分享素材）。业务 API 走 HTTPS。
7. **AI 接口硬编码密钥**：`wc/h.java` 内 `X-Api-Key` 与 HMAC 密钥以**静态字面量硬编码**（`X-Signature` 由 `wc.k.hmacSha256HexLower(<32 字节密钥>, timestamp + json)` 计算），可被提取用于仿冒调用。**具体密钥值本报告不予转录**；如需复核，直接查看 `wc/h.java:229`、`wc/h.java:320`。
8. **导出 Activity 面较大**：`QianjiAutoHomeActivity`、`AppWidgetClickReceiverAct` 等无 intent-filter 但 `exported=true`，可被任意应用直接拉起。

---

## 7. 证据与局限

### 7.1 实际检查过的内容

**输入（只读）**

| 路径 | 用途 |
|---|---|
| `/tmp/qianji/apktool_out/apktool.yml` | 版本、SDK、doNotCompress 列表 |
| `/tmp/qianji/apktool_out/AndroidManifest.xml` | 权限、105 个 activity、service、receiver、provider、intent-filter |
| `/tmp/qianji/apktool_out/res/values/strings.xml` | 2945 条中文字符串 |
| `/tmp/qianji/apktool_out/res/values/arrays.xml` | `auto_record_support_app_list` 等 |
| `/tmp/qianji/apktool_out/res/xml/*` | `accessibility_service_config.xml`、18 个 `app_widget_*_info*.xml`、`static_shortcuts.xml`（4 个快捷方式）、`file_paths.xml`、`_generated_res_locale_config.xml` |
| `/tmp/qianji/apktool_out/res/layout/*.xml`（849 个） | 重点读了 20+ 个与图表/统计/设置相关的布局 |
| `/tmp/qianji/apktool_out/lib/{arm64-v8a,armeabi-v7a}/` | 6 个 so |
| `/tmp/qianji/apktool_out/assets/` | `com.tencent.open.config.json`、`mlkit-google-ocr-models/*` |
| `/tmp/qianji/apktool_out/unknown/META-INF/*.version`（54 个）、`unknown/*.properties` | 库版本 |
| `/tmp/qianji/apktool_out/unknown/kotlin-tooling-metadata.json` | Kotlin / Gradle / Java 版本 |
| `/tmp/qianji/jadx.log` | 反编译完成状态与 43 个错误 |

**主要 grep 命令（可复现）**

```bash
# 图表库与用法
grep -rln "mikephil" --include=*.java .                      # → 37 个文件
grep -rn "onDraw(" --include=*.java com/mutangtech/          # → 7 处
grep -rn "showCategoryPieChart\|showMemberPieChart\|showDailyBarChart\|showDateLineChart\|showCategoryStatSheetPieChart\|showMonthData\|showYearData" --include=*.java .
# 图表布局
grep -l "Chart" apktool_out/res/layout/*.xml                 # → 16 个布局
# 存储
grep -rh 'TABLENAME = "' com/mutangtech/qianji/data/model/*Dao.java com/mutangtech/qianji/savingplan/data/*Dao.java
grep -rho 'xa\.c\.[a-z]\("[a-zA-Z_0-9]*"' --include=*.java com/mutangtech/ | sort -u   # → 36 个键
# 网络
grep -rho '"[a-z]*://[a-zA-Z0-9./?=&_%-]*"' --include=*.java com/mutangtech/
grep -rho '"[a-zA-Z0-9.]*qianji[a-zA-Z0-9.]*"' --include=*.java .
# 权限
grep -o 'android.permission.[A-Z_]*' apktool_out/AndroidManifest.xml | sort -u
```

**逐类抽样阅读的关键源码**（均完整读过并引用行号）

- 图表：`dh/c.java`(223)、`sg/a.java`(726)、`sg/h.java`、`rg/f.java`(436)、`rg/d.java`、`ie/c.java`(193)、`ie/d.java`(222)、`wk/a.java`(156)、`ch/a.java`、`tc/m.java`(171)、`bi/b.java`(120)、`vb/e.java`、`ub/g.java`、`tb/e.java`、`tb/f.java`、`com/github/mikephil/charting/charts/{PieChart,Chart}.java`
- 统计：`SingleStatAct.java`(1476)、`StatisticsActivity.java`(72)、`StatFullScreenPreviewAct.java`(94)、`vg/q.java`(部分)、`xg/w.java`、`bh/d.java`(152)
- 日历：`CalendarHubPage.java`(部分)、`QJMonthView.java`(268)
- 自动记账：`SelectToSpeakService.java`、`AutoBillFloatingService.java`(部分)、`AiBillFillMode.java`(340)、`wc/h.java`(部分)、`OcrShareActivity.java`(部分)、`ScreenshotBillActivity.java`
- 数据：`se/a.java`、`data/db/dbhelper/w.java`、`hj/d.java`、`xa/c.java`、`xa/d.java`、`mb/d.java`、`kl/n.java`、`BillExportorFactory.java`、`ef/a.java`、`dataimport/home/{b,c}.java`
- 设置：`sj/c.java`(57)、`sj/p0.java`(631)、`SettingsActivity.java`、`CommonFragActivity.java`、`include_setting_group_*.xml`(8 个)
- 小组件：`ob/a.java`、`tb/{a,e,f,g}.java`、`ub/{a,b,f,g,i}.java`、`vb/{a,d,e,i,j}.java`

### 7.2 观测 vs 推断

**明确观测到的事实（可直接复核）**

1. 包名、版本、minSdk 26 / targetSdk 35、`usesCleartextTraffic="true"`、`allowBackup="false"` —— 均在 `AndroidManifest.xml` 与 `apktool.yml` 明文中。
2. 105 个 `<activity>`、8 个 `<service>`、20 个 `<receiver>`、5 条 `<provider>` 声明 —— XML 计数。
3. 14 条 `uses-permission` —— XML 枚举。
4. 图表由 MPAndroidChart 渲染 —— `com/mutangtech/qianji/statistics/widget/MPFixBarChart.java:3` 明写 `extends com.github.mikephil.charting.charts.BarChart`；`sg/a.java:276` 等处的 `PieEntry`/`BarEntry`/`Entry` 构造。
5. 热力图与日历是 Canvas 自绘 —— `bi/b.java:80-90` 的 `canvas.drawRoundRect`、`QJMonthView.java:91,126,157` 的 `canvas.drawRoundRect` / `canvas.drawText`。
6. 小组件「每日柱状图」用 AndroidPlot —— `x3/b0.java:596` 引用 `t3.d.xy_XYPlot_previewMode` 等属性。
7. 数据库名 `qianjiapp`、schema 版本 128、23 张表 —— `se/a.java`、`data/db/dbhelper/w.java`、`TABLENAME` 常量。
8. MMKV 多进程模式、36 个业务键 —— `xa/d.java:8`（`MMKV.v(str, 2)`）、grep 结果。
9. 主网络库是 Volley 而非 OkHttp —— `com/android/volley/*` 存在完整实现，`okhttp3/` 仅剩 1 个 stub 文件。
10. 自动记账无障碍服务放在 `com.google.android.accessibility.selecttospeak` 包下，但由应用自己的 `da/e.java:42` 以 `new ComponentName(packageName, …)` 启用，且 manifest 的 `android:label` 为 `@string/auto_service_name`（「❤️钱迹-自动记账」）—— 三者互证该类为应用自有代码，_系统设置里显示的名称是钱迹自己的品牌名_，命名空间借用不等于用户可见的伪装（该动机判断属推断）。
11. AI 接口 URL、请求体结构、硬编码 `X-Api-Key` 与 HMAC 密钥 —— `wc/h.java:197-225`。
12. 16 个 appwidget receiver、18 个 `app_widget_*_info*.xml`、9 个形态目录（`budget2x2, core, dailyinfo2x2, full, full2x2, graceperiod, heatmap2x2, latestxdays4x2, monthbar`）—— manifest receiver 枚举 + `res/xml/` 文件计数。

**推断（基于命名/结构，未动态验证）**

1. **MPAndroidChart 版本为 v3.x（很可能是 3.1.0）** —— 依据是 `setDrawMarkers`/`setMarker` 双 API 共存、`Chart#setRenderer` 可替换、`PieRadarChartBase` 的泛型形态。该库不写版本元数据，**无法精确确定**。
2. **AndroidPlot 版本** —— 完全无法确定；R8 已把 `R.styleable` 索引内联（`t3/d.java` 是一组裸 int 常量），连属性名都从 `public.xml` 里消失了。
3. **`vg.q` 就是「统计」界面的实际 Fragment** —— 依据：`StatisticsActivity` 用 `new vg.q()` 装入 `fragment_container`，且 `vg.q.getLayout()` 返回 `frag_bill_statistics`。类名被混淆，无直接命名证据。
4. **`ud.o` 是首页账单 Tab、`yb.h` 是资产 Tab** —— 依据：`lj/i.createFragment(int)` 返回 `i10==1 ? new yb.h() : new ud.o()`，且 `ud.o` 引用了 `frag_main_bill` 的全部 id。方向明确但「哪个是 Tab 0」由 `isAssetOpened()` 决定，具体顺序依赖运行时配置。
5. **各权限的「用途」归因** —— 权限声明是硬事实，但「哪个功能真正触发该权限」多数由代码调用点反推。例如 `ACCESS_WIFI_STATE` 在业务代码中未见直接调用，归因为「网络类型判定」属常规推断。
6. **`android.permission.DUMP` 的归属** —— 已确认它是 `androidx.profileinstaller.ProfileInstallReceiver` 的 `android:permission` 保护值（`AndroidManifest.xml:496`），**不是** `uses-permission`，也不代表应用自身持有该权限。属 AndroidX 库行为，与钱迹业务无关。
7. **Google Play 结算的具体实现类** —— 权限 `com.android.vending.BILLING` 已声明、UI 有 `charge_by_play` 选项，但源码树中无 `com.android.billingclient.**`。可能被 R8 裁剪进短包，也可能在 43 个反编译失败的类中。**未能确定**。

### 7.3 局限

1. **资源名混淆**：`res/layout/*.xml` 文件名可读，但**所有 `res/drawable`、`res/mipmap` 的具体条目被合并为短名**（`a.png`、`b.xml` 等），无法从资源名反推图标语义；本报告的界面命名因此主要依赖 `strings.xml` 文案 + Activity 类名 + `android:id`，而非图标。
2. **方法名/字段名混淆**：所有业务方法被重命名为 `a()`/`b()`/`X()`/`Y()` 等，字段为 `f33653a1` 式。**无法通过方法名判断语义**，本报告中的「关键控件/交互」全部来自布局 id 与字符串资源，而非方法名猜测。
3. **43 个类反编译失败**（占 10198 的 0.42%）。本报告涉及的所有类均成功产出，但**无法排除**某些功能（尤其是 Play 结算、部分第三方回调）位于失败类中。
4. **短包归属未完全展开**：674 个顶层短包中，本报告只深入了与图表/统计/设置/存储/网络直接相关的约 40 个（`sg, dh, rg, vg, xg, tc, bh, tg, ie, wk, ch, bi, tb, ub, vb, pb, rb, sb, x3, t3, u3, m5, l5, q5, u5, v5, zg, hi, hj, se, xa, mb, kl, wc, id, ef, da, lh, sj, ud, yb, lj`）。其余短包（约 630 个）多属第三方库（AndroidX、ML Kit、Glide、POI 等）或未被本报告覆盖的业务模块。
5. **UI 界面的「完整清单」是保守下界**：105 个 activity 中，本报告表格覆盖了约 70 个；剩余约 35 个为小组件 ConfigureActivity（12 个）、第三方 SDK Activity（9 个）、以及少量未展开的业务 Activity。**没有遗漏「整个功能域」，但个别二级页面可能未被逐行列名**。
6. **未做动态验证**：所有关于「点击后会发生什么」「数据如何流转」「通知是否真的弹出」的描述，均来自代码的静态结构，**不代表实际运行时行为**。特别是：
   - 热力图/日历的实际视觉效果（颜色分档是否如代码所示）；
   - 图表在真实数据下的轴范围与标签密度（`xAxis.T(15)` 之类是否导致重叠）；
   - 无障碍服务对第三方 App 的实际识别成功率；
   - AI 匹配接口的线上可用性与返回结构。
7. **未验证签名**：未执行 `apksigner verify` / `keytool`，**证书指纹、是否 v1/v2/v3 签名、是否与官方包一致，全部未能确定**。
8. **未做字符串全量语义映射**：`strings.xml` 有 2945 条，本报告只引用了与界面/图表/权限/自动记账相关的约 300 条。营销文案、错误码、更新日志等未纳入。
9. **`pkg_evidence.json` 仅作交叉核对**：`/tmp/qianji/pkg_evidence.json`（240 KB）为 REA `inspect_android_package` 的输出，本报告的清单结论以其与 apktool 解码结果的一致性为准；`/tmp/qianji/components.json` 为一条 `invalid_request` 错误记录（`view.kind` 期望 `android`），**已按要求忽略**。

---

*报告结束。所有行号基于 `/tmp/qianji/jadx_out/sources/` 下的文件，资源路径基于 `/tmp/qianji/apktool_out/`。*
