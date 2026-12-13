// Encrypted `.wealth` backup/restore and the four deletion levels. Every
// package carries Profile, Book and ACL inside one AES-256-GCM ciphertext; the
// file key is wrapped by the recovery root and, optionally, a passphrase. The
// deletion copy is deliberately explicit: a local copy, a shared-book exit, an
// Owner tombstone, and destroying the local profile each have their own
// boundary and their own warning.

import { Clipboard, Picker, Share, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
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
  return String(reason).replace(/^Error: /, "");
}

async function exportBackup() {
  if (passphrase().trim().length < 8) {
    message.set("备份口令至少 8 个字符");
    return;
  }
  busy.set(true);
  try {
    const text = exportWealthPackage(passphrase());
    packageText.set(text);
    const dir = process.dataDir;
    if (dir === null) {
      await Clipboard.writeText(text);
      message.set("已把加密备份复制到剪贴板；请粘贴保存为 .wealth 文件");
      return;
    }
    await mkdir(`${dir}/backups`, { recursive: true });
    const path = `${dir}/backups/wealth-${today()}.wealth`;
    await writeFile(path, text);
    if (!(await Share.available())) {
      await Clipboard.writeText(text);
      message.set(`备份已保存到 ${path}，内容也复制到了剪贴板`);
      return;
    }
    const result = await Share.show({ title: "Wealth 加密备份", files: [path] });
    message.set(
      result.action === "shared"
        ? `已导出加密备份 ${path}`
        : `备份已保存在 ${path}`,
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
  message.set("已从加密备份恢复；账本、ACL 和密钥材料都已替换");
  passphrase.set("");
  recovery.set("");
  pasted.set("");
  packageText.set("");
}

async function importFile() {
  busy.set(true);
  try {
    const [picked] = await Picker.pickFiles({
      filters: [{ name: "Wealth 加密备份", extensions: ["wealth"] }],
      maxSize: 16 * 1024 * 1024,
    });
    if (!picked || !picked.file) return;
    if (picked.status === "tooLarge") {
      message.set("备份文件超过 16 MiB，未读取");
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
    message.set(failure ?? `已删除本设备上的「${action.name}」副本`);
  } else if (action.kind === "leave") {
    const result = leaveBook(action.id);
    if (result.error !== null) {
      message.set(result.error);
    } else {
      leaveRequest.set(result.request);
      message.set(`已退出「${action.name}」并删除本机副本；把退出请求交给 Owner`);
    }
  } else {
    const result = deleteBook(action.id, confirmName());
    if (result.error !== null) {
      message.set(result.error);
      return;
    }
    leaveRequest.set(result.tombstone);
    message.set(`已删除「${action.name}」并签署 tombstone；其他设备需同步后清理`);
  }
  bookAction.set(null);
  confirmName.set("");
}

async function destroyLocalProfile() {
  if (destroyWord().trim() !== "删除") {
    destroyMessage.set("请输入「删除」确认");
    return;
  }
  if (lockEnabled() && !verifyPin(destroyPin())) {
    destroyMessage.set("PIN 不正确");
    return;
  }
  busy.set(true);
  const failure = await destroyProfile();
  busy.set(false);
  destroyMessage.set(
    failure ?? "本地 profile 已销毁；旧密钥、恢复码和 relay 令牌已清除，新恢复码已生成",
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
          <Text class="text-base font-semibold text-foreground">备份与数据生命周期</Text>
          <Text class="text-xs text-muted-foreground">
            加密 .wealth 包含 Profile、Book、ACL 和必要密钥材料；口令至少 8 位，恢复码也能打开。包内没有恢复码原文、relay 令牌或其他账本的明文。
          </Text>
          <Text testID="backup-message" class="text-sm text-foreground">
            {message() ?? "尚未导出或恢复备份"}
          </Text>
        </View>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">导出加密备份</Text>
        <Input
          testID="backup-pass"
          value={passphrase()}
          placeholder="备份口令，至少 8 位"
          masked
          onChange={(event) => passphrase.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          testID="backup-export"
          label="导出 .wealth"
          disabled={busy()}
          onPress={() => void exportBackup()}
        />
        <If when={packageText() !== ""}>
          <View class="gap-1">
            <Text class="text-xs text-muted-foreground">
              手动保存：复制下面整段密文，存成 .wealth 文件。内容不含金额明文。
            </Text>
            <View selectable class="rounded-(--radius) border border-border bg-background p-2">
              <Text testID="backup-package" class="text-xs leading-5 text-foreground">
                {packageText()}
              </Text>
            </View>
            <Button
              testID="backup-copy"
              label="复制备份密文"
              variant="ghost"
              onPress={() => void Clipboard.writeText(packageText())}
            />
          </View>
        </If>

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">从加密备份恢复</Text>
        <Input
          testID="backup-import-pass"
          value={passphrase()}
          placeholder="备份口令（与恢复码二选一）"
          masked
          onChange={(event) => passphrase.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Input
          testID="backup-import-recovery"
          value={recovery()}
          placeholder="或 24 个单词的恢复码"
          onChange={(event) => recovery.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <View class="flex-row gap-2">
          <Button
            testID="backup-import-file"
            label="选择 .wealth 文件"
            variant="ghost"
            disabled={busy()}
            onPress={() => void importFile()}
          />
        </View>
        <Text class="text-xs text-muted-foreground">或粘贴备份密文：</Text>
        <Input
          testID="backup-import-text"
          value={pasted()}
          placeholder="粘贴整段 .wealth 密文"
          onChange={(event) => pasted.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          testID="backup-import-paste"
          label="从粘贴内容恢复"
          variant="ghost"
          disabled={busy() || pasted().trim() === ""}
          onPress={() => restore(pasted())}
        />

        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">四级删除</Text>
        <Text class="text-xs text-muted-foreground">
          不承诺远端彻底删除：本地优先意味着其他设备、备份和导出里可能仍有副本。每一级都先给出边界再执行。
        </Text>
        <Each of={books()} key={(book) => book.id}>
          {(book) => (
            <View class="gap-2 rounded-(--radius) border border-border px-3 py-2">
              <Text class="text-sm text-foreground">
                {`${book().name} · ${book().role}${book().active ? " · 当前" : ""}`}
              </Text>
              <View class="flex-row flex-wrap gap-2">
                <Button
                  testID={`backup-local-${book().name}`}
                  label="删本设备副本"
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
                    label="退出共享账本"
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
                    label="Owner 删除账本"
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
                ? `删除「${bookAction()?.name}」在本设备的文档和缓存。其他设备不受影响；如果这是唯一副本且没有备份，数据会丢失。`
                : bookAction()?.kind === "leave"
                  ? `先签署退出请求，再删本机副本。Owner 处理移除并轮换 epoch 后，未来数据才对你不可读；你已保存的旧副本仍在。`
                  : `Owner 删除「${bookAction()?.name}」会签 tombstone 并删本机副本。备份、导出和其他成员已保存的副本可能仍在，且不可逆。`}
            </Text>
            <If when={bookAction()?.kind === "delete"}>
              <Input
                testID="backup-confirm-name"
                value={confirmName()}
                placeholder={`输入账本名「${bookAction()?.name}」`}
                onChange={(event) => confirmName.set(event.value)}
                class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
              />
            </If>
            <View class="flex-row gap-2">
              <Button
                testID="backup-confirm-action"
                label="确认执行"
                disabled={
                  bookAction()?.kind === "delete" &&
                  confirmName().trim() !== bookAction()?.name
                }
                onPress={confirmBookAction}
              />
              <Button
                testID="backup-cancel"
                label="取消"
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
              把这段签名的退出请求或 tombstone 交给 Owner / 其他设备：
            </Text>
            <View selectable class="rounded-(--radius) border border-border bg-background p-2">
              <Text testID="backup-request" class="text-xs leading-5 text-foreground">
                {leaveRequest()}
              </Text>
            </View>
            <Button
              testID="backup-request-copy"
              label="复制请求"
              variant="ghost"
              onPress={() => void Clipboard.writeText(leaveRequest())}
            />
          </View>
        </If>

        <If when={owner()}>
          <Text class="text-xs text-muted-foreground">Owner 处理成员退出请求：</Text>
          <Input
            testID="backup-leave-input"
            value={leaveInput()}
            placeholder="粘贴成员的签名退出请求"
            onChange={(event) => leaveInput.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
          />
          <Button
            testID="backup-process-leave"
            label="验证并移除成员"
            variant="ghost"
            disabled={leaveInput().trim() === ""}
            onPress={() => {
              const failure = processLeaveRequest(leaveInput());
              leaveMessage.set(failure ?? "已移除成员并轮换 epoch");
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
        <Text class="text-sm font-medium text-foreground">销毁本地 profile</Text>
        <Text class="text-xs text-muted-foreground">
          先把自有账本转让或删除，并退出所有共享账本。销毁会清除本机密钥、恢复码和 relay 令牌，生成新的 profile；没有服务端账号可删，其他成员设备/备份/导出不受控。
        </Text>
        <Input
          testID="backup-destroy-word"
          value={destroyWord()}
          placeholder="输入「删除」确认"
          onChange={(event) => destroyWord.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <If when={lockEnabled()}>
          <Input
            testID="backup-destroy-pin"
            value={destroyPin()}
            placeholder="当前 PIN"
            masked
            keyboardType="number-pad"
            maxLength={6}
            onChange={(event) => destroyPin.set(event.value)}
            class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
          />
        </If>
        <Button
          testID="backup-destroy"
          label="销毁本地 profile"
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
