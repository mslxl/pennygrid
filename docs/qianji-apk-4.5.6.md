# Qianji Android 4.5.6 Reverse Engineering Analysis Report

> Target APK: `qianji_456_1256_gw.apk` (official website channel build, version name 4.5.6 / versionCode 1256)
> Evidence sources: `/tmp/qianji2/apktool_out/` (decompiled resources and manifest) and `/tmp/qianji2/jadx_out/sources/` (JADX 1.5.6 decompiled Java)
> Analysis method: purely static analysis. **This report makes no assertions about any runtime behavior**; anything that is inference is marked as such.
> Companion documents: **`qianji-4.5.6-implementation.md`** — code-level implementation flows, UI structure wireframes, and the master tables of chart types and interaction parameters. This document answers "what exists", while the companion document answers "how it is done / what it looks like / how it is interacted with".
> Coverage and gaps: **`qianji-4.5.6-gaps.md`** — the results of the difference check and the parts still not clarified.
> Full reachability scan: **`qianji-4.5.6-reachability.md`** — the mechanical enumeration of 96 screens / 12 Fragments / 86 interfaces / 29 feature switches, and the proof of "0 dead screens".
> Multi-user permissions: **`qianji-4.5.6-multiuser-permissions.md`** — the two-role model of the shared book, same-device multi-account isolation, and Android multi-user handling.

> smali supplementary reading: **`qianji-4.5.6-smali-recovery.md`** — the attribution of 43 decompilation failures (coroutine shells), the recovery of 23 business methods, and the exact order of the filter chain and OCR flow.

---

## 1. Overview

### 1.1 App Identity

| Item | Value | Evidence |
|---|---|---|
| App name | Qianji Bookkeeping (abbreviated "Qianji") | `res/values/strings.xml` → `app_name`, `app_name_short` |
| Package name | `com.mutangtech.qianji` | `apktool_out/AndroidManifest.xml:1` |
| versionName / versionCode | 4.5.6 / 1256 | `apktool_out/apktool.yml` |
| minSdk / targetSdk / compileSdk | 26 / 35 / 35 | `apktool.yml`, `AndroidManifest.xml:1` |
| Channel identifier | `APP_MARKET_NAME = guanwang` (official website build) | `AndroidManifest.xml` `<meta-data>` |
| Default language | `zh-CN` | `res/xml/_generated_res_locale_config.xml` |
| Application class | `com.mutangtech.qianji.app.CoreApp` | `AndroidManifest.xml` `<application android:name>` |
| Theme | `@style/MyTheme.Default`; launch screen `MyTheme.Launch` | `AndroidManifest.xml` |
| Backup | `android:allowBackup="false"` | Same as above |
| Cleartext traffic | `android:usesCleartextTraffic="true"` | Same as above |

The locale configuration declares 12 locales in total: `zh-CN, en, zh-HK, zh-TW, es, fr, hi, ja, ko, ms, zh`. The number of `res/values-*` directories far exceeds this list (including `values-af`, `values-ar`, `values-bg`, etc.), indicating that a large number of translations come from third-party libraries (AndroidX / ML Kit / Play Services) rather than being maintained by this app.

### 1.2 Hardening / Obfuscation / Signing Observations

- **No commercial hardening shell found**: no common hardening .so such as `libjiagu`, `libDexHelper`, `libshell`; under `lib/` there are only `libmmkv.so`, `libweibosdkcore.so`, `libmlkit_google_ocr_pipeline.so`, `libbitmap_native.so`, `libconscrypt_jni.so`, `libfabricsuffer.so` (`apktool_out/lib/arm64-v8a/`, two ABI sets: `arm64-v8a` and `armeabi-v7a`).
- **R8 obfuscation is thorough**: the **package and class names** of the business package `com.mutangtech.qianji.*` are **largely preserved** (e.g. `AddBillActivity`, `SingleStatAct`, `BudgetManageAct`), but **method names and field names are obfuscated** (a large number of `a()`, `b()`, `f33653a1`-style fields), and **a large number of supporting classes were renamed into meaningless short packages** (`sg`, `dh`, `rg`, `vg`, `xg`, `tc`, `ie`, `tb`, `ub`, `vb`, `x3`, `m5`, `l5`, `q5`, `u5`, `v5`, etc.). Across the whole package there are 674 top-level short package directories.
- **Resource names preserved**: `res/layout/*.xml` filenames are readable (849 layouts), and `android:id` and `@string/` references are readable; this is the most important handle for this analysis.
- **Signing**: this time only unpacking was performed; `apksigner verify` was not run, so **signing certificate information could not be determined** (no assertion is made).
- **Decompilation completeness**: JADX processed 10198 classes, and the end of the log reads `ERROR - finished with errors, count: 43` (`/tmp/qianji/jadx.log`). That is, about 0.42% of classes failed to decompile; all classes involved in this report were produced successfully.
- **Code scale**: `jadx_out/sources` contains 15123 `.java` files in total; of these, the `com/mutangtech/qianji/` business code is 554 files (a conservative count after excluding short packages; business logic is also heavily scattered across short packages, e.g. `ud/o.java` is the home bill list).

### 1.3 Technology Stack (verified item by item in the source tree)

**Language and build**

| Item | Value | Evidence |
|---|---|---|
| Kotlin | 2.0.0 | `apktool_out/unknown/kotlin-tooling-metadata.json` → `buildPluginVersion: "2.0.0"` |
| Gradle | 8.11.1 | Same as above, `buildSystemVersion` |
| Java compatibility level | source/target 17 | Same as above, `sourceCompatibility: "17"` |
| Kotlin coroutines | kotlinx-coroutines-core / android 1.10.2 | `unknown/META-INF/kotlinx_coroutines_core.version`, etc. |

**AndroidX / Material** (versions taken from `unknown/META-INF/*.version`)

| Library | Version |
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

**Networking and serialization**

- **Volley** (`com.android.volley.*`, including `AsyncRequestQueue`, `CacheDispatcher`, `ExecutorDelivery`) — the primary HTTP stack. Business APIs are wrapped in `com.mutangtech.qianji.network.api.*`, all inheriting from `ua.c`, constructing requests with `gl.c().path(...)` (e.g. `network/api/bill/a.java`).
- **Gson** (`com/google/gson/Gson.java` source present) — JSON parsing, extensively using `@SerializedName` (e.g. `ef/a.java`).
- **OkHttp does not actually exist**: the `okhttp3/` directory has only one file left, `okhttp3/internal/publicsuffix/PublicSuffixDatabase.java`, with no `OkHttpClient`. Only `com/qiniu/android/http/request/httpclient/SystemHttpClient.java` references an okhttp3 class name (an optional backend of the Qiniu SDK). **Therefore "OkHttp" should not be listed as the app's primary network library.**

**Local storage**

- **GreenDAO** (`org.greenrobot.greendao.*`, `com/mutangtech/qianji/data/model/DaoMaster.java`, `DaoSession.java`), database name `qianjiapp` (`se/a.java`).
- **MMKV** (`com/tencent/mmkv/MMKV.java`, native `libmmkv.so`), wrapped as a key-value layer via `xa.c` / `xa.d`.

**Third-party SDKs (class presence all verified)**

| SDK | Package path | Purpose |
|---|---|---|
| Weibo SDK | `com/sina/weibo/sdk/**` (`share`, `auth`, `openapi`, `web`) + `libweibosdkcore.so` + assets `libwbsafeedit*` | Weibo login / sharing |
| Alipay SDK | `com/alipay/sdk/app/**` (`H5PayActivity`, `H5AuthActivity`, `PayResultActivity`…) | Membership Alipay payment |
| Tencent Open Platform | `com/tencent/open/**`, `com/tencent/connect/**`, `com/tencent/tauth/**` + assets `com.tencent.open.config.json` | QQ / WeChat login and sharing (`WXEntryActivity`) |
| Tencent MMKV | `com/tencent/mmkv/**` | KV storage |
| ML Kit text recognition (Chinese) | `com/google/mlkit/vision/text/**`; `com/mutangtech.qianji.auto.ocr` calls `TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build())` (`id/d.java:345`) | Bill screenshot OCR |
| ML Kit common / Play Services | `play-services-base 18.5.0`, `play-services-basement 18.4.0`, `play-services-mlkit-text-recognition-chinese 16.0.1`, `text-recognition-chinese 16.0.1`, `text-recognition-bundled-common 17.0.0` | OCR dependency chain |
| Firebase (submodules only) | `firebase-components 16.1.0`, `firebase-annotations 16.0.0`, `firebase-encoders 16.1.0`, `firebase-encoders-json 17.1.0`; datatransport `transport-runtime 2.2.6` | Dependency pulled in with ML Kit, **no trace of Firebase Analytics / Crashlytics / Messaging** |
| Qiniu Cloud Storage | `com/qiniu/android/**` (`storage`, `http`, `dns`, `common`) | Bill image / avatar upload |
| Glide | `com/bumptech/glide/**` | Image loading |
| GreenDAO | `org/greenrobot/greendao/**` | ORM |
| Apache POI | `org/apache/poi/**`, `org/openxmlformats/**` | XLSX import / export (`org.apache.poi.ss.usermodel.DateUtil.SECONDS_PER_DAY`, `PackagingURIHelper.FORWARD_SLASH_STRING` are visible in the code) |
| Apache Commons Math3 | `org/apache/commons/math3/**` + assets `org/apache/commons/math3/random/new-joe-kuo-6.1000` | Numeric computation (mostly transitive dependencies) |
| iText (PDF) | `unknown/font_metrics.properties`, `Log4j-charsets.properties` | Pulled in by the POI dependency chain |
| Material Dialogs | `com/afollestad/materialdialogs/**` | Dialogs |
| AndroidSVG | `com/caverock/androidsvg/**` | SVG rendering |
| Rebound | `com/facebook/rebound/**` | Spring animation |
| Flask ColorPicker | `com/flask/colorpicker/**` | Color picker (theme / category colors) |
| AndroidCalendarView | `com/haibin/calendarview/**` | Calendar widget (`CalendarHubPage`) |
| In-house UI library | `com/swordbearer/easyandroid/**` (`pulltorefresh`, `swipeback`, `photopicker`, `update`, `slidemenu`, `lineview`, `progress`), `com/swordbearer/free2017/view/slidemenu/**` | Pull-to-refresh, slide menu, image picker |
| FeedMatter customer service/FAQ | `com/feedmatter/sdk/**` + table `feedmatter_faq` (`hj/d.java`) | Help center / FAQ |
| Conscrypt | `org/conscrypt/**` + `libconscrypt_jni.so` | TLS provider |
| Lucode hackware | `net/lucode/hackware/**` | Possibly an image preview/gesture library |

**Chart libraries (see section 4 for details)**

- **MPAndroidChart** (`com.github.mikephil.charting.**`): under `charts/`, `BarChart`, `LineChart`, `PieChart`, `RadarChart`, `BubbleChart`, `CandleStickChart`, `CombinedChart`, `HorizontalBarChart`, `ScatterChart` are all present; under `data/`, `Entry`, `BarEntry`, `PieEntry`, `RadarEntry`, `BubbleEntry`, `CandleEntry`. **The version could not be determined from metadata** (the library does not write a `.version` file); judging from the API shape (`setDrawMarkers`/`setMarker` plus `l5.d` as the Marker base class, and `Chart#setRenderer` allowing a replaceable renderer), it belongs to the v3.x series, with `v3.1.0` the best fit, but **this is inference rather than observation**.
- **AndroidPlot** (`x3/**`, `t3/**`, `u3/**`, `w3/**`, attribute prefix `xy_XYPlot_*`, see `x3/b0.java:596`): **used only for the "daily bar chart" home-screen widget** (`vb/e.java`). The version could not be determined; `res/values/public.xml` no longer contains `xy_*` attribute entries (R8 has inlined the `R.styleable` indices, and `t3/d.java` holds a set of `public static final int Plot_*` constants), indicating that the library's resources were merged during pruning.

---

## 2. Feature Inventory

> Note: `path:line` is relative to `/tmp/qianji/jadx_out/sources/` unless `apktool_out` is noted otherwise. The parenthesized text after a class name is the obfuscated actual filename.

### 2.1 Core Bookkeeping

- **Add bill (expense/income/transfer)** — `com.mutangtech.qianji.bill.add.AddBillActivity` (2465 lines). Layout `act_add_bill`; internally there is `TransferPresenterImpl` (`bill/transfer/`) handling transfers, `AddBillImagePresenter` (`bill/add/image/`) handling receipt images, and `CateInitPresenterImpl` (`bill/add/category/`) presetting categories.
- **Edit bill / bill details / bill list sheet** — `com.mutangtech.qianji.bill.billlistsheet.BillPreviewPresenter` (`bill/billlistsheet/`); home list `com.mutangtech.qianji.bill.mainlist.MainBillPresenterImpl` (`bill/mainlist/`).
- **Income / expense / transfer determination** — `AddBillActivity`'s `addType` extra (`0`=expense, `1`=income, see `res/xml/static_shortcuts.xml`); transfers go through `bill/transfer/TransferPresenterImpl.java`.
- **Bill types are actually 12 kinds** (`data/model/Bill.java:1810-1845`): 0 expense, 1 income, 2 transfer, 3 credit-card repayment, 4 debt collection, 5 reimbursement sub-bill, 6 borrow-in, 7 lend-out, 9 debt repayment, 10 debt interest expense, 11 debt interest income, 20 refund, 21 quota reimbursement, 22 reimbursement package. There is also a "source" dimension with 6 kinds (0 manual / 1 old recurring / 2 import / 120 recurring / 121 installment / 122 auto-record), see `BILL_PLATFORM_*`.
- **Category management (level 1/level 2)** — `com.mutangtech.qianji.ui.category.manage.CategoryManageActivity` (`act_category_manage`), `ui/category/submit/SubmitCateAct` (reuses `CommonFragActivity`; the actual UI is `ui/category/submit/w.java`, layout `frag_category_submit`); icon selection `ui/category/submit/c.java` (`listitem_cate_icon`), `h.java` (`dialog_category_icon_mode`), `a.java` (`listitem_cate_icon_group`).
- **Tags** — `com.mutangtech.qianji.tag.manage.TagsManageAct` (`act_tags_manage`); tag group sorting `lh.r` (`tag_group_sort_title`), tag sorting `lh.k0` (`tag_sort_title`), see the mapping table in `sj/c.java`.
- **Assets / accounts** — submit `com.mutangtech.qianji.asset.submit.mvp.SubmitAssetActivity` (`act_asset_submit`); details `asset.detail.AssetDetailAct` (`act_asset_detail`, loan view `asset/detail/loan/h.java`, layout `frag_asset_detail_loan`); sorting `asset.sort.AssetSortPage` (`asset_sort_page`); asset type selection `asset/submit/mvp/AssetTypeSheet.java` (`bottom_sheet_asset_type`); two sets of forms, common/loan: `SubmitCommonAssetViewImpl` (`include_submit_asset_common`), `SubmitLoanViewImpl` (`include_submit_asset_loan`).
- **Asset groups** — `com.mutangtech.qianji.assetgroup.manage.AssetGroupManageAct` (`asset_group_manage_act`), `assetgroup.sort.AssetGroupSortPage` (`asset_group_sort_page`).
- **Multiple books** — manage `book.manager.BookManageAct` (`act_book_manage`), create/edit `book.submit.BookSubmitAct` (`act_book_submit`), details `book.detail.BookDetailAct` (`act_book_detail`), delete `book.detail.BookDeleteAct` (`act_delete_book`), merge `book/merge/MergeBookStepperView.java` (`merge_book_stepper`) + `ee.j` registered in `sj/c.java` (`merge_book_title`).
- **Join book / share (invitation code)** — `com.mutangtech.qianji.book.join.JoinBookAct` (`act_join_book`); member management in `book/detail/b.java` (`listitem_book_member`, `listitem_book_member_invite`).
- **Reimbursement** — manage `com.mutangtech.qianji.bill.baoxiao.BaoxiaoManageAct` (`BaoxiaoManageAct.java`) + `BxPresenterImpl`; reimbursement package list `qd.b` (`title_baoxiao_pack`); interface `network/api/bill/a.java`'s `baoxiao/cancelbaoxiao/upgradev2`.
- **Refund** — `com.mutangtech.qianji.bill.refund.RefundPresenterImpl` (`bill/refund/`); list page `wd.m` (`title_refund`, `sj/c.java`).
- **Bill search** — `com.mutangtech.qianji.bill.search.SearchActivity` (1477 lines, `act_search`), deep link `qianji://com.mutangtech.qianji/common/search`.
- **Batch modify / batch delete** — `com.mutangtech.qianji.ui.bill.batch.BillBatchModifyActivity` (750 lines, `activity_bill_batch_modify`), `ui.bill.batch.BillBatchDeleteActivity` (564 lines, `activity_bill_batch_delete`). Home entry control `batch_operation_container` (`ud/o.java`).
- **Bill images / photo receipts** — `bill.imagegallery.BillImageGalleryActivity` (`act_bill_image_gallery`), `BillImagePreviewActivity` (`act_bill_image_preview`), zoom view `bill/imagegallery/BillImageZoomView.java`; generic preview `ui.imagepreview.ImagePreviewActivity` (`act_image_preview`); cropping `ui.base.view.image.crop.CropImageActivity` (`act_crop_image`).
- **Recurring bookkeeping (Repeat)** — entry `repeat.RepeatHomeAct` (`act_repeat_home`), task submit `repeat.repeattask.submit.RepeatTaskSubmitAct` (1740 lines, `repeat_task_submit_act`, `repeat_task_repeat_picker`), task bill list `dg.a` (`repeat_task_bill_list_title`).
- **Installments / credit cards** — installment list `repeat/installment/list/InstallmentListPresenterImpl.java`, installment bills `repeat/installment/billlist/InstallmentBillListPresenterImpl.java`; submit `ag.f0` (`title_installment_submit`), details `wf.f` (`title_installment_detail`), early repayment `zf.n` (`installment_pre_pay`) — all registered in `sj/c.java`. Credit-card management `ui.card.manage.CardManageAct` (`card_manage_act`), card submit `ui.card.submit.CardSubmitActivity` (`card_add_act`).
- **Budget** — `com.mutangtech.qianji.budget.BudgetManageAct` (1348 lines, `act_budget_manage`), deep link `qianji://com.mutangtech.qianji/common/budget`; list items `budget/b.java` (`listitem_budget_category`, `listitem_budget_chart`, `listitem_budget_full`).
- **Saving plan (SavingPlan)** — home `savingplan.ui.home.SavingPlanHomePage` (`act_saving_plan_home`), sorting `savingplan.ui.sort.SavingPlanSortPage` (`saving_plan_sort_page`), details `savingplan.ui.detail.SavingPlanDetailAct` (`act_saving_plan_detail`), deposit `savingplan.ui.deposit.SavingPlanDepositAct` (`act_saving_plan_deposit`); three kinds of new plan: `SubmitCustomSavingPlanAct` (`include_saving_plan_submit_custom`), `SubmitIncreaseSavingPlanAct` (`include_saving_plan_submit_increase`), `SubmitFixedAmountSavingPlanAct` (`include_saving_plan_submit_fixed_amount`); interest rules `savingplan/deposit/rules/`.
- **Balance sheet / net worth** — `assetrecord.balancesheet.BalanceSheetDetailAct` (`act_balance_sheet_detail`), row items `listitem_balance_sheet_detail_{group,header,item,sub_group}`, `listitem_month_balance_sheet`; guide page `assetrecord.guide.AssetRecordGuideAct` (`act_asset_record_guide`), initialization page `page_asset_record_init_balancesheet`.
- **Asset trend (AssetTrend)** — `assetrecord.trend.AssetTrendAct` (529 lines, `act_asset_trend`) + `AssetTrendPresenterImpl` (434 lines); skeleton screen `assetrecord.assetline.AssetLineAct` (587 lines, `act_asset_line`) + `AssetLinePresenterImpl`.
- **Asset reconciliation / balancing (AssetDiff)** — `com.mutangtech.qianji.asset.diff.AssetDiffAct` (465 lines, `frag_asset_diff`).
- **Loans (LoanPay)** — `com.mutangtech.qianji.asset.loanpay.LoanPayAct` (808 lines, `act_loan_pay`).

### 2.2 Auto-Recording

- **Accessibility auto-recording service** — the implementation class is placed under a Google package of the same name: `com.google.android.accessibility.selecttospeak.SelectToSpeakService` (`AndroidManifest.xml` `<service>`; implementation in `com/google/android/accessibility/selecttospeak/SelectToSpeakService.java`, extending `android.accessibilityservice.AccessibilityService`; `android:label="@string/auto_service_name"` = "❤️Qianji-Auto Recording", capability declarations in `res/xml/accessibility_service_config.xml`: `typeWindowStateChanged|typeWindowContentChanged`, `canRetrieveWindowContent="true"`, `canTakeScreenshot="true"`, `notificationTimeout="10"`, flags include `flagRetrieveInteractiveWindows`, `flagReportViewIds`).
- **Monitored app whitelist** — `accessibility_service_config.xml`'s `android:packageNames="@string/auto_accessibility_app_packages"`, with value: `com.eg.android.AlipayGphone, com.tencent.mm, cn.gov.pbc.dcep, com.unionpay, com.ss.android.ugc.aweme, com.sankuai.meituan, com.sankuai.meituan.takeoutnew, com.xunmeng.pinduoduo, com.jingdong.app.mall, com.taobao.taobao, me.ele` (Alipay, WeChat, digital RMB, UnionPay QuickPass, Douyin, Meituan, Meituan Waimai, Pinduoduo, JD, Taobao, Ele.me).
- **Floating confirmation window** — `com.mutangtech.qianji.auto.floatview.AutoBillFloatingService` (`foregroundServiceType="specialUse"`), using `WindowManager.LayoutParams(-1, -2, 2038, 134480160, -3)` to add the floating layer, where `2038 = TYPE_APPLICATION_OVERLAY`, `gravity = 80` (bottom) (`AutoBillFloatingService.java:393-394`); accompanying views `AutoBillFloatingView`, `AutoBillFloatingCardView`, `DuplicateBillPromptView` (duplicate bill prompt).
- **AI smart matching** — `auto/floatview/fillmode/AiBillFillMode.java` implements the `ed.b` interface, calling `wc.h.matchA11yTextSync` (`wc/h.java:185`), requesting `mb.d.getCurrentHost() + "emmav2/a11y2billv2"`, with body containing `userId/bookId/billType/text(truncated to 4096)/categories/assets/sourceApp/appSystem/quotaMode=month`; with custom auth headers `X-Api-Key`, `X-Timestamp`, `X-Signature = HMAC-SHA256(fixed key, timestamp+json)` (hardcoded inside `wc/h.java`; the specific values are redacted, see section 6.4 item 7).
- **Notification status and toggle** — `auto/notification/AutoRecordToggleReceiver`, action `com.mutangtech.qianji.auto.TOGGLE_AUTO_RECORD`, `com.mutangtech.qianji.auto.NotificationUpdate`; notification channel `auto_record_notification_channel_name` ("Auto-recording status"), with text including "Today %d bills recognized".
- **Auto-recording home / settings** — `auto.QianjiAutoHomeActivity` (1411 lines, `activity_qianji_auto_home`, including supported app list `auto_record_support_app_list`, boot guide `dialog_qianji_auto_start_guide`, FAQ `listitem_auto_record_faq`), `auto.AutoRecordSettingsActivity` (475 lines, `activity_auto_record_settings`).
- **OCR recognition (screenshot/shared image)** — settings page `auto.ocr.OcrAutoRecordSettingsActivity` (`activity_ocr_auto_record_settings`); recognition page `auto.ocr.OcrShareActivity` (1011 lines, `act_ocr_share`), receiving `image/*` from `ACTION_SEND`/`ACTION_SEND_MULTIPLE`; ML Kit Chinese recognition call site `id/d.java:345`.
- **Screenshot recording tile** — `quicksetting.ScreenshotBillTileService` (QS Tile, label `tile_label_screenshot_bill` "Screenshot recording") → `quicksetting.ScreenshotBillActivity` (195 lines), going through accessibility `takeScreenshot`/`takeScreenshotOfWindow` (`com/google/android/accessibility/selecttospeak/a.java:277,294`).
- **Auto-recording logs** — `auto.log.AutoBillLogListActivity` (`act_auto_bill_log_list`), `auto.log.AutoBillLogDetailActivity` (`act_auto_bill_log_detail`), table `auto_task_log`, entity `AutoTaskLogDao`.
- **External query interface** — `auto.AutoRecordGetBillInfoReceiver`, an exported receiver, action `com.mutangtech.qianji.auto.GET_BILL_INFO`.
- **Keep-alive guidance** — string group `auto_record_keep_alive_*`: ignore battery optimizations, autostart (including Honor/OPPO/vivo model-specific text), floating window, hide from recents.

### 2.3 Statistics and Charts

- **Statistics home** — `com.mutangtech.qianji.statistics.bill.ui.StatisticsActivity` (`act_statistics`, container) → actual content is Fragment `vg.q` (933 lines, layout `frag_bill_statistics`). Deep links `qianji://com.mutangtech.qianji/common/stats`, `/honor/stats`. At the top there is a month/year switch `include_month_year_switch`, date quick switch `include_date_quick_switch`, and filter drawer `include_stat_filter_panel`.
- **Single-category/single-tag statistics** — `com.mutangtech.qianji.statistics.singlestat.SingleStatAct` (1476 lines, `act_single_stat`), data processing `CategoryStatPresenterImpl`. **This is the most chart-dense screen in the app**.
- **Statistics full-screen preview** — `statistics.fullscreen.StatFullScreenPreviewAct` (94 lines, `act_stat_fullscreen`), host `sg.h`.
- **Calendar / calendar heatmap** — `com.mutangtech.qianji.ui.calendar.CalendarHubPage` (861 lines, `act_calendar_hub`) + `CalendarHubPresenterImpl` (379 lines) + `ui/calendar/a.java`, `b.java`; custom-drawn month view `ui/view/calendarview/QJMonthView.java` (268 lines).
- **Member/multi-person book statistics** — `bh.d` (`bh/d.java`, `listitem_member_statictics_header` + `member_stat_pie_chart`).
- **Home "recent N days summary" card** — `listitem_bill_main_stat_entry.xml` + `listitem_bill_daily_stat.xml`, bound by `hi/a.java`; N is controlled by the setting `weekly_chart_view_title` (home this-week summary), with options of 7 days / 15 days / do not show / this-week summary (strings `weekly_stat_day_count_7/15/hide/this_week`).
- **Year card** — `year_card_entry_button` (`header_month_statistics.xml`), page `xj.i` (`year_card_title`).

### 2.4 Data

- **Import** — `com.mutangtech.qianji.dataimport.home.ImportHomeAct` (`act_import`, extending `CommonFragActivity`), platform selection `dataimport/home/b.java` (`frag_import_platforms`) + `c.java` (`listitem_import_platform`), file import `dataimport/importfile/a.java` (`frag_import_file`), imported management `dataimport/manage/` (`import_manage` = `df.i`). Supported MIME types: `text/csv`, `text/comma-separated-values`, `text/plain`, `application/vnd.ms-excel`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` (the manifest's intent-filter for `ImportHomeAct`). The platform model `ef/a.java` has `isAlipay()` (id==66), `isWeiXin()` (id==102).
- **Export** — factory `dataexport/exportor/BillExportorFactory.java`: `FORMAT_CSV=1` → `BillCsvExportor`; `FORMAT_JSON=2` → `BillJsonExportor`; `FORMAT_XLSX=3` → `BillXlsxExportor` (depends on Apache POI); accompanying `XlsxSheetDataWriter`, `BillImageDownloader`, `ExportImageCacheCleaner`. Export page `ve.z` (`title_export_bill`).
- **Backup / restore / sync** — drawer entry `user_center_sync_layout` / `user_center_sync_title` (`title_sync_by_user`), unsynced list `yj.h` (`title_unsync_list`); sync-completed broadcast `syncv2.sync_finished` (listened to by both `vg/q.java` and `SingleStatAct`). The local database migration version has reached **128** (the largest branch in `onUpgrade` in `data/db/dbhelper/w.java` is `i10 < 128`).
- **Multi-currency** — manage `currency.manage.CurrencyManageAct` (`act_currency_manage`), settings text "FX rates update automatically every half hour" (`currency_money_set_sub_title`); base currency `base_currency_title`, default currency `default_currency_title`; table `currency7`.
- **Join book / share** — see section 2.1 `JoinBookAct`.

### 2.5 Personalization

- **Themes** — `com.mutangtech.qianji.theme.ThemesActivity` (115 lines, `act_themes`), theme application chain `oh.b.INSTANCE.applyTheme(this)`, `switchTheme`, `markAutoDarkTheme` (`ThemesActivity.java:15-38,74`).
- **Avatar settings** — `title_headimage_setting` (`include_setting_group_theme`).
- **Home-screen widgets** — **6 categories of business widgets** in total (budget 2x2, daily info 2x2, full 2x2, heatmap 2x2, recent X days 4x2, monthly bar 4x2), each with **MIUI version + Honor version** two providers (12 receivers in total); plus **2 grace-period** widgets (small / medium) and **2 old mini** widgets (3x1 / 4x1), totaling **16 appwidget receivers, 18 `app_widget_*_info*.xml`**. See 2.5.1 for details.
- **Quick Settings tiles** — `quicksetting.QuickSettingsServiceCommon` (label `tile_label` = app name) and `quicksetting.ScreenshotBillTileService` (label "Screenshot recording"), both declaring `android.permission.BIND_QUICK_SETTINGS_TILE` and `exported="true"`.
- **Floating window** — see section 2.2 `AutoBillFloatingService`.

#### 2.5.1 Home-Screen Widget Inventory (16 appwidget receivers / 9 form directories)

| Form | Size | Description text (`app_widget_desc_*`) | Provider class | Layout | Configure Activity |
|---|---|---|---|---|---|
| Budget | 2x2 | Budget info `widget2x2` | `appwidget.budget2x2.AppWidgetBudget2x2MIUI` / `…Honor` | `app_widget_budget2x2` | `AppWidgetBudget2x2ConfigureActivity` |
| Daily info | 2x2 | Today and current-month data `daily_info2x2` | `appwidget.dailyinfo2x2.AppWidgetDailyInfo2x2MIUI` / `…Honor` | `app_widget_daily_info2x2` | `AppWidgetDailyInfo2x2ConfigureActivity` |
| Full (current-month summary) | 2x2 | Current-month summary `full2x2` | `appwidget.full2x2.AppWidgetFull2x1MIUI` / `…Honor` | `app_widget_full2x2` | `AppWidgetFull2x2ConfigureActivity` |
| Heatmap | 2x2 | Heatmap `hotmap2x2` | `appwidget.heatmap2x2.AppWidgetHeatmap2x2MIUI` / `…Honor` | `app_widget_hotmap2x2` | `AppWidgetHeatmap2x2ConfigureActivity` |
| Recent X days | 4x2 | Recent seven-day summary `latestxdays4x2` | `appwidget.latestxdays4x2.AppWidgetLatestXDays4x2MIUI` / `…Honor` | `app_widget_latestxdays_4x2` | `AppWidgetLatestXDaysConfigureActivity` |
| Monthly bar | 4x2 | Daily bar chart `monthbar` | `appwidget.monthbar.AppWidgetMonthBar4x2MIUI` / `…Honor` | `app_widget_month_bar4x2` | `AppWidgetMonthBar4x2ConfigureActivity` |
| Grace period | 2x2 / 4x2 | Grace period - small / grace period - medium | `appwidget.graceperiod.GracePeriodSmallProvider` / `…MediumProvider` | `app_widget_grace_period_small` / `_medium` | None (`resizeMode="none"`) |
| mini (old) | 3x1 / 4x1 | — | `widget.core.LauncherWidgetPro4x1`, `widget.full.AppWidgetFull3x1` | `app_widget_mini` | `widget.WidgetSettingAct` |

Evidence: the `<receiver>` section of `AndroidManifest.xml`, `res/xml/app_widget_*_info*.xml`, `res/layout/app_widget_*.xml`. There is also `AppWidgetClickReceiverAct` (a click-navigation relay, `exported="true"`); each widget supports a `qianji://com.mutangtech.qianji/appwidget/<form>` edit deep link (see the constants in `appwidget/b.java`, e.g. `MIUI_WIDGET_EDIT_SCHEMA_Hotmap_2x2`). All widgets with configuration declare `android:widgetFeatures="reconfigurable"`; the refresh interval is taken from `@integer/app_widget_refresh_interval` (fixed at 1800000ms = 30 minutes for grace period, 7200000ms = 2 hours for mini).

### 2.6 Other

- **Feedback system** — list `ui.feedback.home.FeedbackListActivity` (`act_feedback_list`), submit `ui.feedback.submit.FeedbackSubmitActivity` (964 lines, `act_feedback_submit`), details `ui.feedback.detail.FeedbackDetailActivity` (1181 lines, `act_feedback_detail`); entry Fragment `ui/feedback/home/a.java` (`extends androidx.fragment.app.Fragment`).
- **Deep links** — `deeplink.AndroidAppLinkActivity` (`https://qianjiapp.com/open`, `qianji://qianji.app/open`, `qianji://qianji.app/appstore/iae`) and `schema.AppSchemaAct` (`qianji://publicapi/entry?type=1` → jumps to `WidgetSettingAct`).
- **Daily bill sharing** — `share.daily.ShareBillActivity` (214 lines, `act_share_bill`), sharing images via `ph.a.INSTANCE.shareImage(...)`.
- **Card management** — see section 2.1 `CardManageAct`; also `title_card_manage` = **"Card backup"**, an offline card wallet (bank/cardNo/holder/images; storing photos of credit cards is prohibited), unrelated to bookkeeping accounts, with the entry in the settings "Plugins" group.
- **Annual report** — statistics page `year_card_entry_button` → `xj.i` (`year_card_title`), 4 tabs (data/save/share/theme), see supplementary document 2.10.
- **Password lock / biometrics** — `ui.permit.PermitActivity` (`act_permit`), `ui.permit.SetPermitActivity` (`act_set_permit`); biometrics depend on `androidx.biometric 1.1.0` and the `USE_BIOMETRIC`/`USE_FINGERPRINT` permissions; text `bio_verify_failed_title` "Unlock failed".
- **Account system** — `ui.user.LoginActivity` (1035 lines, `act_login`), `RegisterActivity` (`act_register`), `FindPasswordActivity` (`act_find_password`), `BindPhoneOrEmailAct`, `EditUserProfileActivity` (`act_edit_user_profile`), `cancelaccount.CancelAccountAct`, `loginrecord.LoginRecordAct`, `CrackNoticeActivity` (`act_crack_notice`, unofficial-build notice).
- **Membership / payment** — `ui.user.vip.VipInfoActivity` (619 lines, `act_vip_info`); payment methods are determined by the server-side `VipConfig.enableAlipay` / `enableGoogle` switches, with options "Use activation code / Alipay payment / WeChat payment / Google Play purchase" (`charge_by_code/alipay/weixin/play`); activation code dialog `ui/user/vip/pay/VipCodeDialog` (`vip_code_dialog`); physical gift address `ui.user.vip.gift.UserAddressAct` (`act_user_address`). **This version does not integrate Play Billing**: across all 35,480 smali files there are zero hits for `com/android/billingclient`.
- **Actual membership benefits list (10 items)** — recovered from the smali of `fk.c.H` (`VipItem` row binding): `repeat_task` recurring bookkeeping, `advance_export` advanced export, `cross_platforms` cross-platform, `card_image` card photos, `instalment` installments, `themes` themes, `multibook` multiple books, `auto_record` auto-recording, `budget` budget, `sharebook` book sharing, `asset_record` balance sheet.
- **Web container / video** — `ui.webview.WebViewActivity` (`act_webview`), `ui.video.VideoPlayerActivity` (564 lines, `activity_video_player`).
- **Guide** — `ui.guide.GuideHomeActivity` (`act_guide_home`).
- **Experimental features (Lab, `sj.x` / `title_lab` = "Lab")** — actual entries: sync reset (`sync_reset` three states idle/loading/finished, rebuilding sync after confirmation), region switch (China/overseas `location_china/overseas`), unsynced list (`yj.h`), error log (`uj.b`), crash log (`tj.c`), user log (`wj.d`), image upload log (`vj.b`), auto-recording API debugging (`od.v`), "new image upload" toggle, upgrade reminder toggle, as well as experimental switches such as `weekly_chart_view_*` (home this-week summary) and `stat_sequential_switch_title`.

---

## 3. UI Screen Inventory

> Layout names all come from `apktool_out/res/layout/`. The class path prefix `com.mutangtech.qianji.` is omitted.
> "Key controls" lists only ids or strings that actually appear in the code/layouts.

### 3.1 Main Framework

| Screen name | Activity/Fragment class | Layout file | Key controls / interactions | Evidence source |
|---|---|---|---|---|
| Main screen (Bills tab) | `ud.o` (`extends sa.a`, page 0 of `MainActivity`'s ViewPager) | `frag_main_bill` | `main_recyclerview`, `main_fab_add` (FAB; long-press toggles income), `main_toolbar_current_month`, `batch_operation_container`, `tips_layout_main_asset_viewstub`, `action_calendar`, `action_month_statistics`, `action_asset_manage` | `ui/main/MainActivity.java`; `ud/o.java`; `lj/i.java` |
| Main screen (Assets tab, optional) | `yb.h` (`extends wh.c`) | (`yh` series, see the field `f35708e1` in `yb/h.java`) | `SwipeRefreshLayout`, `PtrRecyclerView`, `ProgressButton`, FAB; tapping an entry opens `AssetDetailAct` / `AssetTrendAct` | `lj/i.java` (creates `yb.h` when `i10==1`), `yb/h.java` |
| Sliding drawer navigation | `ui.maindrawer.MainDrawerLayout` | `frag_main_drawer` → `layout_main_drawer` | `user_center_multi_book`, `user_center_budget`, `user_center_baoxiao`, `user_center_installment`, `main_drawer_saving_plan`, `user_center_search`, `user_center_sync_layout`, `user_center_feedback`, `user_center_settings`, `user_center_bank` | `res/layout/layout_main_drawer.xml` |

> Note: `MainActivity` uses `SlideMenuLayout` + `ViewPager`, **not** BottomNavigationView; `lj.i`'s `getCount()` is determined by `ue.c.isAssetOpened()` as either 2 or 1.

### 3.2 Bookkeeping and Bills

| Screen name | Activity/Fragment class | Layout file | Key controls / interactions | Evidence source |
|---|---|---|---|---|
| Record (add/edit bill) | `bill.add.AddBillActivity` | `act_add_bill`, `switcher_add_bill_slide_button_textview` | Numeric keypad, category selection, account selection, date selection, tags, notes, images | `AddBillActivity.java:2465 lines` |
| External-invocation recording | `bill.auto.AddBillIntentAct` | `act_auto_intent` | Theme `MyTheme.AutoIntent_Dark`; deep link `qianji://publicapi/addbill` | manifest |
| Bill search | `bill.search.SearchActivity` | `act_search`, `listitem_search_header` | Search box + grouped results | `SearchActivity.java` |
| Batch modify | `ui.bill.batch.BillBatchModifyActivity` | `activity_bill_batch_modify`, `tag_list_item_normal` | Batch change category/account/date/tags | Same-named class |
| Batch delete | `ui.bill.batch.BillBatchDeleteActivity` | `activity_bill_batch_delete` | Confirm deletion | Same-named class |
| Bill image wall | `bill.imagegallery.BillImageGalleryActivity` | `act_bill_image_gallery` | Grid, `bill_image_gallery_subtitle` (N images total) | Same-named class |
| Bill image preview | `bill.imagegallery.BillImagePreviewActivity` | `act_bill_image_preview` | Zoom, paging, `BillImageZoomView` | Same-named class |
| Generic image preview | `ui.imagepreview.ImagePreviewActivity` | `act_image_preview` | Single-image full screen | manifest |
| Image cropping | `ui.base.view.image.crop.CropImageActivity` | `act_crop_image` | Gesture crop box | manifest |
| Reimbursement management | `bill.baoxiao.BaoxiaoManageAct` | (`baoxiao_*`, see `BxPresenterImpl`) | Grouped by reimbursement package, `baoxiao_group_subtitle` (N entries, total X) | Same-named class |
| Daily report sharing | `share.daily.ShareBillActivity` | `act_share_bill` | Generate an image to share | Same-named class |
| Bill details sheet (BottomSheet) | `sd.o.a` (`BillPreviewPresenter` family) | — | tag `bill_list_sheet_by_flag` | `SingleStatAct.java:93,129` |
| Category statistics list BottomSheet | `tg/e` | `bottom_sheet_cate_stat_list` | `cate_stat_sheet_pie_chart_mp` | `tg/e.java:166` |

### 3.3 Statistics

| Screen name | Activity/Fragment class | Layout file | Key controls / interactions | Evidence source |
|---|---|---|---|---|
| Statistics (month/year) | `statistics.bill.ui.StatisticsActivity` → `vg.q` | `act_statistics` / `frag_bill_statistics` | `month_statistics_recyclerview`, `month_year_switch`, `date_quick_switch_left/center/right`, `stat_filter_drawer`, `action_filter`, `action_currency` | `StatisticsActivity.java`, `vg/q.java` |
| Statistics preview card area | `vg.q`'s header | `header_month_statistics` | `preview_item_rv` (`xg.w` three-column grid), `year_card_entry_button`, `include_char_view_month`, `listitem_member_statictics_header` | `header_month_statistics.xml` |
| Single-category/tag statistics | `statistics.singlestat.SingleStatAct` | `act_single_stat`, `listitem_category_stat_header` | `category_stat_header_rv` (three-column metrics), `category_stat_bar_chart`, `stub_category_stat_header_pie`, `category_switch_button`, `single_stat_bar_switch_button` | `SingleStatAct.java` |
| Full-screen statistics | `statistics.fullscreen.StatFullScreenPreviewAct` | `act_stat_fullscreen` | `static_mp_chart_bar`, `static_mp_chart_line`, `preview_btn_mode` (bar/line toggle), `chat_view_month_switch_button`, `chat_view_year_switch_button` | Same-named class |
| Calendar overview | `ui.calendar.CalendarHubPage` | `act_calendar_hub` | `haiBin CalendarView`, `PtrRecyclerView`, two FABs, `ChooseMonthDialog`, mode `calendar_hub_mode` (0 default / 1 balance / 2 expense / 3 income) | `CalendarHubPage.java` |
| Asset trend | `assetrecord.trend.AssetTrendAct` | `act_asset_trend`, `listitem_asset_trend_chart` | `asset_trend_chart_switch` (3 segments: remaining/total assets/total liabilities), `asset_trend_chart_line`, `include_asset_trend_filter_panel` | Same-named class |
| Asset ledger table | `assetrecord.assetline.AssetLineAct` | `act_asset_line`, `listitem_asset_line_header` | `include_asset_line_action_panel` | Same-named class |
| Balance sheet | `assetrecord.balancesheet.BalanceSheetDetailAct` | `act_balance_sheet_detail`, `listitem_balance_sheet_detail_*` | Grouped accounts, `asset_line_stat_end_title` | Same-named class |
| Asset reconciliation / balancing | `asset.diff.AssetDiffAct` | `frag_asset_diff` | Difference list | Same-named class |
| Asset record guide | `assetrecord.guide.AssetRecordGuideAct` | `act_asset_record_guide` | Explanatory page | Same-named class |
| Budget | `budget.BudgetManageAct` + `budget/b.java`, `budget/c.java` | `act_budget_manage`, `listitem_budget_category`, `listitem_budget_chart`, `listitem_budget_full` | `budget_chart_compare`, `budget_chart_average`, `budget_action_copy_rules`, `budget_action_copy_other` | Same-named class |

### 3.4 Assets, Books, Cards

| Screen name | Activity/Fragment class | Layout file | Key controls / interactions | Evidence source |
|---|---|---|---|---|
| Asset submit (add/edit) | `asset.submit.mvp.SubmitAssetActivity` | `act_asset_submit`, `include_submit_asset_common`, `include_submit_asset_loan` | Switch forms by asset type | Same-named class |
| Asset type selection | `asset.submit.mvp.AssetTypeSheet` | `bottom_sheet_asset_type` | BottomSheet | Same-named class |
| Asset details | `asset.detail.AssetDetailAct` | `act_asset_detail`, `frag_asset_detail_loan`, `listitem_asset_detail_loan_header` | Balance, ledger, loan details | Same-named class |
| Loan payment/receipt | `asset.loanpay.LoanPayAct` | `act_loan_pay` | `loan_pay_book_layout`, `loan_pay_account_layout`, `loan_pay_date_layout` | Same-named class |
| Asset sorting | `asset.sort.AssetSortPage` | `asset_sort_page` | Drag sorting | Same-named class |
| Asset group management | `assetgroup.manage.AssetGroupManageAct` | `asset_group_manage_act`, `asset_group_list_item`, `listitem_asset_for_asset_group` | — | Same-named class |
| Asset group sorting | `assetgroup.sort.AssetGroupSortPage` | `asset_group_sort_page` | — | Same-named class |
| Book management | `book.manager.BookManageAct` | `act_book_manage`, `listitem_book`, `listitem_book_search` | Book list + search | Same-named class |
| Book create/edit | `book.submit.BookSubmitAct` | `act_book_submit` | Book type/cover/permissions | Same-named class |
| Book details | `book.detail.BookDetailAct` | `act_book_detail`, `listitem_book_detail_header`, `listitem_book_member` | Members and invitations | Same-named class |
| Book deletion | `book.detail.BookDeleteAct` | `act_delete_book` | Second confirmation | Same-named class |
| Join book | `book.join.JoinBookAct` | `act_join_book` | Invitation code input | Same-named class |
| Book merge | `ee.j` + `book.merge.MergeBookStepperView` | `merge_book_stepper` | Step-by-step wizard | `sj/c.java` |
| Credit-card management | `ui.card.manage.CardManageAct` | `card_manage_act`, `listitem_card_group` | Card groups/statement day | Same-named class |
| Card editing | `ui.card.submit.CardSubmitActivity` | `card_add_act` | — | Same-named class |
| Installment list | `repeat.installment.list.InstallmentListPresenterImpl` | — | — | Same-named class |
| Installment details | `wf.f` | — | — | `sj/c.java` |
| Recurring bookkeeping home | `repeat.RepeatHomeAct` | `act_repeat_home` | Task list | Same-named class |
| Recurring task editing | `repeat.repeattask.submit.RepeatTaskSubmitAct` | `repeat_task_submit_act`, `repeat_task_repeat_picker`, `view_common_time_picker` | Repeat rule selector | Same-named class |
| Saving plan home | `savingplan.ui.home.SavingPlanHomePage` | `act_saving_plan_home` | Plan card list | Same-named class |
| Saving plan details | `savingplan.ui.detail.SavingPlanDetailAct` | `act_saving_plan_detail` | Progress, deposit records | Same-named class |
| Saving plan deposit | `savingplan.ui.deposit.SavingPlanDepositAct` | `act_saving_plan_deposit` | Amount input | Same-named class |
| Create saving plan (3 types) | `SubmitCustomSavingPlanAct` / `SubmitIncreaseSavingPlanAct` / `SubmitFixedAmountSavingPlanAct` | `include_saving_plan_submit_custom` / `_increase` / `_fixed_amount` | — | Same-named class |
| Saving plan sorting | `savingplan.ui.sort.SavingPlanSortPage` | `saving_plan_sort_page` | — | Same-named class |

### 3.5 Categories, Tags, Currency, Themes

| Screen name | Activity/Fragment class | Layout file | Key controls / interactions | Evidence source |
|---|---|---|---|---|
| Category management | `ui.category.manage.CategoryManageActivity` | `act_category_manage` | Level 1/level 2 categories, drag | Same-named class |
| Category editing | `ui.category.submit.SubmitCateAct` → `ui/category/submit/w.java` | `frag_category_submit` | Name, icon, color | Same-named class |
| Icon selection | `ui/category/submit/c.java` | `listitem_cate_icon`, `listitem_cate_icon_group` | Icon grid | Same-named class |
| Icon color mode | `ui/category/submit/h.java` | `dialog_category_icon_mode` | Dialog | Same-named class |
| Tag management | `tag.manage.TagsManageAct` | `act_tags_manage` | Tag groups | Same-named class |
| Tag sorting / group sorting | `lh.k0` / `lh.r` | — | — | `sj/c.java` |
| Currency management | `currency.manage.CurrencyManageAct` | `act_currency_manage` | Currency list, FX rates | Same-named class |
| Theme selection | `theme.ThemesActivity` | `act_themes` | Theme grid + auto dark | Same-named class |

### 3.6 Settings (`SettingsActivity` → `sj.p0`, layout `frag_settings`)

`frag_settings.xml` is composed of 8 include groups, with entries per group as follows (`res/layout/include_setting_group_*.xml`):

| Group | Entries (string names) |
|---|---|
| Theme `include_setting_group_theme` | Avatar settings `title_headimage_setting`, theme settings `title_theme_setting`, widget settings `title_widget_setting` |
| Assets `include_setting_group_asset` | Asset management `title_asset_manage`, multi-currency `title_multiple_currency`, default currency `default_currency_title`, currency symbol prefix `title_show_currency_symbol_prefix` |
| Bills `include_setting_group_bill` | Bill display style `bill_display_style`, bookkeeping keyboard management `bill_keyboard_manage` |
| Tags `include_setting_group_tags` | Tag management `tag_manage_title` |
| Data `include_setting_group_data` | Export `title_export_bill`, import `title_import_bill`, clear data `title_clear_data` |
| Plugins `include_setting_group_plugins` | **Card backup** `title_card_manage`, experimental features `title_lab` (Lab), permissions `title_permit`, language `language_settings_title` |
| Personalization `include_setting_group_gxh` | Expand second-level categories, amount separator, quick record, show budget on home, red-green color scheme, show assets, vibration, statistics order toggle, home this-week summary |
| About `include_setting_group_about` | Version info `str_version_info`, privacy policy `title_privacy`, user guide `title_user_guide`, registration number `app_beian_title` |

There are also separate entries: auto-record `auto_record_entry` (including `auto_record_status`), cross-platform `viewstub_cross_platform`, social platforms `viewstub_include_social_platforms`, device info `setting_device_info`.

**Settings secondary pages (determined by `sj.c`'s `Map<R.string, Fragment>`) total 28**: export `ve.z`, Lab `sj.x`, delete category `ti.i`, import `bf.f`, import management `df.i`, hidden assets `hc.j`, clear data `xi.g`, auto-recording debugging `od.v`, recurring task bills `dg.a`, installment submit `ag.f0`, installment details `wf.f`, reimbursement package `qd.b`, import package `af.b`, refund `wd.m`, all platforms `yi.e`, year card `xj.i`, unsynced `yj.h`, error log `uj.b`, user log `wj.d`, image upload log `vj.b`, merge books `ee.j`, tag group sorting `lh.r`, tag sorting `lh.k0`, installment early repayment `zf.n`, crash log `tj.c`, bill display style `ji.d`, bookkeeping keyboard `ii.i`, asset management `sh.g` (full list in `sj/c.java:9-35`).

### 3.7 Auto-Recording

| Screen name | Activity/Fragment class | Layout file | Key controls / interactions | Evidence source |
|---|---|---|---|---|
| Auto-recording home | `auto.QianjiAutoHomeActivity` | `activity_qianji_auto_home`, `auto_record_support_app_list`, `dialog_qianji_auto_start_guide`, `listitem_auto_record_faq` | Switch, benefits, April permission status, keep-alive items | Same-named class |
| Auto-recording settings | `auto.AutoRecordSettingsActivity` | `activity_auto_record_settings` | Accessibility, notifications, OCR entry | Same-named class |
| OCR settings | `auto.ocr.OcrAutoRecordSettingsActivity` | `activity_ocr_auto_record_settings` | OCR switch, trial | Same-named class |
| OCR recognition (shared image in) | `auto.ocr.OcrShareActivity` | `act_ocr_share` | `ocr_progress`, `ocr_status`, `ocr_error`, `ocr_action` | Same-named class |
| Auto-recording logs | `auto.log.AutoBillLogListActivity` | `act_auto_bill_log_list`, `listitem_auto_bill_log` | Timeline list | Same-named class |
| Log details | `auto.log.AutoBillLogDetailActivity` | `act_auto_bill_log_detail` | Raw text / parse result | Same-named class |
| Floating confirmation window | `auto.floatview.AutoBillFloatingView` (inside the Service) | Constructed in code | Confirm/edit/ignore | Same-named class |
| Duplicate bill prompt | `auto.floatview.DuplicateBillPromptView` | — | "A similar bill already exists" | Same-named class |
| Screenshot recording | `quicksetting.ScreenshotBillActivity` | (theme `MyTheme.ScreenshotBill`) | Foreground screenshot → OCR | Same-named class |

### 3.8 Accounts, Membership, Feedback, Other

| Screen name | Activity/Fragment class | Layout file | Key controls / interactions | Evidence source |
|---|---|---|---|---|
| Login | `ui.user.LoginActivity` | `act_login`, `dialog_user_account_banned` | Phone/email, third-party login | Same-named class |
| Registration | `ui.user.RegisterActivity` | `act_register` | — | Same-named class |
| Password recovery | `ui.user.FindPasswordActivity` | `act_find_password` | — | Same-named class |
| Bind phone/email | `ui.user.BindPhoneOrEmailAct` | — | — | manifest |
| Edit profile | `ui.user.EditUserProfileActivity` | `act_edit_user_profile` | Avatar, nickname | Same-named class |
| Cancel account | `ui.user.cancelaccount.CancelAccountAct` | — | — | manifest |
| Login records | `ui.user.loginrecord.LoginRecordAct` | — | — | manifest |
| Membership center | `ui.user.vip.VipInfoActivity` | `act_vip_info` | Plans, `vip_charge_sheet` | Same-named class |
| Activation code | `ui.user.vip.pay.VipCodeDialog` | `vip_code_dialog` | — | Same-named class |
| Physical gift address | `ui.user.vip.gift.UserAddressAct` | `act_user_address` | — | Same-named class |
| Unofficial-build notice | `ui.user.CrackNoticeActivity` | `act_crack_notice` | "Please install the official version from an app store" | Same-named class |
| Feedback list | `ui.feedback.home.FeedbackListActivity` | `act_feedback_list` | — | Same-named class |
| Feedback submit | `ui.feedback.submit.FeedbackSubmitActivity` | `act_feedback_submit` | Images, log attachments | Same-named class |
| Feedback details | `ui.feedback.detail.FeedbackDetailActivity` | `act_feedback_detail` | Conversation thread | Same-named class |
| Password lock | `ui.permit.PermitActivity` | `act_permit` | Numeric keypad / biometrics | Same-named class |
| Set password | `ui.permit.SetPermitActivity` | `act_set_permit` | — | Same-named class |
| Guide pages | `ui.guide.GuideHomeActivity` | `act_guide_home` | — | Same-named class |
| Web container | `ui.webview.WebViewActivity` | `act_webview` | — | Same-named class |
| Video playback | `ui.video.VideoPlayerActivity` | `activity_video_player` | — | Same-named class |
| Generic Fragment container | `ui.settings.CommonFragActivity` | `act_common_frag_container` | Hosts the 28 settings secondary pages in `sj.c` | Same-named class |
| Widget settings | `widget.WidgetSettingAct` | `act_launcher_widget_setting` | — | manifest |
| Control settings (deep-link entry) | `schema.AppSchemaAct` | `act_common_frag_container` | `type=1` → `WidgetSettingAct` | Same-named class |

### 3.9 Dialog / BottomSheet Summary

| Name | Class | Layout |
|---|---|---|
| Category statistics BottomSheet | `tg/e` | `bottom_sheet_cate_stat_list` |
| Asset type BottomSheet | `asset/submit/mvp/AssetTypeSheet.java` | `bottom_sheet_asset_type` |
| Generic list BottomSheet | `dataimport/home/a.java` | `bottom_sheet_choose_common_list` |
| Recurring category BottomSheet | `ui/category/submit/k.java` | `bottom_sheet_repeat_category` |
| Month selection | `ui.choosemonth.ChooseMonthDialog` | — |
| Membership payment method | `xh.e` | `title_vip_charge_sheet` |
| Activation code | `ui/user/vip/pay/VipCodeDialog` | `vip_code_dialog` |
| Icon color mode | `ui/category/submit/h.java` | `dialog_category_icon_mode` |
| Bill preview sheet | `sd.o.a` | — |
| Duplicate bill prompt | `auto/floatview/DuplicateBillPromptView` | — |
| Widget background selection | Each widget configure | `app_widget_choose_bg_sheet` |

---

## 4. Charts

This is the core of this report. The app's visualizations can be grouped into **4 groups**: (1) MPAndroidChart bar / line / pie charts (the vast majority of on-screen charts); (2) Canvas custom-drawn heatmaps (home-screen widgets); (3) Canvas custom-drawn calendar heat cells (calendar page); (4) AndroidPlot bar charts (only the "daily bar chart" widget). The following sections expand in this order, listing **5 line-chart sites (L1–L4, plus L6 as a legacy resource), 9 bar-chart sites (B1–B9), and 4 pie-chart sites (P1–P4)**.

### 4.1 Chart Libraries and Wrapper Layers

| Layer | Class | Description |
|---|---|---|
| Chart library A | `com.github.mikephil.charting.charts.{BarChart, LineChart, PieChart, …}` | Primary chart library; almost all on-screen UI charts are based on it |
| Chart library B | `x3.b0` (AndroidPlot `XYPlot`), `x3.y`, `u3.*`, `t3.*` | Used only by the "daily bar chart" widget |
| Custom subclass | `com.mutangtech.qianji.statistics.widget.MPFixBarChart` | `extends BarChart`, overriding `b(Canvas)` to wrap Marker drawing in try/catch to avoid crashes (`MPFixBarChart.java:9-15`) |
| Custom subclass | `com.mutangtech.qianji.statistics.widget.MPFixLineChart` | `extends LineChart`, same as above; plus a gesture: when zoom >1.2x or a highlight exists, `requestDisallowInterceptTouchEvent(true)` to prevent the parent container from stealing the gesture (`MPFixLineChart.java:47-49,76-78`) |
| Unified renderer | `sg.a` (726 lines) | Core entry point for pie/bar/line charts |
| Single-month/single-year renderer | `dh.c` (223 lines) | Used by `SingleStatAct` |
| Year renderer | `rg.f` (436 lines) | 12-month comparison |
| Budget renderer | `ie.c`, `ie.d` | Budget page |
| Chart host controller | `sg.h` (676 lines) | Not a renderer but a chart container controller: holds `LineChart`/`BarChart` references, mutually toggles bar/line mode visibility, and loads `Week/Year` data; shared by `StatisticsActivity` (via `vg.q`) and `StatFullScreenPreviewAct` |
| Custom renderer | `wk.a` (`extends u5.b`, rounded bars + highlight) | Rounded bars for bar charts |
| Custom renderer | `ch.a` (`extends u5.m`, small-slice aggregation for pie charts) | `setMinPercent(2.0f)`; slices below 2% are merged |
| Custom Marker | `rg.d` (`extends l5.h`) | Bubble tooltip; automatically disappears via `highlightValue(null)` after `4 seconds` |
| Numeric formatting | `zg.a/b/c/d/e/f/g` | Axis label and amount formatting |
| Bitmap conversion (widgets) | `ub.g`, `vb/e` | Off-screen `draw(Canvas)` of charts into a Bitmap |

### 4.2 Line Charts (LineChart)

| # | Chart purpose | Data | Screen / class | Library and class | Axis / gestures / animation |
|---|---|---|---|---|---|
| L1 | **Daily expense/income trend (month view)** | `gVar.dayStatistics`, each point `totalSpend()` or `totalIncome()`; missing dates filled with 0 | Statistics home `sg.h` → `sg.a.showDateLineChart` (`sg/a.java:443`) | `MPFixLineChart` / `LineChart` + `m5.m` data set | X axis `xAxis.b0(true)` centered, `U(3,true)` one label every 3 days; Y axis `axisLeft.L(0.0f)` starts from 0; `animateXY(600,600)`; zoomable (`setupScale`) |
| L2 | **Asset trend (remaining/total assets/total liabilities)** | `kg`(netValue) day by day | Assets page → `AssetTrendAct`, `listitem_asset_trend_chart`, bound by `tc/m.java:60` | `MPFixLineChart` (`asset_trend_chart_line`, height 200dp), data `m5.m` | 3-segment switch `Switch3Button` (`asset_shengyu`/`total_asset`/`total_fuzhai`); `animateXY(600,600)`; `setDrawMarkers(true)` |
| L3 | **12-month income/expense line (year)** | `gVar.monthStatistics`, 12 points, including "balance" mode | Statistics home year toggle → `sg.h.q` → `rg.f.showDateLineChart` (`rg/f.java:74`) | `LineChart` + `m5.l` | X axis `U(12,true)` (12 label slots, forced to all display, `l5/a.java:142-158`), `O(true)` (`l5/a.java:125` sets `f19381t`; this field is used at `u5/q.java:116` to apply a half-width offset when the first/last labels hug the edge, functionally equivalent to MPAndroidChart's avoid-first-last-clipping; the original method name cannot be read due to obfuscation), `rg.f.d` outputs "Month N"; `lineChart.setScaleEnabled(false)`; `animateXY(600,600)` |
| L4 | **Budget: daily spend vs remaining budget** | Two lines: `totalSpend` and `d10 - totalSpend` | Budget page `budget/c.java` → `ie.d.showDailyCompareLineChart` (`ie/d.java:52`) | `LineChart` + `m5.l` (two `m5.m`) | Legend horizontally arranged at top right (`l5.e.d.RIGHT / f.TOP / HORIZONTAL`); `xAxis.U(3,true)`; `resetScale`; Marker `ie.a` (with total budget); `animateXY(600,600)` |
| L6 | **(Likely abandoned) member bar chart container** | None | Layout `include_member_stat_bar_chart_view.xml` contains `MPFixLineChart` (id `preview_bar_chart`, height ≥220dp) | `MPFixLineChart` | **This layout is not `<include>`d by any other layout, and `preview_bar_chart` has no references in any Java either — it is an unused/legacy resource**, so it does not constitute an actual chart site |

> The "balance" branch of L1/L3: when `i10 == -404`, `statSet.getJieYu()` is used, and the right side of the axis uses `rg.f.c` to display `"0.0"` at value 0 (`rg/f.java:41-48`).

### 4.3 Bar Charts (BarChart)

| # | Chart purpose | Data | Screen / class | Library and class | Axis / gestures / animation |
|---|---|---|---|---|---|
| B1 | **Single-month daily bar chart** | `dayStatistics` day by day `totalSpend/totalIncome` | `SingleStatAct` → `dh.c.showMonthData` (`dh/c.java:35`); layout `listitem_category_stat_header`'s `category_stat_bar_chart` (minHeight 120dp) | `MPFixBarChart` / `BarChart` + `m5.a` | `xAxis.K(iN+1.0f)` fixed range, `T(15)` 15 ticks, `X(new dh.c.a(map))` custom labels; `barChart.setScaleEnabled(false)`; `setMarker(rg.d)`; `animateXY(600,600)` |
| B2 | **Single-year 12-month bar chart** | `monthStatistics`, months 1–12 | `SingleStatAct` → `dh.c.showYearData` (`dh/c.java:148`) | `BarChart` + single `m5.b` | `xAxis.K(13)`, `U(14,true)`, `X(new zg.d())` (Month N); `animateXY(600,600)` |
| B3 | **Statistics home daily/monthly bar chart** | `dayStatistics` or `monthStatistics` | `sg.h` → `sg.a.showDailyBarChart` (`sg/a.java:301`) / `rg.f.showYearBarChart` (`rg/f.java:187`); layout `include_char_view_month`'s `static_mp_chart_bar` (minHeight 200dp) | `BarChart` + two `m5.b` (expense red / income green) | **Grouped bars**: `groupBars(0.0f, groupSpace, 0.04f)`, `getGroupSpace(0.3f, 0.04f, n)`; `setFitBars(true)`; `setRenderer(new wk.a(...))` rounded bars; `animateXY(600,600)`; zoomable (`setupScale`) |
| B4 | **Home "recent N days" mini bar chart** | `dayStatistics` (7 or 15 days) | Home card `listitem_bill_daily_stat` → `hi/a.java:17` → `sg.a.showDailyBarChart` (overload, `sg/a.java:579`) | `MPFixBarChart` (minHeight 120dp) | When data points >15, `size = 6` compresses labels; when `i10==7/77`, X axis uses weekday names (`jb.a.getWeekdays`); `animateXY(600,600)` |
| B5 | **Full-screen statistics bar chart** | Same as B3 | `StatFullScreenPreviewAct` → `sg.h` | `MPFixBarChart` (`static_mp_chart_bar`, match_parent) | Same as B3, but fills the height |
| B6 | **Annual "monthly comparison" bar chart** | 12 months expense/income/balance | `sg.h.q` (year mode) → `rg.f.showYearBarChart` | `BarChart` + `m5.a` | `xAxis.K(13)` (axis upper limit 13), `T(12)` (12 label slots), `M(false)`; balance mode allows negative values: `axisLeft.K(max(f10, abs(f11)))`; `groupBars(0, groupSpace, 0.01f)`; `setFitBars(true)`; `animateXY(600,600)` |
| B7 | **Budget average bar chart** | `getSpend()` / `getTotalSpend()` | Budget page `budget/c.java:bind` → `ie.c.showDailyAverageBudgetStat` (`ie/c.java:53`); layout `listitem_budget_chart`'s `budget_chart_average` (minHeight 220dp) | `BarChart` + `m5.a` | `animateXY(600,600)` |
| B8 | **Widget "daily bar chart" (AndroidPlot)** | Daily `totalSpend/totalIncome` from the start of the month, plus a `d10` (maximum) reference line | `appwidget.monthbar` → `vb/e.createBarChartBitmap` (`vb/e.java:4`) | `x3.b0`(XYPlot) + `x3.r`(XYSeries) + custom `vb.i` (rounded-bar Renderer) + `vb.j` (fill) | Off-screen `measure/layout` then `draw(new Canvas(bitmap))`; `x3.d.FIXED` fixed domain `-0.5 ~ size-0.5`; 16px rounded corners (`setBarGroupWidth(FIXED_WIDTH, 16.0f)`); no gestures (bitmap) |
| B9 | **Widget "recent X days" (MPAndroidChart)** | Last 7 days `dayStatistics` | `appwidget.latestxdays4x2` → `ub/g.createChartBitmap` (`ub/g.java:4`) | **`MPFixBarChart` off-screen rendering**: `new MPFixBarChart(context)` → `measure` → `layout` → `draw(Canvas)` | Width = screen width ×0.8 (≤1280), height = width/4; no interaction |

### 4.4 Pie / Donut Charts (PieChart)

| # | Chart purpose | Data | Screen / class | Library and class | Details |
|---|---|---|---|---|---|
| P1 | **Single-category statistics pie chart** | `CategoryStat` list, with "expense/income" two states; parent categories use `getSelfvalue()`, child categories use `getValue()` | `SingleStatAct.b.q/r` (`SingleStatAct.java:363,393`) → `sg.a.showCategoryStatSheetPieChart` (`sg/a.java:243`); layout `viewstub_category_stat_piechart`'s `cate_stat_pie_chart` (height 150dp) | `PieChart` + `m5.p`(`PieDataSet`) + `ch.a` renderer | `setUsePercentValues(true)`; `setDrawHoleEnabled(true)`, `setHoleColor(0)` (transparent ring); `setDrawCenterText(true)`, `setCenterTextSize(10f)`, center text "Expense share/Income share" (`spend_percent`/`income_percent`); `setExtraOffsets(20,0,20,0)`; `setEntryLabelColor(-65536)` red, `setEntryLabelTextSize(9f)`; `setRotationAngle(0f)`; `animateXY(600,600)`; tapping a slice changes the center text (`sg.a.f` listener) |
| P2 | **Category statistics pie chart (statistics home)** | `gVar.spendCategoryStatistics` / `incomeCategoryStatistics` | `tg/j.java:70` → `sg.a.showCategoryPieChart` (`sg/a.java:275`); layout `listitem_category_statictics_header`'s `preview_pie_chart_mp` (height `@dimen/pie_chart_height`) | Same as above | Same as above; placeholder hint `tips_category_chart` |
| P3 | **Member share pie chart** | `gVar.memberStats`, `eVar.getValue(i10)` | Statistics home `bh.d` (`bh/d.java:140`) → `sg.a.showMemberPieChart` (`sg/a.java:560`); layout `listitem_member_statictics_header`'s `member_stat_pie_chart` | Same as above; colors from `jb.b.getMemberColor(i)` | `animateXY(600,600)`; has expense/income toggle `member_switch_button` |
| P4 | **Category statistics sheet pie chart** | A single `CategoryStat`'s `getValue()` | `tg/e.java:166` → `sg.a.showCategoryStatSheetPieChart(..., z11=true)`; layout `bottom_sheet_cate_stat_list`'s `cate_stat_sheet_pie_chart_mp` (height 120dp) | Same as above | Same parameters as P1; when `z11=true`, `setVisibility(8)` directly if there is no data |

The common pie-chart parameters are defined centrally in `sg/a.java:162-195`: `qVar.F0(0.0f)` (slice spacing 0), `E0(5.0f)`, `J0(OUTSIDE_SLICE)` (labels outside), `H0(0.5f)`, `D0(true)`, `I0(0.8f)`, and `aVar.setMinPercent(2.0f)` is used to aggregate small slices.

### 4.5 Heatmap (Custom-Drawn, Not a Chart Library)

| Item | Content |
|---|---|
| Purpose | 2x2 home-screen widget "spending heatmap": draws each day of the current month as a rounded square, with color depth indicating expense/income amount |
| Entry | `appwidget.heatmap2x2.AppWidgetHeatmap2x2MIUI` / `…Honor` → `tb.a.onUpdate` → `tb.f.updateHotmap2x2Widget` (`tb/f.java:39`) |
| Data | Current month's `dayStatistics`; `dMax/dMax2` are the maximum expense/income respectively |
| Rendering | `tb.e.createHotMapBitmap(...)` (`tb/e.java:91`): creates `Bitmap.createBitmap(w, h, ARGB_8888)` and draws cell by cell with `new bi.b(context, new Canvas(bitmap), 7, days, w, margin, radius, offset, callback).draw()` |
| Drawing details | `bi/b.java:50-90`: `canvas.drawRoundRect(...)` twice (expense layer + income layer), colors from the callback `bi.c.getColor(index)`; at the bottom `canvas.drawText(...)` draws 7 weekday labels, color `R.color.app_widget_heatmap_label_text_color`, font size 14sp |
| Color scale | 6 levels: `d11 = dMax/6`, `d12 = dMax2/6`, `d13 = 255/6` (`tb/e.java:129-132`), i.e. alpha is linearly divided into 6 bands by amount |
| Output | `RemoteViews.setImageViewBitmap(R.id.app_widget_chart_view, bitmap)` (`tb/f.java`) — **it is a bitmap and not interactive** |
| Configuration | Gson persisted to MMKV key `app_widget_hotmap2x2_config<widgetId>` (`tb/e.java:156-180`) |

### 4.6 Calendar Heat Cells (Custom-Drawn)

| Item | Content |
|---|---|
| Purpose | In the calendar view, each date cell shows a summary of that day's amount and is colored by mode (default/balance/expense/income) |
| Entry | `ui.calendar.CalendarHubPage` (`MODE_DEFAULT=0, MODE_BALANCE=1, MODE_SPEND=2, MODE_INCOME=3`), mode persisted in MMKV `calendar_hub_mode` |
| Drawing | `ui/view/calendarview/QJMonthView.java`: `B(Canvas, Calendar, ...)` draws the date number (from line 97), `drawStatOrLunar(...)` draws the value line below (from line 135); `A(Canvas, ...)` draws the selected/today background with `canvas.drawRoundRect(...)` (lines 85-93) |
| Data injection | Through `com.haibin.calendarview`'s `Calendar#getSchemes()`, `li.u` (`CalendarItemSchema`) + `li.v` (value items, containing `getValue()`/`getValueColor()`) are attached to the date; `QJMonthView.java:142-167` (inside `drawStatOrLunar`) reads them and calls `canvas.drawText` line by line (actual drawing at line 157) |
| Coloring | Text color `jb.b` + `vVar.getValueColor()`; selected state uniformly uses `mSelectedLunarTextPaint` |
| Interaction | Tapping a date → `CalendarHubPage.b.onCalendarSelect` → switch month or refresh that day's bill list |

### 4.7 Chart Host Page Summary

| Page | Charts hosted |
|---|---|
| Home (Bills tab) | B4 (recent N days bar chart, ViewStub loaded on demand) |
| Statistics home `StatisticsActivity`/`vg.q` | B3, L1, L3, B6, P1(P2), P3 |
| Single-category statistics `SingleStatAct` | B1, B2, P1 |
| Full-screen statistics `StatFullScreenPreviewAct` | B5 + L1/L3 (bar/line mutually exclusive toggle, remembered in `stat_chart_mode`) |
| Assets tab / asset trend `AssetTrendAct` | L2 |
| Budget `BudgetManageAct` | L4 + B7 |
| Category statistics BottomSheet `tg/e` | P4 |
| Calendar `CalendarHubPage` | 4.6 calendar heat cells |
| Home-screen widget "heatmap" | 4.5 heatmap |
| Home-screen widget "daily bar chart" | B8 (AndroidPlot) |
| Home-screen widget "recent X days" | B9 (MPAndroidChart off-screen) |

### 4.8 Common Conventions for Interaction and Animation

- **Animation**: all MPAndroidChart charts uniformly call `animateXY(600, 600)` (i.e. 600ms each for X/Y). It plays only on first load (controlled by the `z10/z11` flags).
- **Gestures**: `MPFixLineChart` disallows the parent ViewPager/RecyclerView from intercepting touch when the zoom factor >1.2 or a highlight exists (`MPFixLineChart.java:47-49`). In `sg.a.setupScale`, `setAutoScaleMinMaxEnabled(true)` + `sg.b.resetScale(...)`.
- **Marker**: uniformly `rg.d`, `getOffset()` is `(-width/2, -height)` (bubble sits on top), `refreshContent` delegates to `rg.e.buildContent()`; the highlight is automatically cleared after `4 seconds`.
- **Rounded bars**: `wk.a` (a `u5.b` subclass), with the `isFullRound` flag toggled as needed after `groupBars`.
- **No data**: uniformly `setNoDataText(getString(R.string.chart_no_data_text))` ("No data"), color `jb.b.getTextColorSecondary(...)`.

---

## 5. Data and Network

### 5.1 Local Storage

**SQLite / GreenDAO**

- Database name: `qianjiapp` (`se/a.java`: `new w(context, "qianjiapp", null).getWritableDatabase()`).
- Current schema version: **128** (the largest branch in `onUpgrade` in `data/db/dbhelper/w.java`, `if (i10 < 128)`).
- Tables (summary of `TABLENAME` constants, 23 in total):

| Table | Entity DAO |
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
| `feedmatter_faq` (native table creation, not GreenDAO) | `hj/d.java`'s `CREATE TABLE IF NOT EXISTS feedmatter_faq (title, answer, url, keywords, platforms)` |

**MMKV**

- Initialization: `com.tencent.mmkv.MMKV.s(context)` (`xa/c.java:106`); multi-instance `MMKV.v(str, 2)` (`xa/d.java:8`, where `2` = `MULTI_PROCESS` mode).
- Instance division: `kv_system` (system level, `xa/c.java`), plus user-level instances derived from the logged-in user ID (`d(1)` after `xa.c.isLogin()` determines the state).
- Observed keys (36, `grep -rho 'xa\.c\.[a-z]("..."'`):

| Category | Keys |
|---|---|
| Auto-recording | `auto_record_switch`, `auto_task_last_time`, `auto_task_alert_success`, `auto_click_auto_start` |
| Statistics/charts | `stat_chart_mode`, `calendar_hub_mode`, `weekly_chart_view_*` (in Lab), `date_view_mode_number` |
| Assets | `asset_record_init`, `assettrend_tips_tryv3`, `assettrend_tips_debt`, `assettrend_tips_try_will_expired`, `show_asset_guide`, `choose_asset_sort2`, `choose_asset_tips` |
| Bills | `baoxiao_last_in_asset`, `baoxiao_upgradev2`, `bill_image_gallery_columns`, `bill_image_upload_token_value`, `bill_image_upload_token_expire_at`, `clear_image_cache_3_1_2` |
| Onboarding/hints (one-time) | `budget_save_tips`, `budget_show_tips`, `expand_sub_cate`, `show_calendar_slide_guide2`, `show_coupon_guide`, `show_transfer_fee_guide2`, `sort_cate_tips` |
| Sorting | `install_sort_type`, `repeattask_sort_type`, `search_group_type` |
| Other | `category_icon_follow_theme`, `last_login_id`, `open_upgrade_alert`, `feedmatter_faq_version`, `feedmatter_project_config` |

- There are also widget configuration keys dynamically concatenated by widgetId: `app_widget_hotmap2x2_config<id>`, `app_widget_latestxdays4x2<id>` (`tb/e.java`, `ub/g.java`).
- At runtime, `config_res_host` is also visible (`mb/d.java:63`, the CDN domain for configuration resources).

**SharedPreferences**

No `getSharedPreferences(...)` calls were found in the business code; the KV layer uniformly uses MMKV (`xa.c` / `xa.d`). `androidx.appcompat`'s `AppLocalesMetadataHolderService` declares `autoStoreLocales=true` in the manifest, i.e. the language preference is persisted by AndroidX itself (that service has `android:enabled="false"`).

### 5.2 Network

**Base addresses (`mb/d.java`)**

| Constant | Value |
|---|---|
| `HOST_DEFAULT` | `https://api.qianjiapp.com/` |
| `HOST_DEFAULT2` | `https://qianji.xxoojoke.com/` (fallback/disaster recovery) |
| `HOST_DEFAULT_OVERSEA` | `https://qianjiga.litangkj.com/` (overseas build, toggled by `ue.b.isOverseas()`) |
| `DEFAULT_RES_HOST` | `http://res.qianjiapp.com/` (**HTTP cleartext** image CDN) |

**Observed hostnames / URLs**

| Purpose | Address |
|---|---|
| Business API | `https://api.qianjiapp.com/` |
| Fallback API | `https://qianji.xxoojoke.com/` |
| Overseas API | `https://qianjiga.litangkj.com/` |
| AI bill matching | `{currentHost}emmav2/a11y2billv2` (`wc/h.java:197`) |
| Version introduction | `https://api.qianjiapp.com/clientweb/versionintro` (`nj/e.java:23`) |
| Resource CDN | `http://res.qianjiapp.com/`, `http://res3.qianjiapp.com/` |
| Help documents | `https://docs.qianjiapp.com/{assetrecord/asset_line, assetrecord/balance_sheet, assets/group, auto/adb_grant/qianji_auto_android_adb_grant, auto/qianji_auto_android, other/crack_notice, saving/saving_plan, vip/vip_tags}.html` |
| Other | `https://mp.weixin.qq.com/s/sHFb6Cg9_3O4KJyOphv_1A`, `https://wj.qq.com/s2/7950448/d12a/` (survey) |

**API path structure**: `gl.c().path(module, action)`, e.g. `path("baoxiao","baoxiao")`, `path("baoxiao","cancelbaoxiao")`, `path("baoxiao","upgradev2")` (`network/api/bill/a.java`). There are 18 business module directories in total: `account, asset, assetline, bill, book, budget, card, category, currency, dataimport, installment, repeattask, saving, tag, user` (`network/api/`). Common parameter constants `ua.c.PARAM_USER_ID`, `PARAM_USER_NAME`, `PARAM_REMARK`, `PARAM_TAGS`.

**Cleartext traffic**

`AndroidManifest.xml`'s `<application android:usesCleartextTraffic="true">`. This is consistent with `DEFAULT_RES_HOST = "http://res.qianjiapp.com/"` and `"http://res3.qianjiapp.com/"` (category icons, share star images, etc. hardcoded in `ji/d.java:120`, `fi/c.java:56`, `data/model/BudgetSet.java:24`) — image resources go over HTTP.

**Request disguise / redaction**

`kl/n.java` replaces `api.qianjiapp.com` with `api.*p.com` and `qianji.xxoojoke.com` with `qianji*.e.com` when redacting logs and JSON (`kl/n.java:54,94`), indicating that **API domain redaction exists in logs/feedback**.

**Tencent Open Platform configuration**

`assets/com.tencent.open.config.json`:
```json
{ "Common_ta_enable": 1, "Common_frequency": 24 }
```
(The Tencent SDK's TA analytics switch and reporting frequency.)

### 5.3 Summary of Third-Party SDK Integration Points

| SDK | Integration location / evidence |
|---|---|
| WeChat login/sharing | `wxapi.WXEntryActivity` (`exported=true`, `singleTask`, transparent theme); `<queries>` declares `com.tencent.mm`, `com.tencent.mobileqq`, `com.tencent.tim`, etc. |
| Weibo | `com.sina.weibo.sdk.share.ShareTransActivity` (`exported=true`, action `com.sina.weibo.sdk.action.ACTION_SDK_REQ_ACTIVITY`), `com.sina.weibo.sdk.web.WebActivity`, `com.sina.weibo.sdk.content.FileProvider` (shares the `com.mutangtech.qianji.fileprovider` authorization with Qianji) |
| Alipay | `com.alipay.sdk.app.{H5PayActivity, PayResultActivity, AlipayResultActivity, H5AuthActivity, APayEntranceActivity, H5OpenAuthActivity}`; both `PayResultActivity` and `AlipayResultActivity` are `exported=true` |
| Google Play Billing | The manifest declares the `com.android.vending.BILLING` permission; the VIP purchase options include `charge_by_play`. **No `com.android.billingclient` class was found in the source** — the billing implementation may have been inlined/pruned by R8 or may reside in classes that failed to decompile, so **the specific implementation class could not be determined** |
| ML Kit Chinese OCR | `id/d.java:345` `TextRecognition.getClient(new ChineseTextRecognizerOptions.Builder().build())`; assets `mlkit-google-ocr-models/{aksara,gocr,taser}`; native `libmlkit_google_ocr_pipeline.so` |
| Qiniu | `com/qiniu/android/**`; bill image/avatar upload (`bill_image_upload_token_*` keys) |
| FeedMatter | `com/feedmatter/sdk/**`; table `feedmatter_faq` (`hj/d.java`); keys `feedmatter_faq_version`, `feedmatter_project_config` |

---

## 6. Permissions and Components

### 6.1 Permissions (14 uses-permission, including 1 custom)

| # | Permission | Purpose (mapped to code/configuration) |
|---|---|---|
| 1 | `INTERNET` | All API and resource loading (Volley, Glide, Qiniu) |
| 2 | `ACCESS_NETWORK_STATE` | Network availability checks, request retries |
| 3 | `ACCESS_WIFI_STATE` | Network type determination (Wi-Fi/mobile network policy) |
| 4 | `CAMERA` | Photo bookkeeping / receipt capture (`AddBillActivity` image module, `CropImageActivity`); the manifest also has `<uses-feature android:name="android.hardware.camera" android:required="false"/>` |
| 5 | `USE_BIOMETRIC` | Biometric unlock in `ui.permit.PermitActivity`; depends on `androidx.biometric 1.1.0` |
| 6 | `USE_FINGERPRINT` | Legacy fingerprint API compatibility (same unlock flow) |
| 7 | `POST_NOTIFICATIONS` | Android 13+ notification permission; auto-recording status notifications (`auto_record_notification_permission_*`) and sync/reminder notifications |
| 8 | `FOREGROUND_SERVICE` | Base foreground service permission |
| 9 | `FOREGROUND_SERVICE_SPECIAL_USE` | `AutoBillFloatingService` declares `foregroundServiceType="specialUse"` |
| 10 | `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` | Auto-recording keep-alive "ignore battery optimizations (required)" (`auto_record_keep_alive_battery*`) |
| 11 | `SYSTEM_ALERT_WINDOW` | Auto-recording floating confirmation window (`AutoBillFloatingService` uses `TYPE_APPLICATION_OVERLAY=2038`) |
| 12 | `WRITE_SECURE_SETTINGS` | Auto-recording "advanced repair": attempts automatic recovery when accessibility has been disabled by the system (`auto_record_secure_settings_*`); it is a **signature/ADB-level** permission that a normal installation cannot obtain |
| 13 | `com.android.vending.BILLING` | Google Play in-app purchase (VIP) |
| 14 | `com.mutangtech.qianji.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` | Custom `signature`-level permission, used by AndroidX dynamically registered receivers (`DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`) |

The manifest also contains the following (**not** `uses-permission`, but `android:permission` on components or service binding requirements):

| Name | Location | Meaning |
|---|---|---|
| `android.permission.BIND_ACCESSIBILITY_SERVICE` | `SelectToSpeakService`'s `android:permission` | Only the system can bind this accessibility service |
| `android.permission.BIND_QUICK_SETTINGS_TILE` | Two QS Tile services | Only the system can bind the tiles |
| `android.permission.BIND_JOB_SERVICE` | `JobInfoSchedulerService` | JobScheduler binding |
| `android.permission.DUMP` | `androidx.profileinstaller.ProfileInstallReceiver`'s `android:permission` (`AndroidManifest.xml:496`) | AndroidX uses `DUMP` to protect the baseline profile installation entry; only `adb shell dumpsys`/shell can trigger it |

### 6.2 Exported Components (`exported="true"`)

**Activities (30 exported=true, of which 25 are Qianji's own and 5 are third-party SDKs)**

| Component | Trigger | Description |
|---|---|---|
| `ui.main.MainActivity` | `MAIN`/`LAUNCHER` + `QS_TILE_PREFERENCES` | Launcher entry; also the tile's "preferences" target |
| `deeplink.AndroidAppLinkActivity` | `VIEW` + `https://qianjiapp.com/open`, `qianji://qianji.app/open`, `qianji://qianji.app/appstore/iae` | App Links relay, `Theme.NoDisplay`, forwards directly to `MainActivity` |
| `bill.add.AddBillActivity` | `qianji://com.mutangtech.qianji/{honor,common}/addbill` | External/widget invocation of recording |
| `bill.auto.AddBillIntentAct` | `qianji://publicapi/addbill` | Third-party app recording interface |
| `statistics.bill.ui.StatisticsActivity` | `qianji://com.mutangtech.qianji/{honor,common}/stats` | Statistics page |
| `bill.search.SearchActivity` | `qianji://com.mutangtech.qianji/common/search` | Search page |
| `budget.BudgetManageAct` | `qianji://com.mutangtech.qianji/common/budget` | Budget page |
| `schema.AppSchemaAct` | `qianji://publicapi/entry?type=1` | Generic schema entry |
| `dataimport.home.ImportHomeAct` | `SEND`/`VIEW` + CSV/XLS/XLSX MIME | **Import directly by sharing a spreadsheet from a file manager** |
| `auto.ocr.OcrShareActivity` | `SEND`/`SEND_MULTIPLE` + `image/*` | **OCR-record directly by sharing an image from the gallery/other apps** |
| `auto.QianjiAutoHomeActivity` | No intent-filter, only `exported=true` | Can be launched by any app (auto-recording home) |
| `wxapi.WXEntryActivity` | No filter, `singleTask` | WeChat callback convention |
| `appwidget.*ConfigureActivity` (6 + 6 Honor versions) | `APPWIDGET_CONFIGURE` + `qianji://.../appwidget/<type>` | Widget configuration |
| `appwidget.AppWidgetClickReceiverAct` | No filter, `singleTask` | Widget click relay |
| `com.alipay.sdk.app.PayResultActivity` | No filter, `singleInstance` | Alipay callback (SDK requirement) |
| `com.alipay.sdk.app.AlipayResultActivity` | No filter, `singleTask` | Alipay callback |
| `com.sina.weibo.sdk.share.ShareTransActivity` | `com.sina.weibo.sdk.action.ACTION_SDK_REQ_ACTIVITY` | Weibo share relay |
| `com.tencent.tauth.AuthActivity` | `android.intent.action.VIEW` + `tencent*` scheme | QQ/Tencent login callback |
| `com.tencent.connect.common.AssistActivity` | No filter, `singleTask` | QQ share/login helper page |

**Services (3 of 8 exported=true)**

| Component | Description |
|---|---|
| `quicksetting.QuickSettingsServiceCommon` | QS tile, protected by `BIND_QUICK_SETTINGS_TILE` |
| `quicksetting.ScreenshotBillTileService` | QS tile "Screenshot recording", protected as above |
| `com.google.android.accessibility.selecttospeak.SelectToSpeakService` | Accessibility service, protected by `BIND_ACCESSIBILITY_SERVICE`, `foregroundServiceType="specialUse"` |

**Receivers (18 of 20 exported=true)**

| Component | Description |
|---|---|
| `auto.AutoRecordGetBillInfoReceiver` | **action `com.mutangtech.qianji.auto.GET_BILL_INFO`, with no permission protection** — any app can send this broadcast to query bill information (a potential information exposure surface) |
| `appwidget.{monthbar,budget2x2,full2x2,dailyinfo2x2,heatmap2x2,latestxdays4x2}.AppWidget*MIUI` / `*Honor` (12) | Widget updates (`APPWIDGET_UPDATE` + `miui.appwidget.action.APPWIDGET_UPDATE`) |
| `widget.core.LauncherWidgetPro4x1`, `widget.full.AppWidgetFull3x1` | Legacy widgets |
| `appwidget.graceperiod.GracePeriodSmallProvider` / `GracePeriodMediumProvider` | Grace-period widgets |
| `androidx.profileinstaller.ProfileInstallReceiver` | AndroidX baseline profile installation (the only exported receiver not owned by Qianji) |

**Providers (5 declarations, all exported=false, corresponding to 3 authorities)**

| authority | Implementation class |
|---|---|
| `com.mutangtech.qianji.fileprovider` | Declared simultaneously by three classes: `androidx.core.content.FileProvider`, `android.support.v4.content.FileProvider`, `com.sina.weibo.sdk.content.FileProvider` (same authority, `exported=false`, `grantUriPermissions=true`) |
| `com.mutangtech.qianji.mlkitinitprovider` | `com.google.mlkit.common.internal.MlKitInitProvider` |
| `com.mutangtech.qianji.androidx-startup` | `androidx.startup.InitializationProvider` |

Paths exposed by `res/xml/file_paths.xml`: `<root-path path=".">` (**the entire root filesystem**), `external-files-path`, `cache-path`, `files-path`.

### 6.3 Deep Link Overview

| Scheme / Host / Path | Target |
|---|---|
| `https://qianjiapp.com/open` | `AndroidAppLinkActivity` (App Links) |
| `qianji://qianji.app/open`, `qianji://qianji.app/appstore/iae` | Same as above |
| `qianji://publicapi/entry?type=1` | `AppSchemaAct` → `WidgetSettingAct` |
| `qianji://publicapi/addbill` | `AddBillIntentAct` |
| `qianji://com.mutangtech.qianji/common/addbill`, `/honor/addbill` | `AddBillActivity` |
| `qianji://com.mutangtech.qianji/common/stats`, `/honor/stats` | `StatisticsActivity` |
| `qianji://com.mutangtech.qianji/common/search` | `SearchActivity` |
| `qianji://com.mutangtech.qianji/common/budget` | `BudgetManageAct` |
| `qianji://com.mutangtech.qianji/appwidget/{budget2x2, dailyinfo2x2, full2x2, heatmap2x2, latestxdays4x2, monthbar4x2}` | Each widget configuration page |
| `qjgoto://qianji.app/open_vip` | Membership page (`qjgoto` scheme appears in the code but not in a manifest filter; inferred to be an internal navigation) |

### 6.4 Risk Notes

1. **`WRITE_SECURE_SETTINGS`**: it is a `signature|privileged`-level permission and normally cannot be granted by any means other than `pm grant`. At `da/k.java:82` the app generates `adb shell pm grant <pkg> android.permission.WRITE_SECURE_SETTINGS` and guides the user to copy and execute it (`auto_record_secure_settings_copy` → `auto_record_secure_settings_copied`). Once granted, the app gains the ability to **modify system security settings** (e.g. re-enable its own accessibility service). This is the highest-risk item in the app's permission surface, and the implementation method (guiding ADB privilege escalation) is a sensitive practice with respect to app-store compliance.
2. **`SYSTEM_ALERT_WINDOW` + accessibility**: the combination can form the ability to "read the UI content of any supported app → display it in a floating overlay". `AutoBillFloatingService` uses `WindowManager.LayoutParams(-1, -2, 2038, 134480160, -3)` + `gravity = 80` (bottom), i.e. a `TYPE_APPLICATION_OVERLAY` overlay that is **bottom-aligned, full-screen wide, and self-sizing in height** (`AutoBillFloatingService.java:393-394`).
3. **Accessibility service class placed under the Google namespace**: Qianji's own auto-recording accessibility service implementation is placed under `com.google.android.accessibility.selecttospeak.SelectToSpeakService` (`selecttospeak/SelectToSpeakService.java:3` `extends AccessibilityService`), the same package name as Android's official Select-to-Speak accessibility service. The app explicitly enables it via `new ComponentName(packageName, <fully qualified class name>)` at `da/e.java:42`, indicating that this is the app's own code rather than an imported Google library. The system "Accessibility" list displays `android:label="@string/auto_service_name"` → **"❤️Qianji-Auto Recording"** (`strings.xml:543`), with the description `accessibility_service_description` ("Used to automatically capture payment information from apps such as WeChat and Alipay, and extract bill content."), so **the user-visible name is not disguised as a Google service**; the namespace borrowing is more likely used to circumvent some ROMs' scanning/restrictions on third-party accessibility services. This judgment is inference; the basis is in 7.2.
4. **`AutoRecordGetBillInfoReceiver` is exported with no permission protection**: any application can send the `com.mutangtech.qianji.auto.GET_BILL_INFO` broadcast. Whether the broadcast callback contains bill data **cannot be confirmed by static analysis** (runtime verification is needed).
5. **`file_paths.xml`'s `<root-path path=".">`**: the FileProvider's scope is set to the filesystem root. Although `FileProvider` itself is `exported=false` and requires `grantUriPermissions`, once a URI is granted to an external app via `Intent.FLAG_GRANT_READ_URI_PERMISSION`, the grant scope can theoretically reach any path. Whether it is actually used this way requires dynamic verification.
6. **Cleartext HTTP resources**: `usesCleartextTraffic=true` and the resource CDN is `http://`, so image content (icons, share assets) can be replaced by a man-in-the-middle. The business API uses HTTPS.
7. **AI interface hardcoded keys**: in `wc/h.java`, the `X-Api-Key` and HMAC key are **hardcoded as static literals** (`X-Signature` is computed by `wc.k.hmacSha256HexLower(<32-byte key>, timestamp + json)`), and can be extracted for impersonated calls. **This report does not transcribe the specific key values**; to review them, look directly at `wc/h.java:229`, `wc/h.java:320`.
8. **Large exported Activity surface**: `QianjiAutoHomeActivity`, `AppWidgetClickReceiverAct`, etc. have no intent-filter but are `exported=true`, so they can be launched directly by any app.

---

## 7. Evidence and Limitations

### 7.1 What Was Actually Inspected

**Inputs (read-only)**

| Path | Purpose |
|---|---|
| `/tmp/qianji/apktool_out/apktool.yml` | Version, SDK, doNotCompress list |
| `/tmp/qianji/apktool_out/AndroidManifest.xml` | Permissions, 105 activities, services, receivers, providers, intent-filters |
| `/tmp/qianji/apktool_out/res/values/strings.xml` | 2945 Chinese strings |
| `/tmp/qianji/apktool_out/res/values/arrays.xml` | `auto_record_support_app_list`, etc. |
| `/tmp/qianji/apktool_out/res/xml/*` | `accessibility_service_config.xml`, 18 `app_widget_*_info*.xml`, `static_shortcuts.xml` (4 shortcuts), `file_paths.xml`, `_generated_res_locale_config.xml` |
| `/tmp/qianji/apktool_out/res/layout/*.xml` (849) | Read 20+ layouts related to charts/statistics/settings in depth |
| `/tmp/qianji/apktool_out/lib/{arm64-v8a,armeabi-v7a}/` | 6 .so files |
| `/tmp/qianji/apktool_out/assets/` | `com.tencent.open.config.json`, `mlkit-google-ocr-models/*` |
| `/tmp/qianji/apktool_out/unknown/META-INF/*.version` (54), `unknown/*.properties` | Library versions |
| `/tmp/qianji/apktool_out/unknown/kotlin-tooling-metadata.json` | Kotlin / Gradle / Java versions |
| `/tmp/qianji/jadx.log` | Decompilation completion status and 43 errors |

**Main grep commands (reproducible)**

```bash
# Chart libraries and usage
grep -rln "mikephil" --include=*.java .                      # → 37 files
grep -rn "onDraw(" --include=*.java com/mutangtech/          # → 7 occurrences
grep -rn "showCategoryPieChart\|showMemberPieChart\|showDailyBarChart\|showDateLineChart\|showCategoryStatSheetPieChart\|showMonthData\|showYearData" --include=*.java .
# Chart layouts
grep -l "Chart" apktool_out/res/layout/*.xml                 # → 16 layouts
# Storage
grep -rh 'TABLENAME = "' com/mutangtech/qianji/data/model/*Dao.java com/mutangtech/qianji/savingplan/data/*Dao.java
grep -rho 'xa\.c\.[a-z]\("[a-zA-Z_0-9]*"' --include=*.java com/mutangtech/ | sort -u   # → 36 keys
# Network
grep -rho '"[a-z]*://[a-zA-Z0-9./?=&_%-]*"' --include=*.java com/mutangtech/
grep -rho '"[a-zA-Z0-9.]*qianji[a-zA-Z0-9.]*"' --include=*.java .
# Permissions
grep -o 'android.permission.[A-Z_]*' apktool_out/AndroidManifest.xml | sort -u
```

**Key source files read by sampled class** (all read in full, with line numbers cited)

- Charts: `dh/c.java`(223), `sg/a.java`(726), `sg/h.java`, `rg/f.java`(436), `rg/d.java`, `ie/c.java`(193), `ie/d.java`(222), `wk/a.java`(156), `ch/a.java`, `tc/m.java`(171), `bi/b.java`(120), `vb/e.java`, `ub/g.java`, `tb/e.java`, `tb/f.java`, `com/github/mikephil/charting/charts/{PieChart,Chart}.java`
- Statistics: `SingleStatAct.java`(1476), `StatisticsActivity.java`(72), `StatFullScreenPreviewAct.java`(94), `vg/q.java`(partial), `xg/w.java`, `bh/d.java`(152)
- Calendar: `CalendarHubPage.java`(partial), `QJMonthView.java`(268)
- Auto-recording: `SelectToSpeakService.java`, `AutoBillFloatingService.java`(partial), `AiBillFillMode.java`(340), `wc/h.java`(partial), `OcrShareActivity.java`(partial), `ScreenshotBillActivity.java`
- Data: `se/a.java`, `data/db/dbhelper/w.java`, `hj/d.java`, `xa/c.java`, `xa/d.java`, `mb/d.java`, `kl/n.java`, `BillExportorFactory.java`, `ef/a.java`, `dataimport/home/{b,c}.java`
- Settings: `sj/c.java`(57), `sj/p0.java`(631), `SettingsActivity.java`, `CommonFragActivity.java`, `include_setting_group_*.xml`(8)
- Widgets: `ob/a.java`, `tb/{a,e,f,g}.java`, `ub/{a,b,f,g,i}.java`, `vb/{a,d,e,i,j}.java`

### 7.2 Observation vs Inference

**Explicitly observed facts (directly verifiable)**

1. Package name, version, minSdk 26 / targetSdk 35, `usesCleartextTraffic="true"`, `allowBackup="false"` — all in plain text in `AndroidManifest.xml` and `apktool.yml`.
2. 105 `<activity>`, 8 `<service>`, 20 `<receiver>`, 5 `<provider>` declarations — XML counts.
3. 14 `uses-permission` entries — XML enumeration.
4. Charts are rendered by MPAndroidChart — `com/mutangtech/qianji/statistics/widget/MPFixBarChart.java:3` explicitly writes `extends com.github.mikephil.charting.charts.BarChart`; `PieEntry`/`BarEntry`/`Entry` constructions at `sg/a.java:276` etc.
5. The heatmap and calendar are Canvas custom-drawn — `canvas.drawRoundRect` in `bi/b.java:80-90`, `canvas.drawRoundRect` / `canvas.drawText` in `QJMonthView.java:91,126,157`.
6. The "daily bar chart" widget uses AndroidPlot — `x3/b0.java:596` references attributes such as `t3.d.xy_XYPlot_previewMode`.
7. Database name `qianjiapp`, schema version 128, 23 tables — `se/a.java`, `data/db/dbhelper/w.java`, `TABLENAME` constants.
8. MMKV multi-process mode, 36 business keys — `xa/d.java:8` (`MMKV.v(str, 2)`), grep results.
9. The primary network library is Volley, not OkHttp — `com/android/volley/*` has a complete implementation, while `okhttp3/` has only 1 stub file left.
10. The auto-recording accessibility service is placed under the `com.google.android.accessibility.selecttospeak` package, but is enabled by the app's own `da/e.java:42` with `new ComponentName(packageName, …)`, and the manifest's `android:label` is `@string/auto_service_name` ("❤️Qianji-Auto Recording") — the three corroborate each other that this class is the app's own code, _the name displayed in system settings is Qianji's own brand name_, and borrowing the namespace does not equal user-visible disguise (the judgment about motive is inference).
11. AI interface URL, request body structure, hardcoded `X-Api-Key` and HMAC key — `wc/h.java:197-225`.
12. 16 appwidget receivers, 18 `app_widget_*_info*.xml`, 9 form directories (`budget2x2, core, dailyinfo2x2, full, full2x2, graceperiod, heatmap2x2, latestxdays4x2, monthbar`) — manifest receiver enumeration + `res/xml/` file counts.

**Inferences (based on naming/structure, not dynamically verified)**

1. **MPAndroidChart version is v3.x (very likely 3.1.0)** — based on the coexistence of the `setDrawMarkers`/`setMarker` dual APIs, replaceable `Chart#setRenderer`, and the generic shape of `PieRadarChartBase`. The library does not write version metadata, so **it cannot be determined precisely**.
2. **AndroidPlot version** — completely undeterminable; R8 has inlined the `R.styleable` indices (`t3/d.java` is a set of bare int constants), and even the attribute names have disappeared from `public.xml`.
3. **`vg.q` is the actual Fragment of the "Statistics" screen** — basis: `StatisticsActivity` loads `new vg.q()` into `fragment_container`, and `vg.q.getLayout()` returns `frag_bill_statistics`. The class name is obfuscated, with no direct naming evidence.
4. **`ud.o` is the home Bills tab and `yb.h` is the Assets tab** — basis: `lj/i.createFragment(int)` returns `i10==1 ? new yb.h() : new ud.o()`, and `ud.o` references all the ids of `frag_main_bill`. The direction is clear, but "which is Tab 0" is determined by `isAssetOpened()`, so the specific order depends on runtime configuration.
5. **The "purpose" attribution of each permission** — the permission declarations are hard facts, but "which feature actually triggers the permission" is mostly reverse-inferred from code call sites. For example, `ACCESS_WIFI_STATE` has no direct call visible in the business code; attributing it to "network type determination" is a conventional inference.
6. **The ownership of `android.permission.DUMP`** — it has been confirmed to be the `android:permission` protection value of `androidx.profileinstaller.ProfileInstallReceiver` (`AndroidManifest.xml:496`), **not** a `uses-permission`, and it does not mean the app itself holds this permission. It is AndroidX library behavior, unrelated to Qianji's business.
7. **The specific implementation class of Google Play Billing** — the `com.android.vending.BILLING` permission is declared and the UI has a `charge_by_play` option, but there is no `com.android.billingclient.**` in the source tree. It may have been pruned by R8 into short packages, or it may be in the 43 classes that failed to decompile. **Could not be determined.**

### 7.3 Limitations

1. **Resource name obfuscation**: `res/layout/*.xml` filenames are readable, but **all specific entries in `res/drawable` and `res/mipmap` have been merged into short names** (`a.png`, `b.xml`, etc.), so icon semantics cannot be reverse-inferred from resource names; the screen naming in this report therefore relies mainly on `strings.xml` text + Activity class names + `android:id`, rather than icons.
2. **Method/field name obfuscation**: all business methods are renamed to `a()`/`b()`/`X()`/`Y()` etc., and fields are `f33653a1`-style. **Semantics cannot be judged from method names**; the "key controls/interactions" in this report all come from layout ids and string resources, not from method-name guessing.
3. **43 classes failed to decompile** (0.42% of 10198). All classes involved in this report were produced successfully, but it **cannot be ruled out** that some features (especially Play Billing and some third-party callbacks) reside in the failed classes.
4. **Short-package attribution not fully expanded**: of the 674 top-level short packages, this report only went deep into about 40 directly related to charts/statistics/settings/storage/network (`sg, dh, rg, vg, xg, tc, bh, tg, ie, wk, ch, bi, tb, ub, vb, pb, rb, sb, x3, t3, u3, m5, l5, q5, u5, v5, zg, hi, hj, se, xa, mb, kl, wc, id, ef, da, lh, sj, ud, yb, lj`). The remaining short packages (about 630) mostly belong to third-party libraries (AndroidX, ML Kit, Glide, POI, etc.) or business modules not covered by this report.
5. **The "complete inventory" of UI screens is a conservative lower bound**: of the 105 activities, the tables in this report cover about 70; the remaining about 35 are widget ConfigureActivity (12), third-party SDK Activities (9), and a small number of unexpanded business Activities. **No "entire feature domain" is missing, but individual secondary pages may not be listed row by row**.
6. **No dynamic verification was performed**: all descriptions of "what happens after a click", "how data flows", and "whether a notification actually pops up" come from the static structure of the code and **do not represent actual runtime behavior**. In particular:
   - The actual visual effect of the heatmap/calendar (whether the color bands are as the code indicates);
   - The axis ranges and label density of charts under real data (whether something like `xAxis.T(15)` causes overlap);
   - The actual recognition success rate of the accessibility service for third-party apps;
   - The online availability and response structure of the AI matching interface.
7. **Signature not verified**: `apksigner verify` / `keytool` were not run, so **the certificate fingerprint, whether it is v1/v2/v3 signed, and whether it is consistent with the official build all could not be determined**.
8. **No full semantic mapping of strings**: `strings.xml` has 2945 entries, and this report only cites about 300 related to screens/charts/permissions/auto-recording. Marketing copy, error codes, changelogs, etc. are not included.
9. **`pkg_evidence.json` is used only for cross-checking**: `/tmp/qianji/pkg_evidence.json` (240 KB) is the output of REA `inspect_android_package`; this report's inventory conclusions are based on its consistency with the apktool decoding results; `/tmp/qianji/components.json` is a single `invalid_request` error record (`view.kind` expected `android`), and **has been ignored as required**.

---

*End of report. All line numbers are based on files under `/tmp/qianji/jadx_out/sources/`; resource paths are based on `/tmp/qianji/apktool_out/`.*
