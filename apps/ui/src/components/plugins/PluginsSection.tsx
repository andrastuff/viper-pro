"use client";

import * as React from "react";
import { Puzzle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { SettingsCard } from "@/components/settings/settings-ui";
import { googleApi, type GoogleStatus } from "@/lib/plugins/google-api";
import { useI18n } from "@/lib/i18n";
import { DuluinLogo, GoogleLogo, MicrosoftLogo } from "./BrandIcons";
import { GoogleDialog } from "./GoogleDialog";
import { pluginLabels } from "./plugin-labels";
import { TelegramPlugin } from "./TelegramPlugin";
import { EmailPlugin } from "./EmailPlugin";
import { ClaudeCodePlugin } from "./ClaudeCodePlugin";
import { McpHubPlugin } from "./McpHubPlugin";
import { ConnectorPlugins } from "./ConnectorPlugins";
import { PluginGroup, PluginList, PluginRow } from "./plugin-ui";

function WorkspaceList({ ready, l, onOpenGoogle }: {
  readonly ready: GoogleStatus | null;
  readonly l: ReturnType<typeof pluginLabels>;
  readonly onOpenGoogle: () => void;
}) {
  const isGoogleConnected = Boolean(ready?.connection.connected);
  const detail = ready?.connection.email ? `${l.connectedAs(ready.connection.email)} · ${l.workspaceGoogleDesc}` : l.workspaceGoogleDesc;
  return (
    <PluginList>
      <PluginRow logo={<GoogleLogo />} name={l.workspaceGoogle} detail={detail} onClick={onOpenGoogle}
        label={`${l.workspaceGoogle}: ${isGoogleConnected ? l.connected : l.add}`} state={isGoogleConnected ? "connected" : "off"}
        stateLabel={isGoogleConnected ? l.connected : l.add} />
      <PluginRow logo={<MicrosoftLogo />} name={l.workspaceMicrosoft} detail={l.workspaceMicrosoftDesc} state="soon" stateLabel={l.soon} />
      <PluginRow logo={<DuluinLogo />} name={l.workspaceDuluin} detail={l.workspaceDuluinDesc} state="soon" stateLabel={l.soon} />
    </PluginList>
  );
}

function useGoogleStatus() {
  const [status, setStatus] = React.useState<GoogleStatus | null | "failed">(null);
  React.useEffect(() => {
    let live = true;
    void googleApi.status().then((result) => { if (live) setStatus(result.ok ? result.data : "failed"); });
    return () => { live = false; };
  }, []);
  const ready = status && status !== "failed" ? status : null;
  const disconnect = async () => { const result = await googleApi.disconnect(); if (result.ok) setStatus(result.data); };
  return { status, ready, setStatus, disconnect };
}

/** Settings → Plugins: Workspace ecosystem rows (Google, Microsoft, Duluin) + channels, model bridges, and MCP servers. */
export function PluginsSection({ hideCardWrapper = false }: { readonly hideCardWrapper?: boolean } = {}) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const { status, ready, setStatus, disconnect } = useGoogleStatus();
  const [dialog, setDialog] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);

  const content = (
    <>
      <PluginGroup title={l.workspaceGroup} description={l.workspaceGroupDesc}>
        {status === null ? <div className="h-32 animate-pulse rounded-xl bg-muted/60" aria-label={l.loading} /> : null}
        {status === "failed" ? <Failed text={l.failed} /> : null}
        {ready ? <WorkspaceList ready={ready} l={l} onOpenGoogle={() => setDialog(true)} /> : null}
      </PluginGroup>
      {ready ? <GoogleDialog open={dialog} status={ready} onClose={() => setDialog(false)} onChange={setStatus}
        onDisconnect={() => { setDialog(false); setConfirming(true); }} /> : null}
      <ConfirmModal open={confirming} onClose={() => setConfirming(false)} onConfirm={() => void disconnect()} title={l.disconnect}
        description={l.googleGroupDesc} confirmLabel={l.disconnect} cancelLabel={l.cancel} />
      <TelegramPlugin />
      <EmailPlugin />
      <ClaudeCodePlugin />
      <McpHubPlugin />
      <ConnectorPlugins />
    </>
  );

  if (hideCardWrapper) return <div>{content}</div>;
  return <SettingsCard id="plugins" icon={<Puzzle />} title={l.title} description={l.subtitle}>{content}</SettingsCard>;
}

function Failed({ text }: { readonly text: string }) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-border p-4 text-sm text-muted-foreground">
      {text}<Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}><RefreshCw /></Button>
    </div>
  );
}
