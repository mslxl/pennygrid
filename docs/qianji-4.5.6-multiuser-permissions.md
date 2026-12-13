# Qianji 4.5.6: Multi-User Permission Model

> Question: How does the app manage permissions when there are multiple users?
> "Multi-user" has three meanings; Qianji touches all of them, and the mechanisms are completely different—they must be examined separately:
> ① **Multiple members within a shared book** (business permissions); ② **Multiple accounts on the same device** (data isolation); ③ **Android multi-user/work profile** (system layer).
> Evidence: `apktool_out/` (manifest and strings), `jadx_out/sources/` (JADX 1.5.6).

---

## 0. One-Sentence Conclusion

Qianji has **only one permission dimension: the book (Book)**. There is no per-module ACL and no role table; a role is derived by comparing whether you are the book's `userid` or its `memberId`, yielding **2 roles**. All privilege checks are done on the **client** (a toast appears when privilege escalation is detected), while the server only verifies ownership by `uid`. **Client-side protection can be bypassed; real access control depends on the server.**

---

## 1. The Three Kinds of "Multi-User"

| Meaning | How Qianji handles it | Key evidence |
|---|---|---|
| **Multiple members within a book** | Two roles: book creator + regular member; permission decided posting by posting based on bill ownership | `Book.isOwner()/isMember()`, `Bill.isOtherUserBill()` |
| **Multiple accounts on one device** | MMKV instances are per user; SQLite is a **single database** filtered by the `userid` column; **no database encryption** | `xa/c.d(1)` → `"kvu_" + userId`; `se/a.java:28` hard-codes the database name `"qianjiapp"` |
| **Android multi-user/work profile** | No special handling at all; no `sharedUserId`, no cross-user providers | `AndroidManifest.xml` has no `sharedUserId`; `allowBackup="false"` |

---

## 2. Shared Books: Two Roles + Posting-by-Posting Checks

### 2.1 There Are Only Two Roles, and They Are "Computed"

```java
// data/model/Book.java:285  —— 唯一角色判定（isMember 在 :281）
public boolean isOwner() {
    return TextUtils.equals(gb.b.getInstance().getLoginUserID(), this.userid);
}
// :281
public boolean isMember() {
    return !isOwner()
        && TextUtils.equals(gb.b.getInstance().getLoginUserID(), this.memberId);
}
```

- `Book.userid` = the creator; `Book.memberId` = the currently logged-in user (valid only when not the creator).
- **There is no role field, no permission bits, and no ACL table**. The `BookMember` entity has only `userId/name/avatar/bookId/vipType/vipEnd`—members themselves carry no permissions.

The only "role documentation" in the system is an explanatory bottom sheet (`BookDetailAct.java:285`):

| Role | String resource | Actual content |
|---|---|---|
| Creator | `book_member_owner` = Creator | "Has all permissions for this book, can add, modify, and delete the book's categories and budgets, and can invite others to join the book" |
| Regular member | `book_member_user` = Regular member | "Can only operate the book's categories, budgets, and recurring bookkeeping" |
| Supplemental note | `book_member_alert_tips` | "Members can only modify or delete bills **they recorded themselves**; other members' bills can be viewed but not modified or deleted" |

### 2.2 Bill Level: Readable, Others' Bills Not Editable

The check function (`Bill.java`):

```java
public static boolean isOtherUserBill(Bill bill) {
    return gb.b.getInstance().isLogin()
        && !TextUtils.isEmpty(bill.userid)
        && !TextUtils.equals(bill.userid, gb.b.getInstance().getLoginUserID());
}
```

Call sites cover all write operations (**read-only paths are not blocked**):

| Location | Behavior |
|---|---|
| `vd/u.java:388` | Delete another user's bill → `error_can_not_delete_other_bill` (cannot delete another user's bill) |
| `vd/u.java:412, 710` | Refund → `error_can_not_refund_other_bill` (cannot operate on another user's bill) |
| `BillBatchModifyActivity.java:22, 627` | Batch modify → `error_can_not_edit_other_bill` |
| `BillBatchDeleteActivity.java:22` | Batch delete → same as above |
| `BaoxiaoManageAct.java:1385` | Reimburse another user's bill → `error_can_not_baoxiao_other_bill` |
| `vd/u.java:1142`, `fi/o.java:190` | List/detail shows the member's avatar (readable marker) |

Note that `isOtherUserBill` requires a **logged-in state**: it is always `false` when logged out, and the concept of privilege escalation does not exist in local standalone mode.

### 2.3 Book Level: Only the Creator Can Change Structure

| Action | Restriction | Rejection string |
|---|---|---|
| Invite member | Non-owner rejected | `only_owner_can_share_book` "Only the book creator can invite others to join" |
| Edit book | Non-owner rejected | `error_can_not_edit_other_book` "Editing another user's book is not currently allowed" |
| Delete book | Non-owner rejected | `error_can_not_delete_other_book` "Deleting another user's book is not currently allowed" |
| Hide book | Non-owner rejected | `error_can_not_hide_other_book` "Hiding another user's book is not currently allowed" |
| Clear book data | Non-owner rejected | `error_can_not_ckear_other_book` "Clearing another user's book is not currently allowed" |
| Share the initial book | Always rejected | `can_not_share_default_book` "The initial book is private and sharing is not currently supported" |
| Join book | Invitation code valid for 5 minutes | `book_code_desc` "…'valid for 5 minutes'" |
| Leave book | You can leave yourself | `book_member_quite_tips` |
| Remove member | Performed by the creator on the book settings page (`BookDetailAct` → `BookDetailPresenterImpl.quite(bookId, userId)`) | `book_member_remove_tips` |

"Leave" and "remove" are the **same endpoint** in the code: `book/quit`, with parameters `(uid, bookId, targetUserId)`.

### 2.4 Categories/Budgets/Recurring Bookkeeping: Members Can Change

- **Categories**: in `ui/category/manage/a.java`, `isOwner` appears **0** times, so members can add, delete, and modify.
- **Recurring bookkeeping**: in `repeat/RepeatHomeAct.java` and `repeat/repeattask/submit/RepeatTaskSubmitAct.java`, `isOwner` likewise appears **0** times.
- **Budgets**: the gate in `BudgetManageAct.t0()` is **VIP status, not role**—

```java
// budget/BudgetManageAct.java:1209
public final boolean t0() {
    if (gb.b.getInstance().isVip()) return true;
    Book currentBook = de.k.getInstance().getCurrentBook();
    return currentBook.isMember() && !currentBook.isExpiredAsMember();
}
```

The call sites are at `onAddCategory`/`onEditCategory`/`onEditFull` (`:125/140/156`), always in the form:

```java
if (!t0()) {
    if (ek.c.checkVipToastOnly(activity)) return;   // toast「未开通/已过期」并中断
}
// 继续编辑
```

**Net effect** (exhausting both branches):

| User state | `t0()` | Result |
|---|---|---|
| VIP | true | Allowed |
| Not VIP, but a regular member of someone else's book and the book has not expired | true | **Allowed (VIP check skipped)** |
| Not VIP, and is the book creator / expired / standalone | false | Show the membership prompt and abort |

So "a member can change someone else's book budget even without a membership" holds; but **the creator cannot use budgets without a membership of their own**. Permissions and payment status intersect here, which is the least intuitive part of this model.

But there is a cross-member constraint: **when deleting a category, if it contains other users' bills, it cannot be deleted**.

```
msg_delete_category_with_bills_both        - This category will be deleted, but it contains %1$d bills from other users that cannot be deleted; only the %2$d bills you recorded will be deleted.
msg_delete_category_with_bills_only_other  - This category will be deleted, but the %1$d bills from other users under it will not be deleted.
msg_delete_category_with_count_other3      - If you insist on deleting the category, first ask the other members of the book to migrate all bills under this category before it can be deleted.
```

Default categories (`editable != 1`) are never deleted, only migrated.

### 2.5 Membership Expiry "Infects" the Book

```java
// Book.java:273/277
public boolean isExpiredAsOwner() {
    return !isDefaultBook() && gb.b.getInstance().isVipExpired() && isOwner();
}
public boolean isExpiredAsMember() {
    return this.expired == 1 && isMember();     // 服务端下发的 expired 标志
}
```

Both directions lock the book:
- The creator's membership expires → the entire book becomes invalid for them (`ek/c.java:50`);
- After the creator expires, **members are blocked too**: `book_vip_expired_as_member_guide` "The creator of this book no longer has an active membership and it cannot be used further; the other party needs to reactivate their membership."

This is the most counterintuitive rule in the permission model: **a member's usability depends on the bill owner's payment status**.

### 2.6 Member-Dimension Read-Only Surfaces

- The member filter `BookMemberFilter` (key = `"members"`) is used only for statistics/list filtering and does not participate in authorization.
- The statistics page can break down by member (`ug.g.memberStats`, pie chart P3).
- Source of `Bill.username`: `dbhelper.n.repairMissingUsernames()` backfills it from the `book_member` table by `(bookId, userId)`; that is, member nicknames are **locally cached**.

---

## 3. Multiple Accounts on One Device: Split KV, Not Split Databases

### 3.1 The Database Is Single and Shared

```java
// se/a.java:28
new DaoMaster(new dbhelper.w(context, "qianjiapp", null)
        .getWritableDatabase()).newDaoSession();
```

The database name is hard-coded as `"qianjiapp"` and **does not change with the account**. The tables `user_bill`, `user_asset`, and `user_book` all have a `userid` column and are isolated through query conditions:

- Cross-book queries: `UserId = ? AND BookId = ?`
- Book-specific queries: `BookId = ?` (**userid is not restricted**, otherwise member bills would be invisible)

### 3.2 KV Is Instanced per Account

```java
// xa/c.java:42
xa.d dVar = new xa.d("kvu_" + userKey);   // 每个用户一个 MMKV 实例
```

There is also a system-level instance `kv_system` (`d(0)`) storing account-independent switches. `onLogout()` only clears the **in-memory cache** (`ue/c.java:268` resets a row of `-1` flags), not the database.

### 3.3 Consequences of Switching Accounts

`gb/b.logout()` → `la/a.onLogout()` → clears `login_user_info`, sends `ACTION_ACCOUNT_LOGIN_CHANGED` → `MainActivity.recreate()`.

Because the database is neither partitioned nor cleared:
- **The previous account's bills remain on the device**, merely hidden by the `userid` filter;
- If the device is rooted/debugged, SQLite is **plaintext** (`allowBackup=false` prevents backups, not local reads);
- Although `dp/b.java` contains SQLCipher adapter code, the business layer **never calls it** (the `OpenHelper` constructor takes no encryption parameters), i.e., **database encryption is not enabled**.

---

## 4. Android Multi-User / Work Profile

| Item | Status |
|---|---|
| `sharedUserId` | Not declared |
| Cross-user ContentProvider | None; all 5 providers use their own `com.mutangtech.qianji.*` authorities |
| Multiple processes | Only `:widgetProvider` (widget refresh), sharing the same UID and data directory |
| Backup/migration | `allowBackup="false"`, no `dataExtractionRules` |
| File sharing | `FileProvider` ×2 plus one from the Weibo SDK, `exported=false` + `grantUriPermissions` |

Conclusion: **Android multi-user is not detected**. Installing a copy in a work profile produces a completely independent instance with no data exchange with the primary user.

---

## 5. Where Permission Checks Live: Entirely on the Client

Taking book deletion as an example:

```java
// BookDetailAct.java:315
if (!book2.isOwner()) {
    bb.n.d().i(this, R.string.error_can_not_delete_other_book);
    return;                        // ← 只是 toast + return
}
BookDeleteAct.start(this, book);
```

The server only receives `book/delete` + `uid` and **re-checks ownership on the server side** (this report cannot verify the server implementation; it can only state that the client does not hard-block).

This means:
- An attacker can send requests directly after hooking/modifying packets; success depends on the server.
- But **offline data** (other users' bills already synced locally) is **readable** on the client: `isOtherUserBill` only blocks writes, not reads.

---

## 6. Design Assessment

**What Works Well**
- Using the "book" as the sole permission boundary keeps the model minimal and avoids a role table;
- Posting-by-posting checks (`isOtherUserBill`) fit bookkeeping better than "read-only for the whole table": members can edit their own and view others';
- Membership expiry locks the book in both directions, preventing "one person pays, everyone freeloads";
- Protecting other users' bills from being deleted along with a category is a rare but correct detail.

**Risks**
1. **No visible evidence of strong server-side validation**: every rejection is a local toast, and the client does no hard blocking;
2. **Multiple accounts share a plaintext database**: old data remains on disk after switching accounts, and `userid` is only logical isolation;
3. **Member permissions cannot be fine-tuned**: only owner/member levels exist, so "read-only member" and "statistics-only member" are impossible;
4. **Member usability depends on the creator paying**, a single point of dependency for members;
5. **`isOtherUserBill` depends on login state** and returns `false` when logged out; the concept of "someone else's bill" does not exist in local mode—if the login state is abnormal (token expired but data present), the permission check becomes ineffective.

---

## 7. Unverified Items

| Item | Notes |
|---|---|
| Server-side permission checks | Only request parameters (`uid`) are visible; the server implementation is not |
| **Usage-count** limit for invitation codes | The string only says valid for 5 minutes; no usage cap was seen |
| Member count limit | No client-side constant; whether the server limits it is unknown |
| Concurrent writes to the same bill from multiple clients | There is `billid` conflict handling (`conf_ids`), but permission-conflict behavior (two people modifying the same bill of their own simultaneously) is unverified |
