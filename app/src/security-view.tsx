// The lock screen and the security settings card. nsh 0.7.2 exposes no
// biometric or keystore API, so the PIN path is the one this build can offer;
// the card says so instead of showing a button that cannot work.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { errorText, lt } from "./i18n-runtime";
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

const AUTO_LOCK_OPTIONS: {
  value: AutoLock;
  key: string;
  params?: { count: number };
}[] = [
  { value: "immediate", key: "security.autoLock.immediate" },
  { value: "1", key: "security.autoLock.minutes", params: { count: 1 } },
  { value: "5", key: "security.autoLock.minutes", params: { count: 5 } },
  { value: "15", key: "security.autoLock.minutes", params: { count: 15 } },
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
    notice.set(errorText(reason));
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
        <Text class="text-2xl font-semibold tracking-tight text-foreground">
          {t("security.lock.title")}
        </Text>
        <Text class="text-sm text-muted-foreground">{t("security.lock.detail")}</Text>
      </View>
      <View class="w-full max-w-sm gap-4 rounded-(--radius) border border-border bg-card p-6">
        <PinField id="unlock-pin" label={t("security.lock.pin")} value={pin} onInput={pin.set} />
        <If when={securityError() !== null}>
          <Text testID="unlock-error" class="text-sm text-destructive">
            {securityError() ?? ""}
          </Text>
        </If>
        <Button
          testID="unlock-submit"
          label={t("security.lock.unlock")}
          onPress={() => void submit()}
        />
      </View>
    </View>
  );
}

function EnableLock() {
  return (
    <View class="gap-3">
      <Text class="text-sm text-muted-foreground">{t("security.enable.detail")}</Text>
      <PinField id="security-pin" label={t("security.enable.pin")} value={pin} onInput={pin.set} />
      <Button
        testID="security-enable"
        label={t("security.enable.action")}
        onPress={() =>
          void run(async () => {
            await enableLock(pin());
            pin.set("");
          }, t("security.enable.success"))
        }
      />
    </View>
  );
}

function AutoLockSetting() {
  return (
    <View class="gap-2">
      <Text class="text-xs font-medium text-muted-foreground">{t("security.autoLock.label")}</Text>
      <View class="flex-row flex-wrap gap-2">
        <Each of={AUTO_LOCK_OPTIONS} key={(option) => option.value}>
          {(option) => (
            <Chip
              testID={`security-auto-${option().value}`}
              label={t(option().key, option().params)}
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
        label={t("security.mask.default")}
        selected={maskAmountsByDefault()}
        onPress={() => void setMaskAmounts(!maskAmountsByDefault()).catch(() => undefined)}
      />
      <Chip
        testID="security-reveal"
        label={amountsMasked() ? t("security.mask.show") : t("security.mask.hide")}
        selected={!amountsMasked()}
        onPress={() => {
          if (amountsMasked()) revealAmounts();
          else hideAmounts();
        }}
      />
      <Chip
        testID="security-erase-toggle"
        label={t("security.mask.erase")}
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
        {localEncryption() ? t("security.encryption.stateOn") : t("security.encryption.stateOff")}
      </Text>
      <Text class="text-xs text-muted-foreground">
        {localEncryption()
          ? t("security.encryption.detailOn")
          : t("security.encryption.detailOff")}
      </Text>
      <If
        when={localEncryption()}
        else={
          <Button
            testID="security-encrypt-on"
            label={t("security.encryption.enable")}
            variant="ghost"
            onPress={() =>
              void run(enableLocalEncryption, t("security.encryption.enableSuccess"))
            }
          />
        }
      >
        <View class="gap-2">
          <PinField
            id="security-encrypt-pin"
            label={t("security.encryption.disablePin")}
            value={encryptionPin}
            onInput={encryptionPin.set}
          />
          <Button
            testID="security-encrypt-off"
            label={t("security.encryption.disable")}
            variant="ghost"
            onPress={() =>
              void run(async () => {
                await disableLocalEncryption(encryptionPin());
                encryptionPin.set("");
              }, t("security.encryption.disableSuccess"))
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
      <Text class="text-xs font-medium text-muted-foreground">{t("security.pin.section")}</Text>
      <PinField
        id="security-current-pin"
        label={t("security.pin.current")}
        value={currentPin}
        onInput={currentPin.set}
      />
      <PinField id="security-new-pin" label={t("security.pin.new")} value={newPin} onInput={newPin.set} />
      <Button
        testID="security-change-pin"
        label={t("security.pin.change")}
        variant="ghost"
        onPress={() =>
          void run(async () => {
            await changePin(currentPin(), newPin());
            currentPin.set("");
            newPin.set("");
          }, t("security.pin.changed"))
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
        label={t("security.close.pin")}
        value={closePin}
        onInput={closePin.set}
      />
      <Button
        testID="security-close"
        label={t("security.close.action")}
        variant="quiet"
        onPress={() =>
          void run(async () => {
            await disableLock(closePin());
            closePin.set("");
          }, t("security.close.success"))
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
          {t("security.lockSettings.state")}
        </Text>
        <Text class="text-xs text-muted-foreground">{t("security.lockSettings.summary")}</Text>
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
        <SectionLabel>{t("security.card.section")}</SectionLabel>
        <Text class="text-base font-semibold text-foreground">{t("security.card.title")}</Text>
        <Text class="text-xs text-muted-foreground">{t("security.card.detail")}</Text>
      </View>

      <If when={lockEnabled()} else={<EnableLock />}>
        <LockSettings />
      </If>

      <If when={notice() !== null}>
        <Text testID="security-notice" class="text-sm text-muted-foreground">
          {notice() ?? ""}
        </Text>
      </If>

      <Text class="text-xs text-muted-foreground">{t("security.card.footer")}</Text>
    </Card>
  );
}
