"use client";

import * as React from "react";
import { Puzzle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { ViperIcon } from "@/components/ui/viper-icon";
import { SettingsCard } from "@/components/settings/settings-ui";
import { googleApi, type GoogleStatus } from "@/lib/plugins/google-api";
import { useI18n } from "@/lib/i18n";
import { GoogleLogo, MicrosoftLogo } from "./BrandIcons";
import { GoogleDialog } from "./GoogleDialog";
import { pluginLabels } from "./plugin-labels";
import { TelegramPlugin } from "./TelegramPlugin";
import { EmailPlugin } from "./EmailPlugin";
import { ClaudeCodePlugin } from "./ClaudeCodePlugin";
import { McpHubPlugin } from "./McpHubPlugin";
import { ConnectorPlugins } from "./ConnectorPlugins";
import { PluginGroup, PluginList, PluginRow } from "./plugin-ui";

function DuluinLogo() {
  return (
    <span aria-hidden className="flex size-7 items-center justify-center rounded-[7px] brand-gradient text-white">
      <ViperIcon size={16} />
    </span>
  );
}

function GoogleRowActions({ connected, l, onOpen, onDisconnect }: {
  readonly connected: boolean;
  readonly l: ReturnType<typeof pluginLabels>;
  readonly onOpen: () => void;
  readonly onDisconnect: () => void;
}) {
  if (!connected) return undefined;
  return (
    <div className="flex items-center gap-2">
      <span className="flex shrink-0 items-center gap-1.5 text-[12.5px] text-foreground/80">
        <span aria-hidden className="size-1.5 rounded-full bg-emerald-500" />{l.connected}
      </span>
      <Button type="button" variant="outline" size="sm" className="h-7 px-2.5 text-xs font-normal"
        onClick={(e) => { e.stopPropagation(); onOpen(); }}>{l.manage}</Button>
      <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
        onClick={(e) => { e.stopPropagation(); onDisconnect(); }}>{l.disconnect}</Button>
    </div>
  );
}

function WorkspaceList({ ready, l, onOpenGoogle, onDisconnect }: {
  readonly ready: GoogleStatus | null;
  readonly l: ReturnType<typeof pluginLabels>;
  readonly onOpenGoogle: () => void;
  readonly onDisconnect: () => void;
}) {
  const isGoogleConnected = Boolean(ready?.connection.connected);
  const detail = ready?.connection.email ? `${l.connectedAs(ready.connection.email)} · ${l.workspaceGoogleDesc}` : l.workspaceGoogleDesc;
  return (
    <PluginList>
      <PluginRow logo={<GoogleLogo />} name={l.workspaceGoogle} detail={detail} onClick={onOpenGoogle}
        label={`${l.workspaceGoogle}: ${isGoogleConnected ? l.manage : l.add}`} state={isGoogleConnected ? "connected" : "off"}
        stateLabel={isGoogleConnected ? l.manage : l.add}
        trailing={isGoogleConnected ? <GoogleRowActions connected={isGoogleConnected} l={l} onOpen={onOpenGoogle} onDisconnect={onDisconnect} /> : undefined} />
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
        {ready ? <WorkspaceList ready={ready} l={l} onOpenGoogle={() => setDialog(true)} onDisconnect={() => setConfirming(true)} /> : null}
      </PluginGroup>
      {ready ? <GoogleDialog open={dialog} status={ready} onClose={() => setDialog(false)} onChange={setStatus} /> : null}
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
