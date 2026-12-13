# Qianji 4.5.6: Full Reachability Scan Results

> Goal: stop guessing features from class names, and instead mechanically enumerate all components, settings, endpoints, and switches in the APK, then diff them against the three existing documents.
> Method: `/tmp/qj4/scan2.py` — parses all 15,123 `.java` files, resolves each inheritance chain up to the Android root class (obfuscation chains like `th.b`→`oj.a`→`Activity`), then counts references using an inverted index.
> Conclusion: **The UI layer is exhausted (0 dead screens, 0 hidden screens); the feature layer adds 4 capabilities not mentioned at all before; 3 categories still cannot be settled by static analysis, listed at the end.**

---

## 1. Mechanical inventory (verifiable)

### 1.1 Components

| Type | manifest | Resolved in code | Difference |
|---|---|---|---|
| Activity | 105 (94 own) | **96 concrete classes** (including 2 abstract base classes `appwidget.a`, `crop.h`) | In manifest but unreferenced in code: 14 |
| Fragment | Not in manifest | 12 | 0 |
| Dialog | Not in manifest | 3 (`AssetTypeSheet`, `book.submit.a/b`) | 0 |
| Service | 8 (3 own) | 1 `AccessibilityService` (the rest inherit obfuscated base classes) | 0 |
| Receiver | 20 | 18 | 0 |
| Custom View | — | 10 | 0 |

**The 14 that are "in the manifest but unreferenced in code" all turned out to be normal after checking each one:**

| Component | Why there is no code reference |
|---|---|
| 12 `AppWidget*ConfigureActivity` | Launched by the system via `ACTION_APPWIDGET_CONFIGURE`, not through `startActivity` |
| `AndroidAppLinkActivity` | Launched by intent filters such as `https://qianjiapp.com/open` |
| `AppSchemaAct` | Launched by `qianji://publicapi/entry` |

The other 5 (`QuickSettingsServiceCommon`, `AutoRecordGetBillInfoReceiver`, `AutoRecordToggleReceiver`, 2 `GracePeriod*Provider`) work the same way: launched by system binding / external broadcasts / the home-screen host.

**Conclusion: there is no dead code "with a screen that nobody can enter", and no hidden page "with a screen in code but not in the manifest".**

### 1.2 Screens (96 concrete Activities, all mapped to layouts)

Grouped by domain; the number of lines of code (a measure of complexity) is in parentheses:

| Domain | Screens |
|---|---|
| Main framework (2) | `MainActivity`(517), `ud.o`/bills page(986), `yb.h`/assets page |
| Bookkeeping (6) | `AddBillActivity`(2465), `AddBillIntentAct`(802), `SearchActivity`(1477), `BillBatchModify`(750), `BillBatchDelete`(564), `ScreenshotBillActivity`(195) |
| Bill images (3) | `BillImageGalleryActivity`(1006), `BillImagePreviewActivity`(1194), `CropImageActivity`(571) |
| Statistics (4) | `StatisticsActivity`(72), `SingleStatAct`(1476), `StatFullScreenPreviewAct`(94), `CalendarHubPage`(861) |
| Assets (9) | `AssetDetailAct`, `SubmitAssetActivity`, `AssetSortPage`, `AssetGroupManageAct`(738), `AssetGroupSortPage`, `AssetLineAct`(587), `AssetTrendAct`(529), `BalanceSheetDetailAct`, `AssetDiffAct`(465) |
| Debt (2) | `LoanPayAct`(808), `AssetRecordGuideAct` |
| Budget (1) | `BudgetManageAct`(1348) |
| Saving plans (6) | `SavingPlanHomePage`, `SavingPlanDetailAct`, `SavingPlanDepositAct`(756), `SavingPlanSortPage`, 3 `Submit*SavingPlan` |
| Recurring/installments (2) | `RepeatHomeAct`, `RepeatTaskSubmitAct`(1740) |
| Reimbursement (1) | `BaoxiaoManageAct`(1451) |
| Books (5) | `BookManageAct`(786), `BookSubmitAct`(963), `BookDetailAct`, `BookDeleteAct`, `JoinBookAct` |
| Categories/tags (4) | `CategoryManageActivity`, `SubmitCateAct`, `TagsManageAct`, category sorting (`lh.r`/`lh.k0` are settings subpages) |
| Currencies/themes (2) | `CurrencyManageAct`, `ThemesActivity` |
| Card backup (2) | `CardManageAct`(685), `CardSubmitActivity`(441) |
| Import/export (1) | `ImportHomeAct`(316) (export has no standalone Activity; it is the settings subpage `ve.z`) |
| Auto record (5) | `QianjiAutoHomeActivity`(1411), `AutoRecordSettingsActivity`(475), `OcrAutoRecordSettingsActivity`(230), `OcrShareActivity`(1011), `AutoBillLogList`/`Detail` |
| Widgets (3) | `WidgetSettingAct`(217), `AppWidgetClickReceiverAct`, 12 Configure |
| Account (9) | `LoginActivity`(1035), `RegisterActivity`, `FindPasswordActivity`, `BindPhoneOrEmailAct`, `EditUserProfileActivity`(695), `CancelAccountAct`, `LoginRecordAct`, `CrackNoticeActivity`, `WXEntryActivity` |
| Membership (2) | `VipInfoActivity`(619), `UserAddressAct` |
| Feedback (3) | `FeedbackListActivity`(195), `FeedbackSubmitActivity`(964), `FeedbackDetailActivity`(1181) |
| Security (2) | `PermitActivity`, `SetPermitActivity` |
| General (5) | `SettingsActivity`/`CommonFragActivity`, `WebViewActivity`, `VideoPlayerActivity`, `ImagePreviewActivity`, `GuideHomeActivity` |
| Deep links (2) | `AndroidAppLinkActivity`, `AppSchemaAct` |

### 1.3 Server endpoints: 86 across 15 modules

| Module | Count | Endpoints |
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

> These 86 are **all the business requests sent by the client**. Add three types that do not go through `path()`: AI matching (`emmav2/a11y2billv2`), version introduction (`clientweb/versionintro`), and the asset CDN (`res.qianjiapp.com`).

### 1.4 Feature switches: 29 (centrally managed in `ue/c`)

| Switch key | Default | Effect |
|---|---|---|
| `asseton` | On after login | Master switch for the assets module |
| `asseton2` | — | Secondary assets-module switch (legacy migration) |
| `assetrecord` | — | Balance sheet / asset curve module |
| `baoxiaoon` | 1 | Reimbursement feature |
| `debtloanon` | — | Debt/lending |
| `billimageon` | — | Bill images |
| `billtimeon` | — | Show time on the bookkeeping page |
| `billremarkfirst` | 0 | Note takes precedence over category |
| `billshowicon` | 0 | Show category icons in lists |
| `billfullcategory` | 0 | Show full category path in lists |
| `billflag` | 1 | Bill flag |
| `tagon` | — | Tags feature |
| `couponon` | 0 | Coupons |
| `graceperiod` | — | Credit-card interest-free period |
| `mainbank` | — | Show bank cards on the home page |
| `mcurrency` | 0 | Multi-currency |
| `basecur` | — | Base currency |
| `apiconfu_basecur` / `apiconfu_headerimg` | — | Server-provided currency/avatar config |
| `weekstart` | "mon" | Week start day (mon/sun/sat) |
| `thousands` | — | Thousands separator |
| `showrmb` | — | Currency symbol prefix on amounts |
| `vibratoron` | — | Vibration |
| `quickopen` | — | Quick record |
| `stat_show_mom` / `show_stat_sequential` | — | Show period-over-period change in statistics |
| `assetmoneylock` | 0 | Asset amount hide lock |
| `keyboard_wrap` | — | Line break on the bookkeeping keyboard |
| `expand_sub_cate` | — | Expand second-level categories |
| `last_login_id` | — | Last logged-in account |

### 1.5 Menu actions: 44 menu files

Covered asset details (statistics/edit/installments/more), books (create/hide/multi-book guide), budget (usage guide/copy), calendar (week start day), cards (show bank on home page), installments (settings/bind bill/unbind/delete/prepay), saving plans (deposit/edit/delete/guide), reimbursement (choose book), feedback (sort/copy ID), WebView (open in system browser), etc. **No new feature surface was missed**; this only fills in the entries for existing features.

---

## 2. New findings this round (not mentioned at all in the previous three documents)

### 2.1 There are 12 bill types, not 3

Constants in `data/model/Bill.java`:

| Value | Constant | Meaning | Requires category |
|---|---|---|---|
| 0 | `SPEND` | Spend | Yes |
| 1 | `INCOME` | Income | Yes |
| 2 | `TRANSFER` | Transfer (outgoing) | No |
| 3 | `CREDIT_HUANKUAN` | Credit-card repayment | No |
| 4 | — | Debt collection (`zhaiwu_shoukuan`) | No |
| 5 | `BAOXIAO` | Reimbursement sub-bill | Yes |
| 6 | `ZHAIWU_DEBT` | Borrowing (I owe others) | No |
| 7 | — | Lending (others owe me, `isZhaiwuLoan`) | No |
| 9 | — | Debt repayment (`zhaiwu_huankuan`) | No |
| 10 | — | Debt interest (expense, `zhaiwu_lixi_spend`) | No |
| 11 | — | Debt interest (income, `zhaiwu_lixi_income`) | No |
| 20 | `REFUND` | Refund | Yes |
| 21 | `ED_BAOXIAO` | Quota reimbursement | Yes |
| 22 | `PACK_BAOXIAO` | Reimbursement package | — |

(For the type-to-text mapping see `data/model/Bill.java:1810-1845`; `isZhaiwuType()` covers 4/6/7/9/10/11, `isBillType()` only 0/1/5, and `isAllTransfer()` is 2/3.) **The original document only gave the rough classification "spend/income/transfer + reimbursement/refund" and missed 6 debt subtypes.**

### 2.2 There are 6 bill sources (platform)

| Value | Constant | Meaning |
|---|---|---|
| 0 | `BILL_PLATFORM_BY_HAND` | Manual |
| 1 | `BILL_PLATFORM_REPEAT_TASK_OLD` | Legacy recurring task |
| 2 | `BILL_PLATFORM_IMPORT` | Import |
| 120 | `BILL_PLATFORM_REPEAT_TASK` | Recurring task |
| 121 | `BILL_PLATFORM_INSTALLMENT` | Installment |
| 122 | `BILL_PLATFORM_AUTO` | Auto record |

This is the provenance field for "where this bill came from", used in statistics and filtering. The original document only mentioned sources in the auto-record section and did not list them all.

### 2.3 Sync is a bidirectional incremental protocol, not a simple push

Besides `bill.syncall` + `saveSyncedResult`, there is also:
- When a `billid` conflicts, the server returns `conf_ids`, and the client **regenerates a local ID** (`bb.h.f()`) before resending;
- The pull result `BillSyncResult` contains four categories: `new_ids / update_ids / conf_ids / del_ids`;
- The lab has `sync_reset` (three-state), which can force a rebuild of the sync state.

The original document covered push + pull and conflict handling, but missed the "reset sync" user-operable entry.

### 2.4 Security module: password protection + biometrics + asset amount lock + timeout re-lock

- `PermitActivity`: the unlock screen when entering the App (numeric keypad / biometrics).
- `SetPermitActivity`: set/change the password.
- `permit_timeout_desc` ("How long after the App goes to the background before it re-locks?"): **configurable timeout re-lock**, not mentioned in the original document.
- `assetmoneylock`: the **independent amount hide lock** on the assets page (`ue.c.isAssetMoneyLocked()`, toggled at `yb/h.java:344`), a separate switch from the App password lock.
The original document only covered "password lock/biometrics" and missed the timeout re-lock and the independent asset amount lock.

---

## 3. What static analysis cannot settle (not an omission, but a limit of the method)

| # | Item | Why it cannot be settled | What is needed |
|---|---|---|---|
| 1 | ~~43 classes that failed to decompile~~ **Closed** | Smali was read item by item to fill in; for the conclusion see `qianji-4.5.6-smali-recovery.md` | — |
| 2 | ~~Google Play billing implementation~~ **Closed** | `com/android/billingclient` has **0 hits** across all 35,480 smali files, and `charge_by_play` exists only in text resources | Confirmed this version does not integrate Play billing |
| 3 | Server-side decision logic | The AI matching threshold, the server-side validation of membership benefits, and the `upgradev2` migration rules all live on the server | Packet capture + runtime |
| 4 | Runtime behavior | First-launch onboarding, upgrade migration, error paths | Real device/emulator |
| 5 | ~~Composed semantics of 18 Filters~~ **Closed** | `smali-recovery.md` §3.3 reconstructed the full filter order of `n.search` (8 SQL steps + 5 in-memory steps + three keyword match points) | — |

---

## 4. Coverage conclusions of the three documents

| Dimension | Coverage | Notes |
|---|---|---|
| Screens (Activity) | **96/96** | All mapped to layouts, with complexity and entry points |
| Fragment / Dialog | 12/12, 3/3 | Listed |
| Server endpoints | **86/86** | Fully listed by module |
| Feature switches | **29/29** | All of `ue/c` |
| Menu actions | 44 menu files | Categorized |
| Bill types | **12/12** | Filled in this round |
| Chart points | 15/15 + 3 title chains | Filled in the previous round |
| Settings subpages | 28/28 | Verified in the previous round |
| Deep links | 16/16 | Previous round |
| 43 failed classes | **Not covered** | Limit of the method |

In other words: **"What features exist, which screen each feature corresponds to, which endpoint it uses, and which switch controls it" is now exhaustive; "the specific runtime behavior of each feature" is still limited by static analysis.**
