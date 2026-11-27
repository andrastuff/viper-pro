"use client";

import * as React from "react";
import { Puzzle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { SettingsCard } from "@/components/settings/settings-ui";
import { googleApi, GOOGLE_SERVICES, type GoogleService, type GoogleStatus } from "@/lib/plugins/google-api";
import { useI18n } from "@/lib/i18n";
import { GoogleDialog } from "./GoogleDialog";
import { pluginLabels, SERVICE_ICONS } from "./plugin-labels";
import { TelegramPlugin } from "./TelegramPlugin";
import { EmailPlugin } from "./EmailPlugin";
import { ClaudeCodePlugin } from "./ClaudeCodePlugin";
import { McpHubPlugin } from "./McpHubPlugin";
import { ConnectorPlugins } from "./ConnectorPlugins";
import { PluginGroup, PluginList, PluginRow } from "./plugin-ui";

function PluginContent({ status, l, onOpen }: {
  readonly status: GoogleStatus | null | "failed";
  readonly l: ReturnType<typeof pluginLabels>;
  readonly onOpen: () => void;
}) {
  if (status === null) return <div className="h-48 animate-pulse rounded-xl bg-muted/60" aria-label={l.loading} />;
  if (status === "failed") return <Failed text={l.failed} />;
  return (
    <PluginList>
      {GOOGLE_SERVICES.map((service) => (
        <ServiceCard key={service} service={service} connected={status.connection.services.includes(service)} onOpen={onOpen} />
      ))}
    </PluginList>
  );
}

function GoogleHeader({
  l,
  connected,
  onDisconnect,
}: {
  readonly l: ReturnType<typeof pluginLabels>;
  readonly connected: boolean;
  readonly onDisconnect: () => void;
}) {
  return (
    <>
      {connected ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="shrink-0 text-muted-foreground hover:text-destructive"
          onClick={onDisconnect}
        >
          {l.disconnect}
        </Button>
      ) : null}
    </>
  );
}

/** Settings → Plugins: connected services. Google Workspace first; other MCP servers join this list later. */
export function PluginsSection({ hideCardWrapper = false }: { readonly hideCardWrapper?: boolean } = {}) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const [status, setStatus] = React.useState<GoogleStatus | null | "failed">(null);
  const [dialog, setDialog] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    void googleApi.status().then((result) => { if (live) setStatus(result.ok ? result.data : "failed"); });
    return () => { live = false; };
  }, []);
  const ready = status && status !== "failed" ? status : null;
  const disconnect = async () => { const result = await googleApi.disconnect(); if (result.ok) setStatus(result.data); };

  const content = (
    <>
      <PluginGroup title={l.googleGroup} description={ready?.connection.email ? l.connectedAs(ready.connection.email) : l.googleGroupDesc}
        action={<GoogleHeader l={l} connected={Boolean(ready?.connection.connected)} onDisconnect={() => setConfirming(true)} />}>
        <PluginContent status={status} l={l} onOpen={() => setDialog(true)} />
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

  if (hideCardWrapper) {
    return <div>{content}</div>;
  }

  return (
    <SettingsCard id="plugins" icon={<Puzzle />} title={l.title} description={l.subtitle}>
      {content}
    </SettingsCard>
  );
}

function ServiceCard({ service, connected, onOpen }: { readonly service: GoogleService; readonly connected: boolean; readonly onOpen: () => void }) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const [name, description] = l.services[service];
  const { icon: Icon } = SERVICE_ICONS[service];
  return (
    <PluginRow logo={<Icon />} name={name} detail={description} onClick={onOpen} label={`${name}: ${connected ? l.manage : l.add}`}
      state={connected ? "connected" : "off"} stateLabel={connected ? l.connected : l.add} />
  );
}

function Failed({ text }: { readonly text: string }) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-border p-4 text-sm text-muted-foreground">
      {text}<Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}><RefreshCw /></Button>
    </div>
  );
}
