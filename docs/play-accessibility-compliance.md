# Google Play Accessibility Service Compliance Statement

This document is a draft statement submitted with the package when Pennygrid is submitted for review, corresponding to the "accessibility capture auto-recording" feature. For implementation details, see
[android-capture.md](android-capture.md).

## Purpose

Pennygrid's accessibility service (`com.mslxl.pennygrid.capture.CaptureService`) does only one thing: after the user
**actively enables** it, it reads the **success-page text** of a payment app selected by the user, generates a
pending-confirmation recording candidate, and hands it to Pennygrid for the user to verify. It does not operate any
app on the user's behalf.

The service is not an accessibility tool (`android:isAccessibilityTool="false"`) and does not meet the exemption
criterion of "helping users with disabilities use this app", so the following items are prepared in accordance
with Play's Accessibility API policy.

## Why the Accessibility API Is Needed

Payment apps do not expose to third parties a general-purpose interface for "what was just paid"; notification
listening, floating windows, or screenshot OCR cannot reliably obtain the merchant and amount, and are more
intrusive. The accessibility API is the only way to let users verify a payment without transcribing it manually.

## What It Does Not Do

- **Does not automatically record.** The page only becomes a pending-confirmation record. A book entry is generated
  only after the user saves the filled-in record form in this app; if the user does not confirm, ignores it, or
  exits, nothing is written.
- **Does not perform actions.** The service does not tap, type, scroll, or go back, nor does it trigger payments or
  transfers.
- **Does not impersonate.** The service declares itself under this app's own package name `com.mslxl.pennygrid` and
  does not use the package names of system components, payment apps, or other vendors. The allowlist matches by
  **exact package name**, without fuzzy or prefix matching.
- **Does not read sensitive fields.** It skips `isPassword` nodes; it reads only text and content descriptions, does
  not read password fields, does not take screenshots or record the screen, and does not perform OCR.
- **Does not collect unrelated pages.** It monitors only allowlisted payment apps, and generates a snapshot only
  when the page contains a success indicator such as "Payment Successful", "Payment Complete",
  or "Transaction Successful". Chats, bill lists, in-progress payment, and failure pages are not
  processed.
- **Does not access the network or write to disk.** The service itself does not access the network or write files;
  the snapshot is handed to Pennygrid only through a `pennygrid://capture` intent explicitly targeting this app's
  package name (`setPackage("com.mslxl.pennygrid")`), bypassing the system chooser, and is not received by other
  apps.

## Data Flow and Retention

```
Payment app success page text
  → pennygrid://capture intent explicitly targeting this app (text only; no disk writes, no screenshots/accounts/passwords)
  → deterministic rules in this app (offline, no model calls)
  → only if the user set up their own AI: page text the rules could not read → the user's endpoint
  → on-device pending-confirmation queue (nsh Storage)
  → user confirmation → local book (Loro, optional user-owned sync)
```

The pending-confirmation queue is stored on-device and protected by the app sandbox like the book. Entries are
removed from the queue after confirmation or dismissal; the same page is not added again within 24 hours. If the
user leaves them unprocessed for a long time, the queue retains at most 50 entries and older records are discarded.

## The User's Own AI

Disabled by default. The switch in Settings → Automatic capture says, before it is turned on, that pages the
local rules cannot read are sent automatically and that their text goes to the address the user enters. Only
after the user turned it on and entered an endpoint and model does the app send the text of unknown-source or
low-confidence pages to that endpoint, chosen and operated by the user or their provider. Nothing goes to the
developer's servers. The accessibility service itself still does not access the network and takes no
screenshots. Pages already recognized locally are never sent; AI results are capped below 80 in confidence and
still require user confirmation. Pages that waited from before are sent only when the user asks for it.

## User Control

- The service can only be enabled manually by the user in the system "Accessibility" settings; the app
  provides an entry point to the settings and an explanation of the purpose.
- After the service is disabled, no pages are read; existing pending-confirmation records still require the user to
  confirm or dismiss each one.
- Uninstalling the app deletes the on-device pending-confirmation queue and book data.

## Submission Materials Checklist

- Demo video: enable the service → open the test page/payment success page → a pending-confirmation record appears
  → the activity entry appears after confirmation.
- Accessibility service declaration: purpose, monitored package names, `isAccessibilityTool=false`, and a statement
  that no actions are performed.
- Privacy policy: explains local processing of accessibility-capture data, what is sent to the user's own AI, and the retention period.
- Test package note: `com.mslxl.pennygrid.capturetest` is a test page bundled with the app, installed only in emulator
  test scripts, not distributed with the official package, and not part of any real payment app.

## Points Requiring Re-review When Changed

- Expanding the allowlist, reading new event types, or adding automatic actions or automatic network access will
  change the conclusions of this statement.
- The user's own AI changed from a copied request to automatic requests: before the next submission, re-evaluate the "User Data"
  policy (prominent disclosure and consent) and the data safety form against the text above.
- Sending anything other than the page text, or sending it before the user turned the AI on, needs another review.
