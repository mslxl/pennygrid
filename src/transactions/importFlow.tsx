// The import window: three steps, then the two confirmations. What rarely
// needs a look, the columns and the single rows, is a page to turn to.

import { Scroll, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import type { ImportPreview } from "wealth-native";
import { money } from "../data/state";
import { lt } from "../i18n/runtime";
import { Icon } from "../ui/icons";
import { OptionPicker } from "../ui/pickers";
import { AppWindow, Button, Chip, layout, Segmented } from "../ui/ui";
import { AccountsStep, editedAccount } from "./importAccounts";
import { BalancesStep } from "./importBalances";
import { CategoriesStep } from "./importCategories";
import { INPUT } from "./importParts";
import { ImportConfirmation } from "./importReview";
import {
  amountMode, applyTemplate, busy, chooseAmountMode, commit, flowOpen, joinNames, mapColumn, mappingLabel, message, openedAccount, openedCategory,
  page, preview, progress, ratesBusy, retryRates, review, reviewStep, rowCategory, rowStatus, saveTemplate, showRows, sidePage,
  startReview, statusColor, statusLabel, step, STEPS, templateMessage, templateName, templates, toggleRow, type Step,
} from "./importState";

/** Something is open in the place of the step's list. */
const detailOpen = () =>
  (step() === "accounts" && editedAccount() !== undefined) || (step() === "categories" && layout() === "compact" && openedCategory() !== "");

function closeDetail() {
  openedAccount.set("");
  openedCategory.set("");
}

function goTo(next: Step) {
  sidePage.set(null);
  closeDetail();
  step.set(next);
}

function Steps() {
  const at = () => STEPS.indexOf(step());
  return (
    <View class="flex-row gap-2 border-b border-border px-5 py-3">
      <Each of={STEPS.map((id, index) => ({ id, index }))} key={(item) => item.id}>
        {(item) => (
          <View role="button" testID={`import-step-${item().id}`} onPress={() => goTo(item().id)} class="flex-1 gap-1.5 active:opacity-70">
            <View class="h-1 rounded-full" classList={{ "bg-primary": item().index <= at(), "bg-muted": item().index > at() }} />
            <Text class="text-xs" classList={{ "font-semibold text-foreground": item().index === at(), "text-muted-foreground": item().index !== at() }}>
              {`${item().index + 1}  ${t(`import.flow.step.${item().id}`)}`}
            </Text>
          </View>
        )}
      </Each>
    </View>
  );
}

/** Rates that could not be found, and what went wrong last. */
function Notices() {
  const missing = () => (preview()?.missingRates ?? []).map((need) => need.code.split(":")[1]);
  return (
    <>
      <If when={message() !== null}>
        <View class="border-b border-border px-5 py-2.5">
          <Text testID="import-flow-error" class="text-sm text-down">{message() ?? ""}</Text>
        </View>
      </If>
      {/* While they load, the footer says so: nothing here comes and goes. */}
      <If when={!ratesBusy() && missing().length > 0}>
        <View class="flex-row items-center gap-3 border-b border-border bg-muted px-5 py-2.5">
          <Text testID="import-rates" class="min-w-0 flex-1 text-xs text-foreground">{t("import.rates.missing", { codes: joinNames(missing()) })}</Text>
          <Button label={t("import.rates.retry")} variant="quiet" testID="import-rates-retry" onPress={retryRates} />
        </View>
      </If>
    </>
  );
}

function Rows() {
  const current = () => preview() as ImportPreview;
  const filters = () =>
    [
      { id: "", count: current().totalRows },
      { id: "error", count: current().errorRows },
      { id: "warning", count: current().warningRows },
      { id: "skipped", count: current().skippedRows },
      { id: "duplicate", count: current().duplicateRows },
    ].filter((filter) => filter.id === "" || filter.count > 0 || filter.id === rowStatus());
  return (
    <Scroll class="flex-1">
      <View class="w-full gap-4 self-center p-5" style={{ maxWidth: 760 }}>
        {/* Entries that read wrong come from a column that was read wrong. */}
        <If when={current().headers.length > 0}>
          <View class="flex-row items-center gap-3">
            <Text class="min-w-0 flex-1 text-xs text-muted-foreground">
              {current().unknownColumns.length > 0
                ? t("import.mapping.unknownColumns", { columns: joinNames(current().unknownColumns) })
                : t("import.rows.columnsHint")}
            </Text>
            <Button label={t("import.mapping.section")} variant="ghost" testID="import-columns" onPress={() => sidePage.set("columns")} />
          </View>
        </If>
        <Segmented
          items={filters().map((filter) => ({ id: filter.id || "all", label: `${filter.id ? statusLabel(filter.id) : t("import.rows.all")} ${filter.count}` }))}
          value={rowStatus() || "all"}
          onChange={(id) => showRows(id === "all" ? "" : id)}
        />
        <If when={current().candidateRows > 0}>
          <Text testID="import-candidates" class="text-xs text-muted-foreground">{t("import.rows.candidates", { count: current().candidateRows })}</Text>
        </If>
        <View>
          <Each of={current().rows} key={(row) => String(row.rowNumber)}>
            {(row) => (
              <View class="flex-row items-center gap-3 border-b border-border py-2.5 last:border-b-0">
                <View class="min-w-0 flex-1 gap-0.5">
                  <Text class="text-sm text-foreground">{row().description || row().sourceType}</Text>
                  <Text class="text-xs text-muted-foreground">
                    {[row().occurredOn, row().sourceType, row().targetAccountName || row().accountLabel, rowCategory(row().categoryLabel)].filter(Boolean).join(" · ")}
                  </Text>
                  <If when={row().message !== ""}>
                    <Text class={`text-xs ${row().status === "error" ? "text-down" : "text-muted-foreground"}`}>{lt(row().message)}</Text>
                  </If>
                </View>
                <View class="items-end gap-0.5">
                  <Text class="text-sm text-foreground" style={{ fontVariant: ["tabular-nums"] }}>{money(row().amountMinor, row().scale, row().currency)}</Text>
                  <Text class={`text-xs ${statusColor(row().status)}`}>{statusLabel(row().status)}</Text>
                </View>
                <If when={row().status !== "duplicate"}>
                  <Button
                    label={row().included || row().status === "error" ? t("import.rows.skip") : t("import.rows.restore")}
                    variant="quiet"
                    testID={`import-row-${row().rowNumber}`}
                    onPress={() => toggleRow(row().rowNumber, !(row().included || row().status === "error"))}
                  />
                </If>
              </View>
            )}
          </Each>
        </View>
        <If when={current().rowOffset > 0 || current().nextOffset >= 0}>
          <View class="flex-row justify-between">
            <Button label={t("import.rows.previous")} variant="ghost" testID="import-prev" disabled={current().rowOffset <= 0} onPress={() => page(Math.max(0, current().rowOffset - current().rowLimit))} />
            <Button label={t("import.rows.next")} variant="ghost" testID="import-next" disabled={current().nextOffset < 0} onPress={() => page(current().nextOffset)} />
          </View>
        </If>
      </View>
    </Scroll>
  );
}

function ColumnsPage() {
  const current = () => preview() as ImportPreview;
  return (
    <Scroll class="flex-1">
      <View class="w-full gap-5 self-center p-5" style={{ maxWidth: 640 }}>
        <Text class="text-sm text-muted-foreground">{t("import.mapping.hint")}</Text>
        <If when={current().unknownColumns.length > 0}>
          <Text testID="import-unknown" class="text-xs text-down">{t("import.mapping.unknownColumns", { columns: joinNames(current().unknownColumns) })}</Text>
        </If>
        <If when={current().format !== "broker"}>
          <View class="gap-2">
            <Text class="text-xs font-medium text-muted-foreground">{t("import.mapping.amount")}</Text>
            <View class="flex-row flex-wrap gap-1.5">
              <Chip label={t("import.mapping.amountNet")} selected={amountMode() === "net"} testID="import-amount-net" onPress={() => chooseAmountMode("net")} />
              <Chip label={t("import.mapping.amountGross")} selected={amountMode() === "gross"} testID="import-amount-gross" onPress={() => chooseAmountMode("gross")} />
            </View>
          </View>
        </If>
        <View>
          <Each of={current().mapping} key={(item) => item.field}>
            {(item) => (
              <View class="flex-row items-center justify-between gap-3 border-b border-border py-2 last:border-b-0">
                <Text class="text-sm text-foreground">{mappingLabel(item().field, current().format)}</Text>
                <OptionPicker
                  testID={`import-map-${item().field}`}
                  label={item().header || t(item().required ? "import.mapping.choose" : "import.mapping.skip")}
                  value={item().header}
                  options={[...(item().required ? [] : [{ id: "", label: t("import.mapping.skip") }]), ...current().headers.filter(Boolean).map((header) => ({ id: header, label: header }))]}
                  onPick={(header) => mapColumn(item().field, header)}
                />
              </View>
            )}
          </Each>
        </View>
        <View class="gap-2">
          <Text class="text-xs font-medium text-muted-foreground">{t("import.mapping.templates")}</Text>
          <View class="flex-row flex-wrap gap-1.5">
            <Each of={templates()} key={(template) => template.id}>
              {(template) => <Chip label={template().name} selected={false} testID={`import-template-${template().id}`} onPress={() => applyTemplate(template().id)} />}
            </Each>
          </View>
          <View class="flex-row items-center gap-2">
            <Input testID="import-template-name" value={templateName()} placeholder={t("import.mapping.templateName")} onChange={(event) => templateName.set(event.value)} class={`min-w-0 flex-1 ${INPUT}`} />
            <Button label={t("import.mapping.saveTemplate")} variant="ghost" testID="import-template-save" disabled={busy()} onPress={saveTemplate} />
          </View>
          <If when={templateMessage() !== null}>
            <Text testID="import-template-message" class="text-xs text-muted-foreground">{templateMessage() ?? ""}</Text>
          </If>
        </View>
      </View>
    </Scroll>
  );
}

function Footer() {
  const current = () => preview();
  const at = () => STEPS.indexOf(step());
  const last = () => at() === STEPS.length - 1;
  const summary = () => {
    const item = current();
    if (!item) return "";
    return [
      t("import.flow.ready", { count: item.readyRows }),
      item.skippedRows > 0 ? t("import.flow.skipped", { count: item.skippedRows }) : "",
      item.duplicateRows > 0 ? t("import.flow.duplicates", { count: item.duplicateRows }) : "",
      item.candidateRows > 0 ? t("import.flow.candidates", { count: item.candidateRows }) : "",
    ].filter(Boolean).join(" · ");
  };
  // Rows that only wait for a rate are not wrong yet.
  const errors = () => (ratesBusy() ? 0 : current()?.errorRows ?? 0);
  return (
    <View class="flex-row items-center gap-3 px-5 py-3">
      <View
        role="button"
        testID="import-show-rows"
        onPress={() => showRows(errors() > 0 ? "error" : "")}
        class="min-w-0 flex-1 active:opacity-70"
      >
        <If when={errors() > 0}>
          <Text testID="import-errors" class="text-sm font-medium text-down">{t("import.flow.errors", { count: errors() })}</Text>
        </If>
        <View class="flex-row items-center gap-1">
          <Text testID="import-summary" class="text-xs text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>{ratesBusy() ? t("import.rates.loading") : summary()}</Text>
          <Icon size="sm" name="forward" color={token("muted-foreground")} />
        </View>
      </View>
      <If when={at() > 0}>
        <Button label={t("import.review.previous")} variant="ghost" testID="import-previous-step" onPress={() => goTo(STEPS[at() - 1])} />
      </If>
      <If
        when={last()}
        else={<Button label={t("import.flow.next")} testID="import-next-step" onPress={() => goTo(STEPS[at() + 1])} />}
      >
        <Button
          label={t("import.preview.commit")}
          testID="import-commit"
          disabled={busy() || ratesBusy() || !(current()?.canCommit ?? false)}
          onPress={startReview}
        />
      </If>
    </View>
  );
}

export function ImportFlow() {
  const open = () => flowOpen() && preview() !== null;
  const title = () =>
    sidePage() === "rows" ? t("import.rows.title") : sidePage() === "columns" ? t("import.mapping.section")
    : step() === "accounts" && editedAccount() ? t("import.accounts.editTitle") : t("import.flow.title");
  return (
    <>
      <AppWindow
        testID="import-window"
        closeTestID="import-window-close"
        title={title()}
        open={open()}
        onClose={() => flowOpen.set(false)}
        width={980}
        height={760}
        fill
        panes
        canBack={sidePage() !== null || detailOpen()}
        onBack={() => {
          if (sidePage() !== null) return sidePage.set(null);
          closeDetail();
        }}
        header={() => (
          <>
            <If when={sidePage() === null && !detailOpen()}>
              <Steps />
            </If>
            <Notices />
          </>
        )}
        content={() => (
          <If when={open()}>
            <If when={sidePage() === "rows"}><Rows /></If>
            <If when={sidePage() === "columns"}><ColumnsPage /></If>
            <If when={sidePage() === null}>
              <If when={step() === "accounts"}><AccountsStep /></If>
              <If when={step() === "categories"}><CategoriesStep /></If>
              <If when={step() === "balances"}><BalancesStep /></If>
            </If>
          </If>
        )}
        footer={() => (
          <If when={sidePage() !== null || detailOpen()} else={<Footer />}>
            <View class="flex-row justify-end px-5 py-3">
              <Button label={t("import.flow.done")} testID="import-side-done" onPress={() => (sidePage() !== null ? sidePage.set(null) : closeDetail())} />
            </View>
          </If>
        )}
      />
      <ImportConfirmation
        review={review()}
        step={reviewStep()}
        progress={progress()}
        onStep={(next) => progress() === null && reviewStep.set(next)}
        onConfirm={() => void commit()}
      />
    </>
  );
}
