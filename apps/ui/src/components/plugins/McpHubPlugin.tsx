"use client";

import * as React from "react";
import { Plus, RefreshCw, Server, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormStatus } from "@/components/ui/form";
import { mcpApi, type ExternalMcpServerItem, type McpHubStatus, type SaveMcpServerInput } from "@/lib/plugins/mcp-api";
import { cn } from "@/lib/utils";
import { McpAddDialog } from "./McpAddDialog";
import { PluginBadge, PluginCard, PluginGroup } from "./plugin-ui";

function statusBadge(server: ExternalMcpServerItem) {
  if (!server.enabled) return <PluginBadge tone="off">Nonaktif</PluginBadge>;
  if (!server.authorizationReady) return <PluginBadge tone="warn">Perlu login Google</PluginBadge>;
  return <PluginBadge tone="on">Aktif</PluginBadge>;
}

function McpServerCard({ server, busy, onToggle, onRemove }: {
  readonly server: ExternalMcpServerItem; readonly busy: boolean;
  readonly onToggle: (id: string, enabled: boolean) => void; readonly onRemove: (id: string) => void;
}) {
  return (
    <PluginCard icon={<Server />} name={server.id} badge={statusBadge(server)}
      detail={<><span className="font-mono">{server.url}</span> · {server.allowCount} alat ({server.readOnlyCount} baca saja)</>}
      action={<>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onToggle(server.id, !server.enabled)}>
          {server.enabled ? "Matikan" : "Aktifkan"}
        </Button>
        <Button type="button" size="icon" variant="ghost" disabled={busy} onClick={() => onRemove(server.id)}
          aria-label={`Hapus layanan ${server.id}`} title={`Hapus ${server.id}`} className="size-8 text-muted-foreground hover:text-destructive">
          <Trash2 className="size-3.5" />
        </Button>
      </>} />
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
  };
}

/** Plugins window → Server MCP: add, enable/disable, remove and reload external MCP servers. */
export function McpHubPlugin() {
  const { servers, busy, error, reload, toggle, save, remove } = useMcpHubState();
  const [addOpen, setAddOpen] = React.useState(false);
  const actions = (
    <div className="flex items-center gap-1.5">
      <Button type="button" variant="ghost" size="icon" disabled={busy} onClick={reload} aria-label="Muat ulang MCP" title="Muat ulang daftar MCP" className="size-8">
        <RefreshCw className={cn("size-3.5", busy && "animate-spin")} />
      </Button>
      <Button type="button" size="sm" disabled={busy} onClick={() => setAddOpen(true)}><Plus className="size-3.5" /> Tambah Server MCP</Button>
    </div>
  );
  return (
    <PluginGroup title="Server MCP" description="Layanan eksternal yang alatnya bisa dipakai langsung oleh Viper." columns={1} action={actions}>
      {error ? <FormStatus tone="error">{error}</FormStatus> : null}
      {servers.length === 0 ? (
        <p className="flex items-center gap-2.5 rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
          <Server className="size-4 shrink-0" /> Belum ada server MCP. Tambahkan dengan tombol di atas.
        </p>
      ) : servers.map((server) => <McpServerCard key={server.id} server={server} busy={busy} onToggle={toggle} onRemove={remove} />)}
      <McpAddDialog open={addOpen} busy={busy} onClose={() => setAddOpen(false)} onSave={save} />
    </PluginGroup>
  );
}
