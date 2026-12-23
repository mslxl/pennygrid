# Encrypted .pennygrid, four-level deletion, and Owner transfer

This document explains the `wealth-export-v1` backup package, the four levels
of local data lifecycle deletion, and the ACL revision and epoch rotation when
an Owner transfers ownership. They share the same Profile / Book / ACL
document and do not introduce a second book.

## Encrypted .pennygrid

The export entry point is the "Backup and data lifecycle" card at the end of
Settings; the native interface is
`exportWealth(passphrase) / importWealth(passphrase, recoveryPhrase, package)`.

The outer layer is a JSON package:

- `format: "wealth-export-v1"`, `schema: 1`, `created_at`;
- `data`: the entire book snapshot sealed with a random 32-byte file key
  (`Ledger::export()`, schema 3), with AAD `wealth-export-payload-v1`;
- `root`: the file key is sealed with the identity recovery root. The recovery
  code derives the same root, so it can be opened without a passphrase;
- `passphrase`: optional `x1.<salt>.<nonce>.<ciphertext>`, deriving a KEK with
  Argon2 (default parameters) from a passphrase of at least 8 characters and a
  random 16-byte salt per package, then sealing the file key with AES-256-GCM.

The package contains the Profile, Book, ACL, and the necessary key material:
the Profile has the identity root, device certificate, and local device key;
the Book is an end-to-end encrypted Loro snapshot; the ACL is the signed
revision chain and epoch keys. They are all inside the `data` ciphertext; the
outer layer exposes only the format version. There is no recovery code
plaintext, `relay` token, or plaintext amount / description. The package
itself must be kept like key material: anyone who has the package and knows
the passphrase (or recovery code) can fully restore the book.

During import, the format and schema are checked first, then the passphrase or
recovery code is used to decrypt the file key and open `data`, and finally the
existing `Ledger::import` validation is followed: only after each book's ACL
revision chain, device certificate, state hash, epoch commitment, and the
Book's AES-256-GCM header all pass is the local document replaced. Therefore
corrupted, tampered, wrong-passphrase, or wrong-recovery-code input never
results in a half-import.

Export writes first to `${dataDir}/backups/pennygrid-<date>.pennygrid`, then opens
the system share sheet; when sharing is unavailable, it copies the ciphertext
to the clipboard. On the web, where there is no local data directory, it
copies directly. The UI shows the entire ciphertext and a "Copy backup
ciphertext" button for manual saving. Import supports both a file
picker and pasting ciphertext.

## Four-level deletion

Each level has different boundaries; the UI shows the impact at every level
before executing, and does not promise remote complete deletion.

1. **Delete this device's copy** (`deleteLocalBook`): deletes this book's Book,
   ACL, and cache on this machine, and removes it from the Profile's book index
   and relay state. Other devices, backups, and exports are unaffected. If this
   is the only copy and there is no backup, the data will be lost. Deleting the
   current book switches to the next one; when there is no next book, a new
   empty book is generated with the current identity, and the app remains
   usable.
2. **Leave a shared book** (`leaveBook` / `processLeaveRequest`): a non-Owner
   member first signs a `wealth-leave-v1:` request with the current device
   key, returns it to the user to hand to the Owner, and then deletes the local
   copy. The Owner pastes the request in their own "four-level deletion" area;
   the native side verifies the signature with that device's public key in the
   ACL, then invokes the revoke logic: the ACL removes the member, revokes
   their device, and rotates the epoch. If sending the request fails, the UI
   keeps the request text instead of silently discarding it. Old copies,
   exports, and backups that the leaver already saved may still remain on their
   device.
3. **Owner deletes the book** (`deleteBook`): the Owner must enter the full
   book name. The native side appends a `book_deleted` audit to the ACL and
   writes `deleted_at_rev`, then signs a revision; the returned sync package is
   the tombstone. It then deletes the local copy. Copies on other devices, in
   relay queues, in backups, and in exports are not recalled remotely; the
   tombstone can be handed to other devices via a sync package, but they may
   still keep historical copies.
4. **Destroy the local profile** (`destroyProfile`): the preconditions are that
   every book the user owns has been transferred or deleted, there are no
   shared members, and the books have no activity; all shared books have been
   left. The native side resets three documents and generates a brand-new
   identity and 24-word recovery code; the TypeScript side clears
   `wealth.*` / `risk-lab:*` storage, app lock settings, and local encryption
   keys, then saves new empty books. There is no server-side account to delete;
   other members' devices, backups, and exports are out of control.

The export entry point before destruction is always at the top of the same
card; on failure it stays in the original state and shows the reason.

## Owner transfer

`transferOwner(targetUserId, oldOwnerRole)` is available only when the current
device is the Owner:

- The target must be an active Editor in the ACL and have at least one active
  device;
- Write the next epoch first and retire the current epoch;
- The same ACL revision points `owner_user_id` at the target and changes the
  target's role to `owner`;
- The old Owner is handled according to `oldOwnerRole`: `editor` / `viewer`
  stay active but are demoted; `leave` marks the member and all devices as
  revoked;
- The audit writes `owner_transferred` and `epoch_rotated`, then the old
  Owner's device signs it.

`verify_acl` originally allowed only "the current owner's user" to sign any
revision; after a transfer, historical revisions are signed by the old Owner,
so validation changed to judge by the owner each revision declares for itself.
There is also a strict `check_owner_transfer_revision`: only the previous
Owner themselves may sign one transfer; the target must be an active Editor of
the previous version and an active Owner of the current version; members other
than the old and new Owner are completely unchanged; the epoch must be exactly
one more and the old epoch must be retired in this revision. The old Owner's
subsequent signatures are checked as ordinary member revisions and can no
longer change roles, members, or epochs.

After the transfer completes, the old Owner device's management entry
disappears; if "Leave" is chosen, their device is revoked. The new Owner's
device obtains the new epoch key through the existing relay key package /
device direct connection; if it needs to continue writing before receiving the
new key, it can first rotate the epoch once more as Owner and seal it with its
own recovery root (test environments with a single profile on one machine
share the same recovery root, so both paths can read).

## Relay token and free quota

The same home page already has a "Relay and offline catch-up"
card:

- Anonymous tokens show only the last 6 characters; the full value is stored
  only on this machine;
- Free quota: 1 GiB ciphertext, 30-day offline queue, up to 10 devices;
- Shows used ciphertext / quota percentage; when exceeded, the relay pauses new
  ciphertext while P2P direct connections still work;
- Official hosting, self-hosting, and custom addresses share the same E2EE
  protocol; the relay can only see a mailbox name derived from the owner and the
  book, the owner's public key, members and roles, epoch,
  ciphertext size, and time (for personal books it only sees a random email).

## Tests and verification

- Rust: `cargo test` 164/164. New coverage:
  - passphrase sealing / wrong passphrase / short passphrase;
  - `.pennygrid` round trip, no plaintext amounts or descriptions, no
    `root_secret`;
  - opening a passphrase-less backup with a recovery code;
  - Owner transfer's ACL revision, epoch +1, old Owner demotion and loss of
    management rights;
  - deleting the local copy switches books, Owner deletion requires entering
    the book name and returns a tombstone;
  - a signed leave request is verified and then revokes the member and rotates
    the epoch;
  - the empty-book precondition and identity update for destroying a profile.
- `nsh test` 224/224. New coverage:
  - exporting the encrypted package, the package contains no amounts /
    descriptions / recovery root, a wrong passphrase is rejected, and import
    restores after a book change;
  - after Owner transfer the current role is downgraded to read-only, epoch +1,
    the management entry disappears;
  - deleting the local copy, Owner deletion by entering the book name and
    signing a tombstone.
- `nsh check` passes; web, macOS, Android APK, and iOS simulator builds pass.
- Mobile accessibility capture e2e: `app/android/capture/e2e.sh` and
  `app/ios/capture-extension/e2e.sh`.

## Limitations

- `.pennygrid` is a complete recovery package, not a lightweight "export just one
  book" format; it contains key material such as device private keys and must
  be kept like key material.
- Remote deletion relies on sync or manually passing the tombstone / leave
  request; there is no server-side remote wipe; backups, exports, and other
  members' historical copies cannot be recalled.
- The new Owner's key package after transfer depends on the existing relay /
  direct-connection handshake; in a single-machine offline environment, ACL and
  epoch behavior can only be verified through role switching on the same
  profile.
