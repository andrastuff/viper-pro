"use client";

import * as React from "react";
import { Plus, Puzzle, RefreshCw, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ui/modal";
import { SettingsCard } from "@/components/settings/settings-ui";
import { googleApi, GOOGLE_SERVICES, type GoogleService, type GoogleStatus } from "@/lib/plugins/google-api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { GoogleDialog } from "./GoogleDialog";
import { pluginLabels, SERVICE_ICONS } from "./plugin-labels";
import { TelegramPlugin } from "./TelegramPlugin";
import { EmailPlugin } from "./EmailPlugin";
import { ElevenLabsPlugin } from "./ElevenLabsPlugin";
import { ClaudeCodePlugin } from "./ClaudeCodePlugin";
import { McpHubPlugin } from "./McpHubPlugin";
import { ConnectorPlugins } from "./ConnectorPlugins";

function PluginContent({ status, l, onOpen }: {
  readonly status: GoogleStatus | null | "failed";
  readonly l: ReturnType<typeof pluginLabels>;
  readonly onOpen: () => void;
}) {
  if (status === null) return <div className="h-40 animate-pulse rounded-2xl bg-muted/50" aria-label={l.loading} />;
  if (status === "failed") return <Failed text={l.failed} />;
  return (
    <ul className="grid gap-2 sm:grid-cols-2">
      {GOOGLE_SERVICES.map((service) => (
        <ServiceCard key={service} service={service} connected={status.connection.services.includes(service)} onOpen={onOpen} />
      ))}
    </ul>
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
    <div className="mb-3 flex items-end justify-between gap-3">
      <div>
        <div className="text-sm font-semibold">{l.googleGroup}</div>
        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{l.googleGroupDesc}</p>
      </div>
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
    </div>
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
      <GoogleHeader l={l} connected={Boolean(ready?.connection.connected)} onDisconnect={() => setConfirming(true)} />
      <PluginContent status={status} l={l} onOpen={() => setDialog(true)} />
      {ready?.connection.email ? <p className="mt-3 text-xs text-muted-foreground">{l.connectedAs(ready.connection.email)}</p> : null}
      {ready ? <GoogleDialog open={dialog} status={ready} onClose={() => setDialog(false)} onChange={setStatus} /> : null}
      <ConfirmModal open={confirming} onClose={() => setConfirming(false)} onConfirm={() => void disconnect()} title={l.disconnect}
        description={l.googleGroupDesc} confirmLabel={l.disconnect} cancelLabel={l.cancel} />
      <TelegramPlugin />
      <EmailPlugin />
      <ElevenLabsPlugin />
      <ClaudeCodePlugin />
      <McpHubPlugin />
      <ConnectorPlugins />
    </>
  );

  if (hideCardWrapper) {
    return <div className="space-y-4">{content}</div>;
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
  const { icon: Icon, tint } = SERVICE_ICONS[service];
  return (
    <li>
      <button type="button" onClick={onOpen} aria-label={`${name}: ${connected ? l.manage : l.add}`}
        className="group flex w-full items-center gap-3 rounded-2xl border border-border/70 p-3 text-left transition-colors hover:border-input hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/15">
        <span aria-hidden className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl", tint)}><Icon className="size-6 shrink-0" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{name}</span>
          <span className="block truncate text-xs text-muted-foreground">{connected ? l.connected : description}</span>
        </span>
        <span aria-hidden className={cn("flex size-8 shrink-0 items-center justify-center rounded-full transition-colors",
          connected ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground group-hover:bg-background group-hover:text-foreground")}>
          {connected ? <Settings2 className="size-4" /> : <Plus className="size-5" />}
        </span>
      </button>
    </li>
  );
}

function Failed({ text }: { readonly text: string }) {
  return (
    <div className="flex items-center justify-between rounded-2xl border border-border p-4 text-sm text-muted-foreground">
      {text}<Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}><RefreshCw /></Button>
    </div>
  );
}
