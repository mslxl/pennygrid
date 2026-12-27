// The settings page of the local API: the switches, then how to connect an
// agent. What waits for the user is on the review page.

import { Clipboard, signal, Text, View } from "nsh";
import type { JSX } from "nsh";
import { Input } from "nsh/base";
import { t } from "nsh/i18n";
import { Wealth } from "wealth-native";
import { errorText, lt } from "../i18n/runtime";
import { SwitchRow } from "../ui/pickers";
import { Action, Card, ConfirmDialog, Segmented } from "../ui/ui";
import {
  agentError,
  agentReady,
  agentSettings,
  lastCall,
  renewAgentToken,
  serve,
  servedPort,
  setAgentEnabled,
  setAgentPort,
  setAgentReview,
} from "./server";

type Way = "claude" | "codex" | "json" | "rest";
const WAYS: Way[] = ["claude", "codex", "json", "rest"];

const way = signal<Way>("claude");
const tokenShown = signal(false);
const asking = signal<"review" | "token" | null>(null);
const portDraft = signal<string | null>(null);
const portError = signal<string | null>(null);
/** What was copied last, for a moment. */
const copied = signal<string | null>(null);
const copyError = signal<string | null>(null);

async function copy(what: string, value: string): Promise<void> {
  try {
    await Clipboard.writeText(value);
    copyError.set(null);
    copied.set(what);
    setTimeout(() => {
      if (copied() === what) copied.set(null);
    }, 2000);
  } catch (reason) {
    copyError.set(errorText(reason));
  }
}

const copyLabel = (what: string) => t(copied() === what ? "agent.copied" : "agent.copy");
const address = () => `http://127.0.0.1:${servedPort() ?? agentSettings().port}`;
const maskedToken = () => (tokenShown() ? agentSettings().token : `${agentSettings().token.slice(0, 7)}••••••••`);

/** What to run or paste to connect a client. */
function snippet(kind: Way, token: string): string {
  const url = `${address()}/mcp`;
  switch (kind) {
    case "claude":
      return `claude mcp add --transport http pennygrid ${url} --header "Authorization: Bearer ${token}"`;
    case "codex":
      return `[mcp_servers.pennygrid]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }`;
    case "json":
      return JSON.stringify(
        { mcpServers: { pennygrid: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } },
        null,
        2,
      );
    case "rest":
      return `curl ${address()}/v1/book \\\n  -H "Authorization: Bearer ${token}"`;
  }
}

function ServerStatus() {
  const running = () => servedPort() !== null;
  const last = () => {
    const call = lastCall();
    if (!call) return t("agent.server.noCalls");
    const time = new Date(call.at);
    const clock = [time.getHours(), time.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
    return t("agent.server.lastCall", { client: call.client || t("agent.review.someAgent"), time: clock });
  };
  return (
    <View class="flex-row items-center gap-2">
      <View class="h-2 w-2 rounded-full" classList={{ "bg-up": running(), "bg-destructive": !running() }} />
      <Text testID="agent-status" class="min-w-0 flex-1 text-xs text-muted-foreground">
        {running() ? `${t("agent.server.running", { address: address() })} · ${last()}` : t("agent.server.stopped")}
      </Text>
      <If when={!running()}>
        <Action label={t("agent.server.retry")} testID="agent-retry" onPress={serve} />
      </If>
    </View>
  );
}

function Switches() {
  return (
    <Card testID="agent-switches" class="gap-3">
      <SwitchRow
        title={t("agent.server.title")}
        detail={t("agent.server.detail")}
        checked={agentSettings().enabled}
        onChange={(on) => void setAgentEnabled(on)}
        testID="agent-enabled"
      />
      <If when={agentSettings().enabled}>
        <ServerStatus />
      </If>
      <If when={agentError() !== null}>
        <Text testID="agent-error" class="text-sm text-destructive">{lt(agentError() ?? "")}</Text>
      </If>
      <View class="h-px w-full bg-border" />
      <SwitchRow
        title={t("agent.reviewSwitch.title")}
        detail={t("agent.reviewSwitch.detail")}
        checked={agentSettings().review}
        onChange={(on) => {
          if (on) void setAgentReview(true);
          else asking.set("review");
        }}
        testID="agent-review"
      />
      <If when={!agentSettings().review}>
        <Text testID="agent-review-off" class="text-sm text-destructive">{t("agent.reviewSwitch.off")}</Text>
      </If>
    </Card>
  );
}

function Row(props: { label: string; children: JSX.Element }) {
  return (
    <View class="flex-row flex-wrap items-center gap-x-3 gap-y-2">
      <Text class="w-16 text-sm text-muted-foreground">{props.label}</Text>
      {props.children}
    </View>
  );
}

function PortRow() {
  const text = () => portDraft() ?? String(agentSettings().port);
  const apply = () => {
    const port = /^\d{1,5}$/.test(text().trim()) ? Number(text().trim()) : 0;
    if (port < 1024 || port > 65535) {
      portError.set(t("agent.connect.portInvalid"));
      return;
    }
    portError.set(null);
    portDraft.set(null);
    void setAgentPort(port);
  };
  return (
    <Row label={t("agent.connect.port")}>
      <View class="flex-row items-center gap-2">
        <Input
          testID="agent-port"
          value={text()}
          keyboardType="number-pad"
          maxLength={5}
          onChange={(event) => portDraft.set(event.value)}
          class="w-28 rounded-(--radius) border border-input bg-background px-3 py-1.5 text-sm text-foreground"
        />
        <If when={text().trim() !== String(agentSettings().port)}>
          <Action label={t("agent.connect.portSave")} testID="agent-port-save" onPress={apply} />
        </If>
      </View>
      <If when={portError() !== null}>
        <Text class="text-sm text-destructive">{portError() ?? ""}</Text>
      </If>
    </Row>
  );
}

function Connect() {
  return (
    <Card testID="agent-connect" class="gap-3">
      <Text class="text-sm font-medium text-foreground">{t("agent.connect.title")}</Text>
      <Segmented
        items={WAYS.map((id) => ({ id, label: t(`agent.connect.way.${id}`) }))}
        value={way()}
        onChange={(id) => way.set(id as Way)}
      />
      <View class="flex-row items-center justify-between gap-3">
        <Text class="min-w-0 flex-1 text-xs text-muted-foreground">{t(`agent.connect.how.${way()}`)}</Text>
        <Action
          label={copyLabel("snippet")}
          testID="agent-copy-snippet"
          onPress={() => void copy("snippet", snippet(way(), agentSettings().token))}
        />
      </View>
      <View class="rounded-(--radius) bg-muted p-3">
        <View selectable>
          <Text testID="agent-snippet" class="font-mono text-xs text-foreground">{snippet(way(), maskedToken())}</Text>
        </View>
      </View>

      <Row label={t("agent.connect.token")}>
        <View selectable class="min-w-36 flex-1">
          <Text testID="agent-token" class="font-mono text-xs text-foreground">{maskedToken()}</Text>
        </View>
        <View class="flex-row gap-2">
          <Action
            label={t(tokenShown() ? "agent.connect.hideToken" : "agent.connect.showToken")}
            testID="agent-token-show"
            onPress={() => tokenShown.set(!tokenShown())}
          />
          <Action label={copyLabel("token")} testID="agent-token-copy" onPress={() => void copy("token", agentSettings().token)} />
          <Action label={t("agent.connect.renew")} testID="agent-token-renew" onPress={() => asking.set("token")} />
        </View>
      </Row>
      <If when={copyError() !== null}>
        <Text class="text-sm text-destructive">{copyError() ?? ""}</Text>
      </If>
      <PortRow />
      <Text class="text-xs text-muted-foreground">{t("agent.connect.privacy")}</Text>
    </Card>
  );
}

export function AgentPage() {
  tokenShown.set(false);
  portDraft.set(null);
  portError.set(null);
  return (
    <View testID="agent-page" class="gap-4">
      <If
        when={Wealth.agentSupported()}
        else={
          <Card testID="agent-unsupported" class="gap-1">
            <Text class="text-base font-semibold text-foreground">{t("agent.unsupported.title")}</Text>
            <Text class="text-sm text-muted-foreground">{t("agent.unsupported.detail")}</Text>
          </Card>
        }
      >
        <If when={agentReady()}>
          <Switches />
          <If when={agentSettings().enabled && servedPort() !== null}>
            <Connect />
          </If>
          <If when={agentSettings().enabled && servedPort() === null}>
            <Card><PortRow /></Card>
          </If>
        </If>
      </If>
      <ConfirmDialog
        open={asking() !== null}
        title={t(asking() === "token" ? "agent.renewDialog.title" : "agent.reviewDialog.title")}
        message={t(asking() === "token" ? "agent.renewDialog.message" : "agent.reviewDialog.message")}
        confirmLabel={t(asking() === "token" ? "agent.renewDialog.confirm" : "agent.reviewDialog.confirm")}
        onConfirm={() => {
          if (asking() === "token") void renewAgentToken();
          else void setAgentReview(false);
          asking.set(null);
        }}
        onCancel={() => asking.set(null)}
      />
    </View>
  );
}
