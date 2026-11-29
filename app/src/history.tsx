// The History screen: every change to the Loro document, newest first. A
// version can be previewed (read-only) or restored, which records a new change
// instead of rewriting the past.

import { Scroll, Text, View } from "nsh";
import { Wealth, type Version } from "wealth-native";
import { apply, preview, showLatest, showPreview, shown } from "./state";
import { Button, Card } from "./ui";

function when(timestamp: number): string {
  const date = new Date(timestamp);
  const today = new Date();
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  const time = date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `Today, ${time}`;
  return `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
}

function VersionRow(props: {
  version: Version;
  index: number;
  onPreview: () => void;
  onRestore: () => void;
}) {
  return (
    <View class="flex-row items-start gap-3 border-border px-4 py-3.5">
      <View
        class="mt-1 h-2.5 w-2.5 rounded-full"
        classList={{ "bg-up": props.version.current, "bg-border": !props.version.current }}
      />
      <View class="flex-1 gap-1">
        <Text class="text-sm font-medium text-foreground">{props.version.message}</Text>
        <Text class="text-xs text-muted-foreground">{when(props.version.timestamp)}</Text>
      </View>
      <View class="flex-row items-center gap-2">
        <Button label="Preview" variant="quiet" onPress={props.onPreview} testID={`preview-${props.index}`} />
        <If when={!props.version.current}>
          <Button label="Restore" variant="ghost" onPress={props.onRestore} testID={`restore-${props.index}`} />
        </If>
      </View>
    </View>
  );
}

export function History(props: { onClosePreview: () => void }) {
  return (
    <View class="flex-1">
      <View class="gap-1 px-5 pt-6 pb-4">
        <Text class="text-2xl font-semibold text-foreground">History</Text>
        <Text class="text-sm text-muted-foreground">
          {`${shown().history.length} versions in the Loro document`}
        </Text>
      </View>
      {/* Kept above the list: a version previewed deep in the history must
          say so without the user scrolling back up. */}
      <If when={preview() !== null}>
        <View class="px-5 pb-4">
          <Card class="gap-2">
            <Text class="text-sm font-medium text-primary">Showing an earlier version</Text>
            <Text class="text-xs text-muted-foreground">
              {`Version ${shown().version}. Restore it to make it the portfolio again, or return to the latest.`}
            </Text>
            <View class="flex-row">
              <Button label="Back to latest" variant="quiet" onPress={props.onClosePreview} testID="back-to-latest" />
            </View>
          </Card>
        </View>
      </If>
      <Scroll testID="history-scroll" class="flex-1">
        <View class="gap-4 px-5 pb-8">
          <View class="gap-3">
            <Text class="text-xs font-medium tracking-wider text-muted-foreground">VERSIONS</Text>
            <View class="rounded-(--radius) border border-border bg-card">
              <Each of={shown().history} key={(version) => version.id}>
                {(version, index) => (
                  <VersionRow
                    version={version()}
                    index={index()}
                    onPreview={() => showPreview(version().id)}
                    onRestore={() => apply(() => Wealth.restore(version().id))}
                  />
                )}
              </Each>
            </View>
          </View>
          <Text class="text-xs text-muted-foreground">
            Every change is a Loro change: the history merges with another device's, and no edit is
            overwritten.
          </Text>
        </View>
      </Scroll>
    </View>
  );
}
