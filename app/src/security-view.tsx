// The lock screen and the security settings card. nsh 0.7.2 exposes no
// biometric or keystore API, so the PIN path is the one this build can offer;
// the card says so instead of showing a button that cannot work.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  amountsMasked,
  autoLock,
  changePin,
  disableLocalEncryption,
  disableLock,
  enableLocalEncryption,
  enableLock,
  eraseAfterFailures,
  hideAmounts,
  localEncryption,
  lockEnabled,
  maskAmountsByDefault,
  revealAmounts,
  securityError,
  setAutoLock,
  setEraseAfterFailures,
  setMaskAmounts,
  unlock,
  type AutoLock,
} from "./security";
import { Button, Card, Chip, SectionLabel } from "./ui";

const pin = signal("");
const currentPin = signal("");
const newPin = signal("");
const closePin = signal("");
const encryptionPin = signal("");
const notice = signal<string | null>(null);

const AUTO_LOCK_OPTIONS: { value: AutoLock; label: string }[] = [
  { value: "immediate", label: "立即" },
  { value: "1", label: "1 分钟" },
  { value: "5", label: "5 分钟" },
  { value: "15", label: "15 分钟" },
];

function PinField(props: {
  id: string;
  label: string;
  value: () => string;
  onInput: (text: string) => void;
}) {
  return (
    <View class="gap-1.5">
      <Text class="text-xs font-medium text-muted-foreground">{props.label}</Text>
      <Input
        testID={props.id}
        value={props.value()}
        masked
        keyboardType="number-pad"
        maxLength={6}
        onChange={(event) => props.onInput(event.value)}
        class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
      />
    </View>
  );
}

async function run(action: () => Promise<void>, success: string) {
  try {
    await action();
    notice.set(success);
  } catch (reason) {
    notice.set(String(reason).replace(/^Error: /, ""));
  }
}

/** Covers the whole window until the PIN opens the app. */
export function LockScreen() {
  const submit = async () => {
    const result = await unlock(pin());
    if (result.ok) {
      pin.set("");
      notice.set(null);
    }
  };
  return (
    <View
      testID="lock-screen"
      class="flex-1 items-center justify-center gap-5 bg-background p-8"
    >
      <View class="w-full max-w-sm gap-2">
        <Text class="text-2xl font-semibold tracking-tight text-foreground">Wealth 已锁定</Text>
        <Text class="text-sm text-muted-foreground">
          输入 6 位 PIN 解锁。本机版本的生物识别接口尚未提供，因此使用 PIN。
        </Text>
      </View>
      <View class="w-full max-w-sm gap-4 rounded-(--radius) border border-border bg-card p-6">
        <PinField id="unlock-pin" label="PIN" value={pin} onInput={pin.set} />
        <If when={securityError() !== null}>
          <Text testID="unlock-error" class="text-sm text-destructive">
            {securityError() ?? ""}
          </Text>
        </If>
        <Button testID="unlock-submit" label="解锁" onPress={() => void submit()} />
      </View>
    </View>
  );
}

function EnableLock() {
  return (
    <View class="gap-3">
      <Text class="text-sm text-muted-foreground">
        用 6 位 PIN 锁住应用。开启后金额默认遮罩，离开应用时立即遮罩。
      </Text>
      <PinField id="security-pin" label="设置 PIN" value={pin} onInput={pin.set} />
      <Button
        testID="security-enable"
        label="开启应用锁"
        onPress={() =>
          void run(async () => {
            await enableLock(pin());
            pin.set("");
          }, "应用锁已开启")
        }
      />
    </View>
  );
}

function AutoLockSetting() {
  return (
    <View class="gap-2">
      <Text class="text-xs font-medium text-muted-foreground">离开后自动锁定</Text>
      <View class="flex-row flex-wrap gap-2">
        <Each of={AUTO_LOCK_OPTIONS} key={(option) => option.value}>
          {(option) => (
            <Chip
              testID={`security-auto-${option().value}`}
              label={option().label}
              selected={autoLock() === option().value}
              onPress={() => void setAutoLock(option().value).catch(() => undefined)}
            />
          )}
        </Each>
      </View>
    </View>
  );
}

function MaskSettings() {
  return (
    <View class="flex-row flex-wrap items-center gap-2">
      <Chip
        testID="security-mask-default"
        label="金额默认遮罩"
        selected={maskAmountsByDefault()}
        onPress={() => void setMaskAmounts(!maskAmountsByDefault()).catch(() => undefined)}
      />
      <Chip
        testID="security-reveal"
        label={amountsMasked() ? "显示金额" : "隐藏金额"}
        selected={!amountsMasked()}
        onPress={() => {
          if (amountsMasked()) revealAmounts();
          else hideAmounts();
        }}
      />
      <Chip
        testID="security-erase-toggle"
        label="连续失败 10 次清除本机数据"
        selected={eraseAfterFailures()}
        onPress={() => void setEraseAfterFailures(!eraseAfterFailures()).catch(() => undefined)}
      />
    </View>
  );
}

function EncryptionSetting() {
  return (
    <View class="gap-2 border-t border-border pt-3">
      <Text testID="security-encryption-state" class="text-sm font-medium text-foreground">
        {localEncryption() ? "本地静态加密已开启" : "本地静态加密未开启（默认关闭）"}
      </Text>
      <Text class="text-xs text-muted-foreground">
        {localEncryption()
          ? "本机 Storage 中的账本与设置已是密文；关闭需要再次验证 PIN。"
          : "开启后本机 Storage 中的账本与设置改写为 AES-256-GCM 密文。"}
      </Text>
      <If
        when={localEncryption()}
        else={
          <Button
            testID="security-encrypt-on"
            label="开启本地静态加密"
            variant="ghost"
            onPress={() => void run(enableLocalEncryption, "本地静态加密已开启，现有数据已改写为密文")}
          />
        }
      >
        <View class="gap-2">
          <PinField
            id="security-encrypt-pin"
            label="验证 PIN 后关闭"
            value={encryptionPin}
            onInput={encryptionPin.set}
          />
          <Button
            testID="security-encrypt-off"
            label="关闭本地静态加密"
            variant="ghost"
            onPress={() =>
              void run(async () => {
                await disableLocalEncryption(encryptionPin());
                encryptionPin.set("");
              }, "本地静态加密已关闭，数据已恢复为明文")
            }
          />
        </View>
      </If>
    </View>
  );
}

function ChangePin() {
  return (
    <View class="gap-2 border-t border-border pt-3">
      <Text class="text-xs font-medium text-muted-foreground">修改 PIN</Text>
      <PinField id="security-current-pin" label="当前 PIN" value={currentPin} onInput={currentPin.set} />
      <PinField id="security-new-pin" label="新 PIN" value={newPin} onInput={newPin.set} />
      <Button
        testID="security-change-pin"
        label="修改 PIN"
        variant="ghost"
        onPress={() =>
          void run(async () => {
            await changePin(currentPin(), newPin());
            currentPin.set("");
            newPin.set("");
          }, "PIN 已修改")
        }
      />
    </View>
  );
}

function CloseLock() {
  return (
    <View class="gap-2 border-t border-border pt-3">
      <PinField
        id="security-close-pin"
        label="验证 PIN 后关闭应用锁"
        value={closePin}
        onInput={closePin.set}
      />
      <Button
        testID="security-close"
        label="关闭应用锁"
        variant="quiet"
        onPress={() =>
          void run(async () => {
            await disableLock(closePin());
            closePin.set("");
          }, "应用锁已关闭")
        }
      />
    </View>
  );
}

function LockSettings() {
  return (
    <View class="gap-4">
      <View class="flex-row items-center justify-between">
        <Text testID="security-lock-state" class="text-sm font-medium text-foreground">
          应用锁已开启
        </Text>
        <Text class="text-xs text-muted-foreground">PIN + 时长自动锁定</Text>
      </View>
      <AutoLockSetting />
      <MaskSettings />
      <EncryptionSetting />
      <ChangePin />
      <CloseLock />
    </View>
  );
}

/** Home-screen card: app lock, masking and optional at-rest encryption. */
export function SecurityCard() {
  return (
    <Card testID="security-card" class="gap-4">
      <View class="gap-1">
        <SectionLabel>安全</SectionLabel>
        <Text class="text-base font-semibold text-foreground">应用锁与本地加密</Text>
        <Text class="text-xs text-muted-foreground">
          端到端加密始终开启；本地静态加密只保护这台设备上的文件，不替代 E2EE。
        </Text>
      </View>

      <If when={lockEnabled()} else={<EnableLock />}>
        <LockSettings />
      </If>

      <If when={notice() !== null}>
        <Text testID="security-notice" class="text-sm text-muted-foreground">
          {notice() ?? ""}
        </Text>
      </If>

      <Text class="text-xs text-muted-foreground">
        PIN 只在本机校验；恢复码不包含本地加密密钥。
      </Text>
    </Card>
  );
}
