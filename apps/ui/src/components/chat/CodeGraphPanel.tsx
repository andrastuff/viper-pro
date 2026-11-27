"use client";

import * as React from "react";
import { GitFork, Loader2, Maximize2, RefreshCw, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { createPortal } from "react-dom";
import { useChat } from "@/lib/chat/use-chat";
import { fetchCodeGraph, type CodeGraph, type CodeGraphNode } from "@/lib/viper/code-graph";
import { cn } from "@/lib/utils";

interface PlacedNode {
  readonly node: CodeGraphNode;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly col: number;
}

const STATUS_DOT: Readonly<Record<CodeGraphNode["status"], string>> = {
  clean: "#10b981",
  dirty: "#f59e0b",
  error: "#ef4444",
};

const CODE_TOOL = /^os_(?:file_(?:read|write|edit)|code_(?:outline|navigate)|repo_map|project_check)$/;

function layoutGraph(graph: CodeGraph, focusId: string | undefined, width: number, height: number): {
  readonly placed: readonly PlacedNode[];
  readonly byId: ReadonlyMap<string, PlacedNode>;
} {
  const centerId = focusId ?? graph.focusFile ?? graph.nodes[0]?.id;
  const importedByCenter = new Set(graph.edges.filter(e => e.from === centerId).map(e => e.to));
  const callersOfCenter = new Set(graph.edges.filter(e => e.to === centerId).map(e => e.from));

  const cols: [CodeGraphNode[], CodeGraphNode[], CodeGraphNode[]] = [[], [], []];
  for (const node of graph.nodes.slice(0, 24)) {
    if (node.id === centerId) cols[1].push(node);
    else if (callersOfCenter.has(node.id)) cols[0].push(node);
    else if (importedByCenter.has(node.id)) cols[2].push(node);
    else if (node.outDegree > node.inDegree) cols[0].push(node);
    else if (node.inDegree > node.outDegree) cols[2].push(node);
    else cols[1].push(node);
  }
  if (!cols[0].length && !cols[2].length && cols[1].length > 3) {
    const all = cols[1].splice(0);
    all.forEach((n, i) => cols[i % 3]!.push(n));
  }

  const nodeW = Math.min(148, Math.floor((width - 48) / 3));
  const nodeH = 34;
  const xs = [16, Math.round((width - nodeW) / 2), width - nodeW - 16];
  const placed: PlacedNode[] = [];

  cols.forEach((list, colIdx) => {
    const gap = Math.max(40, Math.floor((height - 24) / Math.max(1, list.length)));
    const startY = Math.max(14, Math.round((height - list.length * gap) / 2 + (gap - nodeH) / 2));
    list.forEach((node, idx) => {
      placed.push({ node, x: xs[colIdx]!, y: startY + idx * gap, w: nodeW, h: nodeH, col: colIdx });
    });
  });

  return { placed, byId: new Map(placed.map(p => [p.node.id, p])) };
}

function edgePath(src: PlacedNode, dst: PlacedNode): string {
  if (src.col === dst.col) {
    const x = src.x + src.w;
    const y1 = src.y + src.h / 2;
    const y2 = dst.y + dst.h / 2;
    const arc = 26 + Math.min(28, Math.abs(y2 - y1) * 0.25);
    return `M ${x} ${y1} C ${x + arc} ${y1}, ${x + arc} ${y2}, ${x} ${y2}`;
  }
  const sameOrRight = src.x < dst.x;
  const x1 = sameOrRight ? src.x + src.w : src.x;
  const x2 = sameOrRight ? dst.x : dst.x + dst.w;
  const y1 = src.y + src.h / 2;
  const y2 = dst.y + dst.h / 2;
  const dx = Math.max(24, Math.abs(x2 - x1) * 0.55);
  const c1x = sameOrRight ? x1 + dx : x1 - dx;
  const c2x = sameOrRight ? x2 - dx : x2 + dx;
  return `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`;
}

function GraphCanvas({ graph, activeId, onSelect, width, height }: {
  readonly graph: CodeGraph;
  readonly activeId: string | undefined;
  readonly onSelect: (id: string) => void;
  readonly width: number;
  readonly height: number;
}) {
  const [hoveredId, setHoveredId] = React.useState<string | null>(null);
  const highlightId = hoveredId ?? activeId;
  const maxNodes = placedHeight(graph.nodes.length, height);
  const { placed, byId } = React.useMemo(() => layoutGraph(graph, activeId, width, maxNodes), [graph, activeId, width, maxNodes]);

  const connectedSet = React.useMemo(() => {
    const set = new Set<string>();
    if (!highlightId) return set;
    set.add(highlightId);
    for (const e of graph.edges) {
      if (e.from === highlightId) set.add(e.to);
      if (e.to === highlightId) set.add(e.from);
    }
    return set;
  }, [graph.edges, highlightId]);

  return (
    <svg viewBox={`0 0 ${width} ${maxNodes}`} className="w-full h-auto select-none" role="img" aria-label={`Dependency graph ${graph.projectName}`}>
      <defs>
        <marker id="viper-graph-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 8 5 L 0 9 z" fill="currentColor" className="text-muted-foreground/60" />
        </marker>
        <marker id="viper-graph-arrow-active" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 8 5 L 0 9 z" fill="var(--brand-viper)" />
        </marker>
      </defs>
      {graph.edges.map((edge, idx) => {
        const src = byId.get(edge.from);
        const dst = byId.get(edge.to);
        if (!src || !dst) return null;
        const hot = highlightId === edge.from || highlightId === edge.to;
        return (
          <path
            key={`${edge.from}->${edge.to}-${idx}`}
            d={edgePath(src, dst)}
            fill="none"
            stroke={hot ? "var(--brand-viper)" : "currentColor"}
            strokeWidth={hot ? 1.8 : 1}
            strokeOpacity={highlightId ? (hot ? 0.95 : 0.16) : 0.45}
            className={hot ? "" : "text-muted-foreground"}
            markerEnd={hot ? "url(#viper-graph-arrow-active)" : "url(#viper-graph-arrow)"}
          />
        );
      })}
      {placed.map(({ node, x, y, w, h }) => {
        const isFocus = node.id === activeId;
        const dimmed = Boolean(highlightId && !connectedSet.has(node.id));
        // Label harus muat di kotak: ~6.6px per karakter mono 11px, sisakan ruang ikon status (x=22).
        const maxChars = Math.max(6, Math.floor((w - 30) / 6.6));
        const label = node.label.length > maxChars ? `${node.label.slice(0, maxChars - 1)}…` : node.label;
        return (
          <g
            key={node.id}
            transform={`translate(${x}, ${y})`}
            onClick={() => onSelect(node.id)}
            onMouseEnter={() => setHoveredId(node.id)}
            onMouseLeave={() => setHoveredId(null)}
            style={{ opacity: dimmed ? 0.35 : 1, cursor: "pointer" }}
          >
            <title>{node.path}</title>
            <rect
              width={w}
              height={h}
              rx={8}
              className={cn(
                "fill-card transition-colors",
                isFocus ? "stroke-[var(--brand-viper)]" : "stroke-border hover:stroke-foreground/50",
              )}
              strokeWidth={isFocus ? 2 : 1}
            />
            <circle cx={12} cy={h / 2} r={4} fill={STATUS_DOT[node.status]} />
            <text x={22} y={h / 2 + 4} className="fill-foreground font-mono text-[11px] font-medium">{label}</text>
          </g>
        );
      })}
    </svg>
  );
}

function placedHeight(count: number, minHeight: number): number {
  const rows = Math.max(3, Math.ceil(Math.min(count, 24) / 2.2));
  return Math.max(minHeight, rows * 44 + 20);
}

function NodeDetails({ node, graph, onSelect }: {
  readonly node: CodeGraphNode; readonly graph: CodeGraph; readonly onSelect: (id: string) => void;
}) {
  const callers = graph.edges.filter(e => e.to === node.id).map(e => e.from);
  const imports = graph.edges.filter(e => e.from === node.id).map(e => e.to);
  return (
    <div className="border-t border-border bg-muted/20 p-3 text-xs space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="font-mono font-semibold text-foreground truncate" title={node.path}>{node.path}</p>
        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
          {node.status}{node.diagnosticCount ? ` (${node.diagnosticCount})` : ""}
        </span>
      </div>
      {node.exports.length > 0 ? (
        <p className="text-[11px] text-muted-foreground">
          <span className="font-medium text-foreground/80">Exports:</span>{" "}
          <span className="font-mono">{node.exports.slice(0, 8).join(", ")}</span>
        </p>
      ) : null}
      <ConnectionChips label="Callers" items={callers} onSelect={onSelect} />
      <ConnectionChips label="Imports" items={imports} onSelect={onSelect} />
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
          className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10.5px] text-foreground hover:border-[var(--brand-viper)]">
          {id.split("/").pop()}
        </button>
      ))}
    </div>
  );
}

function GraphModal({ graph, activeId, onSelect, onClose }: {
  readonly graph: CodeGraph; readonly activeId: string | undefined; readonly onSelect: (id: string) => void; readonly onClose: () => void;
}) {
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
          <span className="text-xs text-muted-foreground">({graph.nodes.length} modul, {graph.edges.length} koneksi)</span>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setZoom(z => Math.max(0.6, Number((z - 0.2).toFixed(1))))} aria-label="Perkecil" className="rounded p-1.5 text-muted-foreground hover:bg-muted">
            <ZoomOut className="size-4" />
          </button>
          <span className="font-mono text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
          <button type="button" onClick={() => setZoom(z => Math.min(2.2, Number((z + 0.2).toFixed(1))))} aria-label="Perbesar" className="rounded p-1.5 text-muted-foreground hover:bg-muted">
            <ZoomIn className="size-4" />
          </button>
          <button type="button" onClick={() => setZoom(1)} aria-label="Reset" className="rounded p-1.5 text-muted-foreground hover:bg-muted">
            <RotateCcw className="size-3.5" />
          </button>
          <button type="button" onClick={onClose} aria-label="Tutup graph" className="rounded p-1.5 text-muted-foreground hover:bg-accent">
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

export function CodeGraphPanel() {
  const { state } = useChat();
  const [data, setData] = React.useState<CodeGraph | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | undefined>(undefined);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [expanded, setExpanded] = React.useState(false);

  const abortRef = React.useRef<AbortController | null>(null);

  const codeSignal = React.useMemo(() => {
    let count = 0;
    for (const m of state.messages) {
      for (const t of m.tools) if (CODE_TOOL.test(t.name) && t.status !== "running") count += 1;
    }
    return count;
  }, [state.messages]);

  const load = React.useCallback(async (focusFile?: string, refresh = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchCodeGraph({ focusFile, refresh, signal: controller.signal });
      if (controller.signal.aborted) return;
      setData(res.graph);
      setSelectedId((prev) => {
        if (focusFile) return focusFile;
        if (prev && res.graph?.nodes.some(n => n.id === prev)) return prev;
        return res.graph?.focusFile ?? res.graph?.nodes[0]?.id;
      });
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      setError("Gagal memuat code graph.");
    } finally {
      if (abortRef.current === controller) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load(undefined, codeSignal > 0);
    return () => abortRef.current?.abort();
  }, [load, codeSignal]);

  if (loading && !data) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground gap-2">
        <Loader2 className="size-4 animate-spin" />
        <span>Memetakan graph proyek aktif...</span>
      </div>
    );
  }
  if (error) {
    return <p className="p-4 text-center text-xs text-rose-500">{error}</p>;
  }
  if (!data || data.nodes.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-muted-foreground space-y-2">
        <GitFork className="size-6 opacity-40" />
        <p>Belum ada file proyek aktif yang disentuh di sesi ini.</p>
        <p className="text-[11px] opacity-80">Graph otomatis terindeks di memori saat Viper membaca atau mengedit file kode.</p>
      </div>
    );
  }

  const activeNode = data.nodes.find(n => n.id === selectedId) ?? data.nodes[0];

  return (
    <div className="flex flex-1 flex-col min-h-0">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-[11px] text-muted-foreground">
        <span className="font-mono truncate" title={data.projectRoot}>{data.projectName} ({data.totalFiles} file)</span>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => void load(selectedId, true)} title="Refresh graph" className="rounded p-1 hover:bg-accent hover:text-foreground">
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </button>
          <button type="button" onClick={() => setExpanded(true)} title="Perbesar graph" className="rounded p-1 hover:bg-accent hover:text-foreground">
            <Maximize2 className="size-3.5" />
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-auto p-2">
        <GraphCanvas graph={data} activeId={activeNode?.id} onSelect={(id) => setSelectedId(id)} width={360} height={280} />
      </div>
      {activeNode ? <NodeDetails node={activeNode} graph={data} onSelect={(id) => setSelectedId(id)} /> : null}
      {expanded ? <GraphModal graph={data} activeId={activeNode?.id} onSelect={(id) => setSelectedId(id)} onClose={() => setExpanded(false)} /> : null}
    </div>
  );
}
