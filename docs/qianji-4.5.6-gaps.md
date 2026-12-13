# Qianji 4.5.6: Coverage Check and Known Gaps

> This is a **self-check** answering the question "has every feature been fully investigated?" Method: take the APK's mechanical inventory (manifest components, settings-page mapping table, strings, deep links) and diff it against the two documents I wrote, verifying item by item.
> The conclusion up front: **no, it hasn't.** The UI and charts are close to exhausted, but there are clear gaps in feature semantics and in functionality inside the code; they are listed below in three categories: "checked, added, still missing."
> The accompanying corrections (2.1–2.5) have already been written in place into `qianji-apk-4.5.6.md` and `qianji-4.5.6-implementation.md`; this document is only a record.

## 1. Mechanical Coverage

| Checklist | Total | Named in docs | Nature of the difference |
|---|---|---|---|
| `<activity>` | 105 | 98 | 6 Honor widget configuration variants, 1 Google library page; no business UI omitted |
| `<service>` | 8 | 6 | 2 third-party libraries (datatransport, MLKit discovery); no own services omitted |
| `<receiver>` | 20 | 13 | 6 Honor widget receivers + 1 library; no own receivers omitted |
| `<provider>` | 5 | 5 | 0 |
| Settings second-level page mapping (`sj/c`) | 28 | 28 | 0 |
| Static shortcuts | 4 | 4 | 0 (record expense / record income / statistics / search) |
| Deep link paths | 16 | 16 | 0 |
| Chart positions | 15 | 15 | 0 (but one **title mode** was missed; see 2.1) |

In other words: **the layer of "which UIs/components exist" is complete; the gaps are in "what semantics each feature has" and "what exists in the code that never grew into a UI."**

## 2. Errors and Omissions Fixed in This Round of Checking

### 2.1 Statistics charts have three title modes, not two

`sg.h.n()` dispatches on `DateFilter` (`sg/h.java:406-465`):

| Condition | Title resource | Text | Drawing |
|---|---|---|---|
| `dateFilter.isYearFilter()` | `chart_view_title_year` | **Monthly comparison** | `q()` → `rg.f`, 12-month bars/lines |
| `gVar.hasYearStatistics()` | `chart_view_title_annual` | **Annual income & expense statistics** | `j()` → `rg.b`, **cross-year** bars/lines |
| Month filter or none of the above | `chart_view_title_month` | **Daily statistics** | `o()` → `sg.a` / `dh.c` |

My original document only described three data views, "day/month/year," and **treated "multi-year comparison" as part of "annual comparison"**; in reality they are two independent drawing pipelines (`rg.b` and `rg.f`) with different titles. This has been corrected in section 3.

### 2.2 "Card management" is card backup, not a credit-card feature

- The label is `title_card_manage = 卡片备份` ("Card backup") (`strings.xml`).
- The fields of the `data/model/Card` entity are `bank / bankIcon / cardNo / holder / images / remark`, i.e. a **backup of card numbers, cardholders, and photos for bank cards/brokerage accounts**.
- There is dedicated security-constraint copy: "You cannot add photos to credit cards"—`card_images_cannot_message` explicitly states that a credit card only needs the card number/expiry/CVC to pay, so storing photos is prohibited.
- The entry point is in the Settings "Plugins" group (`include_setting_group_plugins`) and is unrelated to the bookkeeping account system.

The original document only wrote "card management `CardManageAct`" without explaining that it is an **offline card-wallet backup**, which can easily be misread as credit-card statement management. This has been added in section 3.

### 2.3 The year card is an interactive page, not an entry button

The `year_card_title` page driven by `xj/i` has 4 tabs: `year_card_tab_data / _save / _share / _theme`, plus `year_card_avatar`, `year_card_data_rv`, `year_card_subtitle` ("I've been using Qianji for N days since X"), and `year_card_widget`.
That is: **the annual report supports theme switching, saving images, sharing, and avatar changing.** The original document only mentioned the entry point in a single "year card" line.

### 2.4 The lab is not just "This Week's Summary"

`sj/x` actually contains: sync reset (`sync_reset` with three states: idle/loading/finished), region switching (China/overseas, `location_china/overseas`), unsynced list, error logs, crash logs, user logs, image upload logs, debug auto-bookkeeping API, the "new image upload" toggle, and the upgrade reminder toggle.
The original document said "includes toggles such as `weekly_chart_view_*` and `stat_sequential_switch_title`," **missing the two features with real impact: sync reset and region switching**.

### 2.5 The two subsidiary modules of the balance sheet

`listitem_asset_record_entry` (the balance-sheet entry card: debt ratio, number of asset/liability items) and `listitem_asset_snapshot` (the historical-month snapshot row, marked "real-time" by `balance_sheet_realtime`) are **two independent cards inside the asset page**. The original document only mentioned the detail page under "balance sheet" and did not mention these two entry cards or their "derive historical months from statements" rule (`balance_sheet_realtime_ms1-ms3`).

## 3. Where the Corrected Content Landed

| Item | Where it landed |
|---|---|
| 2.1 Three statistics title pipelines | `qianji-4.5.6-implementation.md` §3.3; the L3/B6 notes in §4.2/4.3 of the main report |
| 2.2 Positioning of card backup | The "card management" item in §2.6 of the main report + the settings table in §3.6; §2.9 of the supplementary document (with wireframe) |
| 2.3 The 4 tabs of the annual report | §2.6 of the main report; §2.10 of the supplementary document (with wireframe) |
| 2.4 Actual items in the lab | The experimental features item in §2.6 of the main report |
| 2.5 The two subsidiary cards on the asset page | §2.11 of the supplementary document (with wireframe and the "derive historical months from statements" rule) |

## 4. Gaps That Still Remain (Honest List)

| # | Gap | Why it wasn't covered | Impact |
|---|---|---|---|
| 1 | **Functionality inside the code that never grew into a standalone UI** | I used manifest components + settings mappings + strings as clues; features reachable only through code paths (e.g. a certain callback or Presenter branch) were not made into separate entries | 1–3 small features may be entirely unmentioned |
| 2 | **Business logic inside obfuscated short packages** | Of the 674 short packages, I only read those strongly related to charts/bookkeeping/auto-bookkeeping (`sg/dh/rg/ie/tc/ub/vb/x3/ca/t9/i9/r9`); the rest were sampled as needed | Some auxiliary features (share styles, import template details) may be incomplete |
| 3 | ~~43 classes failed to decompile~~ **Closed** | See `qianji-4.5.6-smali-recovery.md`: 43 = 43 coroutine shells `invokeSuspend`; the real logic is in nested classes and has been decompiled; 23 business methods have been recovered from smali | No functionality lost |
| 4 | **Server-side behavior** | Static analysis only; the API investigation only reached the URL/parameter level | The actual decision logic of "AI matching" and the server-side validation of membership benefits cannot be determined |
| 5 | **Runtime state** | Not run on a device | The first-launch onboarding flow, upgrade migration, and exception paths were not observed |
| 6 | ~~Combined semantics of grouping/filtering~~ **Closed** | See §3.3 of `qianji-4.5.6-smali-recovery.md`: the 8-step SQL phase + 5-step in-memory phase order of `dbhelper.n.search` has been recovered | — |

## 5. If We Want to Be "Exhaustive"

I suggest filling the gaps in this order, with each step verifiable:

1. **Code reachability scan**: for every Activity/Fragment/Presenter under `com.mutangtech.qianji.**`, trace back "who starts it / who constructs it" to find dead code with **no entry point at all** and hidden pages whose **entry point is not in the manifest**.
2. **Full string mapping**: group the 2,945 Chinese strings by prefix (`auto_`, `budget_`, `book_`…), annotate each with "corresponding UI / whether covered," and produce a coverage percentage rather than an estimate.
3. **Short-package sampling protocol**: sort the 674 short packages by "number of references from business classes," read the top 50, and confirm that no whole block of business logic is hidden there.
4. **Follow-up reading of the 43 failed classes**: read them directly via `apktool`'s smali or `baksmali` to confirm whether they contain key logic such as settlement/encryption.
5. **On-device walkthrough**: install on an emulator, take a screenshot of and click through each page according to the UI checklist produced above, replacing all static inferences.

Would you like me to start with step 1? That step is the most likely to directly expose "features that haven't been fully investigated."
