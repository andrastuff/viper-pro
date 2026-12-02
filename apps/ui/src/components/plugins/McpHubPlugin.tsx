"use client";

import * as React from "react";
import { Plus, RefreshCw, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormStatus } from "@/components/ui/form";
import { mcpApi, type ExternalMcpServerItem, type McpHubStatus, type SaveMcpServerInput } from "@/lib/plugins/mcp-api";
import { cn } from "@/lib/utils";
import { McpAddDialog } from "./McpAddDialog";
import { MCP_CATALOG, McpConnectorCatalog, McpToolsDialog, sameServer, ServerActions, toolsLabel, type McpCatalogEntry, type ServerHandlers } from "@/components/connectors/mcp";
import { PluginBadge, PluginCard, PluginGroup } from "./plugin-ui";

function statusBadge(server: ExternalMcpServerItem) {
  if (!server.enabled) return <PluginBadge tone="off">Nonaktif</PluginBadge>;
  if (!server.authorizationReady) return <PluginBadge tone="warn">{server.authKind === "google" ? "Perlu login Google" : "Perlu login"}</PluginBadge>;
  return <PluginBadge tone="on">Aktif</PluginBadge>;
}

function McpServerCard({ server, handlers }: { readonly server: ExternalMcpServerItem; readonly handlers: ServerHandlers }) {
  return (
    <PluginCard icon={<Server />} name={server.id} badge={statusBadge(server)}
      detail={<><span className="font-mono">{server.url}</span> · {toolsLabel(server)}</>}
      action={<ServerActions server={server} handlers={handlers} />} />
  );
}

function useMcpHubState() {
  const [status, setStatus] = React.useState<McpHubStatus | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    void mcpApi.status().then((res) => { if (live && res.ok) setStatus(res.data); });
    return () => { live = false; };
  }, []);

  const run = async (fn: () => ReturnType<typeof mcpApi.reload>, fallbackMsg: string): Promise<boolean> => {
    setBusy(true); setError(null);
    try {
      const res = await fn();
      if (res.ok) { setStatus(res.data); return true; }
      setError(res.message || fallbackMsg);
      return false;
    } finally { setBusy(false); }
  };

  return {
    servers: status?.servers ?? [],
    busy,
    error,
    reload: () => void run(() => mcpApi.reload(), "Gagal memuat ulang daftar layanan MCP."),
    toggle: (id: string, enabled: boolean) => void run(() => mcpApi.toggle(id, enabled), "Gagal mengubah status layanan."),
    save: (input: SaveMcpServerInput) => run(() => mcpApi.save(input), "Gagal menyimpan layanan MCP."),
    remove: (id: string) => void run(() => mcpApi.remove(id), "Gagal menghapus layanan MCP."),
    setStatus, setError,
  };
}

/** Plugins window → Server MCP: standard connectors (name + URL, OAuth login, discovered tools), enable/disable, remove, reload. */
export function McpHubPlugin() {
  const { servers, busy, error, reload, toggle, save, remove, setStatus, setError } = useMcpHubState();
  const [addOpen, setAddOpen] = React.useState(false);
  const [toolsFor, setToolsFor] = React.useState<string | null>(null);
  const [preset, setPreset] = React.useState<McpCatalogEntry | null>(null);
  const openAdd = (entry: McpCatalogEntry | null) => { setPreset(entry); setAddOpen(true); };
  const handlers: ServerHandlers = { busy, onToggle: toggle, onRemove: remove, onTools: setToolsFor, onStatus: setStatus, onProblem: setError };
  // A server from the catalog is managed on its catalog card; this list holds only the custom ones.
  const custom = servers.filter((server) => !MCP_CATALOG.some((entry) => sameServer(entry.url, server.url)));
  const actions = (
    <div className="flex items-center gap-1.5">
      <Button type="button" variant="ghost" size="icon" disabled={busy} onClick={reload} aria-label="Muat ulang MCP" title="Muat ulang daftar MCP" className="size-8">
        <RefreshCw className={cn("size-3.5", busy && "animate-spin")} />
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => openAdd(null)}><Plus className="size-3.5" /> Tambah Server MCP</Button>
    </div>
  );
  return (<>
    <McpConnectorCatalog servers={servers} handlers={handlers} onOwnClient={openAdd} />
    <PluginGroup title="Server MCP lain" description="Server MCP di luar katalog, ditambahkan dengan nama dan URL." columns={1} action={actions}>
      {error ? <FormStatus tone="error">{error}</FormStatus> : null}
      {custom.length === 0 ? (
        <p className="flex items-center gap-2.5 rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
          <Server className="size-4 shrink-0" /> Belum ada server lain. Pakai katalog di atas, atau tambahkan dengan tombol di atas.
        </p>
      ) : custom.map((server) => <McpServerCard key={server.id} server={server} handlers={handlers} />)}
      <McpAddDialog key={preset?.id ?? "custom"} open={addOpen} busy={busy} onClose={() => setAddOpen(false)} onSave={save}
        {...(preset ? { preset: { name: preset.name, url: preset.url, ...(preset.ownClient ? { ownClient: preset.ownClient } : {}) } } : {})} />
      {toolsFor ? <McpToolsDialog serverId={toolsFor} open onClose={() => setToolsFor(null)} onSaved={setStatus} /> : null}
    </PluginGroup>
  </>);
}
