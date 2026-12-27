# App Lock and Local At-Rest Encryption

This document describes the 6-digit PIN app lock, the amount mask, and optional local at-rest encryption. E2EE and these are two independent tracks: the book only leaves the device on an end-to-end encrypted connection, and local at-rest encryption only determines whether this device's local copy (the ledger files and `Storage`) holds a second layer of ciphertext.

## Current State of Biometrics

nsh 0.7.2 has no biometric interface (neither the TS types, the nsh runtime, nor the mobile modules include `LocalAuthentication` / `BiometricPrompt`). Therefore this round uniformly provides a 6-digit PIN across all four platforms; the lock screen explicitly states "biometric interfaces are not yet available in this build." When nsh provides such an interface in the future, it will only be necessary to add one system verification before `unlock`, with the PIN still serving as a fallback and no change to the data format.

## PIN and Keys

`ext/wealth-native/src/security.rs`:

- Argon2 (default parameters) derives a 32-byte KEK from the PIN and a random 16-byte per-device salt.
- A fixed verification string is wrapped with AES-256-GCM as `p1.<nonce>.<ciphertext>`; the correct PIN can open it. Neither the PIN nor a hash of the PIN is stored here.
- Each installation generates a random 32-byte local data key (DEK), which is wrapped with the KEK as `k1.<nonce>.<ciphertext>`. Once local encryption is enabled, each file in `ledger/` and `captures/` is stored as `WEALTHS1`, the nonce and the raw ciphertext, and reminders, widgets, capture queue, AI endpoint, broker configuration, analytics layout, and Risk Lab cache in `Storage` are all stored as `l1.<nonce>.<ciphertext>` with an AAD of `wealth-local-v1`.
- The PIN is judged through GCM authentication rather than string comparison: a wrong PIN always pays the cost of a full Argon2 derivation and fails on the authentication tag.
- To change the PIN, the old PIN is verified first, then the same DEK is re-wrapped with the new PIN, without rewriting already-encrypted data.

The settings record itself is plaintext JSON under `wealth.security.settings`: `lockEnabled`, `localEncryption`, salt, verification string, wrapped DEK, auto-lock duration, mask preference, failure count, and `lockedUntil`. It contains no PIN, KEK, or plaintext DEK.

## Keys to Other Services

The key of the user's own AI (`wealth.capture.ai.key`) and remembered broker keys (`wealth.broker.credentials.*`) are never plain text in `Storage`, with or without a PIN. `secretSet` / `secretGet` in `src/settings/security.ts` seal them as `d1.<base64>` with AES-256-GCM (`ext/wealth-native/src/device_key.rs`):

- iOS and macOS: under a random 32-byte key in the Keychain (service `com.mslxl.pennygrid`, account `device-key`; development builds use `device-key-dev`). macOS may ask before a build with another signature reads it.
- Android: under a key that never leaves the Keystore (`android/capture/src/com/mslxl/pennygrid/DeviceKey.java`).
- Web, Windows and Linux: no such key. The keys are kept only with local encryption on, and otherwise until the app closes.

Local encryption, when on, wraps the value once more in `l1`; turning it off leaves `d1`, and deletes a key that has none. A value that cannot be opened, for example after moving the data to another device, counts as not entered.

## Lock Screen and Flow

- Once the lock is enabled, settings are read at startup; while locked, only the lock screen is rendered, `Wealth.reset()` / book reads are not called, and reminder and widget refreshes are not started. The book is only opened after unlocking.
- Leaving the app (`lifecycle` becomes non-active) immediately masks amounts; by default it re-locks after 1 minute, with immediate / 5 minutes / 15 minutes also selectable. Foreground idling locks after the same duration via a check every 30 seconds.
- Failure delays: 30 seconds on the 3rd failure, 1 minute on the 5th, 5 minutes on the 7th, and 15 minutes from the 9th onward. The delay is written to settings and still applies after a restart. During the delay, even the correct PIN is rejected until the time has passed.
- The advanced option "erase local data after 10 consecutive failures" is off by default. When enabled, the 10th failure deletes the ledger files and all `wealth.*` data and stays on the lock screen, prompting a restart, so that the running process's in-memory copy is not written back again.
- The amount mask is a global switch at the rendering layer: it masks by default while locked, and the settings card can temporarily "show amounts"; leaving the app again re-masks. When the lock is off, amounts are shown as usual.

## Local At-Rest Encryption

- Off by default, configured per device. Enabling it requires being unlocked (with the DEK in memory); it walks the app data in `Storage` other than the settings record, rewrites each plaintext value into `l1` ciphertext one by one, then records `localEncryption: true` and rewrites the ledger files sealed.
- Disabling it requires verifying the PIN again (even if currently unlocked). After verification the `l1` values and the ledger files are decrypted and written back without the local layer, then the disabled state is recorded. Before disabling the app lock, local encryption must be disabled first; otherwise after a restart there is no PIN to open the DEK.
- With local encryption enabled, `secureGet` / `secureSet` are the only read/write entry points for `Storage`, and `readLedgerFile` / `writeLedgerFile` for the ledger files; a write from a locked session without a DEK throws an error and never falls back to plaintext. Another window's write is announced by the new file's name under `wealth.ledger.saved`; the file is then read, opened and merged.
- After local encryption is enabled, widget snapshots become the original `w1` envelope wrapped in `l1` (two layers of encryption). The App reads them as before; home-screen widgets cannot, and say so. With only the app lock on, widgets stay but show no amounts.
- The recovery code does not contain the local encryption key: restoring on a new device recovers the E2EE identity and the book, while the DEK for local at-rest encryption stays on the original device. If the PIN is forgotten, the only option is to erase local data and rebuild from the recovery code.

## E2EE Is Unaffected

The local encryption switch does not change book commands, ACLs, epoch keys, or the relay protocol; `localEncryption` appears only in the local settings record, does not enter the Loro document, and does not participate in the recovery code. Tests can still see the `AES-256-GCM` E2EE Book header in the raw storage after local encryption is disabled.

## Tests and Verification

- Rust: `cargo test` 157/157, including PIN setup/verification, wrong PIN, re-wrapping, no plaintext in `l1`, wrong key, and tampering.
- `nsh test` 214/214, with new coverage of:
  - amount masking after enabling the PIN lock, showing amounts, immediate masking when backgrounded, immediate auto-lock, wrong PIN, and correct unlock;
  - the 30-second delay after 3 consecutive failures, with the correct PIN also rejected during the delay;
  - after enabling local encryption, the ledger starting with its sealed marker (`WEALTHS1` in the files, `l1.` in the `Storage` of headless tests), storage containing no plaintext amounts or summaries, the requirement to unlock to restore after a restart, the requirement to verify the PIN when disabling, and E2EE ciphertext still being present after disabling.
- Four-platform builds: web, macOS, Android APK, and iOS Simulator all package successfully.
- Mobile e2e: `android/capture/e2e.sh` and `ios/capture-extension/e2e.sh` pass.

## Limitations

- Biometrics are temporarily unavailable due to nsh 0.7.2, and the Keychain/Keystore only seals keys to other services, not the ledger; the current solution is a PIN fallback, and the lock screen states this truthfully.
- The amount mask affects only interface text; local storage itself is protected by E2EE (and optional local encryption).
- After locking, the loaded book object remains in the process (not displayed in the UI); local encryption protects the copy on disk. If stronger isolation is needed, the in-memory document can be cleared on top of this, at the cost of unlock speed.
- When data erasure occurs, the process is not actively terminated; the lock screen asks for a restart, and during that time the old in-memory snapshot is not written back to the cleared storage.
