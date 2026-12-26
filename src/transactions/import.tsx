// The import page: a file is picked here and what came of it is shown here.
// Everything in between happens in the import window (`importFlow.tsx`).

import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import type { ImportReport } from "wealth-native";
import { money, shown } from "../data/state";
import { lt } from "../i18n/runtime";
import { Button, Card, Chip, SectionLabel } from "../ui/ui";
import { ImportFlow } from "./importFlow";
import {
  busy, chooseTargetBook, fileName, flowOpen, message, pickFile, preview, report, reset, targetBookId,
} from "./importState";

/** What came of it: the count first, then only what needs a look. */
function ReportView(props: { report: ImportReport }) {
  const counts = () =>
    ([["skipped", props.report.skippedRows], ["duplicate", props.report.duplicateRows], ["candidate", props.report.candidateRows], ["pending", props.report.pendingRows], ["failed", props.report.failedRows]] as const)
      .filter(([, count]) => count > 0);
  // An account whose balance was not given has nothing to be checked against.
  const checked = () => props.report.reconcile.filter((item) => item.status !== "unreconciled");
  return (
    <Card testID="import-report" class="gap-5">
      <View class="gap-1">
        <Text testID="import-report-message" class="text-2xl font-semibold text-foreground">{t("import.report.done", { count: props.report.importedRows })}</Text>
        <Text class="text-sm text-muted-foreground">{`${props.report.fileName} → ${props.report.bookName}`}</Text>
      </View>
      <If when={counts().length > 0}>
        <View class="flex-row flex-wrap gap-x-6 gap-y-2">
          <Each of={counts()} key={([id]) => id}>
            {(item) => (
              <View testID={`import-report-${item()[0]}`} class="flex-row items-baseline gap-1.5">
                <Text class="text-sm text-muted-foreground">{t(`import.report.${item()[0]}`)}</Text>
                <Text class="text-sm font-semibold" classList={{ "text-down": item()[0] === "failed", "text-foreground": item()[0] !== "failed" }}>{String(item()[1])}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={checked().length > 0}>
        <View class="gap-1">
          <SectionLabel>{t("import.report.reconcile")}</SectionLabel>
          <Each of={checked()} key={(item) => `${item.accountName}-${item.currency}`}>
            {(item) => (
              <View class="flex-row items-center gap-3 border-b border-border py-2.5 last:border-b-0">
                <View class="min-w-0 flex-1 gap-0.5">
                  <Text class="text-sm font-medium text-foreground">{item().accountName}</Text>
                  <Text class="text-xs text-muted-foreground">
                    {t("import.report.reconcileLine", {
                      opening: money(item().openingMinor, item().scale, item().currency),
                      flow: money(item().importedFlowMinor, item().scale, item().currency),
                      sourceEnd: money(item().sourceEndMinor, item().scale, item().currency),
                    })}
                  </Text>
                </View>
                <Text class="text-xs" classList={{ "text-down": item().status === "difference", "text-up": item().status !== "difference" }}>
                  {item().status === "matched"
                    ? t("import.report.matched")
                    : t("import.report.difference", { amount: money(item().differenceMinor, item().scale, item().currency) })}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={props.report.issues.length > 0}>
        <View class="gap-1.5">
          <SectionLabel>{t("import.report.issues")}</SectionLabel>
          <Each of={props.report.issues.slice(0, 12)} key={(issue) => `${issue.rowNumber}-${issue.level}-${issue.message}`}>
            {(issue) => <Text class="text-xs text-muted-foreground">{t("import.report.issue", { row: issue().rowNumber, message: lt(issue().message) })}</Text>}
          </Each>
        </View>
      </If>
      <View class="flex-row"><Button label={t("import.report.again")} variant="ghost" testID="import-again" onPress={reset} /></View>
    </Card>
  );
}

/** The file whose import is not finished: where it goes, and on with it. */
function Pending() {
  const current = () => preview();
  return (
    <Card class="gap-4">
      <View class="gap-1">
        <Text testID="import-file" class="text-base font-semibold text-foreground">{fileName()}</Text>
        <Text class="text-sm text-muted-foreground">{t("import.pending.detail", { count: current()?.readyRows ?? 0 })}</Text>
      </View>
      <View class="flex-row flex-wrap items-center gap-2">
        <Button label={t("import.pending.continue")} testID="import-continue" onPress={() => flowOpen.set(true)} />
        <Button label={t("import.pending.discard")} variant="quiet" testID="import-discard" onPress={reset} />
      </View>
    </Card>
  );
}

export function Import() {
  return (
    <View testID="import-scroll" class="gap-4">
      <If when={message() !== null && !flowOpen()}>
        <Card>
          <Text testID="import-error" class="text-sm text-down">{message() ?? ""}</Text>
        </Card>
      </If>
      <If when={report() !== null}><ReportView report={report() as ImportReport} /></If>
      <If when={report() === null && preview() !== null}><Pending /></If>
      <If when={report() === null && preview() === null}>
        <Card class="gap-5">
          <View class="gap-1">
            <Text class="text-base font-semibold text-foreground">{t("import.intro.title")}</Text>
            <Text class="text-sm text-muted-foreground">{t("import.intro.detail")}</Text>
          </View>
          <If when={shown().books.length > 1}>
            <View class="gap-1.5">
              <SectionLabel>{t("import.targetBook.section")}</SectionLabel>
              <View class="flex-row flex-wrap gap-2">
                <Each of={shown().books} key={(book) => book.id}>
                  {(book) => (
                    <Chip
                      label={book().active ? t("import.targetBook.currentChip", { name: book().name }) : book().name}
                      selected={(targetBookId() || shown().bookId) === book().id}
                      testID={`import-target-${book().id}`}
                      onPress={() => chooseTargetBook(book().id)}
                    />
                  )}
                </Each>
              </View>
            </View>
          </If>
          <View class="flex-row">
            <Button label={busy() ? t("import.pick.reading") : t("import.pick.choose")} testID="import-pick" disabled={busy()} onPress={() => void pickFile()} />
          </View>
        </Card>
      </If>
      <ImportFlow />
    </View>
  );
}
