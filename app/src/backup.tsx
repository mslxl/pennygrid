// Encrypted `.wealth` backup/restore and the four deletion levels. Every
// package carries Profile, Book and ACL inside one AES-256-GCM ciphertext; the
// file key is wrapped by the recovery root and, optionally, a passphrase. The
// deletion copy is deliberately explicit: a local copy, a shared-book exit, an
// Owner tombstone, and destroying the local profile each have their own
// boundary and their own warning.

import { Clipboard, Picker, Share, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { errorText, lt } from "./i18n-runtime";
import { mkdir, writeFile } from "fs/promises";
import process from "process";
import { lockEnabled, verifyPin } from "./security";
import {
  deleteBook,
  deleteLocalBook,
  destroyProfile,
  exportWealthPackage,
  importWealthPackage,
  leaveBook,
  processLeaveRequest,
  shown,
  today,
} from "./state";
import { Button, Card } from "./ui";

const passphrase = signal("");
const recovery = signal("");
const packageText = signal("");
const pasted = signal("");
const message = signal<string | null>(null);
const busy = signal(false);

type BookAction = { kind: "local" | "leave" | "delete"; id: string; name: string; role: string };
const bookAction = signal<BookAction | null>(null);
const confirmName = signal("");
const leaveRequest = signal("");
const leaveInput = signal("");
const leaveMessage = signal<string | null>(null);

const destroyWord = signal("");
const destroyPin = signal("");
const destroyMessage = signal<string | null>(null);

function clean(reason: unknown): string {
  return errorText(reason);
}

async function exportBackup() {
  if (passphrase().trim().length < 8) {
    message.set(t("backup.passphraseTooShort"));
    return;
  }
  busy.set(true);
  try {
    const text = exportWealthPackage(passphrase());
    packageText.set(text);
    const dir = process.dataDir;
    if (dir === null) {
      await Clipboard.writeText(text);
      message.set(t("backup.copiedClipboard"));
      return;
    }
    await mkdir(`${dir}/backups`, { recursive: true });
    const path = `${dir}/backups/wealth-${today()}.wealth`;
    await writeFile(path, text);
    if (!(await Share.available())) {
      await Clipboard.writeText(text);
      message.set(t("backup.savedAndCopied", { path }));
      return;
    }
    const result = await Share.show({ title: t("backup.shareTitle"), files: [path] });
    message.set(
      result.action === "shared"
        ? t("backup.exported", { path })
        : t("backup.saved", { path }),
    );
  } catch (reason) {
    message.set(clean(reason));
  } finally {
    busy.set(false);
  }
}

function restore(text: string) {
  const failure = importWealthPackage(passphrase(), recovery(), text);
  if (failure !== null) {
    message.set(failure);
    return;
  }
  message.set(t("backup.restored"));
  passphrase.set("");
  recovery.set("");
  pasted.set("");
  packageText.set("");
}

async function importFile() {
  busy.set(true);
  try {
    const [picked] = await Picker.pickFiles({
      filters: [{ name: t("backup.shareTitle"), extensions: ["wealth"] }],
      maxSize: 16 * 1024 * 1024,
    });
    if (!picked || !picked.file) return;
    if (picked.status === "tooLarge") {
      message.set(t("backup.tooLarge"));
      return;
    }
    const bytes = new Uint8Array(await picked.file.arrayBuffer());
    restore(new TextDecoder().decode(bytes));
  } catch (reason) {
    message.set(clean(reason));
  } finally {
    busy.set(false);
  }
}

function confirmBookAction() {
  const action = bookAction();
  if (!action) return;
  if (action.kind === "local") {
    const failure = deleteLocalBook(action.id);
    message.set(failure ?? t("backup.localDeleted", { name: action.name }));
  } else if (action.kind === "leave") {
    const result = leaveBook(action.id);
    if (result.error !== null) {
      message.set(result.error);
    } else {
      leaveRequest.set(result.request);
      message.set(t("backup.left", { name: action.name }));
    }
  } else {
    const result = deleteBook(action.id, confirmName());
    if (result.error !== null) {
      message.set(result.error);
      return;
    }
    leaveRequest.set(result.tombstone);
    message.set(t("backup.deleted", { name: action.name }));
  }
  bookAction.set(null);
  confirmName.set("");
}

async function destroyLocalProfile() {
  const word = t("backup.confirmWord");
  if (destroyWord().trim() !== word) {
    destroyMessage.set(t("backup.confirmWordRequired", { word }));
    return;
  }
  if (lockEnabled() && !verifyPin(destroyPin())) {
    destroyMessage.set(t("backup.wrongPin"));
    return;
  }
  busy.set(true);
  const failure = await destroyProfile();
  busy.set(false);
  destroyMessage.set(
    failure ?? t("backup.profileDestroyed"),
  );
  if (failure === null) {
    destroyWord.set("");
    destroyPin.set("");
    leaveRequest.set("");
    packageText.set("");
  }
}

export function BackupCard() {
  const books = () => shown().books;
  const owner = () => shown().acl.role === "owner";
  return (
    <View testID="backup-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("backup.title")}</Text>
          <Text class="text-xs text-muted-foreground">
            {t("backup.detail")}
          </Text>
          <Text testID="backup-message" class="text-sm text-foreground">
            {message() ?? t("backup.noMessage")}
          </Text>
        </View>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("backup.exportSection")}</Text>
        <Input
          testID="backup-pass"
          value={passphrase()}
          placeholder={t("backup.passphrasePlaceholder")}
          masked
          onChange={(event) => passphrase.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          testID="backup-export"
          label={t("backup.exportButton")}
          disabled={busy()}
          onPress={() => void exportBackup()}
        />
        <If when={packageText() !== ""}>
          <View class="gap-1">
            <Text class="text-xs text-muted-foreground">
              {t("backup.manualSave")}
            </Text>
            <View selectable class="rounded-(--radius) border border-border bg-background p-2">
              <Text testID="backup-package" class="text-xs leading-5 text-foreground">
                {packageText()}
              </Text>
            </View>
            <Button
              testID="backup-copy"
              label={t("backup.copyButton")}
              variant="ghost"
              onPress={() => void Clipboard.writeText(packageText())}
            />
          </View>
        </If>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("backup.restoreSection")}</Text>
        <Input
          testID="backup-import-pass"
          value={passphrase()}
          placeholder={t("backup.importPassPlaceholder")}
          masked
          onChange={(event) => passphrase.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Input
          testID="backup-import-recovery"
          value={recovery()}
          placeholder={t("backup.recoveryPlaceholder")}
          onChange={(event) => recovery.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <View class="flex-row gap-2">
          <Button
            testID="backup-import-file"
            label={t("backup.chooseFile")}
            variant="ghost"
            disabled={busy()}
            onPress={() => void importFile()}
          />
        </View>
        <Text class="text-xs text-muted-foreground">{t("backup.pasteLabel")}</Text>
        <Input
          testID="backup-import-text"
          value={pasted()}
          placeholder={t("backup.pastePlaceholder")}
          onChange={(event) => pasted.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          testID="backup-import-paste"
          label={t("backup.restorePasteButton")}
          variant="ghost"
          disabled={busy() || pasted().trim() === ""}
          onPress={() => restore(pasted())}
        />

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("backup.deleteSection")}</Text>
        <Text class="text-xs text-muted-foreground">
          {t("backup.deleteDetail")}
        </Text>
        <Each of={books()} key={(book) => book.id}>
          {(book) => (
            <View class="gap-2 rounded-(--radius) border border-border px-3 py-2">
              <Text class="text-sm text-foreground">
                {book().active
                  ? t("backup.bookLineCurrent", { name: book().name, role: book().role })
                  : t("backup.bookLine", { name: book().name, role: book().role })}
              </Text>
              <View class="flex-row flex-wrap gap-2">
                <Button
                  testID={`backup-local-${book().name}`}
                  label={t("backup.localButton")}
                  variant="ghost"
                  onPress={() =>
                    bookAction.set({
                      kind: "local",
                      id: book().id,
                      name: book().name,
                      role: book().role,
                    })
                  }
                />
                <If when={book().role !== "owner"}>
                  <Button
                    testID={`backup-leave-${book().name}`}
                    label={t("backup.leaveButton")}
                    variant="ghost"
                    onPress={() =>
                      bookAction.set({
                        kind: "leave",
                        id: book().id,
                        name: book().name,
                        role: book().role,
                      })
                    }
                  />
                </If>
                <If when={book().role === "owner"}>
                  <Button
                    testID={`backup-delete-${book().name}`}
                    label={t("backup.deleteButton")}
                    variant="quiet"
                    onPress={() =>
                      bookAction.set({
                        kind: "delete",
                        id: book().id,
                        name: book().name,
                        role: book().role,
                      })
                    }
                  />
                </If>
              </View>
            </View>
          )}
        </Each>

        <If when={bookAction() !== null}>
          <View testID="backup-confirm" class="gap-2 rounded-(--radius) border border-down px-3 py-2">
            <Text class="text-xs text-down">
              {bookAction()?.kind === "local"
                ? t("backup.confirmLocal", { name: bookAction()?.name })
                : bookAction()?.kind === "leave"
                  ? t("backup.confirmLeave")
                  : t("backup.confirmDelete", { name: bookAction()?.name })}
            </Text>
            <If when={bookAction()?.kind === "delete"}>
              <Input
                testID="backup-confirm-name"
                value={confirmName()}
                placeholder={t("backup.confirmNamePlaceholder", { name: bookAction()?.name })}
                onChange={(event) => confirmName.set(event.value)}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
              />
            </If>
            <View class="flex-row gap-2">
              <Button
                testID="backup-confirm-action"
                label={t("backup.confirmAction")}
                disabled={
                  bookAction()?.kind === "delete" &&
                  confirmName().trim() !== bookAction()?.name
                }
                onPress={confirmBookAction}
              />
              <Button
                testID="backup-cancel"
                label={t("backup.cancel")}
                variant="ghost"
                onPress={() => {
                  bookAction.set(null);
                  confirmName.set("");
                }}
              />
            </View>
          </View>
        </If>

        <If when={leaveRequest() !== ""}>
          <View class="gap-1">
            <Text class="text-xs text-muted-foreground">
              {t("backup.requestHint")}
            </Text>
            <View selectable class="rounded-(--radius) border border-border bg-background p-2">
              <Text testID="backup-request" class="text-xs leading-5 text-foreground">
                {leaveRequest()}
              </Text>
            </View>
            <Button
              testID="backup-request-copy"
              label={t("backup.copyRequest")}
              variant="ghost"
              onPress={() => void Clipboard.writeText(leaveRequest())}
            />
          </View>
        </If>

        <If when={owner()}>
          <Text class="text-xs text-muted-foreground">{t("backup.processLeaveLabel")}</Text>
          <Input
            testID="backup-leave-input"
            value={leaveInput()}
            placeholder={t("backup.processLeavePlaceholder")}
            onChange={(event) => leaveInput.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
          />
          <Button
            testID="backup-process-leave"
            label={t("backup.processLeaveButton")}
            variant="ghost"
            disabled={leaveInput().trim() === ""}
            onPress={() => {
              const failure = processLeaveRequest(leaveInput());
              leaveMessage.set(failure ?? t("backup.memberRemoved"));
              if (failure === null) leaveInput.set("");
            }}
          />
          <If when={leaveMessage() !== null}>
            <Text testID="backup-leave-message" class="text-xs text-muted-foreground">
              {leaveMessage() ?? ""}
            </Text>
          </If>
        </If>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("backup.destroyTitle")}</Text>
        <Text class="text-xs text-muted-foreground">
          {t("backup.destroyDetail")}
        </Text>
        <Input
          testID="backup-destroy-word"
          value={destroyWord()}
          placeholder={t("backup.destroyWordPlaceholder", { word: t("backup.confirmWord") })}
          onChange={(event) => destroyWord.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <If when={lockEnabled()}>
          <Input
            testID="backup-destroy-pin"
            value={destroyPin()}
            placeholder={t("backup.pinPlaceholder")}
            masked
            keyboardType="number-pad"
            maxLength={6}
            onChange={(event) => destroyPin.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
          />
        </If>
        <Button
          testID="backup-destroy"
          label={t("backup.destroyTitle")}
          variant="quiet"
          disabled={busy()}
          onPress={() => void destroyLocalProfile()}
        />
        <If when={destroyMessage() !== null}>
          <Text testID="backup-destroy-message" class="text-xs text-muted-foreground">
            {destroyMessage() ?? ""}
          </Text>
        </If>
      </Card>
    </View>
  );
}
