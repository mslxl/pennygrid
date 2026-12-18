# Qianji Android 4.7.0b4 (1288) 分类 / 银行 / 货币数据与图标逆向报告

> 目标 APK：`qianji_470b4_1288_beta.apk`（beta 渠道，`versionName=4.7.0b4` / `versionCode=1288`；SHA-256 `2f957038d38dadcdcc6601d2b983ff092405a9be4ea61d49c4fe44324dd08542`，36,004,977 字节）
> 证据来源：REA 7.1.0 对 APK 的 artifact inventory / selected extraction / APK signature 证据（`/tmp/qianji-4.7.0/inspect-artifact.json`、`rea-extract.json`、`apk-signature.json`）；REA 选定提取件 `/tmp/qianji-4.7.0/rea-extracted/`（`AndroidManifest.xml`、`resources.arsc`、`classes*.dex`，哈希已与 REA inventory 核对一致）；本机 `jadx-headless-mcp-0.7.1-all.jar` 内置 JADX API 反编译源码 `/tmp/qianji-4.7.0/jadx_out/sources/`；自写 Python AXML/ARSC 解析产物 `/tmp/qianji-4.7.0/arsc_dump.json`；第 9 节签名逆向对象为 APK 内 `lib/arm64-v8a/libfabricsuffer.so`（13,560 字节，objdump 反汇编产物 `/tmp/qianji-4.7.0/fabric.asm`），在线响应与图标证据为 `docs/qianji-4.7.0-data/live/` 及 `docs/qianji-4.7.0-data/*/manifest.json`。
> 方法：第 1–8 节为**纯静态分析**：反编译资源表、二进制 XML、DEX 字符串与 JADX 反编译源码；**未执行 APK**。第 9 节为**只读在线接口调用**：复刻 APK 内 `libfabricsuffer.so` / `ta/a.java` / `ab/i.java` 的请求签名后，调用 APK 自身指向的官方接口（`https://api.qianjiapp.com/`）获取数据与图标（未登录、未修改任何服务端数据；原始响应与图标已落盘）。所有推断均明确标注为“推断（Inference）”。
> 配套机器可读数据：`docs/qianji-4.7.0-data/categories.json`、`docs/qianji-4.7.0-data/banks.json`、`docs/qianji-4.7.0-data/currencies.json`（均含 `live_api` 字段），`docs/qianji-4.7.0-data/live/` 下的原始接口响应，以及 `docs/qianji-4.7.0-data/{banks,currencies,categories,banks/icons,coins/icons,category-icons}/` 下的图标与 `manifest.json`。
> 核心结论（先给结论）：**该 APK 不包含内置的一级/二级分类树、银行列表、货币列表，也没有按银行/货币区分的内置图标图片**。这三类数据均由服务端接口下发并缓存在本地 SQLite（`category`、`banks`、`currency7` 表），图标字段为 URL，由 Glide 在运行时加载；APK 内只存在 schema、API/加载代码、分类颜色与演示文案、特殊账单类型图标 URL、货币代码→符号表（143 个代码）、`assets/brokers`（133 个券商名称）、银行别名匹配表，以及少量通用占位/UI 图标（已导出为 SVG/PNG）。
> **在线补充结果（第 9 节）**：复刻 `libfabricsuffer.so` 的请求签名后取得真实数据——默认一级分类 **28 条**（22 支出 / 6 收入；匿名默认数据无二级分类，`level=2` 为用户自建）、分类图标目录 **585 项**（28 组）、`asset/banklist` **911 条**（632 条银行/金融机构 + 279 条 `type="coin"` 的“选择货币”条目），并下载 **606 个银行图标 + 279 个货币图标**（另含 27 个默认分类图标）；法币列表 `currency/listv2` 需登录账号，匿名请求返回错误（`ec=9002`）。

---

## 1. APK 身份与证据

### 1.1 APK 身份（Observed）

| 项目 | 值 | 证据 |
|---|---|---|
| 文件名 / SHA-256 / 大小 | `qianji_470b4_1288_beta.apk` / `2f957038d38dadcdcc6601d2b983ff092405a9be4ea61d49c4fe44324dd08542` / 36,004,977 bytes | REA `inspect-artifact`、`inspect-apk-signature`（`artifact.sha256/bytes`） |
| 包名 | `com.mutangtech.qianji` | `AndroidManifest.xml` `<manifest package>`；`/tmp/qianji-4.7.0/rea-extracted/AndroidManifest.xml` |
| versionName / versionCode | `4.7.0b4` / `1288` | `AndroidManifest.xml` `<manifest android:versionName android:versionCode>` |
| minSdk / targetSdk / compileSdk | 26 / 35 / 35 | `AndroidManifest.xml` `<uses-sdk>`、`<manifest android:compileSdkVersion>` |
| 渠道 meta-data | `APP_MARKET_NAME = beta` | `AndroidManifest.xml` `<meta-data android:name="APP_MARKET_NAME" android:value="beta">` |
| Application 类 | `com.mutangtech.qianji.app.CoreApp` | `AndroidManifest.xml` `<application android:name>` |
| 声明 locale | `zh-CN, en, es, in, ja, ms, zh-HK, zh-TW, fr, hi, ko, zh`（共 12 个） | `res/xml/_generated_res_locale_config.xml`（资源路径 `res/Ed.xml`，`<locale android:name=...>`） |
| 签名 | v1 + v2 存在，v3 不存在；证书 Subject/Issuer `CN=MuTangTech`，证书 SHA-256 `484a70216633b6e9b9fc27f4acbc7bb6f44b475032da5e69fe08ad2c6dba2317`，有效期 2017-11-03 → 2042-10-28 | REA `inspect-apk-signature`（`ev_39860ed96b3f0a23096b6e7834ea8f88c87be8603f8841a27ca36b5725ad0678`，`/tmp/qianji-4.7.0/apk-signature.json`） |
| 明文流量 | `android:usesCleartextTraffic=true` | `AndroidManifest.xml` `<application>`；与 `res.qianjiapp.com`/`res3.qianjiapp.com` 的 `http://` 图标 URL 一致（见 3.7/5.4） |

### 1.2 REA 证据记录

| 操作 | 结果 / 关键数据 | Evidence ID / 保存路径 |
|---|---|---|
| `rea inspect-artifact <apk> --detail summary --evidence_output /tmp/qianji-4.7.0/inspect-artifact.json` | APK inventory 完整；`node_count=4033`、`occurrence_count=4731`、`edge_count=4730`、`integrity_contradictions=0`、`source_complete=true`；coverage `complete-within-view`（examined 13494 / total 13494）；3 条 limitations（含 ZIP 大小写折叠冲突告警）；1 条 unknown（不建立运行时行为） | summary `ev_dfbd98a020dd2c59e59de830437c38d4db584fbd4a786d008f38bcb6829b9f6e`；parent `ev_eb9cacc9c391148e06883bd6bcc4e538cce12b674417494bda31b54183e55edc`；inventory `ev_47c35bcc91ce39ffa0fbddd622177151a2485ec5814dcb38ad68820c3e5a0c03`；bundle `/tmp/qianji-4.7.0/inspect-artifact.json`（11,070,369 bytes） |
| `rea extract-artifact <apk> --output-root /tmp/qianji-4.7.0/apk-extracted ...` | **失败**：macOS 大小写不敏感文件系统无法同时存放 `res/-d.xml` 与 `res/-D.xml`（`artifact_operation_failed` / `Destination filesystem cannot store both res/-d.xml and res/-D.xml; inventory retains both logical names.`）；未写入目标目录 | 错误输出 `/tmp/qianji-4.7.0/extract-artifact.out`；limitation 同 inventory 第 2 条 |
| `rea extract-artifact <apk> --occurrence-id ... --output-root /tmp/qianji-4.7.0/rea-extracted`（选定 7 个核心文件） | 成功：`selected_occurrences=7`、`created=7`、`bytes_written=31932236`、`integrity_contradictions=0`；提取 `AndroidManifest.xml`、`resources.arsc`、`classes.dex`…`classes5.dex`；7 个文件 SHA-256 逐项与 inventory `sha256` 一致 | summary `ev_01124cf6b66f687bd5ce5daaa0bb4cb8b97ae0a97e9624835a65bba0b4cb86ef`；parent `ev_3509a00b1905ed935d95d35bc487db5fdbc619adf8335511e7ecb4a7c7539902`；bundle `/tmp/qianji-4.7.0/rea-extract.json` |
| `rea inspect-apk-signature <apk> --evidence_output /tmp/qianji-4.7.0/apk-signature.json` | v1/v2 present，v3/v3.1 absent；证书 `CN=MuTangTech`；v2 digest `sha256` 声明值匹配 APK（`matches_apk=true`） | `ev_39860ed96b3f0a23096b6e7834ea8f88c87be8603f8841a27ca36b5725ad0678`；bundle `/tmp/qianji-4.7.0/apk-signature.json` |
| `rea inspect-android-package` / `rea decode-android-resources` | **不可用**（未安装/配置）：JADX provider 要求 `jadx-headless-mcp` 0.8.0，本机仅有 0.7.1 JAR（`Expected engine 0.8.0; JAR reported 0.7.1`）；apktool launcher 不在 PATH（`The selected apktool launcher was not found: apktool`） | `/tmp/qianji-4.7.0/inspect-package.out`、`decode-resources.json`（错误为 `capability_unavailable`） |
| 后续只读分析（未安装新软件） | 用本机已有 `jadx-headless-mcp-0.7.1-all.jar` 内的 `jadx.api.JadxDecompiler` API 写小型 Java 驱动反编译 5 个 DEX，得 15,265 个 `.java`（`errors=51`、`warns=183`）；自写 `tools/axml_arsc.py` 解析二进制 `AndroidManifest.xml` 与 `resources.arsc`；用 `rea-extracted/` 的哈希一致文件核对 | `/tmp/qianji-4.7.0/jadx_out/sources/`、`/tmp/qianji-4.7.0/jadx_decompile.log`、`/tmp/qianji-4.7.0/tools/axml_arsc.py`、`/tmp/qianji-4.7.0/arsc_dump.json` |

**资源路径混淆观察（Observed）**：本版 `res/` 文件名被缩短（如 `ic_currency_24` 位于 `res/yD.xml`，`placeholder_rect_image` 位于 `res/wP.xml`），与 4.5.6 报告所述“布局/资源文件名可读”不同；但 `resources.arsc` 的 key string pool 中**资源条目名仍保留**（如 `ic_currency_24`、`placeholder_rect_image`、`cate_color_spend_1`），且与反编译 `R.java` 中的 `public static final int` 资源 ID 一一对应（例：`R.drawable.ic_currency_24 = 0x7f0801ff`，ARSC 同名条目解析 ID 亦为 `0x7f0801ff`）。

---

## 2. 数据来源总览

| 数据 | APK 内是否内置完整数据 | 权威来源（APK 观察到的机制） | 本地落库/缓存 | 图标机制 | 本报告导出的实际数据 |
|---|---|---|---|---|---|
| 一级/二级分类 | **否（0 条）** | 服务端 `https://api.qianjiapp.com/category/listv2`（`Category` 含 `sublist` 嵌套）；解析器 `network/api/category/c.java` | SQLite `category` 表（`CategoryDao`，`CategoryDao.java:45-48`）；页面先读 DB，空/超时再刷新 API（`CateInitPresenterImpl.java:133-159`） | `Category.icon` 为 URL（`http://res3.qianjiapp.com/{id}.png` 等）；空则显示名称首字符文本；自定义图标路径含 `cateupload/`；图标候选列表来自 `category/iconlist`，缓存文件 `cate_icons` | 0 条分类树；`categories.json` 保存完整 schema、API/加载链、6 个预算演示分类、2 个账单展示演示分类、1 个字号预览样例、7 个特殊账单类型图标 URL、26+13 个分类颜色、5 个分类 UI drawable |
| 银行 | **否（0 条）** | 服务端 `https://api.qianjiapp.com/asset/banklist`，解析 `ArrayList<Bank>`（`network/api/asset/l.java`） | SQLite `banks` 表（无主键，`BankDao.java:27-30`）；列表页先读 DB，空或 24h 超时再刷新 API（`oi/f.java:226-281`） | `Bank.icon` 为服务端返回的 URL，Glide 直接加载（`oi/b.java:95`）；无本地 URL 模板、无按银行图标资源 | 0 条银行；`banks.json` 保存 schema/API/加载链、`assets/brokers` 133 个券商名称、15 组银行别名/21 条名称归一化、4 个相关 bundled 图标（非按银行图标） |
| 货币 | **否（0 条）** | 服务端 `https://api.qianjiapp.com/currency/listv2`，解析 `ArrayList<Currency>`（`network/api/currency/b.java`） | SQLite `currency7` 表（SYMBOL 主键，`CurrencyDao.java:37-42`）；保存汇率与 `isCommon` 选择 | `Currency.logo` 为服务端返回的 URL，Glide 加载并设置占位图 `placeholder_rect_image`（`ne/j.java:50`、`me/d.java:43`、`le/f.java:52`） | 0 条货币；`currencies.json` 保存 schema/API/加载链、**143 个货币代码→符号硬编码表**、默认本位币 `CNY`、2 个 bundled 货币图标 |

---

## 3. 分类数据

### 3.1 结论与权威来源

> 在线补充（第 9 节）：调用 `category/listv2`（uid 为空）取得默认分类 28 条（22 支出 / 6 收入，均为 `level=1`，无二级分类）；`category/iconlist` 取得 28 组共 585 个图标条目。完整数据见 `live_api.level1` / `live_api.icon_catalog`。

**观察（Observed）**：

- APK 内**没有**内置一级/二级分类树文件：`assets/` 仅 36 个文件（ML Kit OCR 模型、`libwbsafeedit*`、`assets/brokers`、`dexopt` profile、Tencent 配置、`h5_qr_back.png`、Apache Math3 数据），无分类 JSON/SQLite/XML；`res/raw/` 仅 `share_ocr`（`res/to.mp4`）；`res/xml/` 23 个条目均为 locale/accessibility/widget/file_paths/static_shortcuts 配置；34 个 `array` 资源中无分类数组；3,162 条 default 字符串中除演示/样例文案外无分类名称表。
- 所有分类数据的运行时来源均为服务端 `category/listv2`：
  - `com.mutangtech.qianji.bill.add.category.CateInitPresenterImpl.loadCategoryList(bookId)`（`CateInitPresenterImpl.java:133-143`）先异步读 DB（`dbhelper.t.getByType`），再 `startRefresh(bookId, list.isEmpty())`（`:145-159`）调用 `new network.api.category.a().list(...)`。
  - `startRefresh` 的刷新超时：已登录 30 分钟（`1800000L`），未登录 App 级 2 小时（`7200000L`），或 DB 为空时强制刷新（`:148-153`）。
  - 服务端响应在 `CateInitPresenterImpl.a.onExecuteRequest` 写入 DB：`new t().saveList(getLoginUserID(), bookId, -1, list)`（`:32-41`）；`dbhelper.t.saveList` 先删除匹配行，再把父分类与其 `subList` 子分类 `insertOrReplaceInTx`（`data/db/dbhelper/t.java:77-112`）。
  - 分类管理页同样走 API：`ui/category/manage/a.java:226-236` 保存列表并刷新 UI；提交单个分类 `SubmitCatePresenterImpl.java:35-45` 走 `category/submitv2` 后 `insertOrReplace`。
- 服务端接口与解析：
  - URL 构造：`ol/c.java:46,58` 为 `lb.d.INSTANCE.getCurrentHost() + module + "/" + action`；`getCurrentHost()` 默认 `https://api.qianjiapp.com/`（备用 `https://qianji.xxoojoke.com/`，海外 `https://qianjiga.litangkj.com/`；`lb/d.java:15-19`）。
  - `category/listv2`：`network/api/category/a.java:34`，参数 `uid`（`ta.c.PARAM_USER_ID="uid"`，取 `fb.b.getLoginUserID()`，未登录为空串）、`bookid`、`t`（类型过滤，-1 全部；0 支出、1 收入）；响应 `ArrayList<Category>`（`network/api/category/c.java`，`parser.b` 读取外层 JSON `"list"` 数组，`com/mutangtech/arc/http/parser/b.java:22-23`）。
  - `category/iconlist`：`network/api/category/a.java:29-30`，参数 `uid`；响应模型 `com.mutangtech.qianji.ui.category.submit.i`（`group`/`icon`/`name` + 子列表 `getSubList()` 字段 `f10965a`，无 `@SerializedName`，JSON key 未确认）；`SubmitCatePresenterImpl.d` 将 `cVar.getListJsonOfData()` 以 Gson JSON 保存到内部存储文件 `cate_icons`（`SubmitCatePresenterImpl.java:123-132,163-180`，文件路径 `y()`；TTL `last_update_cateicon` 24h，`:166-172`）。
- 未登录限制：`CategoryManageActivity.Z()` 返回 `R.string.error_category_manage_not_login`（`0x7f12046b`）=“未登陆情况下，只能使用默认的分类”（`CategoryManageActivity.java:104-107`；资源见 `arsc_dump.json`）。**推断（Inference）**：未登录时的“默认分类”由 `category/listv2` 在 `uid=""` 时由服务端返回；APK 内找不到本地默认树表。

### 3.2 Category 模型 / DB schema（Observed）

来源：`com.mutangtech.qianji.data.model.Category`（`Category.java`）、`CategoryDao`（`CategoryDao.java:17-48`）、`dbhelper/t.java`。

| JSON 字段（`@SerializedName`） | Java 字段/类型 | DB 列（`category` 表） | 语义与证据 |
|---|---|---|---|
| `id` | `long id` | `_id INTEGER PRIMARY KEY NOT NULL` | 服务端 ID；特殊伪分类 `getId() = specialType + 100`（`Category.java:174-177`） |
| `name` | `String name` | `NAME TEXT` | 显示名称；`setName` 清空 `iconText` 缓存（`Category.java:269-272`） |
| `type` | `int type` | `TYPE INTEGER NOT NULL` | `0=支出 isSpend`，`1=收入 isIncome`（`Category.java:215-234`）；`supportByBillType` 允许 0/1/5（`:104-106`） |
| `sort` | `int sort` | `SORT INTEGER NOT NULL` | 默认 `50`（`Category.java:328-336`）；排序比较器先 `sort` 再 `id`（`Category.java:82-88`）；DB 查询 `ORDER BY LEVEL, SORT, ID`（`dbhelper/t.java:56`） |
| `icon` | `String icon` | `ICON TEXT` | 图标 URL 或自定义图标路径（含 `cateupload/`）；特殊类型时 `getIcon()` 返回 `Bill.getBillDefaultIcon(getType())`（`Category.java:161-163`） |
| `editable` | `int editable` | `EDITABLE INTEGER NOT NULL` | `0=内置不可编辑/不可删除`，`1=用户可编辑`；默认 `1`（`isEditable` `Category.java:211-213`，默认值 `Category.java:328-336`）；删除文案引用“默认分类不会删除”（`msg_delete_category_default` 等） |
| `bookid` | `long bookId` | `bookid INTEGER NOT NULL` | 默认 `-1`（本地/默认账本）；`getByType` 中 `bookId==-1` 时同时过滤 `bookid=-1 AND userid=str`，`bookId>0` 时只过滤 `bookid`（`dbhelper/t.java:47-53`） |
| `userid` | `String userId` | `USER_ID TEXT` | 默认 `null`；`dbhelper.t` 将空串归一化为 `"u10001"`（`dbhelper/t.java:39-40,62-63,82-83`） |
| `parentid` | `long parentId` | `PARENT_ID INTEGER NOT NULL` | 默认 `-1`（无父）；一级分类要求 `level==1 && parentId==-1`，二级分类要求 `level==2 && parentId!=-1`（`Category.java:222-224,237-239`） |
| `level` | `int level` | `LEVEL INTEGER NOT NULL` | `1=一级分类`、`2=二级分类`（常量 `LEVEL_1/LEVEL_2`，`Category.java:38-40`）；默认 `1` |
| `sublist` | `List<Category> subList` | 无独立列（展开为同表 `level=2, parentid=父id` 行） | Gson `@SerializedName("sublist")`；服务端返回树形嵌套，`saveList` 把父 + `subList` 一起落库（`dbhelper/t.java:94-105`） |

**表 DDL（原文，`CategoryDao.java:45-48`）**：

```sql
CREATE TABLE IF NOT EXISTS "category" ("_id" INTEGER PRIMARY KEY NOT NULL ,
"NAME" TEXT,"TYPE" INTEGER NOT NULL ,"SORT" INTEGER NOT NULL ,"ICON" TEXT,
"EDITABLE" INTEGER NOT NULL ,"bookid" INTEGER NOT NULL ,"USER_ID" TEXT,
"PARENT_ID" INTEGER NOT NULL ,"LEVEL" INTEGER NOT NULL );
```

**非持久化/瞬态字段（Observed）**：

- `specialType`（`int`，无 `@SerializedName`、无 DB 列）：统计用伪分类；`isSpecialType()=>specialType>0`，`getType()=>specialType`，`getId()=>specialType+100`，`isSpend()=>specialType==10`，`isIncome()=>specialType==11`（`Category.java:200-233`）；由 `CategoryStat.specialTypeCategoryStat(int)` 创建（`statistics/bill/bean/CategoryStat.java:36-40`）。
- `iconText`（`String`，缓存名称首字符：`BreakIterator.getCharacterInstance()` 取第一字符，`Category.java:165-173`）。
- 常量：`CUSTOM_CATEGORY_ICON_PATH="cateupload/"`、`CUSTOM_CATEGORY_ICON_TINT_PATH="cateupload_tint/"`（`Category.java:34-35`）、`LEVEL_1=1/LEVEL_2=2/NON_PARENT_ID=-1`、`EDITABLE_NOT=0/EDITABLE_YES=1`。
- `Category.isCustomIcon(icon)` 判断 `icon.contains("cateupload/")`（`Category.java:100-102`）；上传代码在 `ui/category/submit/w.java:450` 根据 follow-theme 标志选择 `cateupload_tint/` 或 `cateupload/`。

### 3.3 APK 内实际 bundled 的分类相关数据（全部）

#### 3.3.1 预算演示分类（6 条，`com.mutangtech.qianji.data.model.BudgetSet.generateDemo`）

来源：`BudgetSet.java:18-33`。每条使用默认 `Category()` 构造（`type=0`、`level=1`、`parentid=-1`、`editable=1`、`sort=50`），`id = System.currentTimeMillis() + 1..6`（仅演示，不持久化），图标 URL 为 `http://res3.qianjiapp.com/<icon_identifier>.png`（`:31` `category.setIcon("http://res3.qianjiapp.com/" + str + ".png")`）。

| # | 名称资源（default / zh-CN / en） | icon_identifier | 图标 URL（远程，APK 内无图片） |
|---|---|---|---|
| 1 | `budget_demo_cate1`（三餐 / 三餐 / Meals） | `cateic_yinshi` | `http://res3.qianjiapp.com/cateic_yinshi.png` |
| 2 | `budget_demo_cate2`（饮料 / 饮料 / Drinks） | `cateic_yinliao` | `http://res3.qianjiapp.com/cateic_yinliao.png` |
| 3 | `budget_demo_cate3`（烟酒 / 烟酒 / Cigarettes&Alcohol） | `cate_yanjiu` | `http://res3.qianjiapp.com/cate_yanjiu.png` |
| 4 | `budget_demo_cate4`（游戏 / 游戏 / Games） | `ic_cate2_youxi` | `http://res3.qianjiapp.com/ic_cate2_youxi.png` |
| 5 | `budget_demo_cate5`（打车 / 打车 / Taxi） | `ic_cate2_dache` | `http://res3.qianjiapp.com/ic_cate2_dache.png` |
| 6 | `budget_demo_cate6`（购物 / 购物 / Shopping） | `cateic_gouwu2` | `http://res3.qianjiapp.com/cateic_gouwu2.png` |

完整 9 个 locale 名称（default/ja/en/in/es/ms/zh-HK/zh-CN/zh-TW）见 `categories.json → bundled_sample_data.budget_demo_categories[].name_resource.values`。

#### 3.3.2 账单展示样式演示分类（`ji/d.java:134`）

- 图标 URL：`http://res3.qianjiapp.com/ic_cate2_wancan.png`（硬编码于 `ji/d.java:134` `categoryIconView.showIcon(...)`）。
- 名称资源：`bill_display_style_demo_category`（`0x7f120276`，三餐 / Meals）与 `bill_display_style_demo_category2`（`0x7f120277`，晚餐 / Dinner）；多语言值见 `categories.json → bundled_sample_data.bill_display_demo`。

#### 3.3.3 字号预览样例名称（`font_scale_preview_category`, `0x7f120557`）

- default 中文：`餐饮`；en：`Dining`；ja：`食費`；其他 locale 见 `categories.json → bundled_sample_data.font_scale_preview_category`。无图标。

**计数说明**：去重后的 bundled 样例分类名称（default 中文）共 **8 个**（三餐、饮料、烟酒、游戏、打车、购物、晚餐、餐饮）；演示/图标标识符共 **7 个**（上述 6 个预算图标 + `ic_cate2_wancan`）；但它们不是内置分类树，不构成一级/二级分类表。

#### 3.3.4 特殊账单类型的默认分类图标（URL 映射，7 组 / 8 个账单类型）

来源：`com.mutangtech.qianji.data.model.Bill.getBillDefaultIcon(int)`（`Bill.java:298-328`）与 `lb.d.getResUrl`（`lb/d.java:17,72`）。`getResUrl` 返回 `config_res_host + path`，`config_res_host` 默认 `http://res.qianjiapp.com/`（可由 MMKV key `config_res_host` 覆盖，`lb/d.java:62`）。`Category.getIcon()` 在 `specialType>0` 时调用此映射（`Category.java:161-163`）。

| 账单类型 `type` | `getBillDefaultIcon` 相对路径 | 完整 URL（默认 host） | 备注（账单类型语义据 4.5.6 报告/代码） |
|---|---|---|---|
| 2 | `app/cate_default_transfer.png` | `http://res.qianjiapp.com/app/cate_default_transfer.png` | 转账 |
| 3, 4 | `app/cate_default_creditpay.png` | `http://res.qianjiapp.com/app/cate_default_creditpay.png` | 信用卡还款 / 债务收款相关类型（代码将 3、4 同映射） |
| 6 | `app/cate_default_debt.png` | `http://res.qianjiapp.com/app/cate_default_debt.png` | 借入（债务） |
| 7 | `app/cate_default_loan.png` | `http://res.qianjiapp.com/app/cate_default_loan.png` | 借出（债权） |
| 9 | `app/cate_default_creditpay.png` | `http://res.qianjiapp.com/app/cate_default_creditpay.png` | 债务还款（复用 creditpay 图） |
| 10, 11 | `app/cate_default_lixi.png` | `http://res.qianjiapp.com/app/cate_default_lixi.png` | 债务利息支出 / 收入 |
| 22 | `app/cate_default_baoxiaopack.png` | `http://res.qianjiapp.com/app/cate_default_baoxiaopack.png` | 报销包 |
| 其他 | `null` | — | 无默认图标 |

#### 3.3.5 分类颜色资源（Observed）

| 资源 | 数量 | 样例 | 使用位置 |
|---|---|---|---|
| `cate_color_spend_1..26` | 26 | `cate_color_spend_1=#FFFDA93D`、`_2=#FFFD663F`、`_3=#FF28C384` | `ib/b.java:34` 只用 `cate_color_spend_1..11` 组成支出调色板（`getCategoryColor(index,billType)`，`ib/b.java:42-45`；被 `sg/a.java:299,328` 调用）；`_12.._26` 在反编译源码中仅在 `R.java` 出现，未见业务引用（未知是否为遗留/服务端或原生使用） |
| `cate_color_income_1..13` | 13 | `cate_color_income_1=#FF6ECCAF`、`_2=#FF00B0FF`、`_3=#FFADE792` | `ib/b.java:35` 全部 13 个组成收入调色板 |

完整 26 + 13 项（name / resource_id / ARGB / RGB）见 `categories.json → bundled_sample_data.category_colors`。

### 3.4 分类图标机制（Observed）

- **数据字段**：`Category.icon` 为字符串，无本地 drawable 资源 ID 映射；服务端返回 URL 或自定义上传路径。
- **URL 模板（APK 内硬编码的样例/特殊路径）**：
  - `http://res3.qianjiapp.com/{icon_identifier}.png`：演示/示例图标（`BudgetSet.java:31`、`ji/d.java:134`），已提取 7 个标识符（见 3.3）。
  - `http://res.qianjiapp.com/{path}`：`lb.d.DEFAULT_RES_HOST`（`lb/d.java:17`）+ `getResUrl`（`:72`），用于 `Bill.getBillDefaultIcon` 的 `app/cate_default_*.png` 等。
  - 正常分类图标的完整 URL 由服务端 `category/listv2` 的 `icon` 字段给出（APK 无固定模板）。
- **渲染** `com.mutangtech.qianji.ui.view.CategoryIconView`（`CategoryIconView.java:71-130`）：
  - 若 `icon` 为空：清空图片，`TextView` 显示 `Category.getIconText()`（名称首字符，`CategoryIconView.java:98-111`、`Category.java:165-173`）。
  - 若 `icon` 非空：Glide `com.bumptech.glide.c.u(context).load(str).fitCenter().diskCacheStrategy(ALL).dontAnimate()` 载入 `OverlayImageView`（`:114-119`）；非自定义图标会叠加主题色 overlay（选中色/普通色/次级色），自定义图标清除 overlay 并设置前景 `fg_selector_category_icon_custom`（`:87-104`）。
  - 图标选择器：`frag_category_submit`（`res/A1.xml`）含 `CategoryIconView id=submit_cate_icon`、`RecyclerView id=recyclerview_group/recyclerview_sublist`；图标项布局 `listitem_cate_icon`（`res/O9.xml`）`CategoryIconView id=icon`；分组头 `listitem_cate_icon_group`（`res/Bl.xml`）`TextView id=set_icon_group`；数据来自 `category/iconlist` 并缓存 `cate_icons`。

### 3.5 分类计数与完整性

| 指标 | 值 | 说明 |
|---|---|---|
| APK 内置一级分类数 | **0** | 未发现任何内置分类树/表；见 3.1 完整性检查 |
| APK 内置二级分类数 | **0** | 同上 |
| 内置支出/收入分类数 | **0 / 0** | 同上 |
| 演示/样例分类条目（官网 UI 演示） | 6（预算演示）+ 2（账单展示演示名称；同一图标 `ic_cate2_wancan`）+ 1（字号预览名称） | 去重后 default 中文名 8 个（见 3.3.1–3.3.3） |
| 演示图标标识符（远程） | 7 | 见 3.3.1/3.3.2；APK 无对应图片 |
| 特殊账单类型默认图标映射 | 7 组（覆盖账单类型 2,3,4,6,7,9,10,11,22） | 见 3.3.4；全部为远程 URL |
| 分类颜色 | 支出 26 / 收入 13 | 见 3.3.5；`ib/b.java` 实际选用支出 1..11、收入 1..13 |
| 分类相关 bundled UI drawable 导出 | 5 个资源（10 个文件） | 见 3.6 与 `categories/manifest.json` |

**完整性核对（Observed）**：REA inventory 对 APK 容器条目完整（4731 occurrences，`integrity_contradictions=0`）；全部 `assets/`（36 个）与 `res/raw`（1 个）已枚举；`resources.arsc` 全量解析（type 计数：`array=34`、`color=995`、`drawable=829`、`string=3162`、`style=1217` 等）；5 个 DEX 字符串表（52,504 + 46,757 + 47,941 + 21,739 + 12,355 = **181,296** 条）已全量提取并检索；反编译源码 15,265 个文件检索了 `Category`/`CategoryDao`/`category` 的所有构造/插入路径。结论：**APK 内不存在可导出的完整分类树，故完整一级/二级分类数据无法从 APK 单独恢复**；要获得完整树，需请求 `category/listv2` 或从已运行 App 的 `qianjiapp` SQLite `category` 表导出。

### 3.6 分类相关 bundled UI 图标（已导出）

> 这些是分类管理/展示的 UI 图标与占位图，**不是**分类本身或 `Category.icon` 指向的图标。

| Drawable 资源（ID） | 源 XML（APK 内路径） | 类型/尺寸 | 导出文件（`docs/qianji-4.7.0-data/categories/`） | 说明 |
|---|---|---|---|---|
| `ic_add_sub_category`（`0x7f0801a1`） | `res/Mj.xml` | vector，24dp，viewport 1024×1024 | `ic_add_sub_category.svg` / `.png`（192×192） | 圆形加号；`tint=?android:textColorSecondary` 解析为 `#879099`；对应 selector `ic_selector_add_sub_category`（`0x7f08025d`） |
| `ic_category_more_normal`（`0x7f0801ef`） | `res/If1.xml` | vector，12dp，viewport 1024×1024 | `ic_category_more_normal.svg` / `.png`（192×192） | 圆圈三点（普通态）；`tint=?attr/colorControlNormal`，在 `MyTheme.DayNight` 映射链中未解析，按 path 原填充 `#000000` 导出 |
| `ic_category_more_selected`（`0x7f0801f0`） | `res/Te.xml` | vector，12dp，viewport 1024×1024 | `ic_category_more_selected.svg` / `.png`（192×192） | 圆圈三点（选中态）；`tint=?attr/colorAccent` 解析为 `#2e98ff` |
| `ic_v2_nav_cate`（`0x7f0802a2`） | `res/Fm.xml` | vector，28dp，viewport 28×28 | `ic_v2_nav_cate.svg` / `.png`（192×192） | V2 分类导航图标（4 条 path，原填充白色 `#FFFFFF`，透明背景） |
| `placeholder_circle_image`（`0x7f080331`） | `res/-U.xml` | shape oval，24dp | `placeholder_circle_image.svg` / `.png`（192×192） | 分类提交页圆形占位底（`ui/category/submit/w.java:469,475,536`）；solid 为 `?android:attr/windowBackground`，按近似色 `#F2F2F2` 导出 |

其余分类相关的 shape/selector（`bg_category_more` `0x7f0800cc`、`bg_default_category_label` `0x7f0800d6`、`bg_selector_category_icon_view_with_bg` `0x7f080112`、`bg_selector_category_icon_view_with_color` `0x7f080113`、`fg_selector_category_icon_custom` `0x7f080199`、`ic_selector_category_more` `0x7f08025f`、`ic_selector_add_sub_category` `0x7f08025d`）均为背景/状态选择器，清单与角色见 `categories/manifest.json`；未单独转为图片。

---

## 4. 银行数据与图标

### 4.1 结论与权威来源

> 在线补充（第 9 节）：调用 `asset/banklist` 取得 911 条记录，其中 632 条为银行/金融机构条目，对应 606 个唯一图标，已全部下载到 `docs/qianji-4.7.0-data/banks/icons/`；其余 279 条为 `type="coin"` 条目（见 5.1 与 9.5）。

**观察（Observed）**：

- APK **没有**内置银行列表，也没有任何按银行命名的 drawable/PNG/WebP/SVG/iconfont：`res/drawable` 829 个资源名中无银行图标集；240 个 raster 资源（237 PNG + 2 WebP + 1 JPG）全部可映射到 library/launcher/widget/year-card/placeholder 等资源，无银行图片；`assets/` 无银行 JSON/DB/图片（仅 `assets/brokers` 券商名称列表）。
- 银行列表来自服务端 `asset/banklist`：
  - `network/api/asset/a.java:16-17`：`new ol.c().path("asset", "banklist").build().c(new l(), ...)`，无显式参数（`ol.c.build()` 在已登录时自动附加 `from=loginUserID`；`ol/c.java:32-37`）。
  - 解析器 `network/api/asset/l.java`：`TypeToken<ArrayList<Bank>>`；外层 `parser.b` 读取 JSON `"list"`（`com/mutangtech/arc/http/parser/b.java:22-23`）。
  - 刷新策略：`oi/f.java:226-229` `dbLoadFromDB() -> dbhelper.g.listAll(type)`；`needRefreshAPI()` 当列表为空或 `bb.a.timeoutApp("refresh_banks_time", 86400000L)` 超时（24h）（`oi/f.java:279-281`）；`loadFromAPI()` 在 `oi/f.java:274-276`；响应 `c` 回调中 `new dbhelper.g().saveList(cVar.getData(), true)` 写 DB（`oi/f.java:106-114`）。
- 本地 DB 表 `banks`（`BankDao.java:11,27-30`）：`CREATE TABLE IF NOT EXISTS "banks" ("NAME" TEXT,"ICON" TEXT,"COLOR" TEXT,"SORT" TEXT,"TYPE" TEXT,"NAME2" TEXT,"NAME3" TEXT);` —— **无主键，无 id/code 字段**，全部为 TEXT。
- 银行选择/展示 UI：
  - 底部列表 `bottom_sheet_bank_list`（`res/vY.xml`）：id `bottom_sheet_banklist`、`choose_bank_title`（title_select_bank = 选择银行；type=coin 时改显示 `title_select_coin` = 选择货币）、`search_input`、`search_none_guide`（`title_select_bank_none` = 没有找到想要的银行？/ `title_select_coin_none`）、`recyclerview`。
  - 列表项 `listitem_bank`（`res/s-.xml`）：`ImageView id=bank_item_icon`（无固定 `src`，由 Glide 运行时填充）、`TextView bank_item_name`、`bank_item_name2`（显示 `Bank.getSecondName()`，`oi/b.java:95-104`）。
  - 搜索：`dbhelper.g.search(type, keyword)` 对 `NAME/NAME2/NAME3` 做 `LIKE`（`dbhelper/g.java:12-16`）；`oi/f.java:207-224` 防抖搜索后调用 DB。
- 银行类型：`Bank.TypeDefault=""`（银行卡/资产）、`Bank.TypeCoin="coin"`（`Bank.java:10-11`）；`AssetType.needBank(stype)` 为 `stype==12 || 21`，`needCoin(stype)` 为 `stype==46`（`asset/model/AssetType.java:96-102`）；`SubmitCommonAssetViewImpl` 在 `stype=46` 时以 `Bank.TypeCoin` 打开列表（`:495-497,625-629,710-712`）。**推断**：`type="coin"` 为虚拟币/投资标的的“选择货币”列表；具体服务端条目未知。

### 4.2 Bank 模型 schema（Observed）

来源：`com.mutangtech.qianji.data.model.Bank`（`Bank.java:10-35,47-73`）与 `BankDao.java:17-30`。

| JSON 字段（`@SerializedName`） | Java 字段/类型 | DB 列 | 说明 |
|---|---|---|---|
| `name` | `String name` | `NAME TEXT` | 主名称 |
| `icon` | `String icon` | `ICON TEXT` | 图标 URL；Glide 加载；同时被复制到 `AssetAccount.icon`（`SubmitCommonAssetViewImpl.java:252,955-957`）与 `Card.bankIcon`（`CardSubmitActivity.java:261,385`） |
| `c` | `String color`（`@SerializedName("c")`，`@Deprecated`） | `COLOR TEXT` | 遗留颜色字段 |
| `sort` | `String sort` | `SORT TEXT` | 排序字符串（不是 int） |
| `type` | `String type` | `TYPE TEXT` | `""` 默认（银行）或 `"coin"`（货币/虚拟币列表）；`TypeCoin="coin"`、`TypeDefault=""`（`Bank.java:10-11`） |
| `name2` | `String name2` | `NAME2 TEXT` | 别名/第二名称；`getSecondName()` 优先 `name2`，否则 `name3`（`Bank.java:64-66`） |
| `name3` | `String name3` | `NAME3 TEXT` | 别名/备用名称；搜索 LIKE 同时匹配三列（`dbhelper/g.java:12-16`） |

`dbhelper.g.listAll(type)`：`SELECT * FROM banks [WHERE TYPE=?]`；`search(type,kw)`：`WHERE TYPE=? AND (NAME LIKE ? OR NAME2 LIKE ? OR NAME3 LIKE ?)`（`dbhelper/g.java:8-16`）。

### 4.3 银行图标机制（Observed）

- **字段**：`Bank.icon`（`String`）由服务端 `asset/banklist` 返回，APK **没有**硬编码银行图标 URL 模板，也没有本地映射。
- **加载点**：
  - 银行列表项：`oi/b.java:95` `Glide ...load(bank.icon).diskCacheStrategy(ALL).dontAnimate().into(bank_item_icon)`；无 placeholder drawable。
  - 资产提交页：`SubmitCommonAssetViewImpl.java:955-957` `y0(Bank bank)` -> `w0(bank.icon, bank.name)`；`w0` 在 `:924-929` 用 Glide 载入 `submit_asset_icon`。
  - 已有资产回显：`SubmitCommonAssetViewImpl.java:415-419` 按 `bank.icon.equals(assetAccount.getIcon())` 反查银行名。
  - 卡包（Card/银行卡备份）：`CardSubmitActivity.java:261` `this.O0 = bank.icon`，提交时 `card.setBankIcon(this.O0)`（`:385`）。
- **占位/兜底**：`bank_item_icon` 无 placeholder；通用资产占位 drawable `ic_asset_none`（`0x7f0801c7`）用于资产 UI 无图标处（`assetgroup/manage/a.java:54`、`zb/d.java:48`、`kc/s.java:54`、`dataimport/home/b.java:237`），**不是**银行图标。

### 4.4 APK 内 bundled 的银行/券商相关数据

#### 4.4.1 `assets/brokers`（133 个券商名称，Observed）

- 路径：`assets/brokers`（UTF-8，逗号分隔，2293 bytes；来源 REA inventory）。
- 使用：`com.mutangtech.qianji.ui.card.submit.CardSubmitActivity.x0()`（`CardSubmitActivity.java:412-426`）打开 `assets/brokers`，`split(",")` 后显示为标题 `R.string.card_bond`（证券账户）的选择列表；`R.array.card_types`（`0x7f030009`）为 储蓄卡/信用卡/存折/证券账户/其它（多语言见 `arsc_dump.json`）。
- 完整 133 项保存在 `banks.json → bundled_assets.broker_names.names`（样例：爱建证券、安信证券、…、摩根大通证券（中国））。**这不是资产账户的银行列表，也不是图标数据**。

#### 4.4.2 银行名称别名表（15 组 / 21 条归一化，Observed）

- 来源：`bd/g.java:50`（简称→别名组）与 `bd/g.java:134`（全称→简称归一化）；类 `bd.g implements bd.d`，用于自动记账 `BillInfo` 与已有 `AssetAccount` 名称匹配（`bd/d.java` 接口 `match(BillInfo, List<AssetAccount>)`）。
- `bd/g.java:50` 15 组（`canonical_short -> aliases`）：农行→[农业银行,农行]、建行→[建设银行,建行]、工行→[工商银行,工行]、中行→[中国银行,中行]、交行→[交通银行,交行]、招行→[招商银行,招行]、浦发→[浦发银行,浦发]、民生→[民生银行,民生]、兴业→[兴业银行,兴业]、光大→[光大银行,光大]、广发→[广发银行,广发]、平安→[平安银行,平安]、邮储→[邮储银行,邮储,邮政储蓄]、中信→[中信银行,中信]、华夏→[华夏银行,华夏]。
- `bd/g.java:134` 21 条全称→简称归一化（如 中国农业银行→农行、招商银行→招行、中国邮政储蓄/邮政储蓄银行/邮储银行/邮政储蓄→邮储 等）。
- 另：`classes.dex` OCR 字符串中存在银行名（如 招商银行/中国工商银行/交通银行等）与 `ocr_privacy_*_demo` 中的示例文本；这些均为文本识别/匹配用词，不是银行图标或银行列表数据。
- 完整结构见 `banks.json → bundled_assets.bank_name_aliases`。

### 4.5 银行相关导出图标（非按银行图标）

| Drawable 资源（ID） | 源 XML | 类型/尺寸 | 导出文件（`docs/qianji-4.7.0-data/banks/`） | 角色 |
|---|---|---|---|---|
| `ic_asset_none`（`0x7f0801c7`） | `res/yg.xml` | vector，64dp，viewport 64×64；fill 引用 `?android:textColorSecondary`（DayNight `#879099`）与 `?attr/colorOnSecondary`（DayNight `#FFFFFF`） | `ic_asset_none.svg` / `.png`（256×256） | 通用资产/账户无图标兜底（圆形+钱包） |
| `ic_asset_debt`（`0x7f0801c5`） | `res/a8.xml` | vector，128dp，viewport 128×128；`#879099` 描边/填充，透明背景路径 fillAlpha=0 | `ic_asset_debt.svg` / `.png`（256×256） | 资产“债务”类型图标（圆角方框+向下箭头） |
| `ic_asset_loan`（`0x7f0801c6`） | `res/fB1.xml` | vector，128dp，viewport 128×128；`#879099` | `ic_asset_loan.svg` / `.png`（256×256） | 资产“借出/债权”类型图标（圆角方框+向上箭头） |
| `ic_auto_app_mybank`（`0x7f0801cd`） | `res/Fo.xml` | vector，64.04×54.88dp，viewport 64.039×54.883；多色填充 | `ic_auto_app_mybank.svg` / `.png`（256×220） | 网商银行（MYbank）App 图标，用于自动记账支持应用列表（`auto_record_support_app_list` 含“网商银行”）；**不是**银行列表图标 |

完整映射（含 SHA-256、SVG/PNG 路径、源 XML SHA-256、PNG 尺寸/通道、图标角色）见 `docs/qianji-4.7.0-data/banks/manifest.json`。

---

## 5. 货币数据与图标

### 5.1 结论与权威来源

> 在线补充（第 9 节）：`asset/banklist` 的 `type="coin"` 条目共 279 条（App 中“选择货币”列表，主要是加密货币/交易所），279 个图标已下载到 `docs/qianji-4.7.0-data/coins/icons/`；法币列表 `currency/listv2` 对匿名 uid 返回 `ec=9002`（需登录账号），未取得法币名称与 logo，见 9.5。

**观察（Observed）**：

- APK **没有**内置完整货币列表，也没有按货币区分的 logo 图片；`resources.arsc` 无货币名称/符号数组；`assets/` 无货币 JSON/DB/图片。
- 货币列表来自服务端 `currency/listv2`：
  - `network/api/currency/a.java:10`：`new ol.c().path("currency", "listv2").params(c.PARAM_USER_ID, str).build().c(new b(), ...)`。
  - 解析器 `network/api/currency/b.java`：`TypeToken<ArrayList<Currency>>`；外层 `parser.b` 读取 JSON `"list"`（`com/mutangtech/arc/http/parser/b.java:22-23`）。
  - `currency/manage/CurrencyManagePresenterImpl.java`：`loadCurrencyList(type)` 先 `new w().listAll(type)` 读 DB（`:114`，`:127-135`），`onLoadFromDB` 空列表或 `i()`（恒 `true`）时调用 `loadFromAPI(type)`（`:142-149`）；`loadFromAPI` 发起 `currency/listv2`（`:137-139`）；成功回调 `new w().saveList(cVar.getData(), true)` 且记录 `currency_refresh_time`（`:77-84`）；`needRefreshAllCurrency()` 使用 `bb.a.timeoutApp("currency_refresh_time", 1800000L)`（30 分钟，`:28-35`）；UI 字符串 `currency_money_set_sub_title`（`0x7f1203f4`）=“汇率每半小时自动更新”。
  - 本地 DB 表 `currency7`（`CurrencyDao.java:11,37-42`）：
    ```sql
    CREATE TABLE IF NOT EXISTS "currency7" ("SYMBOL" TEXT PRIMARY KEY NOT NULL ,
    "NAME" TEXT,"SIGN" TEXT,"IS_COMMON" INTEGER NOT NULL ,
    "TYPE" INTEGER NOT NULL ,"BASE_PRICE" REAL NOT NULL ,
    "PRICE_TIME_IN_SEC" INTEGER NOT NULL ,"LOGO" TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS IDX_currency7_SYMBOL ON "currency7" ("SYMBOL" ASC);
    ```
  - DB 操作：`dbhelper/w.listAll(type)` 按 `TYPE` 过滤（`w.java:21-25`）；`findBySymbol` 按主键查（`:10-19`）；`search(keyword)` 对 `SYMBOL/NAME` LIKE（`:45-55`）；`saveList` 保留已有 `isCommon` 选择（-1/1）并 `super.saveList` upsert（`:32-43`）。
- 货币类型：`Currency.TYPE_Fiat=1`、`TYPE_Crypto=2`（`Currency.java:26-27`）；UI 标签 `R.string.currency_type_fiat`（`0x7f1203fd`，法定货币 / Legal tender）与 `R.string.currency_type_crypto`（`0x7f1203fc`，加密货币 / CryptoCurrency），多语言值见 `currencies.json → schema.type_labels`。
- 默认本位币：`ke.a.DEFAULT_BASE_CURRENCY="CNY"`（`ke/a.java:12`），在 `te.c.getBaseCurrency()` 中作为无配置时兜底（`te/c.java:170-186`）；`act_currency_manage` 页面显示当前 base currency（`CurrencyManageAct.java:206`）。

### 5.2 Currency 模型 schema（Observed）

来源：`com.mutangtech.qianji.data.model.Currency`（`Currency.java:26-52`）与 `CurrencyDao.java:17-42`。

| JSON 字段（`@SerializedName`） | Java 字段/类型 | DB 列（`currency7`） | 说明 |
|---|---|---|---|
| `symbol` | `String symbol` | `SYMBOL TEXT PRIMARY KEY NOT NULL` | 货币代码（如 `CNY`/`USD`），主键；账单/资产以 symbol 引用 |
| `name` | `String name` | `NAME TEXT` | 显示名称 |
| `sign` | `String sign` | `SIGN TEXT` | 货币符号/显示符号 |
| `iscommon` | `int isCommon` | `IS_COMMON INTEGER NOT NULL` | `1=已选/常用`，`-1=未选`；`setSelected(true)=1/false=-1`；`isSelected()=>isCommon==1`（`Currency.java:100-108,128-131`）；`saveList` 合并已有选择（`dbhelper/w.java:32-43`） |
| `type` | `int type` | `TYPE INTEGER NOT NULL` | `1=法币`，`2=加密货币` |
| `baseprice` | `double basePrice` | `BASE_PRICE REAL NOT NULL` | 汇率基准价 |
| `pricetime` | `long priceTimeInSec` | `PRICE_TIME_IN_SEC INTEGER NOT NULL` | 汇率更新时间（秒） |
| `logo` | `String logo` | `LOGO TEXT` | 图标 URL；UI 用 Glide 加载并设占位图 `placeholder_rect_image` |

`SetCurrencyPresenterImpl.h(src, target, base)` 用 `findBySymbol` 的 `basePrice` 计算交叉汇率（`currency/money/SetCurrencyPresenterImpl.java:95-130`）。

### 5.3 货币图标机制（Observed）

- **字段**：`Currency.logo`（`String`，URL）；APK **无**按货币区分的图片资源，也无固定 URL 模板。
- **Glide 加载点（三处均带同一占位图 `placeholder_rect_image`）**：
  - `ne/j.java:50`（`listitem_currency_manage`，`res/Gx.xml`：`ImageView id=currency_logo`；`currency_name`/`currency_symbol`/`currency_switch`）—— `load(currency.logo).placeholder(R.drawable.placeholder_rect_image)`。
  - `me/d.java:43`（`listitem_currency_choose_base`，`res/-8.xml`：`currency_logo`、`currency_name`、`currency_symbol`、`currency_select`）。
  - `le/f.java:52`（`listitem_currency_choose`，`res/fH.xml`：`currency_logo`、`currency_name`、`currency_symbol`、`currency_price`、`currency_price_details`）。
- **占位图 `placeholder_rect_image`**（`0x7f080332`，`res/wP.xml`）：`<shape shape="rectangle"><solid android:color="?android:attr/windowBackground"/><size width=24dp height=24dp>`；从 XML 解析为 `shape=0`、`solid color` 为 framework attr `0x01010054 windowBackground`、`size 24dp×24dp`；SVG/PNG 中主题色按近似中性色 `#F2F2F2` 导出（不是 APK 原值，见 7.2 推断）。
- **通用货币图标 `ic_currency_24`**（`0x7f0801ff`，`res/yD.xml`）：vector，XML 声明 width≈24.1dp、height 24dp、viewport 1029×1024；单条 path 填充 `#FF000000`，带 `android:tint=?attr/colorOnPrimary`；在 `MyTheme.DayNight` 属性链中解析为 `qj_v2_text_primary` `#282c35`，导出 SVG/PNG 已应用该 tint。未找到 Java 中 `R.drawable.ic_currency_24` 直接引用（可能由布局/XML 引用），drawable 资源本身存在。
- **无其他货币图标资源**：`res/drawable` 829 个名称中无其它 currency/coin 图标；`res/mipmap` 6 项均非货币；`ic_color_green_red` / `ic_color_red_green` 为金额颜色切换 UI 图标（非货币）。

### 5.4 APK 内 bundled 的货币数据：货币代码→符号表（143 项，Observed）

来源：`com.mutangtech.qianji.ke.a.getCurrencySign(String)`（`ke/a.java:28-...`）。实现为对 `str.hashCode()` 的 `switch`，每个 case 形如 `return !str.equals("CODE") ? "¤" : "SIGN";`（未知代码/空代码返回 `¤`；空串首先回退 `te.c.getBaseCurrency()`）。本报告从反编译源码正则提取全部 143 个 case，并逐项验证 `case` 常量等于 `Java String.hashCode(code)`（0 mismatch）；其中 `ALL`（源码常量 `Rule.ALL`）与 `CNY`（源码常量 `DEFAULT_BASE_CURRENCY`）已还原并验证。

- 完整 143 项（`CODE -> sign`）保存在 `currencies.json → bundled_currency_signs.signs`。
- 示例：`CNY -> ¥`、`USD -> $`、`EUR -> €`、`JPY -> J¥`、`HKD -> HK$`、`GBP -> £`、`KRW -> ₩`、`TWD -> NT$`、`RUB -> ₽`、`INR -> ₹`、`THB -> ฿`、`BRL -> R$`、`AED -> د.إ` 等。
- 默认/兜底：`DEFAULT_BASE_CURRENCY = "CNY"`；未知代码符号 `"¤"`。
- 使用点：`Bill.getOutMoneySign`（`Bill.java:404-410` 调 `ke.a.getCurrencySign`）、`AssetDiffAct.java:423,433`、`AutoBillFloatingView.java:2081`、`SavingPlanDepositAct.java:637,651` 等。
- **注意**：该表只含 `code -> symbol/sign`，不含货币名称、logo、汇率；货币名称/logo/汇率仍由 `currency/listv2` 下发。

### 5.5 货币相关导出图标

| Drawable 资源（ID） | 源 XML | 类型/尺寸 | 导出文件（`docs/qianji-4.7.0-data/currencies/`） | 角色 |
|---|---|---|---|---|
| `placeholder_rect_image`（`0x7f080332`） | `res/wP.xml` | shape rectangle，24dp×24dp；solid `?android:attr/windowBackground`（近似 `#F2F2F2`） | `placeholder_rect_image.svg` / `.png`（192×192） | `Currency.logo` 的精确 Glide 占位图（`ne/j.java:50`、`me/d.java:43`、`le/f.java:52`） |
| `ic_currency_24`（`0x7f0801ff`） | `res/yD.xml` | vector，≈24.1×24.0dp，viewport 1029×1024；tint `?attr/colorOnPrimary` -> `#282c35` | `ic_currency_24.svg` / `.png`（192×192） | bundled 货币 UI 图标（圆形箭头+`$`） |

完整映射/哈希/尺寸见 `docs/qianji-4.7.0-data/currencies/manifest.json`。

---

## 6. 提取产物与校验

### 6.1 `docs/qianji-4.7.0-data/` 文件清单与计数

| 路径 | 内容 | 数量 / 校验 |
|---|---|---|
| `categories.json` | 分类 schema、API/加载链、演示数据、特殊图标 URL、颜色（26+13）、完整性结论 | JSON 可解析；`counts`：内置一级 0、二级 0、演示 6+2+1、去重样例名 8、远程图标 ID 7、特殊图标组 7、颜色 26/13、导出 UI drawable 5 |
| `banks.json` | 银行 schema、API/DB/加载链、`assets/brokers` 133 项、别名 15 组/归一化 21 条、相关图标说明 | JSON 可解析；0 银行实体、0 按银行图标、133 券商、15/21 别名、4 个 bundled 相关图标 |
| `currencies.json` | 货币 schema、API/DB/加载链、143 货币符号表、默认 CNY、相关图标说明 | JSON 可解析；0 货币实体、0 按货币图标、143 符号、2 个 bundled 图标 |
| `banks/` | `ic_asset_none`、`ic_asset_debt`、`ic_asset_loan`、`ic_auto_app_mybank` 的 SVG + PNG（共 8 个图片）+ `manifest.json` | 4 资源 × 2 格式 = 8 文件；`manifest.json` 映射/哈希一致；全部 PNG 有效（详见 6.2） |
| `currencies/` | `placeholder_rect_image`、`ic_currency_24` 的 SVG + PNG（共 4 个图片）+ `manifest.json` | 2 资源 × 2 格式 = 4 文件；全部有效 |
| `categories/` | `ic_add_sub_category`、`ic_category_more_normal`、`ic_category_more_selected`、`ic_v2_nav_cate`、`placeholder_circle_image` 的 SVG + PNG（共 10 个图片）+ `manifest.json` | 5 资源 × 2 格式 = 10 文件；全部有效 |

总计：**3 个数据 JSON + 3 个 manifest + 22 个图片文件 = 28 个文件**（`banks` 4 资源 / `currencies` 2 资源 / `categories` 5 资源 = **11 个 drawable 资源**，每个输出 `.svg` + `.png`）。以上为第 1–8 节静态/bundled 产物；第 9 节在线数据另增加 `live/*.json`（4 个）、`banks/icons/`（606 PNG）、`coins/icons/`（279 PNG）、`category-icons/`（27 PNG）及各自 `manifest.json`，并在这 3 个数据 JSON 中新增 `live_api` 字段，完整清单见 9.5。

### 6.2 校验结果（Observed）

- **JSON**：`categories.json`、`banks.json`、`currencies.json` 及 3 个 `manifest.json` 均通过 `json.load()` 解析；报告数字与 JSON `counts` / manifest `bundled_files` 一致（见 6.1）。
- **图片有效性**：`file` 确认全部为合法 PNG：
  - `banks/ic_asset_none.png` 256×256 RGBA；`ic_asset_debt.png` 256×256 RGBA；`ic_asset_loan.png` 256×256 RGBA；`ic_auto_app_mybank.png` 256×220 RGBA。
  - `currencies/placeholder_rect_image.png` 192×192 grayscale；`ic_currency_24.png` 192×192 RGBA。
  - `categories/*.png` 5 个均 192×192（8-bit gray+alpha 或 16-bit RGBA/gray+alpha）。
- **非空/非占位检查**：ImageMagick `identify` / `fx:mean.a` 均非 1×1 空白：`placeholder_rect_image` 为实心 `#F2F2F2` 192×192；`ic_asset_none` alpha mean≈0.785；`ic_asset_debt`≈0.436；`ic_asset_loan`≈0.430；`ic_auto_app_mybank`≈0.759；`ic_currency_24`≈0.315；`ic_add_sub_category`≈0.221；`ic_category_more_normal/selected`≈0.387；`ic_v2_nav_cate`≈0.222；`placeholder_circle_image`≈0.784。已用 `read_file` 目视抽查 `ic_asset_none`（灰圆+白色钱包）、`ic_asset_debt`（圆角方框+下箭头）、`ic_auto_app_mybank`（网商银行蓝色 logo）、`ic_currency_24`（圆形箭头+`$`），均为实际图标而非空白。
- **去重**：22 个图片文件（含 SVG/PNG）SHA-256 无重复（`uniq -d` 结果 0）。
- **映射一致**：`manifest.json` 中每个资源的 `drawable_resource` / `resource_id` / `source_xml_path` / `svg` / `png` / `sha256` 与文件一一对应；`resource_id` 与 `R.java` 常量一致；源 XML `sha256` 来自 APK 原始 zip entry。
- **哈希一致**：REA 选定提取的 7 个核心文件（`AndroidManifest.xml`、`resources.arsc`、`classes*.dex`）SHA-256 与 REA inventory 节点哈希逐项相等（见 1.2）。

---

## 7. 观察、推断与缺口

### 7.1 观察（Observed，均有上引证据）

1. APK 身份：`com.mutangtech.qianji` / `4.7.0b4` / `1288` / `beta`；`minSdk 26`、`targetSdk 35`；签名 v1+v2，证书 `CN=MuTangTech`。
2. 分类、银行、货币三类的完整数据均**不在** APK 内：没有相应 JSON/SQLite/资源数组；对应数据由 `category/listv2`、`asset/banklist`、`currency/listv2` 服务端接口提供并落本地 DB（`category`、`banks`、`currency7`）。
3. 分类图标（`Category.icon`）、银行图标（`Bank.icon`）、货币图标（`Currency.logo`）都是服务端数据中的 URL 字符串；客户端用 Glide 加载；分类无图标时有名称首字符文本兜底，货币有 bundled `placeholder_rect_image` 占位，银行无 placeholder。
4. 分类图标 URL 的两个可观察模板：`http://res3.qianjiapp.com/{icon}.png`（7 个演示/示例图标标识符）与 `http://res.qianjiapp.com/{path}`（特殊账单类型 `app/cate_default_*.png`）；自定义分类图标路径含 `cateupload/` 或 `cateupload_tint/`。
5. `assets/brokers` 是 133 个中国券商名称列表，用于卡包“证券账户”选择（`CardSubmitActivity.java:414`）；`bd/g.java` 是 15 组/21 条银行名称别名字符串表，用于自动记账资产匹配，二者都不是银行图标/银行资产账户列表。
6. `ke/a.getCurrencySign` 内置 143 个货币代码→符号映射（含 `CNY->¥`、`USD->$` 等），未知回退 `¤`；默认本位币 `CNY`。
7. APK 内可提取的 bundled 分类数据仅：6 个预算演示分类、2 个账单展示演示名称（1 个图标 `ic_cate2_wancan`）、1 个字号预览样例、7 组特殊账单类型默认图标路径、26+13 个分类颜色、5 个分类 UI drawable。
8. 资源文件路径被缩短（`res/yD.xml` 等），但 `resources.arsc` 的 key 名保留，能可靠映射；240 个 raster 资源全部有对应 ARSC 引用，无孤儿图片。

### 7.2 推断（Inference，非直接观察）

1. **未登录默认分类由服务端返回**：`error_category_manage_not_login` 文案（“未登陆情况下，只能使用默认的分类”）和 `CateInitPresenterImpl` 对 `uid=""` 仍调用 `category/listv2` 的代码路径，推断默认分类是服务端针对空 uid 返回的；APK 内未找到本地默认树。
2. **`Bank.type="coin"` 列表内容**：`AssetType.STYPE_INVEST_COIN=46`/`needCoin` 与 `title_select_coin`（“选择货币”）推断 `asset/banklist` 按 `type="coin"` 返回虚拟币/投资标的列表；具体条目需服务端数据验证。
3. **主题色近似**：导出的占位/图标颜色由 `MyTheme.DayNight` 的浅色主题映射近似解析（如 `?android:attr/windowBackground` 取 `#F2F2F2`，`?attr/colorOnPrimary` 取 `#282c35`，`?attr/colorAccent` 取 `#2e98ff`，`?android:textColorSecondary` 取 `#879099`）；真机实际颜色可能随日/夜主题或用户主题（如 MyTheme.Blue/Dark/其他主题）不同。`ic_category_more_normal` 的 `colorControlNormal` 未在 `MyTheme.DayNight` 映射链中解析到，保留 path 原填充 `#000000`。
4. **`cate_color_spend_12..26` 未被业务代码引用**：仅在 `R.java` 出现，可能为遗留资源、主题/原生使用或服务端颜色对齐；未见反编译 Java 引用，标记为未确认。
5. **`category/iconlist` 子列表字段 JSON key**：模型字段 `f10965a` 无 `@SerializedName`，推断其 JSON key 可能为混淆名/非 `sublist`；不影响 `group`/`icon`/`name` 三个已确认字段。

### 7.3 缺口 / 未知（Unknowns/Gaps）

> 下表记录纯静态分析阶段的缺口；第 9 节已通过复刻请求签名补齐匿名可得的默认分类、银行与 `type="coin"` 货币数据及图标。仍缺：登录用户自建的二级分类、法币列表（`currency/listv2` 需登录账号）。

| 缺口 | 影响 | 建议获取方式 |
|---|---|---|
| APK 内无完整一级/二级分类树（0 条） | 无法从 APK 给出完整分类名称/ID/排序/归属；只能给出 schema、API、演示样例 | 在测试环境调用 `category/listv2`（带 `uid/bookid/t`）或从已运行 App 的 `qianjiapp` SQLite `category` 表导出；或由服务端数据源提供 |
| APK 内无银行实体与按银行图标（0 条） | 无法列出银行名称/排序/type/icon 文件 | 调用 `asset/banklist` 或导出 `banks` 表；图标需按 `Bank.icon` URL 下载（注意 APK 默认 `http://` CDN 明文） |
| APK 内无货币实体与按货币 logo（0 条） | 无法列出货币名称/isCommon/汇率/logo 文件 | 调用 `currency/listv2` 或导出 `currency7` 表；图标按 `Currency.logo` URL 下载；货币符号表已从 APK 提取（143 项） |
| 服务端图标是否仍可访问、实际尺寸/格式未知 | 无法在离线分析中确认远程 PNG 存在性/尺寸 | 联网抓包或请求对应 URL（本次按要求未联网） |
| 未登录默认分类的精确来源与内容 | 推断为服务端，但未验证 | 抓取 `category/listv2`（uid 为空）响应 |
| APK 内资源目录名/路径被缩短，且本机无 apktool/JADX 0.8.0 | 无法用 REA 的 `decode-android-resources`/`inspect-android-package` 直接产出 apktool/jadx 目录；本报告用自写 ARSC/AXML 解析 + JADX 0.7.1 API 替代 | 安装/配置 apktool 与 jadx-headless-mcp 0.8.0 后可用 REA 原生 Android 工具复核；本报告已保留 REA inventory/selected-extract/signature 证据与源哈希 |
| 反编译 JADX 51 个错误、183 个警告 | 个别混淆方法（多为 coroutine 壳）可能缺失细节；本报告所引用的类和字段均反编译成功并已核对资源/字符串/DB DDL | 可用 smali 或 JADX 0.8.0 复核 |

---

## 8. 证据索引

### 8.1 APK 内部路径 / 资源 ID

- Manifest / 资源表：`AndroidManifest.xml`、`resources.arsc`（`/tmp/qianji-4.7.0/rea-extracted/`，SHA-256 与 REA inventory 一致）。
- 关键资源（resource name / id / 文件路径）：
  - 分类颜色：`cate_color_spend_1..26`（例：`cate_color_spend_1` 资源 ID `0x7f060088`，值 `#FFFDA93D`）、`cate_color_income_1..13`（例：`cate_color_income_1` 资源 ID `0x7f06007b`，值 `#FF6ECCAF`）。
  - 分类相关 drawable：`ic_add_sub_category` `0x7f0801a1`（`res/Mj.xml`）、`ic_category_more_normal` `0x7f0801ef`（`res/If1.xml`）、`ic_category_more_selected` `0x7f0801f0`（`res/Te.xml`）、`ic_v2_nav_cate` `0x7f0802a2`（`res/Fm.xml`）、`placeholder_circle_image` `0x7f080331`（`res/-U.xml`）、`placeholder_rect_image` `0x7f080332`（`res/wP.xml`）、`ic_currency_24` `0x7f0801ff`（`res/yD.xml`）、`ic_asset_none` `0x7f0801c7`（`res/yg.xml`）、`ic_asset_debt` `0x7f0801c5`（`res/a8.xml`）、`ic_asset_loan` `0x7f0801c6`（`res/fB1.xml`）、`ic_auto_app_mybank` `0x7f0801cd`（`res/Fo.xml`）。
  - 布局：`bottom_sheet_bank_list`（`res/vY.xml`）、`listitem_bank`（`res/s-.xml`）、`frag_currency_manage`（`res/ld.xml`）、`listitem_currency_manage`（`res/Gx.xml`）、`listitem_currency_choose`（`res/fH.xml`）、`listitem_currency_choose_base`（`res/-8.xml`）、`frag_category_submit`（`res/A1.xml`）、`listitem_cate_icon`（`res/O9.xml`）、`listitem_cate_icon_group`（`res/Bl.xml`）。
  - 字符串（节选）：`title_select_bank` `0x7f120b92`、`title_select_bank_none` `0x7f120b93`、`title_select_coin` `0x7f120b97`、`title_select_coin_none` `0x7f120b98`、`title_choose_currency` `0x7f120b10`、`title_currency_manage` `0x7f120b34`、`title_manage_category` `0x7f120b77`、`title_add_parent_category` `0x7f120ae1`、`title_add_sub_category` `0x7f120ae3`、`error_category_manage_not_login` `0x7f12046b`、`budget_demo_cate1..6` `0x7f1202fc..0x7f120301`、`bill_display_style_demo_category`/`2` `0x7f120276`/`0x7f120277`、`font_scale_preview_category` `0x7f120557`、`currency_type_fiat/crypto` `0x7f1203fd`/`0x7f1203fc`。
  - 资产：`assets/brokers`（133 个券商名，2293 bytes）。
- 关键 DEX 字符串：`http://res3.qianjiapp.com/`、`ic_cate2_wancan.png`、`ic_cate2_youxi`、`ic_cate2_dache`、`cateic_yinshi`、`cateic_yinliao`、`cate_yanjiu`、`cateic_gouwu2`、`app/cate_default_*.png`、`cateupload/`、`cateupload_tint/`、`cate_icons`、`refresh_banks_time`、`last_update_cateicon`、`currency_refresh_time`、`config_res_host`。

### 8.2 反编译源码（JADX，`/tmp/qianji-4.7.0/jadx_out/sources/`）

- 分类：`com/mutangtech/qianji/data/model/Category.java`（字段/谓词 `:34-77,161-173,215-239,328-336`）、`CategoryDao.java:17-48`、`bill/add/category/CateInitPresenterImpl.java:32-41,133-159`、`network/api/category/a.java:29-34`、`ui/category/submit/SubmitCatePresenterImpl.java:123-180`、`ui/category/submit/i.java`、`ui/category/submit/w.java:450`、`ui/view/CategoryIconView.java:71-130`、`data/model/BudgetSet.java:18-33`、`data/model/Bill.java:298-328`、`ji/d.java:134`、`data/db/dbhelper/t.java:38-125`、`ui/category/manage/a.java:226-236`。
- 银行：`data/model/Bank.java:10-73`、`BankDao.java:11,17-30`、`network/api/asset/a.java:16-17`、`network/api/asset/l.java`、`oi/f.java:106-114,207-281`、`oi/b.java:95-104`、`data/db/dbhelper/g.java`、`asset/submit/mvp/SubmitCommonAssetViewImpl.java:415-419,924-929,955-958`、`ui/card/submit/CardSubmitActivity.java:261,385,412-426`、`asset/model/AssetType.java:96-102`、`bd/g.java:50,134`。
- 货币：`data/model/Currency.java:26-52`、`CurrencyDao.java:11,17-42`、`network/api/currency/a.java:10`、`network/api/currency/b.java`、`currency/manage/CurrencyManagePresenterImpl.java:28-35,77-84,114-149`、`data/db/dbhelper/w.java:10-55`、`currency/money/SetCurrencyPresenterImpl.java:95-130`、`ke/a.java:12,28-...`、`te/c.java:170-186`、`ne/j.java:50`、`me/d.java:43`、`le/f.java:52`。
- 通用网络：`lb/d.java:15-19,17,62,72`、`ol/c.java:46,58,120`、`com/mutangtech/arc/http/parser/b.java:22-23`、`ta/c.java:11-12`。

### 8.3 REA Evidence / 保存路径

- `/tmp/qianji-4.7.0/inspect-artifact.json`（11,070,369 bytes；summary `ev_dfbd98a020dd2c59e59de830437c38d4db584fbd4a786d008f38bcb6829b9f6e`，parent `ev_eb9cacc9c391148e06883bd6bcc4e538cce12b674417494bda31b54183e55edc`，inventory `ev_47c35bcc91ce39ffa0fbddd622177151a2485ec5814dcb38ad68820c3e5a0c03`；4731 occurrences / 4033 nodes，`integrity_contradictions=0`）。
- `/tmp/qianji-4.7.0/rea-extract.json`（summary `ev_01124cf6b66f687bd5ce5daaa0bb4cb8b97ae0a97e9624835a65bba0b4cb86ef`，parent `ev_3509a00b1905ed935d95d35bc487db5fdbc619adf8335511e7ecb4a7c7539902`；selected 7 files，`bytes_written=31932236`，`output_root=/private/tmp/qianji-4.7.0/rea-extracted`）。
- `/tmp/qianji-4.7.0/apk-signature.json`（`ev_39860ed96b3f0a23096b6e7834ea8f88c87be8603f8841a27ca36b5725ad0678`）。
- `/tmp/qianji-4.7.0/extract-artifact.out`（全量提取失败证据：大小写冲突 `res/-d.xml` vs `res/-D.xml`；`rea-extract.out` 为选定提取成功输出）。
- `/tmp/qianji-4.7.0/arsc_dump.json`（完整 ARSC 解析 dump：string/drawable/layout/id/color/dimen/style/array 等）。
- `/tmp/qianji-4.7.0/jadx_out/sources/`（JADX 反编译源码，15,265 `.java`；`/tmp/qianji-4.7.0/jadx_decompile.log`：`errors=51 warns=183`）。
- `/tmp/qianji-4.7.0/exported_icons.json`（导出图标的 SHA-256、尺寸、源 XML、PNG identify 结果）。
- `/tmp/qianji-4.7.0/rea-extracted/`（`AndroidManifest.xml`、`resources.arsc`、`classes.dex`…`classes5.dex`，与 inventory 哈希一致）。
- 交付文件：`docs/qianji-4.7.0-categories-icons.md`、`docs/qianji-4.7.0-data/{categories,banks,currencies}.json`、`docs/qianji-4.7.0-data/{banks,currencies,categories}/`（22 图片 + 3 manifest）。

---

## 9. 在线接口实测数据（补充，2026-12-17）

> 本节与第 1–8 节的纯静态分析分开记录：数据由 APK 自身指向的官方只读接口返回。未登录账号、未执行 APK、未调用任何写接口。线上数据会随服务端更新而变化，抓取时间为 `2026-12-17T22:02:28+08:00`。

### 9.1 请求签名还原（libfabricsuffer.so + ta/a.java + ab/i.java）

**观察（Observed）**：

- APK 内所有业务请求由 `ta/a.java` 构造（`d(...)` 方法）：URL = `getCurrentHost() + ctrl + "/" + act`；请求方式由 `dm/a.java` / `dm/c.java` 固定为 Volley `method=1`，即 **POST**（表单参数 `application/x-www-form-urlencoded`），GET 会被服务端拒绝（`category/listv2` 与 `currency/listv2` 的 GET 请求均返回 `{"ec":9001,"em":"u r drunk, just go home~","data":{}}`）。
- 请求头（`ta/a.java:82-103` + `ol/c.java:70-82`）：`ctrl`, `act`, `mk`（= `APP_MARKET_NAME` = `beta`）, `os=1`, `osvs`, `devbrand`, `devname`, `devid`, `vs=1288`, `pkg=com.mutangtech.qianji`, `vsn=4.7.0b4`, `timezoneoffset`, `reqidv2`, `tok`, `clang`, `cregion`, `utoken`（未登录为空）。签名不正确时服务端返回 `{"ec":400404,"em":"verify failed (r)","data":{}}`。
- `reqidv2` / `tok` 的生成：`com.mutangtech.arc.http.JNIHelper` 通过 `System.loadLibrary("fabricsuffer")` 调用 APK 内 `lib/arm64-v8a/libfabricsuffer.so`（13,560 bytes，NDK r27 构建，符号保留：`native_requestId`、`native_encreqid`、`md5_encode`、`new_request_id`、`join_chars`）。对该 .so 的 objdump 反汇编（`/tmp/qianji-4.7.0/fabric.asm`）还原出：
  - `t = epoch_ms + versionCode + 0x8a9127`，其中 `epoch_ms = tv_sec*1000 + tv_nsec/1_000_000`（`clock_gettime(CLOCK_REALTIME)`；`native_requestId` @0x26bc–0x27f8：`0x8a9000 + 0x127 = 0x8a9127 = 9,081,127`，`versionCode=1288`）。
  - `reqidv2 = md5_hex(pkg + str(t) + ctrl + act + "free20170908&x_*1127")`（格式串 `%s%s%s%s` @0xba1；key @0xa90；`md5_encode` @0x2130 先 `strcpy(input)` 再 `strcat(key)`，结果转小写 hex）。
  - `encreqid = md5_hex(reqidv2 + "michaeljackson")`（`native_encreqid` @0x28a4；key @0xbbd）。
  - `tok = md5_hex(reqidv2 + "1172020" + ctrl + encreqid + act)`（`JNIHelper.a(String,String,String)` → `ab/i.b`，`java.security.MessageDigest("MD5")` 小写 hex，`ab/i.java:26-38`）。
- 用上述算法构造请求后，`asset/banklist`、`category/listv2`、`category/iconlist` 均返回 `ec=200`；服务端对匿名分类响应中的 `userid` 为 `u10001`，与 APK `dbhelper/t.java:39-40,62-63,82-83` 把空用户 ID 归一化为 `"u10001"` 的规则一致（交叉印证）。

### 9.2 默认分类（一级 / 二级）

- 请求：`POST https://api.qianjiapp.com/category/listv2`，表单 `uid=&bookid=-1&t=-1`；响应 `ec=200`，`data.list` 共 **28 条**，全部 `level=1`、`parentid=-1`、`bookid=-1`、`userid="u10001"`；**22 条支出（type=0）+ 6 条收入（type=1）**。每条字段：`id, name, icon, type, sort, userid, editable, bookid, parentid, level`；**没有任何一条带 `sublist`**。
- 原始响应：`docs/qianji-4.7.0-data/live/category-listv2.json`；归一化数据（含 `icon_file`/`icon_sha256`）：`docs/qianji-4.7.0-data/categories.json → live_api.level1`。

| id | 名称 | 类型 | sort | editable | 图标文件（`category-icons/`） |
|---|---|---|---|---|---|
| 10001 | 三餐 | 支出 | 0 | 1 | `cateic_yinshi.png` |
| 10002 | 零食 | 支出 | 0 | 1 | `cateic_lingshi.png` |
| 10003 | 衣服 | 支出 | 0 | 1 | `cateic_yifu.png` |
| 10004 | 交通 | 支出 | 0 | 1 | `cateic_jiaotong.png` |
| 10005 | 旅行 | 支出 | 0 | 1 | `cateic_lvxing.png` |
| 10006 | 孩子 | 支出 | 0 | 1 | `cateic_haizi.png` |
| 10007 | 宠物 | 支出 | 0 | 1 | `cateic_pet.png` |
| 10008 | 话费网费 | 支出 | 0 | 1 | `cateic_dianhua.png` |
| 10009 | 烟酒 | 支出 | 0 | 1 | `cateic_yanjiu.png` |
| 10010 | 学习 | 支出 | 0 | 1 | `cateic_xuexi.png` |
| 10012 | 日用品 | 支出 | 0 | 1 | `cateic_riyongpin.png` |
| 10013 | 住房 | 支出 | 0 | 1 | `cateic_zhufang.png` |
| 10014 | 美妆 | 支出 | 0 | 1 | `cateic_meizhuang.png` |
| 10015 | 医疗 | 支出 | 0 | 1 | `cateic_yiliao.png` |
| 10016 | 发红包 | 支出 | 0 | 1 | `cateic_fahongbao.png` |
| 10017 | 汽车/加油 | 支出 | 0 | 1 | `cateic_jiayou.png` |
| 10018 | 娱乐 | 支出 | 0 | 1 | `cateic_yule.png` |
| 10019 | 请客送礼 | 支出 | 0 | 1 | `cateic_qingke.png` |
| 10020 | 电器数码 | 支出 | 0 | 1 | `cateic_shuma.png` |
| 10021 | 运动 | 支出 | 0 | 1 | `cateic_yundong.png` |
| 10022 | 其它 | 支出 | 0 | 0 | `cateic_other.png` |
| 20001 | 工资 | 收入 | 0 | 1 | `cateic_gongzi.png` |
| 20002 | 生活费 | 收入 | 0 | 1 | `cateic_shenghuofei.png` |
| 20003 | 收红包 | 收入 | 0 | 1 | `cateic_hongbao.png` |
| 20004 | 外快 | 收入 | 0 | 1 | `cateic_waikuai.png` |
| 20005 | 股票基金 | 收入 | 0 | 1 | `cateic_gupiao.png` |
| 20006 | 其它 | 收入 | 0 | 0 | `cateic_other.png` |
| 10023 | 水电煤 | 支出 | 50 | 1 | `ic_cate2_shuidianmei.png` |

- **二级分类（level=2）**：匿名默认数据中为 **0 条**。按 APK 模型与落库逻辑（`Category.java:222-239`、`dbhelper/t.java:77-112`）：二级分类是用户自建数据，字段 `level=2`、`parentid=父分类 id`，服务端在父项的 `sublist` 数组中嵌套返回；客户端 `saveList` 把父项与 `subList` 展开为同一 `category` 表的行。**要取得某账号的二级分类，需要已登录账号的有效 `uid`/`utoken` 调用 `category/listv2`**；本次匿名调用不可得。`categories.json → live_api.level2` 为空数组，`level2_note` 记录了该数据结构。
- 默认分类图标：28 条引用 27 个唯一 URL（支出/收入的“其它”共用 `cateic_other.png`），已全部下载到 `docs/qianji-4.7.0-data/category-icons/`（27 个 PNG + `manifest.json`）。
- **分类图标目录**（`category/iconlist`，`POST`，表单 `uid=`）：`ec=200`，`data.list` 共 613 条 = 28 个分组头（`group`/`groupname`）+ 585 个图标条目（`name`/`icon`，566 个唯一 URL）。分组与图标数：`收入(16) 理财(12) 餐饮(52) 日常(21) 购物(9) 服饰(26) 护肤(43) 数码(16) AI(44) 品牌(111) 电商(18) 娱乐(20) 运动(33) 兴趣(19) 家庭(6) 育儿(15) 宠物(12) 汽车(12) 人情(4) 交通(12) 住房(4) 医疗(13) 校园(7) 出差(4) 公司(16) 装修(15) 物业(7) 其它(18)`。完整 585 项见 `docs/qianji-4.7.0-data/live/category-iconlist.json` 及 `categories.json → live_api.icon_catalog.icons`（每项带 `group`/`name`/`icon`）。

### 9.3 银行（632 条）与银行图标（606 个 PNG）

- 请求：`POST https://api.qianjiapp.com/asset/banklist`（空表单）→ `ec=200`，`data.list` 共 **911 条**。其中 **632 条** `type` 缺省（对应 `Bank.TypeDefault=""`）：包含银行、农信社、支付/电子钱包与卡组织等（如 中国银行、招商银行、工商银行、农业银行、建设银行、交通银行、浦发银行、广发银行、邮政储蓄银行、农村信用社、平安银行、中信银行、Visa、Paypal、万事达…）。字段分布：`name` 632、`name2` 329、`name3` 118、`sort` 28、`c` 7（另有 1 条带额外键 `"0": false`，原样保留）。
- 图标：632 条对应 **606 个唯一 URL**（全部 `http://res3.qianjiapp.com/<file>.png`）；15 个 URL 被多条条目复用，最多为 `ic_bank_zhenong.png`（7 条）、`ic_bank_ncxy.png`（6 条）、`ic_bank_zhongguo.png`（3 条）、`ic_bank_sdnx.png`（3 条）；`新疆银行` 出现 2 条记录。全部 606 个图标已下载到 `docs/qianji-4.7.0-data/banks/icons/`（PNG；尺寸以 256×256=381、128×128=163、200×200=9 为主，其余为少量非方形尺寸，如 128×126、256×245 等；共 8.3 MB）。条目→图标映射（`icon_file`/`icon_sha256`/`icon_dimensions`）见 `banks.json → live_api.banks`，图标清单见 `banks/icons/manifest.json`；原始响应见 `live/asset-banklist.json`。

### 9.4 “货币”条目（279 条）与货币图标（279 个 PNG）

- `asset/banklist` 中 `type="coin"` 的条目共 **279 条**：字段 `name` 279、`icon` 279、`name2` 269、`type` 279。它们对应 App 中 `Bank.TypeCoin="coin"`（`Bank.java:10-11`）与底部选择面板的“选择货币”标题 `title_select_coin`（见 4.1）；内容为加密货币交易所（Binance、Coinbase、Kraken、OKX、HTX、Gate.io、Bitget、Bybit、MEXC…）与代币/加密资产（USDT、USDC、BTC、ETH…），**不是法币**。
- 图标全部为 `http://res3.qianjiapp.com/coinv2/<file>.png`，279 个唯一 URL（无复用）；已全部下载到 `docs/qianji-4.7.0-data/coins/icons/`（279 个 PNG，275 个为 256×256，4 个为不同长宽比；共 1.4 MB）。完整条目见 `currencies.json → live_api.coin_list.entries` 与 `live/asset-banklist.json`；图标清单见 `coins/icons/manifest.json`。
- **法币列表（`currency/listv2`）未获取**：按 APK 调用方式 `POST https://api.qianjiapp.com/currency/listv2`，表单 `uid=` → `{"ec":9002,"em":"请求错误","data":{}}`；表单 `uid=u10001` → `{"ec":8888,"em":"{\"msg\":\"抱歉,该账号不存在\"}","data":{}}`。该接口要求已登录账号，故法币（CNY/USD 等）的 `name/sign/logo` 与汇率无法匿名获取；APK 内的 143 个货币代码→符号映射仍在 `currencies.json → bundled_currency_signs`。错误响应保存在 `live/currency-listv2-anonymous-error.json`。

### 9.5 新增/更新的数据与图标文件、校验

| 路径（相对 `docs/qianji-4.7.0-data/`） | 内容 | 数量 / 校验 |
|---|---|---|
| `live/category-listv2.json` | `category/listv2` 原始响应 | `ec=200`，28 条一级分类 |
| `live/category-iconlist.json` | `category/iconlist` 原始响应 | `ec=200`，613 条（28 组 + 585 图标） |
| `live/asset-banklist.json` | `asset/banklist` 原始响应 | `ec=200`，911 条（632 银行 + 279 coin） |
| `live/currency-listv2-anonymous-error.json` | 匿名调用 `currency/listv2` 的错误响应 | `ec=9002`（`请求错误`） |
| `banks/icons/` | 632 条银行条目的 606 个唯一图标 PNG + `manifest.json` | 606 文件；全部合法 PNG；SHA-256 与 manifest 一致 |
| `coins/icons/` | 279 条 `type="coin"` 条目的 279 个唯一图标 PNG + `manifest.json` | 279 文件；全部合法 PNG；SHA-256 与 manifest 一致 |
| `category-icons/` | 28 条默认分类引用的 27 个唯一图标 PNG + `manifest.json` | 27 文件；全部合法 PNG；SHA-256 与 manifest 一致 |
| `categories.json` | 新增 `live_api`（`level1` 28 条、`level2=[]`、`icon_catalog` 585 项）+ 更新 `counts`/`known_gaps` | JSON 可解析；28 条与原始响应一致；27 个 `icon_file` 存在且哈希匹配 |
| `banks.json` | 新增 `live_api`（`banks` 632 条，含 `icon_file`）+ 更新 `counts`/`known_gaps` | 632 条；606 个 `icon_file` 存在且哈希匹配 |
| `currencies.json` | 新增 `live_api.coin_list`（279 条含 `icon_file`）与 `live_api.fiat_currency_list`（错误证据）+ 更新 `counts`/`known_gaps` | 279 条；279 个 `icon_file` 存在且哈希匹配 |

**校验结果（Observed）**：全部 JSON（3 个数据文件、3 个图标目录 `manifest.json`、4 个 `live/*.json`）经 `json.load()` 解析通过；912 个下载 PNG（606 + 279 + 27）全部通过 PNG 签名与尺寸解析（无 0 尺寸/空白文件，无下载失败）；每个条目引用的 `icon_file` 逐一存在且 SHA-256 与记录的 `icon_sha256` 一致；三个图标目录的磁盘文件集合与各自 `manifest.json` 的 `files` 键集合完全一致；下载图标总计 8.2 MiB。在线请求仅包含 3 个只读列表接口与 1 个被拒的 `currency/listv2` 探测（含参数变体），未执行 APK，未登录账号，未修改服务端数据。
