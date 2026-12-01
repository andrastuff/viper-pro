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
import { PluginGroup } from "./plugin-ui";
import { dangerGhostClass } from "@/components/ui/form";

function PluginContent({ status, l, onOpen }: {
  readonly status: GoogleStatus | null | "failed";
  readonly l: ReturnType<typeof pluginLabels>;
  readonly onOpen: () => void;
}) {
  if (status === null) return <div className="h-16 animate-pulse rounded-xl bg-muted/50 sm:col-span-2" aria-label={l.loading} />;
  if (status === "failed") return <Failed text={l.failed} />;
  return GOOGLE_SERVICES.map((service) => (
    <ServiceCard key={service} service={service} connected={status.connection.services.includes(service)} onOpen={onOpen} />
  ));
}

/** Google Workspace: one card per service, the account it is connected to, disconnect. */
function GoogleGroup() {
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
  const action = ready?.connection.connected
    ? <Button type="button" variant="ghost" size="sm" className={dangerGhostClass} onClick={() => setConfirming(true)}>{l.disconnect}</Button> : undefined;
  return (
    <>
      <PluginGroup title={l.googleGroup} description={ready?.connection.email ? l.connectedAs(ready.connection.email) : l.googleGroupDesc} action={action}>
        <PluginContent status={status} l={l} onOpen={() => setDialog(true)} />
      </PluginGroup>
      {ready ? <GoogleDialog open={dialog} status={ready} onClose={() => setDialog(false)} onChange={setStatus} /> : null}
      <ConfirmModal open={confirming} onClose={() => setConfirming(false)} onConfirm={() => void disconnect()} title={l.disconnect}
        description={l.googleGroupDesc} confirmLabel={l.disconnect} cancelLabel={l.cancel} />
    </>
  );
}

/** Plugins window: Google Workspace, channels, AI and voice, MCP servers, upcoming connectors; every plugin as a card. */
export function PluginsSection({ hideCardWrapper = false }: { readonly hideCardWrapper?: boolean } = {}) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const content = (
    <>
      <GoogleGroup />
      <PluginGroup title="Kanal & notifikasi" description="Tempat Viper mengirim kabar dan menerima perintah.">
        <TelegramPlugin />
        <EmailPlugin />
      </PluginGroup>
      <PluginGroup title="Model AI & suara" description="Akun model yang dipakai langsung oleh Viper, dan narasi suara.">
        <ClaudeCodePlugin />
        <ElevenLabsPlugin />
      </PluginGroup>
      <McpHubPlugin />
      <ConnectorPlugins />
    </>
  );

  if (hideCardWrapper) {
    return <div className="space-y-6">{content}</div>;
  }

  return (
    <SettingsCard id="plugins" icon={<Puzzle />} title={l.title} description={l.subtitle}>
      <div className="space-y-6">{content}</div>
    </SettingsCard>
  );
}

function ServiceCard({ service, connected, onOpen }: { readonly service: GoogleService; readonly connected: boolean; readonly onOpen: () => void }) {
  const { locale } = useI18n();
  const l = pluginLabels(locale);
  const [name, description] = l.services[service];
  const { icon: Icon, tint } = SERVICE_ICONS[service];
  return (
    <div className="min-w-0">
      <button type="button" onClick={onOpen} aria-label={`${name}: ${connected ? l.manage : l.add}`}
        className="group flex min-h-16 w-full items-center gap-3 rounded-2xl border border-border/70 bg-card p-3 text-left shadow-sm shadow-black/[0.02] transition-colors hover:border-[var(--brand-viper)]/30 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/15">
        <span aria-hidden className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg", tint)}><Icon className="size-5 shrink-0" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold leading-5 [overflow-wrap:anywhere]">{name}</span>
          <span className="mt-1 block text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">{connected ? l.connected : description}</span>
        </span>
        <span aria-hidden className={cn("flex size-8 shrink-0 items-center justify-center rounded-full transition-colors",
          connected ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground group-hover:bg-background group-hover:text-foreground")}>
          {connected ? <Settings2 className="size-4" /> : <Plus className="size-5" />}
        </span>
      </button>
    </div>
  );
}

function Failed({ text }: { readonly text: string }) {
  return (
    <div className="flex items-center justify-between rounded-2xl border border-border p-4 text-sm text-muted-foreground">
      {text}<Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}><RefreshCw /></Button>
    </div>
  );
}
