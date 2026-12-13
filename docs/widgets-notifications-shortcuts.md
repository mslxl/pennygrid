# Widgets, Notifications, and Shortcuts

Read-only widgets, five local-only reminders, and shortcut entry points on Android/iOS. Everything is derived from the **book as of the machine's last sync**; widget previews do not read Loro or go online, and reminders do not depend on server-side push.

## 10 read-only widgets

| ID | Name | Form factor | Scope | Lock screen |
| --- | --- | --- | --- | --- |
| `widget.networth` | Net worth | Small/medium/large | Book | Supported |
| `widget.daily` | Daily info | Small/medium | Book | Supported |
| `widget.month` | Monthly summary | Small/medium | Book | — |
| `widget.budget` | Budget | Small/medium | Budget | Supported |
| `widget.heatmap` | Spending heatmap | Medium/large | Last N months | — |
| `widget.recent` | Recent X days | Medium/large | Last N days | — |
| `widget.monthbars` | Monthly bars | Medium/large | Current month | — |
| `widget.card` | Credit-card interest-free period | Small/medium | Credit card | Supported |
| `widget.invest` | Portfolio | Small/medium | Portfolio | — |
| `widget.goal` | Goal progress | Small/medium | Goal | — |

Each instance (`wealth.widget.instances`) stores independently:

- `bookId`: which book it is bound to; switching books does not mix data.
- `showAmounts`: whether this instance shows amounts.
- `lockScreen`: whether to place it on the lock screen; off by default.
- `lockScreenAmounts`: whether amounts are still shown on the lock screen; **off** by default, so the lock screen hides amounts by default.
- `scope`: the object selection for budget/credit card/portfolio/goal/days/months, etc.

`visibleMoney()` is the single masking check: when `!showAmounts` or "lock screen without lock-screen amounts allowed", it returns `null` and the UI shows only a placeholder; the raw numbers remain in the encrypted snapshot, and masking is done at the rendering layer.

## Snapshots and encryption

The main App generates a snapshot when the book changes, when it returns to the foreground, and when the widget panel opens (1.2-second debounce), writing one envelope per book:

```
wealth.widget.snapshot.<bookId> = "w1.<base64 nonce>.<base64 ciphertext>"
```

- Algorithm: AES-256-GCM; AAD is fixed as `wealth-widget-v1`.
- Key: 32-byte random key, stored in `wealth.widget.key`, on this machine only.
- Plaintext: a versioned `WidgetSnapshot` (net worth and 90-day curve, today's/month's income and expenses, budget, last N days, each day of the current month, heatmap, credit card, portfolio, goals, generation time).
- Read: `loadWidgetSnapshot(bookId)` only opens the envelope in storage; if it cannot be opened or the version/book does not match, it returns `null` and does **not** fall back to the live book.
- Cleanup: when refreshing the current book, snapshots left by other books are deleted, so switching books does not read an old book.

Extensions (future native widget renderers) receive only this envelope; they do not touch the Loro document and have no network capability.

### Why the widget panel is inside the App

nsh 0.7.2 has no WidgetKit, Glance/AppWidget, or App Group bridge, and no interface for registering widget extensions with the system. So this round delivers:

- the complete 10-widget catalog, instance configuration, and amount/lock-screen semantics;
- the encrypted snapshot contract and refresh logic;
- the in-App widget gallery and real previews (data only from the envelope);
- system-level shortcut entry points on Android and iOS (see below).

Native home-screen/lock-screen widgets must wait until nsh provides widget extensions or App Groups; the snapshot format will not need to change then. Android also has no standard lock-screen widgets at present; the shortcut entry point is handled by a QS tile.

## Five local-only reminders

| Type | Trigger |
| --- | --- |
| Daily record | No activity yet today, at the configured daily time |
| Plan pending confirmation | A plan occurrence in pending-confirmation mode comes due |
| Credit-card statement | Three days before the due date (T-3) and on the due date |
| Loan repayment | One day before the due date (T-1) and on the due date |
| Budget threshold | Crossing 80% / 100% (and custom budget thresholds) |

- All are computed from on-device data (`dueReminders()`), with no server-side scheduling; nsh cannot schedule system notifications, so while the App is running it checks every 60 seconds, and recomputes on book change, return to the foreground, and manual "Check".
- **Do not disturb**defaults to 22:00–08:00 and can be turned off or have its times changed; reminders that fall within do-not-disturb are postponed to the end time, and the status line shows "In do-not-disturb; reminder postponed to …".
- **Deduplication**: each reminder has a stable key and is shown only once per cycle; the plan occurrence, statement date, budget threshold, and date together determine the key.
- **Notification actions**: nsh notifications only have "tap to open", with no system action buttons. After a tap, the App opens the corresponding confirmation page and raises the local action sheet:
  - Open confirmation page (go to the plan/statement/budget, etc. target)
  - Skip today (`daily-skip`)
  - Do not remind again this cycle (`budget-mute`, etc.)
  - Later (1 hour)
- Notification text hides amounts by default; only after the "Show amounts" toggle is on are amounts written into the notification body.

Settings and deduplication state are stored in `wealth.reminders.settings` and `wealth.reminders.state` respectively.

## Shortcut entry points and deep links

All use `wealth://` deep links, routed inside the App by `links.ts`:

| Link | Destination |
| --- | --- |
| `wealth://add?amount=&description=&account=&kind=` | Record (prefilled, not written) |
| `wealth://capture?payload=<base64url>` | Pending-confirmation record from accessibility capture/sharing |
| `wealth://screenshot` | Screenshot record entry point (import page) |
| `wealth://search` | Activity list |
| `wealth://budget/<id>`, `goal/<id>`, `plan/<id>`, `loan/<id>` | Corresponding object on the plan page |
| `wealth://card/<accountId>` | Account details on the home page |
| `wealth://portfolio/<id>` | Investment portfolio |
| `wealth://plan-review` | Catch-up review |

All links only navigate or prefill; writing still requires user confirmation inside the App.

### Android

`app/android/capture.aar` adds three kinds of entry points to the manifest:

- **QS tile** `CaptureTileService`: a tap opens `wealth://screenshot`; it does not take a screenshot or capture the screen. The tile reports `STATE_INACTIVE` in `onStartListening`; since Android 14 it uses a `PendingIntent` to call `startActivityAndCollapse`.
- **Share target** `ShareActivity`: `ACTION_SEND` text is converted into the same text snapshot as accessibility capture, while images open the screenshot entry point; it only generates pending-confirmation records and does not write to the book.
- **Static shortcuts** `res/xml/shortcuts.xml`: Record / Screenshot record / Search, all `ACTION_VIEW` with explicit package names.

nsh 0.7.2 only **concatenates** the AAR manifest into the APK and does not perform the Android Manifest Merger. Static shortcuts must be attached to the launcher activity, so the AAR redeclares `com.longbridge.nsh.AppActivity`, carrying nsh's `MAIN/LAUNCHER`, `wealth` scheme filters, and launch attributes verbatim; if only meta-data is added without the filters, the latter declaration overrides the filters in the parser and the app loses its icon. This must be rechecked whenever nsh's manifest is changed or nsh is upgraded.

### iOS

`app/ios/capture-extension` is an App Intents extension:

- `CaptureScreenshotIntent`: on-device Vision OCR + optional BYOK, opens `wealth://capture`.
- `AddRecordIntent` / `OpenCaptureIntent` / `SearchRecordsIntent`: open `wealth://add`, `wealth://screenshot`, `wealth://search`.
- `ConfigureBYOKIntent`: stores the endpoint/model/Key in the extension's Keychain.
- `WealthShortcuts` registers Siri/Spotlight/Shortcuts phrases for the three entry points; on iOS 18 a "Shortcuts" control can be added to Control Center to run them.

iOS's Share Extension and native Control Center widgets are still limited by nsh: nsh can only carry ExtensionKit App Intents extensions, cannot register a Share Extension, and has no WidgetKit widgets.

## Verification

- `nsh test`: widget catalog and encrypted envelope, amount masking, do-not-disturb postponement and deduplication, action sheet, deep-link routing.
- `nix develop -c bash app/android/capture/e2e.sh`: accessibility capture → pending confirmation → confirm to write to the book.
- `nix develop -c bash app/ios/capture-extension/e2e.sh`: OCR link → pending confirmation.
- On Android, additionally verified with `adb`: the launcher resolves uniquely, the three static shortcuts are read by ShortcutService, the QS tile opens the screenshot entry point, and the share target generates a pending-confirmation record.
