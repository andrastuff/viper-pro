"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormFooter, FormStatus } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { mcpApi, type McpHubStatus, type McpToolItem } from "@/lib/plugins/mcp-api";
import { cn } from "@/lib/utils";

/**
 * A connector's tools, read live from the server: switch single tools off, and see which run directly (the server marks
 * them read-only) and which ask for approval first. Saving stores only the switched-off names.
 */
export function McpToolsDialog({ serverId, open, onClose, onSaved }: {
  readonly serverId: string; readonly open: boolean; readonly onClose: () => void; readonly onSaved: (status: McpHubStatus) => void;
}) {
  const { tools, problem, loading } = useServerTools(serverId, open);
  const [off, setOff] = React.useState<ReadonlySet<string> | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const disabled = off ?? new Set(tools.filter((tool) => !tool.enabled).map((tool) => tool.name));
  const toggle = (name: string) => { const next = new Set(disabled); if (next.has(name)) next.delete(name); else next.add(name); setOff(next); };
  const save = async () => {
    setSaving(true); setError(null);
    const result = await mcpApi.setDisabledTools(serverId, [...disabled]);
    setSaving(false);
    if (result.ok) { onSaved(result.data); onClose(); } else setError(result.message || "Gagal menyimpan pilihan alat.");
  };
  return (
    <Modal open={open} onClose={onClose} title={`Alat ${serverId}`} description="Diambil langsung dari server MCP."
      closeLabel="Tutup" className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
      <div className="space-y-5 pt-2">
        <ToolsBody tools={tools} problem={problem} loading={loading} disabled={disabled} onToggle={toggle} />
        {error ? <FormStatus tone="error">{error}</FormStatus> : null}
        <FormFooter>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={saving}>Batal</Button>
          <Button type="button" size="sm" onClick={() => void save()} disabled={saving || loading || Boolean(problem) || off === null}>
            {saving ? <Loader2 className="size-3.5 animate-spin" /> : null} Simpan
          </Button>
        </FormFooter>
      </div>
    </Modal>
  );
}

function ToolsBody({ tools, problem, loading, disabled, onToggle }: {
  readonly tools: readonly McpToolItem[]; readonly problem: string | null; readonly loading: boolean;
  readonly disabled: ReadonlySet<string>; readonly onToggle: (name: string) => void;
}) {
  if (loading) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Mengambil daftar alat…</p>;
  if (problem) return <FormStatus tone="error">{problem}</FormStatus>;
  if (tools.length === 0) return <p className="text-sm text-muted-foreground">Server ini tidak menyediakan alat.</p>;
  return (
    <ul className="divide-y divide-border/60 rounded-lg border border-border/70">
      {tools.map((tool) => <ToolRow key={tool.name} tool={tool} enabled={!disabled.has(tool.name)} onToggle={() => onToggle(tool.name)} />)}
    </ul>
  );
}

function ToolRow({ tool, enabled, onToggle }: { readonly tool: McpToolItem; readonly enabled: boolean; readonly onToggle: () => void }) {
  const label = tool.title ?? tool.name;
  return (
    <li>
      <label className={cn("flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors hover:bg-muted/40", !enabled && "opacity-60")}>
        <input type="checkbox" checked={enabled} onChange={onToggle} aria-label={`Aktifkan ${label}`} className="mt-0.5 size-4 shrink-0 accent-[var(--brand-viper)]" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[13px] font-medium text-foreground [overflow-wrap:anywhere]">{label}</span>
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium",
              tool.approval === "auto" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>
              {tool.approval === "auto" ? "Jalan langsung" : tool.destructive ? "Minta persetujuan · bisa menghapus" : "Minta persetujuan"}
            </span>
          </span>
          {tool.description ? <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{tool.description}</span> : null}
          {tool.title ? <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground/80">{tool.name}</span> : null}
        </span>
      </label>
    </li>
  );
}

/** Loads the tools each time the dialog opens; a failure is shown as text (login needed, server unreachable). */
function useServerTools(serverId: string, open: boolean) {
  const [state, setState] = React.useState<{ tools: readonly McpToolItem[]; problem: string | null; loading: boolean }>({ tools: [], problem: null, loading: false });
  React.useEffect(() => {
    if (!open) return;
    let live = true;
    setState({ tools: [], problem: null, loading: true }); // eslint-disable-line react-hooks/set-state-in-effect -- reset for a fresh load
    void mcpApi.tools(serverId).then((result) => {
      if (!live) return;
      if (!result.ok) setState({ tools: [], problem: result.message || "Gagal mengambil daftar alat.", loading: false });
      else setState({ tools: result.data.tools, problem: result.data.ok ? null : result.data.message ?? "Gagal mengambil daftar alat.", loading: false });
    });
    return () => { live = false; };
  }, [serverId, open]);
  return state;
}
