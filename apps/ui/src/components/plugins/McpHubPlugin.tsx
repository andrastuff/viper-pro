"use client";

import * as React from "react";
import { Plus, RefreshCw, Server, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { mcpApi, type ExternalMcpServerItem, type McpHubStatus, type SaveMcpServerInput } from "@/lib/plugins/mcp-api";
import { cn } from "@/lib/utils";
import { McpAddDialog } from "./McpAddDialog";
import { PluginGroup, PluginList, PluginRow, StateLabel, type PluginState } from "./plugin-ui";

function statusOf(server: ExternalMcpServerItem, isEn: boolean): { label: string; state: PluginState } {
  if (!server.enabled) return { label: isEn ? "Inactive" : "Nonaktif", state: "off" };
  if (!server.authorizationReady) return { label: isEn ? "Google Login Required" : "Perlu Login Google", state: "attention" };
  return { label: isEn ? "Active" : "Aktif", state: "connected" };
}

function McpServerRow({ server, busy, isEn, onToggle, onRemove }: {
  readonly server: ExternalMcpServerItem; readonly busy: boolean; readonly isEn: boolean;
  readonly onToggle: (id: string, enabled: boolean) => void; readonly onRemove: (id: string) => void;
}) {
  const status = statusOf(server, isEn);
  return (
    <PluginRow logo={<span className="flex size-7 items-center justify-center rounded-[7px] bg-muted text-muted-foreground"><Server className="size-4" /></span>}
      name={server.id} detail={`${server.url} · ${server.allowCount} ${isEn ? "tools" : "alat"} (${server.readOnlyCount} ${isEn ? "read-only" : "baca saja"})`} state={status.state} stateLabel={status.label}
      trailing={
        <span className="flex shrink-0 items-center gap-1.5">
          <StateLabel state={status.state} text={status.label} />
          <Button type="button" size="sm" variant="outline" disabled={busy}
            onClick={() => onToggle(server.id, !server.enabled)} className="h-7 px-2 text-[11px]">
            {server.enabled ? (isEn ? "Disable" : "Matikan") : (isEn ? "Enable" : "Aktifkan")}
          </Button>
          <Button type="button" size="icon" variant="ghost" disabled={busy} onClick={() => onRemove(server.id)}
            aria-label={isEn ? `Remove ${server.id}` : `Hapus layanan ${server.id}`} title={isEn ? `Remove ${server.id}` : `Hapus ${server.id}`}
            className="size-7 text-muted-foreground hover:text-destructive">
            <Trash2 className="size-3.5" />
          </Button>
        </span>
      } />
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

/** Settings → Plugins: non-technical UI to add, enable/disable, remove, and reload external MCP servers. */
export function McpHubPlugin() {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const { servers, busy, error, reload, toggle, save, remove } = useMcpHubState();
  const [addOpen, setAddOpen] = React.useState(false);

  return (
    <PluginGroup title={isEn ? "MCP Servers" : "Server MCP"} description={isEn ? "Add external services so Viper can use their tools." : "Tambahkan layanan eksternal agar alatnya bisa dipakai Viper."}
      action={
        <>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setAddOpen(true)} className="h-7 gap-1 px-2 text-[11px]">
            <Plus className="size-3" /> {isEn ? "Add MCP" : "Tambah Server MCP"}
          </Button>
          <Button type="button" variant="ghost" size="icon" disabled={busy} onClick={reload}
            aria-label={isEn ? "Reload MCP" : "Muat ulang MCP"} title={isEn ? "Reload MCP list" : "Muat ulang daftar MCP"} className="size-7 text-muted-foreground">
            <RefreshCw className={cn("size-3.5", busy && "animate-spin")} />
          </Button>
        </>
      }>
      {error ? <p role="alert" className="mb-2 text-xs text-destructive">{error}</p> : null}
      {servers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border/70 bg-background/40 px-3 py-4 text-center text-[12px] text-muted-foreground">
          {isEn ? (
            <>No external MCP servers yet. Click <strong className="font-medium text-foreground">+ Add MCP</strong> to connect a service.</>
          ) : (
            <>Belum ada server MCP eksternal. Klik <strong className="font-medium text-foreground">+ Tambah MCP</strong> untuk menghubungkan layanan baru.</>
          )}
        </div>
      ) : (
        <PluginList>
          {servers.map((s) => (
            <McpServerRow key={s.id} server={s} busy={busy} isEn={isEn} onToggle={toggle} onRemove={remove} />
          ))}
        </PluginList>
      )}
      <McpAddDialog open={addOpen} busy={busy} onClose={() => setAddOpen(false)} onSave={save} />
    </PluginGroup>
  );
}
