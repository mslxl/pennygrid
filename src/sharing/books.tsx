// The books on this device, and transfers between them.

import { signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import {
  createBook,
  money,
  parseMinor,
  postCrossBookTransfer,
  repairCrossBookTransfer,
  shown,
  switchBook,
  today,
} from "../data/state";
import { Button, Card } from "../ui/ui";
import { roleLabel } from "./permissions";

const bookName = signal("");
const bookMessage = signal<string | null>(null);
const crossFrom = signal("");
const crossToBook = signal("");
const crossToAccount = signal("");
const crossAmount = signal("");
const crossDescription = signal("");
const crossMessage = signal<string | null>(null);
export function BookCard() {
  const books = () => shown().books;
  return (
    <View testID="book-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("overview.book.title")}</Text>
        </View>
        <Each of={books()} key={(book) => book.id}>
          {(book) => (
            <View class="flex-row items-center justify-between gap-3">
              <View class="flex-1 gap-0.5">
                <Text testID={`book-title-${book().id}`} class="text-sm font-medium text-foreground">
                  {book().name}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {book().active
                    ? t("overview.book.roleActive", { role: roleLabel(book().role) })
                    : roleLabel(book().role)}
                </Text>
              </View>
              <If when={!book().active}>
                <Button
                  testID={`book-switch-${book().name}`}
                  label={t("overview.book.open")}
                  variant="ghost"
                  onPress={() => {
                    bookMessage.set(switchBook(book().id));
                  }}
                />
              </If>
            </View>
          )}
        </Each>
        <View class="h-px w-full bg-border" />
        <Text class="text-sm font-medium text-foreground">{t("overview.book.createTitle")}</Text>
        <Input
          testID="book-name"
          value={bookName()}
          placeholder={t("overview.book.namePlaceholder")}
          onChange={(event) => bookName.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          testID="book-create"
          label={t("overview.book.createAction")}
          disabled={bookName().trim() === ""}
          onPress={() => {
            const message = createBook(bookName());
            bookMessage.set(message ?? t("overview.book.created"));
            if (message === null) bookName.set("");
          }}
        />
        <If when={bookMessage() !== null}>
          <Text testID="book-message" class="text-xs text-muted-foreground">
            {bookMessage() ?? ""}
          </Text>
        </If>
      </Card>
    </View>
  );
}

export function CrossBookCard() {
  const sourceAccounts = () => shown().accounts.filter((account) => !account.archived);
  const source = () => sourceAccounts().find((account) => account.id === crossFrom());
  const otherBooks = () => shown().books.filter((book) => !book.active);
  const targetAccounts = () => {
    const book = shown().otherAccounts.find((entry) => entry.bookId === crossToBook());
    const currency = source()?.primaryCurrency ?? "";
    return (book?.accounts ?? []).filter(
      (account) => currency === "" || account.currency === currency,
    );
  };
  return (
    <View testID="cross-book-card">
      <Card class="gap-3">
        <View class="gap-1">
          <Text class="text-base font-semibold text-foreground">{t("overview.crossBook.title")}</Text>
        </View>

        <Text class="text-xs font-medium text-muted-foreground">{t("overview.crossBook.fromAccount")}</Text>
        <View class="flex-row flex-wrap gap-2">
          <Each of={sourceAccounts()} key={(account) => account.id}>
            {(account) => (
              <Button
                testID={`cross-from-${account().id}`}
                label={`${account().name} ${money(
                  account().balances[0]?.amountMinor ?? 0,
                  account().primaryScale,
                  account().primaryCurrency,
                )}`}
                variant={crossFrom() === account().id ? "primary" : "ghost"}
                onPress={() => crossFrom.set(account().id)}
              />
            )}
          </Each>
        </View>

        <Text class="text-xs font-medium text-muted-foreground">{t("overview.crossBook.toBook")}</Text>
        <If when={otherBooks().length === 0}>
          <Text class="text-xs text-muted-foreground">{t("overview.crossBook.noOtherBooks")}</Text>
        </If>
        <View class="flex-row flex-wrap gap-2">
          <Each of={otherBooks()} key={(book) => book.id}>
            {(book) => (
              <Button
                testID={`cross-book-${book().name}`}
                label={book().name}
                variant={crossToBook() === book().id ? "primary" : "ghost"}
                onPress={() => {
                  crossToBook.set(book().id);
                  crossToAccount.set("");
                }}
              />
            )}
          </Each>
        </View>

        <Text class="text-xs font-medium text-muted-foreground">{t("overview.crossBook.toAccount")}</Text>
        <If when={crossToBook() !== "" && targetAccounts().length === 0}>
          <Text class="text-xs text-muted-foreground">
            {t("overview.crossBook.noMatchingAccounts")}
          </Text>
        </If>
        <View class="flex-row flex-wrap gap-2">
          <Each of={targetAccounts()} key={(account) => account.id}>
            {(account) => (
              <Button
                testID={`cross-to-${account().id}`}
                label={account().name}
                variant={crossToAccount() === account().id ? "primary" : "ghost"}
                onPress={() => crossToAccount.set(account().id)}
              />
            )}
          </Each>
        </View>

        <Input
          testID="cross-amount"
          value={crossAmount()}
          placeholder={t("overview.common.amount")}
          onChange={(event) => crossAmount.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Input
          testID="cross-description"
          value={crossDescription()}
          placeholder={t("overview.crossBook.description")}
          onChange={(event) => crossDescription.set(event.value)}
          class="rounded-(--radius) border border-input bg-background px-3 py-2.5 text-base text-foreground"
        />
        <Button
          testID="cross-submit"
          label={t("overview.crossBook.submit")}
          disabled={source() === undefined || crossToBook() === "" || crossToAccount() === ""}
          onPress={() => {
            const account = source();
            const amount = account ? parseMinor(crossAmount(), account.primaryScale) : null;
            if (!account || amount === null || amount <= 0) {
              crossMessage.set(t("overview.crossBook.error.invalidAmount"));
              return;
            }
            const message = postCrossBookTransfer({
              fromAccountId: account.id,
              toBookId: crossToBook(),
              toAccountId: crossToAccount(),
              amountMinor: amount,
              currency: account.primaryCurrency,
              toCurrency: account.primaryCurrency,
              toAmountMinor: amount,
              occurredOn: today(),
              description: crossDescription().trim() || t("overview.defaults.crossBook"),
            });
            crossMessage.set(message ?? t("overview.crossBook.recorded"));
            if (message === null) crossAmount.set("");
          }}
        />
        <If when={crossMessage() !== null}>
          <Text testID="cross-message" class="text-xs text-muted-foreground">
            {crossMessage() ?? ""}
          </Text>
        </If>

        <If when={shown().orphans.length > 0}>
          <View class="h-px w-full bg-border" />
          <Text class="text-sm font-medium text-down">{t("overview.crossBook.orphansTitle")}</Text>
          <Text class="text-xs text-muted-foreground">
            {t("overview.crossBook.orphansDetail")}
          </Text>
          <Each of={shown().orphans} key={(orphan) => orphan.transactionId}>
            {(orphan) => (
              <View class="flex-row items-center justify-between gap-3">
                <Text class="flex-1 text-xs text-foreground">
                  {`${orphan().description} · ${money(
                    orphan().amountMinor,
                    orphan().scale,
                    orphan().currency,
                  )}`}
                </Text>
                <Button
                  testID={`cross-repair-${orphan().transactionId}`}
                  label={t("overview.crossBook.revokeOrphan")}
                  variant="ghost"
                  onPress={() => {
                    crossMessage.set(
                      repairCrossBookTransfer(orphan().transactionId) ?? t("overview.crossBook.orphanRevoked"),
                    );
                  }}
                />
              </View>
            )}
          </Each>
        </If>
      </Card>
    </View>
  );
}
