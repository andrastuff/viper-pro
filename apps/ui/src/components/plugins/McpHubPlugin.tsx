"use client";

import * as React from "react";
import { Plus, RefreshCw, Server, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mcpApi, type ExternalMcpServerItem, type McpHubStatus, type SaveMcpServerInput } from "@/lib/plugins/mcp-api";
import { cn } from "@/lib/utils";
import { McpAddDialog } from "./McpAddDialog";

function statusPill(server: ExternalMcpServerItem) {
  if (!server.enabled) return { label: "Nonaktif", className: "border-border bg-muted text-muted-foreground" };
  if (!server.authorizationReady) return { label: "Perlu Login Google", className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300" };
  return { label: "Aktif", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" };
}

function McpServerRow({ server, busy, onToggle, onRemove }: {
  readonly server: ExternalMcpServerItem; readonly busy: boolean;
  readonly onToggle: (id: string, enabled: boolean) => void; readonly onRemove: (id: string) => void;
}) {
  const pill = statusPill(server);
  return (
    <li className="flex items-center justify-between gap-3 rounded-2xl border border-border/70 p-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold">{server.id}</span>
          <span className={cn("rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase", pill.className)}>{pill.label}</span>
        </div>
        <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">{server.url}</p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {server.allowCount} alat tersedia ({server.readOnlyCount} baca saja)
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button type="button" size="sm" variant={server.enabled ? "outline" : "default"} disabled={busy}
          onClick={() => onToggle(server.id, !server.enabled)} className="h-8 text-xs">
          {server.enabled ? "Matikan" : "Aktifkan"}
        </Button>
        <Button type="button" size="icon" variant="ghost" disabled={busy} onClick={() => onRemove(server.id)}
          aria-label={`Hapus layanan ${server.id}`} title={`Hapus ${server.id}`}
          className="size-8 text-muted-foreground hover:text-destructive">
          <Trash2 className="size-3.5" />
        </Button>
      </div>
    </li>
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
  const { servers, busy, error, reload, toggle, save, remove } = useMcpHubState();
  const [addOpen, setAddOpen] = React.useState(false);

  return (
    <div className="mt-6">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">External MCP Servers</div>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
            Tambahkan layanan eksternal agar alatnya dapat digunakan langsung oleh Viper.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" disabled={busy} onClick={() => setAddOpen(true)} className="h-8 gap-1.5 text-xs">
            <Plus className="size-3.5" /> Tambah Server MCP
          </Button>
          <Button type="button" variant="outline" size="icon" disabled={busy} onClick={reload}
            aria-label="Muat ulang MCP" title="Muat ulang daftar MCP" className="size-8">
            <RefreshCw className={cn("size-3.5", busy && "animate-spin")} />
          </Button>
        </div>
      </div>
      {error ? <p role="alert" className="mb-2 text-xs text-destructive">{error}</p> : null}
      {servers.length === 0 ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-dashed border-border p-3 text-xs text-muted-foreground">
          <Server className="size-4 shrink-0" />
          <span>Belum ada server MCP eksternal. Klik <strong>+ Tambah Server MCP</strong> untuk menghubungkan layanan baru.</span>
        </div>
      ) : (
        <ul className="space-y-2">
          {servers.map((s) => (
            <McpServerRow key={s.id} server={s} busy={busy} onToggle={toggle} onRemove={remove} />
          ))}
        </ul>
      )}
      <McpAddDialog open={addOpen} busy={busy} onClose={() => setAddOpen(false)} onSave={save} />
    </div>
  );
}
