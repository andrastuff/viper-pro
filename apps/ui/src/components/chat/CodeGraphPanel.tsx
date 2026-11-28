"use client";

import * as React from "react";
import { Crosshair, GitFork, Loader2, Maximize2, RefreshCw, RotateCcw, Search, X, ZoomIn, ZoomOut } from "lucide-react";
import { createPortal } from "react-dom";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { fetchCodeGraph, type CodeGraph, type CodeGraphNode } from "@/lib/viper/code-graph";
import { cn } from "@/lib/utils";
import { GraphCanvas, STATUS_DOT } from "./CodeGraphCanvas";
import { fillComposer } from "./Composer";

const CODE_TOOL = /^os_(?:file_(?:read|write|edit)|code_(?:outline|navigate)|repo_map|project_check)$/;

function NodeDetails({ node, graph, onSelect, onFocus }: {
  readonly node: CodeGraphNode; readonly graph: CodeGraph; readonly onSelect: (id: string) => void; readonly onFocus: (id: string) => void;
}) {
  const callers = graph.edges.filter(e => e.to === node.id).map(e => e.from);
  const imports = graph.edges.filter(e => e.from === node.id).map(e => e.to);
  const dot = STATUS_DOT[node.status];
  return (
    <div className="space-y-2.5 border-t border-border bg-gradient-to-b from-muted/30 to-muted/10 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="truncate font-mono font-semibold text-foreground" title={node.path}>{node.path}</p>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
          style={{ color: dot, borderColor: `${dot}55`, backgroundColor: `${dot}14` }}>
          <span className="size-1.5 rounded-full" style={{ backgroundColor: dot }} />
          {node.status}{node.diagnosticCount ? ` (${node.diagnosticCount})` : ""}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <Stat label="Dipakai oleh" value={callers.length} />
        <Stat label="Mengimpor" value={imports.length} />
        <Stat label="Ekspor" value={node.exports.length} />
      </div>
      {node.exports.length > 0 ? (
        <p className="text-[11px] text-muted-foreground">
          <span className="font-medium text-foreground/80">Exports:</span>{" "}
          <span className="font-mono">{node.exports.slice(0, 8).join(", ")}</span>
        </p>
      ) : null}
      <ConnectionChips label="Callers" items={callers} onSelect={onSelect} />
      <ConnectionChips label="Imports" items={imports} onSelect={onSelect} />
      <div className="flex gap-1.5">
        <button type="button" onClick={() => onFocus(node.id)}
          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-border bg-card px-2 py-1 text-[11px] font-medium text-foreground hover:border-[var(--brand-viper)] hover:text-[var(--brand-viper)]">
          <Crosshair className="size-3" /> Fokuskan graph
        </button>
        <button type="button" onClick={() => fillComposer(`${node.path} `)}
          className="flex-1 rounded-lg border border-border bg-card px-2 py-1 text-[11px] font-medium text-foreground hover:border-[var(--brand-viper)] hover:text-[var(--brand-viper)]">
          Sisipkan ke chat
        </button>
      </div>
    </div>
  );
}

function Stat({ label, value }: { readonly label: string; readonly value: number }) {
  return (
    <div className="rounded-lg border border-border/70 bg-card px-2 py-1.5">
      <p className="text-[15px] font-semibold leading-none tabular-nums text-foreground">{value}</p>
      <p className="mt-1 truncate text-[9.5px] uppercase tracking-wide text-muted-foreground">{label}</p>
    </div>
  );
}

function Legend() {
  const items: readonly [string, string][] = [[STATUS_DOT.clean, "Bersih"], [STATUS_DOT.dirty, "Berubah"], [STATUS_DOT.error, "Error"]];
  return (
    <div className="flex items-center gap-3 border-b border-border/60 px-3 py-1.5 text-[10px] text-muted-foreground">
      {items.map(([color, text]) => (
        <span key={text} className="inline-flex items-center gap-1"><span className="size-1.5 rounded-full" style={{ backgroundColor: color }} />{text}</span>
      ))}
      <span className="ml-auto hidden sm:inline">Arahkan kursor untuk menyorot koneksi</span>
    </div>
  );
}

function ConnectionChips({ label, items, onSelect }: {
  readonly label: string; readonly items: readonly string[]; readonly onSelect: (id: string) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="text-[11px] font-medium text-muted-foreground mr-1">{label}:</span>
      {items.slice(0, 6).map(id => (
        <button key={id} type="button" onClick={() => onSelect(id)}
          title={id} className="rounded-md border border-border bg-card px-1.5 py-0.5 font-mono text-[10.5px] text-foreground transition-colors hover:border-[var(--brand-viper)] hover:text-[var(--brand-viper)]">
          {id.split("/").pop()}
        </button>
      ))}
    </div>
  );
}

function GraphModal({ graph, activeId, onSelect, onClose }: {
  readonly graph: CodeGraph; readonly activeId: string | undefined; readonly onSelect: (id: string) => void; readonly onClose: () => void;
}) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const [zoom, setZoom] = React.useState(1);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const modal = (
    <div role="dialog" aria-modal="true" aria-label={`Code Graph ${graph.projectName}`} className="fixed inset-0 z-50 flex flex-col bg-background/90 backdrop-blur-md">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-border px-4">
        <div className="flex items-center gap-2">
          <GitFork className="size-4 text-[var(--brand-viper)]" />
          <span className="font-semibold text-sm">{graph.projectName}</span>
          <span className="text-xs text-muted-foreground">({graph.nodes.length} {isEn ? "modules" : "modul"}, {graph.edges.length} {isEn ? "connections" : "koneksi"})</span>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setZoom(z => Math.max(0.6, Number((z - 0.2).toFixed(1))))} aria-label={isEn ? "Zoom out" : "Perkecil"} className="rounded p-1.5 text-muted-foreground hover:bg-muted">
            <ZoomOut className="size-4" />
          </button>
          <span className="font-mono text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom(z => Math.min(2.2, Number((z + 0.2).toFixed(1))))} aria-label={isEn ? "Zoom in" : "Perbesar"} className="rounded p-1.5 text-muted-foreground hover:bg-muted">
            <ZoomIn className="size-4" />
          </button>
          <button type="button" onClick={() => setZoom(1)} aria-label="Reset" className="rounded p-1.5 text-muted-foreground hover:bg-muted">
            <RotateCcw className="size-3.5" />
          </button>
          <button type="button" onClick={onClose} aria-label={isEn ? "Close graph" : "Tutup graph"} className="rounded p-1.5 text-muted-foreground hover:bg-accent">
            <X className="size-5" />
          </button>
        </div>
      </header>
      <div className="flex-1 overflow-auto p-6 flex items-center justify-center">
        <div className="w-full max-w-5xl transition-transform" style={{ transform: `scale(${zoom})`, transformOrigin: "center top" }}>
          <GraphCanvas graph={graph} activeId={activeId} onSelect={onSelect} width={880} height={460} />
        </div>
      </div>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}

function EmptyGraphState() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-muted-foreground space-y-2">
      <GitFork className="size-6 opacity-40" />
      <p>Belum ada file proyek aktif yang disentuh di sesi ini.</p>
      <p className="text-[11px] opacity-80">Graph otomatis terindeks di memori saat Viper membaca atau mengedit file kode.</p>
    </div>
  );
}

function GraphToolbar({ graph, loading, onRefresh, onExpand }: {
  readonly graph: CodeGraph; readonly loading: boolean; readonly onRefresh: () => void; readonly onExpand: () => void;
}) {
  return (
    <div className="flex items-center justify-between border-b border-border px-3 py-2 text-[11px] text-muted-foreground">
      <span className="truncate font-mono" title={graph.projectRoot}>{graph.projectName} ({graph.totalFiles} file)</span>
      <div className="flex items-center gap-1">
        <button type="button" onClick={onRefresh} title="Refresh graph" className="rounded p-1 hover:bg-accent hover:text-foreground">
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
        </button>
        <button type="button" onClick={onExpand} title="Perbesar graph" className="rounded p-1 hover:bg-accent hover:text-foreground">
          <Maximize2 className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

function countCodeTools(messages: ReturnType<typeof useChat>["state"]["messages"]): number {
  let count = 0;
  for (const m of messages) for (const t of m.tools) if (CODE_TOOL.test(t.name) && t.status !== "running") count += 1;
  return count;
}

function GraphSearch({ nodes, onFocus }: { readonly nodes: readonly CodeGraphNode[]; readonly onFocus: (id: string) => void }) {
  const [query, setQuery] = React.useState("");
  const q = query.trim().toLowerCase();
  const matches = q ? nodes.filter(n => n.path.toLowerCase().includes(q) || n.label.toLowerCase().includes(q)).slice(0, 8) : [];
  return (
    <div className="relative border-b border-border/60 px-3 py-1.5">
      <div className="flex items-center gap-1.5 rounded-md border border-border/70 bg-background px-2 py-1 text-[11px]">
        <Search className="size-3 shrink-0 text-muted-foreground" />
        <input type="text" value={query} onChange={e => setQuery(e.target.value)} placeholder="Cari file di graph..."
          aria-label="Cari file di graph" className="w-full bg-transparent text-foreground outline-none placeholder:text-muted-foreground" />
        {query ? (
          <button type="button" onClick={() => setQuery("")} aria-label="Bersihkan pencarian" className="text-muted-foreground hover:text-foreground">
            <X className="size-3" />
          </button>
        ) : null}
      </div>
      {matches.length > 0 ? (
        <ul className="absolute inset-x-3 top-full z-20 mt-1 max-h-44 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
          {matches.map(n => (
            <li key={n.id}>
              <button type="button" onClick={() => { onFocus(n.id); setQuery(""); }}
                className="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left font-mono text-[11px] hover:bg-accent">
                <span className="truncate text-foreground">{n.label}</span>
                <span className="truncate text-[10px] text-muted-foreground">{n.path}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function GraphReadyView({ data, loading, selectedId, expanded, onSelect, onFocus, onRefresh, onExpand, onCloseExpand }: {
  readonly data: CodeGraph; readonly loading: boolean; readonly selectedId: string | undefined; readonly expanded: boolean;
  readonly onSelect: (id: string) => void; readonly onFocus: (id: string) => void; readonly onRefresh: () => void;
  readonly onExpand: () => void; readonly onCloseExpand: () => void;
}) {
  const activeNode = data.nodes.find(n => n.id === selectedId) ?? data.nodes[0];
  return (
    <div className="flex flex-1 flex-col min-h-0">
      <GraphToolbar graph={data} loading={loading} onRefresh={onRefresh} onExpand={onExpand} />
      <GraphSearch nodes={data.nodes} onFocus={onFocus} />
      <Legend />
      <div className="flex-1 overflow-auto p-2">
        <GraphCanvas graph={data} activeId={activeNode?.id} onSelect={onSelect} width={360} height={280} />
      </div>
      {activeNode ? <NodeDetails node={activeNode} graph={data} onSelect={onSelect} onFocus={onFocus} /> : null}
      {expanded ? <GraphModal graph={data} activeId={activeNode?.id} onSelect={onSelect} onClose={onCloseExpand} /> : null}
    </div>
  );
}

function GraphViewBody(props: {
  readonly settled: boolean; readonly error: string | null; readonly data: CodeGraph | null;
  readonly loading: boolean; readonly selectedId: string | undefined; readonly expanded: boolean;
  readonly onSelect: (id: string) => void; readonly onFocus: (id: string) => void; readonly onRefresh: () => void;
  readonly onExpand: () => void; readonly onCloseExpand: () => void;
}) {
  if (!props.settled && props.data === null) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground gap-2">
        <Loader2 className="size-4 animate-spin" />
        <span>Memetakan graph proyek aktif...</span>
      </div>
    );
  }
  if (props.error) return <p className="p-4 text-center text-xs text-rose-500">{props.error}</p>;
  if (!props.data || props.data.nodes.length === 0) return <EmptyGraphState />;
  return <GraphReadyView {...props} data={props.data} />;
}

export function CodeGraphPanel() {
  const { state } = useChat();
  const { locale } = useI18n();
  const [data, setData] = React.useState<CodeGraph | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | undefined>(undefined);
  const [loading, setLoading] = React.useState(false);
  const [settled, setSettled] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [expanded, setExpanded] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const codeSignal = React.useMemo(() => countCodeTools(state.messages), [state.messages]);

  const runFetch = React.useCallback((focusFile?: string, refresh = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    return fetchCodeGraph({ focusFile, refresh, signal: controller.signal }).then(
      (res) => {
        if (controller.signal.aborted) return;
        setError(null); setData(res.graph); setLoading(false); setSettled(true);
        setSelectedId(prev => focusFile ?? (prev && res.graph?.nodes.some(n => n.id === prev) ? prev : undefined) ?? res.graph?.focusFile ?? res.graph?.nodes[0]?.id);
      },
      (err) => {
        if ((err as { name?: string })?.name === "AbortError") return;
        setError(locale === "en" ? "Failed to load code graph." : "Gagal memuat code graph."); setLoading(false); setSettled(true);
      },
    );
  }, []);

  React.useEffect(() => {
    void runFetch(undefined, codeSignal > 0);
    return () => abortRef.current?.abort();
  }, [runFetch, codeSignal, state.conversationId]);

  return (
    <GraphViewBody settled={settled} error={error} data={data} loading={loading} selectedId={selectedId}
      expanded={expanded} onSelect={setSelectedId}
      onFocus={(id) => { setLoading(true); void runFetch(id, false); }}
      onRefresh={() => { setLoading(true); void runFetch(selectedId, true); }}
      onExpand={() => setExpanded(true)} onCloseExpand={() => setExpanded(false)} />
  );
}
