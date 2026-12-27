// Plain CSV out of the active book, for spreadsheets and other apps. Unlike a
// backup it is not encrypted and does not come back in.

import { Clipboard, Share, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import type { Transaction } from "wealth-native";
import { instrumentName } from "../analytics/reports";
import { accountLabel } from "../accounts/noAccount";
import { dataDir, devDataDir, writeDataFile } from "../data/storage";
import { decimalText, kindLabel, shown, today } from "../data/state";
import { errorText } from "../i18n/runtime";
import { eventName } from "../transactions/search";
import { categoryPath } from "../ui/pickers";
import { Button, Card } from "../ui/ui";

/** Where a file went: offered to other apps, or to the clipboard too where
 * the system has no share sheet; `path` is null without a data folder. */
export interface SavedText {
  path: string | null;
  shared: boolean;
  copied: boolean;
}

/** Writes `text` to `file` in the data folder and hands it on. */
export async function saveText(file: string, text: string, title: string): Promise<SavedText> {
  if (dataDir === null) {
    await Clipboard.writeText(text);
    return { path: null, shared: false, copied: true };
  }
  await writeDataFile(file, text);
  const path = `${dataDir}/${file}`;
  // The share sheet reads only the system's data folder (`capabilities.fs`).
  if (devDataDir || !(await Share.available())) {
    await Clipboard.writeText(text);
    return { path, shared: false, copied: true };
  }
  const result = await Share.show({ title, files: [path] });
  return { path, shared: result.action === "shared", copied: false };
}

/** A cell the user or a file wrote. A spreadsheet would run one that starts
 * like a formula, so that gets a leading quote. */
const words = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);

/** Rows as CSV. The byte order mark makes Excel read it as UTF-8. */
export function csv(rows: string[][]): string {
  const cell = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  return `\u{feff}${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}

const quantity = (scaled: number) => decimalText(scaled, 8).replace(/\.?0+$/, "");
const header = (names: string[]) => names.map((name) => t(`export.column.${name}`));

export function transactionsCsv(transactions: Transaction[]): string {
  const tickers = new Map(shown().instruments.map((item) => [item.id, item.ticker]));
  return csv([
    header([
      "date", "time", "type", "amount", "currency", "description", "payee", "event", "category", "account",
      "toAccount", "toAmount", "toCurrency", "asset", "quantity", "fee", "refunded", "reimbursed", "status", "id",
    ]),
    ...transactions.map((item) => {
      const amount = (minor: number) => (minor ? decimalText(minor, item.scale) : "");
      const kind = item.reverses ? "reversal" : item.recoveryKind || item.tradeSide || item.primitive;
      return [
        item.occurredOn,
        item.occurredTime,
        t(`export.type.${kind}`),
        decimalText(item.primitive === "expense" ? -item.amountMinor : item.amountMinor, item.scale),
        item.currency,
        words(item.description),
        words(item.payee),
        words(eventName(item.eventId)),
        words(categoryPath(item.categoryId, item.categoryName)),
        words(accountLabel(item.accountId, item.accountName)),
        words(accountLabel(item.toAccountId, item.toAccountName)),
        item.toAccountId ? decimalText(item.toAmountMinor, item.toScale) : "",
        item.toCurrency,
        words(tickers.get(item.instrumentId) ?? ""),
        item.securityQuantity ? quantity(item.securityQuantity) : "",
        amount(item.tradeFeeMinor),
        amount(item.refundedMinor),
        amount(item.reimbursedMinor),
        t(item.reversedBy ? "export.reversed" : "export.posted"),
        item.id,
      ];
    }),
  ]);
}

export function holdingsCsv(): string {
  const { holdings, baseCurrency, baseScale } = shown();
  return csv([
    [...header(["asset", "name", "type", "account", "quantity", "cost", "value", "gain", "currency", "priceOn"]),
      t("export.column.baseValue", { currency: baseCurrency })],
    ...holdings.map((item) => [
      words(item.ticker),
      words(item.name),
      instrumentName(item.instrumentType),
      words(item.accountName),
      quantity(item.quantityScaled),
      decimalText(item.costMinor, item.scale),
      item.missingPrice ? "" : decimalText(item.marketValueMinor, item.scale),
      item.missingPrice ? "" : decimalText(item.unrealizedMinor, item.scale),
      item.currency,
      item.priceOn,
      item.missingPrice || item.missingFx ? "" : decimalText(item.marketValueBaseMinor, baseScale),
    ]),
  ]);
}

export function accountsCsv(): string {
  return csv([
    header(["account", "type", "balance", "currency"]),
    ...shown().accounts.flatMap((account) =>
      account.balances.map((balance) => [
        words(account.name),
        kindLabel(account.kind),
        decimalText(balance.amountMinor, balance.scale),
        balance.currency,
      ])),
  ]);
}

const message = signal<string | null>(null);
const busy = signal(false);

export async function exportCsv(name: "transactions" | "holdings" | "accounts", text: string): Promise<void> {
  if (busy()) return;
  busy.set(true);
  try {
    const saved = await saveText(`exports/pennygrid-${name}-${today()}.csv`, text, t(`export.${name}`));
    const path = saved.path ?? "";
    message.set(t(saved.path === null ? "export.copied" : saved.copied ? "export.savedAndCopied" : "export.saved", { path }));
  } catch (reason) {
    message.set(errorText(reason));
  } finally {
    busy.set(false);
  }
}

/** What the last export did. */
export function ExportMessage() {
  return (
    <If when={message() !== null}>
      <Text testID="export-message" class="text-xs text-foreground">{message() ?? ""}</Text>
    </If>
  );
}

export function ExportCard() {
  return (
    <Card testID="export-card" class="gap-3">
      <Text class="text-xs text-muted-foreground">{t("export.hint")}</Text>
      <View class="flex-row flex-wrap gap-2">
        <Button testID="export-transactions" variant="ghost" disabled={busy()} label={t("export.transactions")} onPress={() => void exportCsv("transactions", transactionsCsv(shown().transactions))} />
        <Button testID="export-holdings" variant="ghost" disabled={busy()} label={t("export.holdings")} onPress={() => void exportCsv("holdings", holdingsCsv())} />
        <Button testID="export-accounts" variant="ghost" disabled={busy()} label={t("export.accounts")} onPress={() => void exportCsv("accounts", accountsCsv())} />
      </View>
      <ExportMessage />
    </Card>
  );
}
